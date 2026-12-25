// 每日用量汇总落盘（2.0.0 起；3.0.2 改成按来源存）。
// 本机日志不会一直留着（Claude Code 默认只留 30 天），要看一年就得自己存每天的汇总。
//
// 3.0.2 的格式（version 2）：每天按「来源」分开存贡献，来源是一个日志文件（Claude、Codex）或一个会话（Antigravity）：
//   days[日期] = { src: { 来源键: { i: 会话键, m: { 型号: { 分档键: [未缓存输入, 5 分钟缓存写, 1 小时缓存写, 缓存读, 输出, 请求数] } } } },
//                  lb: 旧版汇总（可选） }
// 同一来源的日志只会追加，所以同一来源同一天按分量取大：重复扫描不翻倍；源日志被删后已记下的贡献照留；
// 另一个会话的新用量是另一个来源，直接加上去（3.0.1 只比整天合计取大，A 删了、B 新增时 B 会被吞掉）。
// 来源键、会话键只存哈希，不存路径。
// 旧版（version 1）只有整天汇总，拆不出来源：升级后放进 lb，和新来源之和逐分量取大，
// 新来源全部盖过它时丢掉；盖不过时这一天标「估算」（可能偏少，但不会重复计数）。
//
// 分档键（3.0.2）："s64000~100000" 表示标准档、提示长度在 (64000, 100000] 之间，"f272000~" 是快速档且 272000 以上。
// 边界取记录当时价格表里出现过的所有门槛（model-pricing.js 的 promptBucketOf）；旧键 "s0" "s100" 等按千 token 的旧门槛解析。
// 费用不存，每次按当时的价格表重算；档内出现了新门槛的，费用给出上下限并标成估算。
const { componentsCostUsd, promptBucketOf, entryPromptTokens, priceThresholds } = require('./model-pricing');
const { createHash } = require('node:crypto');

const DAILY_STORE_VERSION = 2;
// 存两年多一点；界面目前最多用到近一年和它的前一段。
const DAILY_STORE_MAX_DAYS = 800;
const { normalizeModel, resolveModelProvider } = require('./core/harness-router');
const { HARNESS_IDS, ACTIVITY_PROVIDER_IDS: PROVIDERS } = require('./provider-config');
const LEGACY_CLASSES = [0, 100_000, 128_000, 200_000, 272_000];
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const TIER_KEY = /^[sf](\d+(~\d*)?)$/;

// 各平台的加权系数（未缓存输入、5 分钟缓存写、1 小时缓存写、缓存读、输出），和各自解析器里 entry.weighted 的算法一致：
// Codex 见 codex-token-activity.js，Claude 见 claude-token-activity.js，Antigravity 见 antigravity.js。
const WEIGHT_COEFFICIENTS = Object.freeze({
  ...Object.fromEntries(PROVIDERS.map(id => [id, [1, 1, 1, 0.1, 5]])),
  codex: [1, 1, 1, 0.1, 6],
  claude: [1, 1.25, 1.25, 0.1, 5],
  antigravity: [1, 1, 1, 0.1, 6]
});

function num(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function localIsoDate(ms) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shortHash(value) {
  return createHash('sha256').update(String(value)).digest('base64url').slice(0, 16);
}

// 存档里的来源键：补扫进度（scanned）也用同一个键，所以主进程从这里取。
function sourceKeyOf(source) {
  return shortHash(source);
}

// 型号名来自日志，可能是任意字符串：用没有原型的对象装，"__proto__" 之类的名字也只是普通键。
function dict() {
  return Object.create(null);
}

function tierKeyFor(entry) {
  const { lo, hi } = promptBucketOf(entryPromptTokens(entry));
  return `${entry?.speed === 'fast' ? 'f' : 's'}${lo}~${Number.isFinite(hi) ? hi : ''}`;
}

// 分档键 → { fast, lo, hi }：提示长度在 (lo, hi] 之间。解析不了返回 null。
function parseTierKey(key) {
  const text = String(key || '');
  if (!TIER_KEY.test(text)) return null;
  const fast = text[0] === 'f';
  const body = text.slice(1);
  const tilde = body.indexOf('~');
  if (tilde >= 0) {
    const lo = Number(body.slice(0, tilde));
    const hiText = body.slice(tilde + 1);
    const hi = hiText === '' ? Infinity : Number(hiText);
    return Number.isFinite(lo) && hi > lo ? { fast, lo, hi } : null;
  }
  // 3.0.1 及以前：千 token 为单位的旧门槛。
  const lo = Number(body) * 1000;
  if (!LEGACY_CLASSES.includes(lo)) return null;
  return { fast, lo, hi: LEGACY_CLASSES.find((value) => value > lo) ?? Infinity };
}

function cleanParts(parts) {
  if (!Array.isArray(parts)) return null;
  const clean = [0, 1, 2, 3, 4, 5].map((index) => num(parts[index]));
  return clean.some((value) => value > 0) ? clean : null;
}

// { 型号: { 分档: 分量 } }，丢掉坏键和空分量。
function cleanModels(raw) {
  const models = dict();
  if (!raw || typeof raw !== 'object') return models;
  for (const [model, tiers] of Object.entries(raw)) {
    if (!model || !tiers || typeof tiers !== 'object') continue;
    const cleanTiers = dict();
    for (const [key, parts] of Object.entries(tiers)) {
      if (!parseTierKey(key)) continue;
      const clean = cleanParts(parts);
      if (clean) cleanTiers[key] = clean;
    }
    if (Object.keys(cleanTiers).length) models[String(model).slice(0, 200)] = cleanTiers;
  }
  return models;
}

function partsTokens(parts) {
  return num(parts?.[0]) + num(parts?.[1]) + num(parts?.[2]) + num(parts?.[3]) + num(parts?.[4]);
}

function partsWeight(parts, coefficients) {
  let weight = 0;
  for (let index = 0; index < 5; index += 1) weight += num(parts[index]) * coefficients[index];
  return weight;
}

// 由来源贡献（和旧版汇总）重算这一天的合计。m、t、io 等都不落盘，读进来时重算。
function recomputeDay(record, provider) {
  const sum = dict();
  // 3.0.1 的旧汇总没算 Cowork：拿来比「新来源盖没盖过旧汇总」的只能是 Cowork 以外的来源（3.0.3 修）。
  const comparable = dict();
  const sessions = new Set();
  for (const source of Object.values(record.src || {})) {
    if (source.i) sessions.add(source.i);
    for (const [model, tiers] of Object.entries(source.m || {})) {
      const target = sum[model] || (sum[model] = dict());
      const compare = source.c ? null : (comparable[model] || (comparable[model] = [0, 0, 0, 0, 0, 0]));
      for (const [key, parts] of Object.entries(tiers)) {
        const into = target[key] || (target[key] = [0, 0, 0, 0, 0, 0]);
        for (let index = 0; index < 6; index += 1) {
          into[index] += num(parts[index]);
          if (compare) compare[index] += num(parts[index]);
        }
      }
    }
  }
  let estimated = false;
  let legacySessions = 0;
  if (record.lb) {
    // 旧版汇总的分档键和新的不一样（"s0" 对 "s0~100000"），按型号比合计：
    // 新来源之和逐分量盖过旧汇总的型号用新的；盖不过的，差额按旧汇总里用量最多的那一档补上（合计等于两边取大）。
    let covered = true;
    const totalsOf = (tiers) => {
      const total = [0, 0, 0, 0, 0, 0];
      for (const parts of Object.values(tiers || {})) for (let index = 0; index < 6; index += 1) total[index] += num(parts[index]);
      return total;
    };
    for (const [model, legacyTiers] of Object.entries(record.lb.m || {})) {
      const target = sum[model] || (sum[model] = dict());
      const legacyTotal = totalsOf(legacyTiers);
      const current = comparable[model] || [0, 0, 0, 0, 0, 0];
      const deficit = legacyTotal.map((value, index) => Math.max(0, value - current[index]));
      if (!deficit.slice(0, 5).some((value) => value > 0)) continue;
      covered = false;
      let biggest = null;
      for (const [key, parts] of Object.entries(legacyTiers)) {
        if (!biggest || partsTokens(parts) > partsTokens(legacyTiers[biggest])) biggest = key;
      }
      const into = target[biggest] || (target[biggest] = [0, 0, 0, 0, 0, 0]);
      for (let index = 0; index < 6; index += 1) into[index] += deficit[index];
    }
    if (covered && sessions.size >= num(record.lb.s)) delete record.lb;
    else {
      // 只有旧版汇总、没有新来源的天照旧版的数，不算估算；有新来源但盖不过旧汇总时，
      // 拆不出两边重叠了多少，按大的算并标「估算」（可能偏少）。
      estimated = !covered && Object.keys(record.src || {}).length > 0;
      legacySessions = num(record.lb.s);
    }
  }
  const coefficients = WEIGHT_COEFFICIENTS[provider] || WEIGHT_COEFFICIENTS.codex;
  let t = 0;
  let io = 0;
  let input = 0;
  let cached = 0;
  let weighted = 0;
  for (const tiers of Object.values(sum)) {
    for (const parts of Object.values(tiers)) {
      const [base, write5m, write1h, read, output] = parts;
      t += base + write5m + write1h + read + output;
      io += base + write5m + write1h + output;
      input += base + write5m + write1h + read;
      cached += read;
      weighted += partsWeight(parts, coefficients);
    }
  }
  record.m = sum;
  record.t = t;
  record.io = io;
  record.in = input;
  record.ci = cached;
  record.w = Math.round(weighted);
  record.s = Math.max(sessions.size, legacySessions);
  record.estimated = estimated;
  return record;
}

function emptyDay() {
  return { src: dict() };
}

function emptyProviderStore() {
  return { backfilled: false, coverageStart: null, days: dict(), scanned: dict() };
}

function noteCoverage(providerStore, day) {
  if (!providerStore.coverageStart || day < providerStore.coverageStart) {
    providerStore.coverageStart = day;
    return true;
  }
  return false;
}

// 两份分档里有区间重叠、边界却不一样的键：说明分档门槛变过。
function tierSchemeChanged(stored, incoming) {
  const storedRanges = Object.keys(stored).map(parseTierKey).filter(Boolean);
  if (!storedRanges.length) return false;
  for (const key of Object.keys(incoming)) {
    if (stored[key]) continue;
    const range = parseTierKey(key);
    if (!range) continue;
    if (storedRanges.some((other) => other.fast === range.fast && other.lo < range.hi && range.lo < other.hi
      && (other.lo !== range.lo || other.hi !== range.hi))) return true;
  }
  return false;
}

// 存着的分档键自己就互相重叠（3.0.2 时价格表多了一道门槛，同一条记录新旧两套键各记了一份、合计翻倍）。
function tierKeysOverlap(tiers) {
  const ranges = Object.keys(tiers).map(parseTierKey).filter(Boolean);
  for (let i = 0; i < ranges.length; i += 1) {
    for (let j = i + 1; j < ranges.length; j += 1) {
      const a = ranges[i];
      const b = ranges[j];
      if (a.fast === b.fast && a.lo < b.hi && b.lo < a.hi && (a.lo !== b.lo || a.hi !== b.hi)) return true;
    }
  }
  return false;
}

function tierTotal(tiers) {
  let total = 0;
  for (const parts of Object.values(tiers || {})) total += partsTokens(parts);
  return total;
}

// 把一批条目按（天 × 来源）汇总后并进存储。
// entry.source：来源（日志文件或会话），没有时用 sessionId；entry.sessionId 决定会话数。
// 同一来源同一天逐分量取大，所以同一批再并一次不算变化；只覆盖到这一天一部分的批次（统计窗口起点那天）也不会把已存的压小。
function ingestEntries(providerStore, entries, { provider = null, fromTs = -Infinity, toTs = Infinity } = {}) {
  const batch = new Map();
  const aliases = new Map();
  for (const entry of entries || []) {
    const ts = Number(entry?.ts);
    if (!Number.isFinite(ts) || ts < fromTs || ts >= toTs) continue;
    const parts = [entry.baseInputTokens, entry.cacheWrite5mTokens, entry.cacheWrite1hTokens, entry.cachedInputTokens, entry.outputTokens].map(num);
    if (!parts.some((value) => value > 0)) continue;
    const day = localIsoDate(ts);
    const sourceName = entry.source || entry.sessionId || entry.sourceFile || '?';
    const sourceKey = sourceKeyOf(sourceName);
    if (entry.harness === 'opencode' && sourceName === 'opencode:' + entry.sessionId) {
      if (!aliases.has(day)) aliases.set(day, new Set());
      const keys = aliases.get(day);
      keys.add(sourceKeyOf('opencode:db:' + entry.sessionId));
      if (entry.legacySource) keys.add(sourceKeyOf(entry.legacySource));
    }
    let dayBatch = batch.get(day);
    if (!dayBatch) {
      dayBatch = new Map();
      batch.set(day, dayBatch);
    }
    let source = dayBatch.get(sourceKey);
    if (!source) {
      source = { i: shortHash(entry.sessionId || sourceName), m: dict() };
      // Claude 桌面端 Cowork 的会话（3.0.2 起才统计），见 recomputeDay。
      if (entry.cowork === true) {
        source.c = 1;
        if (entry.coworkAccount) source.account = entry.coworkAccount;
      }
      if (entry.chatWork === true) source.chatWork = true;
      dayBatch.set(sourceKey, source);
    }
    const model = String(entry.model || '?').slice(0, 200);
    const tiers = source.m[model] || (source.m[model] = dict());
    const key = tierKeyFor(entry);
    const into = tiers[key] || (tiers[key] = [0, 0, 0, 0, 0, 0]);
    for (let index = 0; index < 5; index += 1) into[index] += parts[index];
    into[5] += 1;
  }

  let changed = false;
  for (const [day, sources] of batch) {
    let record = providerStore.days[day];
    let dayChanged = false;
    if (!record) {
      record = emptyDay();
      providerStore.days[day] = record;
    }
    record.src ||= dict();
    for (const old of aliases.get(day) || []) {
      if (record.src[old] && !sources.has(old)) {
        delete record.src[old];
        dayChanged = true;
      }
    }
    for (const [sourceKey, incoming] of sources) {
      const stored = record.src[sourceKey];
      if (!stored) {
        record.src[sourceKey] = incoming;
        dayChanged = true;
        continue;
      }
      if (incoming.chatWork && !stored.chatWork) {
        stored.chatWork = true;
        dayChanged = true;
      }
      if (incoming.account && stored.account !== incoming.account) {
        stored.account = incoming.account;
        dayChanged = true;
      }
      if (incoming.c && !stored.c) {
        stored.c = 1;
        dayChanged = true;
      }
      for (const [model, tiers] of Object.entries(incoming.m)) {
        const target = stored.m[model] || (stored.m[model] = dict());
        // 价格表多了一个分档门槛（LiteLLM 更新、或者关掉自动更新回到内置表）时，同一批记录的分档键会变
        // （"s128000~200000" 变成 "s128000~150000" 加 "s150000~200000"）。这时不能逐键取大——新旧两套键会各算一遍、
        // 合计翻倍（3.0.3 修）。分档方式变了就整份比合计：新的一份不少于旧的就换成新的，否则留旧的。
        // 3.0.5：3.0.2 已经翻倍的记录，这次进来的键可能全都已经存着，tierSchemeChanged 看不出来。
        // 存着的键自己重叠时，按这次的分档方式修：和这次某个键区间重叠、又不是同一个键的旧键删掉，剩下的照常逐键取大。
        if (tierKeysOverlap(target)) {
          const ranges = Object.keys(tiers).map(parseTierKey).filter(Boolean);
          for (const key of Object.keys(target)) {
            if (tiers[key]) continue;
            const range = parseTierKey(key);
            if (range && ranges.some((other) => other.fast === range.fast && other.lo < range.hi && range.lo < other.hi)) {
              delete target[key];
              dayChanged = true;
            }
          }
        } else if (tierSchemeChanged(target, tiers)) {
          if (tierTotal(tiers) >= tierTotal(target)) {
            for (const key of Object.keys(target)) delete target[key];
            for (const [key, parts] of Object.entries(tiers)) target[key] = parts.slice();
            dayChanged = true;
          }
          continue;
        }
        for (const [key, parts] of Object.entries(tiers)) {
          const into = target[key];
          if (!into) {
            target[key] = parts;
            dayChanged = true;
            continue;
          }
          for (let index = 0; index < 6; index += 1) {
            if (parts[index] > into[index]) {
              into[index] = parts[index];
              dayChanged = true;
            }
          }
        }
      }
    }
    if (dayChanged) {
      recomputeDay(record, provider);
      changed = true;
    }
    if (noteCoverage(providerStore, day)) changed = true;
  }
  return changed;
}

// 测试和演示数据用：一批条目 → { 日期: 日记录 }。
function buildDayRecords(entries, options = {}) {
  const store = emptyProviderStore();
  ingestEntries(store, entries, options);
  return store.days;
}

function normalizeSource(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const models = cleanModels(raw.m);
  if (!Object.keys(models).length) return null;
  return { i: typeof raw.i === 'string' ? raw.i.slice(0, 64) : '', m: models, ...(raw.chatWork === true ? { chatWork: true } : {}), ...(raw.c === 1 ? { c: 1 } : {}),
    ...(/^[a-f0-9]{24}$/.test(raw.account) ? { account: raw.account } : {}) };
}

/**
 * 把一个来源从所有天里拿掉（3.0.3：Claude 历史重读、跨文件去重之前先清掉这个文件以前记下的）。
 * 只剩旧版汇总或什么都不剩的天照常处理。返回有没有变化。
 */
function removeSource(providerStore, sourceKey, provider) {
  let changed = false;
  for (const [day, record] of Object.entries(providerStore.days || {})) {
    if (!record?.src?.[sourceKey]) continue;
    delete record.src[sourceKey];
    changed = true;
    if (!Object.keys(record.src).length && !record.lb) delete providerStore.days[day];
    else recomputeDay(record, provider);
  }
  return changed;
}

// Filter only the display projection. Do not delete other accounts' sources
// when changing the active workspace or rebuilding an incomplete catalog.
function scopedCoworkHistory(store, account, provider) {
  const days = {};
  for (const [date, day] of Object.entries(store.days)) {
    const sources = Object.entries(day.src || {});
    const visible = sources.filter(([, row]) => !row.c || account && row.account === account);
    if (visible.length === sources.length) days[date] = day;
    else if (visible.length || day.lb) days[date] = recomputeDay({ ...day, src: Object.fromEntries(visible) }, provider);
  }
  return { ...store, days };
}

function normalizeStore(raw) {
  const store = { version: DAILY_STORE_VERSION, providers: {} };
  const version = Number(raw?.version);
  const current = version === DAILY_STORE_VERSION;
  for (const provider of PROVIDERS) {
    const source = raw?.providers?.[provider];
    const next = emptyProviderStore();
    if (source && typeof source === 'object') {
      for (const [day, record] of Object.entries(source.days || {})) {
        if (!DAY_KEY.test(day) || !record || typeof record !== 'object') continue;
        const day2 = emptyDay();
        if (current) {
          for (const [key, value] of Object.entries(record.src || {})) {
            const clean = normalizeSource(value);
            if (clean) day2.src[String(key).slice(0, 64)] = clean;
          }
          if (record.lb && typeof record.lb === 'object') {
            const models = cleanModels(record.lb.m);
            if (Object.keys(models).length) day2.lb = { s: num(record.lb.s), m: models };
          }
        } else if (Number.isFinite(Number(record.t))) {
          // 旧版的整天汇总：拆不出来源，留作基线。
          const models = cleanModels(record.m);
          if (Object.keys(models).length) day2.lb = { s: num(record.s), m: models };
        }
        if (!Object.keys(day2.src).length && !day2.lb) continue;
        next.days[day] = recomputeDay(day2, provider);
      }
      if (current && source.scanned && typeof source.scanned === 'object') {
        for (const [key, value] of Object.entries(source.scanned)) {
          if (value && typeof value === 'object' && typeof value.g === 'string') {
            next.scanned[String(key).slice(0, 64)] = { g: value.g.slice(0, 80), c: typeof value.c === 'string' ? value.c.slice(0, 10) : '' };
          }
        }
      }
      next.backfilled = current && source.backfilled === true;
      // Claude 历史按消息 id 跨文件去重过的版本（3.0.3 起为 1）；没有就在下一次补扫时整份重读一遍。
      if (current && Number.isInteger(source.dedupe) && source.dedupe > 0) next.dedupe = source.dedupe;
      // 重读没读全的轮数（3.0.5），见 history-backfill.js 的 settleDedupe。
      if (current && Number.isInteger(source.dedupeTries) && source.dedupeTries > 0) next.dedupeTries = Math.min(source.dedupeTries, 99);
      next.coverageStart = typeof source.coverageStart === 'string' && DAY_KEY.test(source.coverageStart) ? source.coverageStart : null;
      for (const day of Object.keys(next.days)) noteCoverage(next, day);
    }
    store.providers[provider] = next;
  }
  if (migrateHarnessHistory(store)) Object.defineProperty(store, 'migrated', { value: true });
  return store;
}

// 旧版归到启动工具下的国内模型，按原来源键迁移。日志已删除时也保留用量。
function migrateHarnessHistory(store) {
  const moved = { providers: {} };
  for (const id of ['claude', 'codex']) {
    const provider = store.providers[id];
    for (const [day, record] of Object.entries(provider.days)) {
      let changed = false;
      for (const [key, source] of [...Object.entries(record.src), [null, record.lb]]) {
        if (!source) continue;
        for (const [name, tiers] of Object.entries(source.m)) {
          const owner = resolveModelProvider(name);
          if (!HARNESS_IDS.includes(owner)) continue;
          const dest = moved.providers[owner] ||= emptyProviderStore();
          const target = dest.days[day] ||= emptyDay();
          const copy = key === null ? (target.lb ||= { s: source.s, m: dict() })
            : (target.src[key] ||= { ...source, m: dict() });
          const partsByTier = copy.m[normalizeModel(name)] ||= dict();
          for (const [tier, parts] of Object.entries(tiers)) {
            const totals = partsByTier[tier] ||= [0, 0, 0, 0, 0, 0];
            parts.forEach((n, i) => { totals[i] += n; });
          }
          delete source.m[name];
          changed = true;
        }
        if (!Object.keys(source.m).length) {
          if (key === null) delete record.lb;
          else delete record.src[key];
        }
      }
      if (changed && !recomputeDay(record, id).t) delete provider.days[day];
    }
  }
  if (!Object.keys(moved.providers).length) return false;
  mergeStores(store, moved);
  return true;
}

// 两份存储合并（改名迁移时新旧两个目录都有历史）：同一天同一来源逐分量取大，旧版基线也逐分量取大。
function mergeStores(target, incoming) {
  let changed = false;
  for (const provider of PROVIDERS) {
    const into = target.providers[provider] || (target.providers[provider] = emptyProviderStore());
    const from = incoming?.providers?.[provider];
    if (!from) continue;
    for (const [day, record] of Object.entries(from.days || {})) {
      let stored = into.days[day];
      if (!stored) {
        stored = emptyDay();
        into.days[day] = stored;
      }
      let dayChanged = false;
      for (const [key, source] of Object.entries(record.src || {})) {
        const existing = stored.src[key];
        if (!existing) {
          stored.src[key] = JSON.parse(JSON.stringify(source));
          dayChanged = true;
          continue;
        }
        if (source.chatWork && !existing.chatWork) {
          existing.chatWork = true;
          dayChanged = true;
        }
        if (source.account && !existing.account) {
          existing.account = source.account;
          changed = true;
        }
        if (source.c && !existing.c) {
          existing.c = 1;
          dayChanged = true;
        }
        for (const [model, tiers] of Object.entries(source.m || {})) {
          const targetTiers = existing.m[model] || (existing.m[model] = dict());
          if (tierKeysOverlap(targetTiers) || tierSchemeChanged(targetTiers, tiers)) {
            if (!tierKeysOverlap(tiers) && (tierKeysOverlap(targetTiers) || tierTotal(tiers) >= tierTotal(targetTiers))) {
              existing.m[model] = cleanModels({ [model]: tiers })[model];
              dayChanged = true;
            }
            continue;
          }
          for (const [tierKey, parts] of Object.entries(tiers)) {
            const current = targetTiers[tierKey] || (targetTiers[tierKey] = [0, 0, 0, 0, 0, 0]);
            for (let index = 0; index < 6; index += 1) {
              if (num(parts[index]) > current[index]) {
                current[index] = num(parts[index]);
                dayChanged = true;
              }
            }
          }
        }
      }
      if (record.lb) {
        stored.lb ||= { s: 0, m: dict() };
        if (num(record.lb.s) > num(stored.lb.s)) {
          stored.lb.s = num(record.lb.s);
          dayChanged = true;
        }
        for (const [model, tiers] of Object.entries(record.lb.m || {})) {
          const targetTiers = stored.lb.m[model] || (stored.lb.m[model] = dict());
          if (tierKeysOverlap(targetTiers) || tierSchemeChanged(targetTiers, tiers)) {
            if (!tierKeysOverlap(tiers) && (tierKeysOverlap(targetTiers) || tierTotal(tiers) >= tierTotal(targetTiers))) {
              stored.lb.m[model] = cleanModels({ [model]: tiers })[model];
              dayChanged = true;
            }
            continue;
          }
          for (const [tierKey, parts] of Object.entries(tiers)) {
            const current = targetTiers[tierKey] || (targetTiers[tierKey] = [0, 0, 0, 0, 0, 0]);
            for (let index = 0; index < 6; index += 1) {
              if (num(parts[index]) > current[index]) {
                current[index] = num(parts[index]);
                dayChanged = true;
              }
            }
          }
        }
      }
      if (dayChanged) {
        recomputeDay(stored, provider);
        changed = true;
      }
      if (noteCoverage(into, day)) changed = true;
    }
    for (const [key, value] of Object.entries(from.scanned || {})) {
      if (!into.scanned[key]) into.scanned[key] = { ...value };
    }
  }
  return changed;
}

function pruneStore(store, now = Date.now()) {
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - DAILY_STORE_MAX_DAYS);
  const cutoffDay = localIsoDate(cutoff.getTime());
  for (const provider of PROVIDERS) {
    const days = store.providers[provider]?.days || {};
    for (const day of Object.keys(days)) {
      if (day < cutoffDay) delete days[day];
    }
    if (store.providers[provider]) store.providers[provider].coverageStart = Object.keys(days).sort()[0] || null;
  }
  return store;
}

function serializeStore(store) {
  const providers = {};
  for (const provider of PROVIDERS) {
    const source = store.providers[provider] || emptyProviderStore();
    const days = {};
    for (const [day, record] of Object.entries(source.days || {})) {
      if (!record) continue;
      const out = { src: record.src || {} };
      if (record.lb) out.lb = record.lb;
      days[day] = out;
    }
    providers[provider] = {
      backfilled: source.backfilled === true,
      coverageStart: source.coverageStart || null,
      scanned: source.scanned || {},
      ...(source.dedupe ? { dedupe: source.dedupe } : {}),
      ...(source.dedupeTries ? { dedupeTries: source.dedupeTries } : {}),
      days
    };
  }
  return JSON.stringify({ version: DAILY_STORE_VERSION, savedAt: Date.now(), providers });
}

// 一个分档的费用：档内没有该型号的门槛就精确（low === high）；有就给上下限。没有价格返回 null。
function tierCost(model, key, parts) {
  const parsed = parseTierKey(key);
  if (!parsed) return null;
  const [base, write5m, write1h, read, output] = parts.map(num);
  const components = { base, write5m, write1h, read, output };
  const low = componentsCostUsd(model, components, { fast: parsed.fast, promptTokens: parsed.lo + 1 });
  if (low === null) return null;
  const inside = priceThresholds(model).filter((above) => above > parsed.lo && above < parsed.hi);
  if (!inside.length) return { low, high: low };
  const top = Number.isFinite(parsed.hi) ? parsed.hi : inside.at(-1) + 1;
  const high = componentsCostUsd(model, components, { fast: parsed.fast, promptTokens: top });
  return { low: Math.min(low, high), high: Math.max(low, high) };
}

// 日记录 → 界面用的单日汇总（字段和按日志现算的那 30 天一致，只是没有项目拆分）。费用按当前价格表算，不四舍五入。
// costEstimated：有分档因价格表新增门槛而算不准，costUsd 是下限、costUsdHigh 是上限。
// estimated：这一天来自旧版汇总且现有日志盖不过它，token 数可能偏少。
function summarizeDayRecord(day, record) {
  let costUsd = 0;
  let costUsdHigh = 0;
  let costEstimated = false;
  let unpricedTokens = 0;
  const unpricedModels = new Set();
  const models = [];
  // Preserve the original model for repricing and source deduplication. Only regroup the display rows.
  const work = new Map();
  for (const source of Object.values(record.src || {})) {
    if (!source.chatWork) continue;
    for (const [model, tiers] of Object.entries(source.m || {})) {
      const row = work.get(model) || { value: 0, low: 0, high: 0, priced: true };
      for (const [key, parts] of Object.entries(tiers)) {
        row.value += partsTokens(parts);
        const cost = tierCost(model, key, parts);
        if (cost) {
          row.low += cost.low;
          row.high += cost.high;
        } else row.priced = false;
      }
      work.set(model, row);
    }
  }
  for (const [model, tiers] of Object.entries(record.m || {})) {
    let tokens = 0;
    let low = 0;
    let high = 0;
    let priced = model !== '?';
    for (const [key, parts] of Object.entries(tiers || {})) {
      if (!Array.isArray(parts)) continue;
      tokens += partsTokens(parts);
      if (!priced) continue;
      const cost = tierCost(model, key, parts);
      if (cost === null) priced = false;
      else {
        low += cost.low;
        high += cost.high;
      }
    }
    const modelEstimated = priced && high - low > 1e-12;
    if (priced) {
      costUsd += low;
      costUsdHigh += high;
      if (modelEstimated) costEstimated = true;
    } else {
      unpricedTokens += tokens;
      unpricedModels.add(model);
    }
    const localWork = work.get(model);
    if (localWork) {
      tokens -= localWork.value;
      low = Math.max(0, low - localWork.low);
      high = Math.max(0, high - localWork.high);
    }
    if (model !== '?' && tokens > 0) {
      models.push({
        model,
        value: tokens,
        costUsd: priced ? low : null,
        ...(priced && high - low > 1e-12 ? { costUsdHigh: high, costEstimated: true } : {})
      });
    }
  }
  if (work.size) {
    const parts = [...work.values()];
    const priced = parts.every(r => r.priced);
    const low = parts.reduce((n, r) => n + r.low, 0);
    const high = parts.reduce((n, r) => n + r.high, 0);
    models.push({ model: 'glaudex:chat-work', value: parts.reduce((n, r) => n + r.value, 0),
      costUsd: priced ? low : null,
      ...(priced && high - low > 1e-12 ? { costUsdHigh: high, costEstimated: true } : {}) });
  }
  models.sort((a, b) => b.value - a.value);
  return {
    day,
    value: num(record.w),
    tokens: num(record.t),
    ioTokens: num(record.io),
    inputTokens: num(record.in),
    cachedInputTokens: num(record.ci),
    costUsd,
    ...(costEstimated ? { costUsdHigh, costEstimated: true } : {}),
    unpricedTokens,
    unpricedModels: [...unpricedModels],
    threads: num(record.s),
    models,
    projects: [],
    estimated: record.estimated === true,
    archived: true
  };
}

module.exports = {
  WEIGHT_COEFFICIENTS,
  DAILY_STORE_VERSION,
  DAILY_STORE_MAX_DAYS,
  buildDayRecords,
  scopedCoworkHistory,
  ingestEntries,
  mergeStores,
  normalizeStore,
  parseTierKey,
  pruneStore,
  removeSource,
  serializeStore,
  sourceKeyOf,
  summarizeDayRecord,
  localIsoDate
};
