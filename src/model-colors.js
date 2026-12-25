'use strict';

// 型号配色登记表（3.0.1，方案 C「家族色系」）：给每个型号发一个固定的配色号，存在 userData/model-colors.json。
// 规则（颜色本身在 src/mobile/token-week.js 的 shadeColor）：
//   - 每家（gpt / claude / google）登记过的型号里最强的那个用代表色（mains），不占号；
//     以后出现更强的型号，它接过代表色，原来那个改发一个号，此后一直用这个号。
//   - 其余型号按这一家（认不出的归 misc）发最小的空号，发了就不改、也不回收，
//     所以同一型号在三家面板、每次刷新、过了几个月都是同一个颜色，所有型号之间也不会撞色。
//   - 同一次登记的新型号，近 30 天用量多的先拿号（前几个号颜色最好分辨），再按最后一次用的日期、再按名字。
// 型号名先过 colorKey（去掉日期和 -high 等思考档后缀）。

const fs = require('fs');
const TOKEN_WEEK = require('./mobile/token-week');

const REGISTRY_VERSION = 1;
const RECENT_DAYS = 30;

function emptyRegistry() {
  return { version: REGISTRY_VERSION, mains: {}, models: {} };
}

function isIsoDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// 读回来的文件逐条校验：坏的条目丢掉（下次同步会重新发号），同一家里重复的号只留第一个。
function normalizeRegistry(raw) {
  const registry = emptyRegistry();
  if (!raw || typeof raw !== 'object' || raw.version !== REGISTRY_VERSION) return registry;
  const taken = new Set();
  const models = { ...(raw.models || {}) };
  // 3.0.8：云端估算不再分 Fable / Opus，合成一项。旧登记表里那两段的号让给合起来的这一项（取小的那个，
  // 本机就是用户说过「不要改」的那个紫色）；旧名字过不了下面 colorKey 的检查，随之丢掉。
  const COWORK_KEY = 'glaudex:cowork-estimate';
  if (!models[COWORK_KEY]) {
    const legacy = Object.entries(models)
      .filter(([key, entry]) => key.startsWith(`${COWORK_KEY}:`) && entry && typeof entry === 'object' && Number.isInteger(entry.shade) && entry.shade >= 0)
      .sort((left, right) => left[1].shade - right[1].shade)[0];
    if (legacy) models[COWORK_KEY] = legacy[1];
  }
  for (const [key, entry] of Object.entries(models)) {
    // 4.0.4：Chat 不再按样本折 token，让出它占的号。
    if (key === 'glaudex:chat-estimate') continue;
    if (!key || key !== TOKEN_WEEK.colorKey(key) || !entry || typeof entry !== 'object') continue;
    const family = TOKEN_WEEK.shadeFamily(key);
    if (entry.family !== family) continue;
    const shade = entry.shade === null ? null : Number(entry.shade);
    if (shade !== null && !(Number.isInteger(shade) && shade >= 0)) continue;
    if (shade !== null) {
      if (taken.has(`${family}-${shade}`)) continue;
      taken.add(`${family}-${shade}`);
    }
    registry.models[key] = { family, shade, first: isIsoDay(entry.first) ? entry.first : null };
  }
  for (const [family, key] of Object.entries(raw.mains || {})) {
    if (family === 'misc' || registry.models[key]?.family !== family) continue;
    registry.mains[family] = key;
  }
  // 既不是代表色、又没有号的条目（文件被改坏了）补号。
  for (const [key, entry] of Object.entries(registry.models)) {
    if (entry.shade === null && registry.mains[entry.family] !== key) {
      entry.shade = nextShade(registry, entry.family);
    }
  }
  return registry;
}

function nextShade(registry, family) {
  const used = new Set();
  for (const entry of Object.values(registry.models)) {
    if (entry.family === family && entry.shade !== null) used.add(entry.shade);
  }
  let shade = 0;
  while (used.has(shade)) shade += 1;
  return shade;
}

// 按天的用量记录（token-daily.json 的 days：{ 'YYYY-MM-DD': { m: { 型号: { 档: [五个分量] } } } }）
// 和活动数据里的天（{ day, models: [{ model, value }] }）整理成候选型号。
function candidatesFromDayRecords(days) {
  const out = [];
  for (const [day, record] of Object.entries(days || {})) {
    for (const [model, tiers] of Object.entries(record?.m || {})) {
      let tokens = 0;
      for (const parts of Object.values(tiers || {})) {
        if (Array.isArray(parts)) for (const part of parts.slice(0, 5)) tokens += Math.max(0, Number(part) || 0);
      }
      out.push({ model, day, tokens });
    }
  }
  return out;
}

function candidatesFromActivityDays(days) {
  const out = [];
  for (const day of days || []) {
    for (const model of day?.models || []) {
      out.push({ model: model?.model, day: day?.day, tokens: TOKEN_WEEK.modelTokens(model) });
    }
  }
  return out;
}

// 把这一批型号登记进去；登记表有变化时返回 true（调用方负责存盘）。
function syncRegistry(registry, candidates, { today = new Date() } = {}) {
  const todayDay = isoDay(today);
  const recentFrom = isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (RECENT_DAYS - 1)));
  const seen = new Map();
  for (const item of candidates || []) {
    const raw = String(item?.model || '');
    if (!raw || raw === '?') continue;
    const key = TOKEN_WEEK.colorKey(raw);
    if (!key) continue;
    const info = seen.get(key) || { key, recent: 0, lastDay: '' };
    const day = isIsoDay(item?.day) ? item.day : '';
    const tokens = Math.max(0, Number(item?.tokens) || 0);
    if (day && day >= recentFrom) info.recent += tokens;
    if (day > info.lastDay) info.lastDay = day;
    seen.set(key, info);
  }
  const order = (left, right) => right.recent - left.recent
    || right.lastDay.localeCompare(left.lastDay)
    || left.key.localeCompare(right.key);
  const fresh = [...seen.values()].filter((info) => !registry.models[info.key]).sort(order);
  if (!fresh.length) return false;

  // 先定代表色：新型号严格更强才接过来；这一家还没有代表色时在登记过的和新来的里挑最强（一样强按上面的顺序）。
  const demoted = [];
  const newMains = new Map();
  const families = new Set(fresh.map((info) => TOKEN_WEEK.shadeFamily(info.key)));
  for (const family of families) {
    if (family === 'misc') continue;
    const current = registry.mains[family];
    let best = current ? { key: current, strength: TOKEN_WEEK.modelStrength(current) } : null;
    const pool = current
      ? fresh.filter((info) => TOKEN_WEEK.shadeFamily(info.key) === family)
      : [
          ...fresh.filter((info) => TOKEN_WEEK.shadeFamily(info.key) === family),
          ...Object.keys(registry.models)
            .filter((key) => registry.models[key].family === family)
            .map((key) => seen.get(key) || { key, recent: 0, lastDay: '' })
        ].sort(order);
    for (const info of pool) {
      const strength = TOKEN_WEEK.modelStrength(info.key);
      if (!best || strength > best.strength) best = { key: info.key, strength };
    }
    if (best && best.key !== current) {
      newMains.set(family, best.key);
      if (current) demoted.push(current);
    }
  }
  for (const [family, key] of newMains) {
    registry.mains[family] = key;
    if (registry.models[key]) registry.models[key].shade = null;
  }
  // 再发号：让出代表色的旧型号先拿（它以前一直在用），然后新型号按顺序。
  for (const key of demoted) {
    const entry = registry.models[key];
    if (entry) entry.shade = nextShade(registry, entry.family);
  }
  for (const info of fresh) {
    const family = TOKEN_WEEK.shadeFamily(info.key);
    const isMain = registry.mains[family] === info.key;
    registry.models[info.key] = { family, shade: null, first: todayDay };
    if (!isMain) registry.models[info.key].shade = nextShade(registry, family);
  }
  return true;
}

// 随活动数据下发给两端的样子：colorKey → { family, shade, main }。
function registryBook(registry) {
  const book = {};
  for (const [key, entry] of Object.entries(registry.models)) {
    const main = registry.mains[entry.family] === key;
    book[key] = { family: entry.family, shade: main ? null : entry.shade, main };
  }
  return book;
}

function isoDay(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function serializeRegistry(registry) {
  const models = {};
  for (const key of Object.keys(registry.models).sort()) models[key] = registry.models[key];
  return `${JSON.stringify({ version: REGISTRY_VERSION, mains: registry.mains, models }, null, 2)}\n`;
}

// 主进程用：读一次文件，之后在内存里同步、有变化再写回。writeFile 由调用方传（main.js 的 writeFileAtomic）。
function createModelColorStore({ filePath, writeFile }) {
  let registry = null;
  let book = null;
  // 写盘排队：三家刚启动时会接连登记，前一次没写完、后一次先改了名的话，文件里会留下旧的那份。
  // 每次轮到写时再取当时的整张表，所以最后落盘的一定是最新的。
  let writing = Promise.resolve();
  function save() {
    writing = writing
      .then(() => writeFile(filePath, serializeRegistry(registry)))
      .catch(() => {});
    return writing;
  }
  function load() {
    if (registry) return registry;
    try {
      registry = normalizeRegistry(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    } catch {
      registry = emptyRegistry();
    }
    book = registryBook(registry);
    return registry;
  }
  return {
    // 登记这批型号，返回 { book, changed }；changed 时 book 是新对象。
    sync(candidates, options) {
      load();
      const changed = syncRegistry(registry, candidates, options);
      if (changed) {
        book = registryBook(registry);
        save();
      }
      return { book, changed };
    },
    // 测试用：等排队的写盘做完。
    flush() {
      return writing;
    },
    book() {
      load();
      return book;
    }
  };
}

module.exports = {
  REGISTRY_VERSION,
  emptyRegistry,
  normalizeRegistry,
  syncRegistry,
  registryBook,
  serializeRegistry,
  candidatesFromDayRecords,
  candidatesFromActivityDays,
  createModelColorStore
};
