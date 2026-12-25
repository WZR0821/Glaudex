// Google Antigravity 的额度和本机 token 记录（2.1.0）。
//
// 额度：Antigravity 运行时在本机起一个语言服务，把端口和访问令牌写在
// ~/.gemini/antigravity/daemon/hub_<端口>.json（只有本人可读）。用它调两个只读接口：
//   RetrieveUserQuotaSummary：分组额度。每组（Gemini、Claude/GPT）各有一周和 5 小时两个窗口，
//     给的是剩余比例 remainingFraction 和重置时间 resetTime；
//   GetUserStatus：套餐（userTier）。返回里还有姓名和邮箱，这里只取套餐名，别的不进状态。
// 只连 127.0.0.1；令牌只放在请求头里，不写日志、不进状态、不给手机。
// Antigravity 没开时语言服务不在，改问 Google 的后台接口；它 2026-12 起只回占位数据（见 settleQuota），
// 所以最后一次真实读数按分组存盘，关掉 Antigravity 或 Glaudex 都接着用，标「数据截至」（4.1.0）。
//
// token：每个会话一个 SQLite（~/.gemini/antigravity/conversations/<会话>.db）。gen_metadata 表每行是一次模型生成
// （CortexStepGeneratorMetadata），里面 ChatModelMetadata.usage 是 ModelUsageStats：
// 未缓存输入、缓存写、缓存读、输出（含思考）。时间取这次生成对应步骤（steps 表）的 created_at。
// 字段号是从 Antigravity 2.35.2 语言服务自带的协议描述里读出来的，见文件末尾的 FIELD。
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { fileURLToPath } = require('url');
const { createHash } = require('crypto');
const { writeFileAtomic } = require('./core/storage');

const execFileAsync = promisify(execFile);

const LS_SERVICE_PATH = '/exa.language_server_pb.LanguageServerService/';
const LS_TIMEOUT_MS = 8_000;
const LS_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const REQUEST_METADATA = Object.freeze({ metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' } });

// 后台回退（Antigravity 未运行或关闭窗口退出时）：读取 Antigravity 写入钥匙串的 OAuth 凭据，
// 仅在内存里刷新短期 access_token（不写盘、不改写 Antigravity 钥匙串、不进状态），直连只读额度接口。
const ANTIGRAVITY_KEYCHAIN_SERVICE = 'gemini';
const ANTIGRAVITY_KEYCHAIN_ACCOUNT = 'antigravity';
const GOOGLE_OAUTH_HOST = 'oauth2.googleapis.com';
const GOOGLE_OAUTH_TOKEN_PATH = '/token';
const CLOUD_CODE_HOST = 'daily-cloudcode-pa.googleapis.com';
const CLOUD_CODE_QUOTA_PATH = '/v1internal:retrieveUserQuotaSummary';
const CLOUD_CODE_ASSIST_PATH = '/v1internal:loadCodeAssist';
const CLOUD_CODE_USER_AGENT = 'antigravity/2.35.2';
const CLOUD_ACCESS_MARGIN_MS = 60_000;
const CLOUD_ASSIST_BODY = Object.freeze({
  metadata: { ideType: 'ANTIGRAVITY', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI' }
});

// 刷新令牌要用 Antigravity 自己的 OAuth 客户端（Google「已安装应用」类客户端）。客户端 ID 和密钥不写进源码，
// 用到时从本机装的 Antigravity 语言服务程序里找出来，只放内存：语言服务里带了几组，逐对试一次，
// 试通的那对记住，Antigravity 升级换了程序就重新找。
const ANTIGRAVITY_APP_PATHS = Object.freeze([
  '/Applications/Antigravity.app',
  path.join(os.homedir(), 'Applications', 'Antigravity.app')
]);
const LANGUAGE_SERVER_IN_APP = path.join('Contents', 'Resources', 'bin', 'language_server');
const OAUTH_CLIENT_ID_PATTERN = /\d{6,}-[a-z0-9]{32}\.apps\.googleusercontent\.com/g;
const OAUTH_CLIENT_SECRET_PATTERN = /GOCSPX-[A-Za-z0-9_-]{28}/g;
const OAUTH_SCAN_CHUNK_BYTES = 8 * 1024 * 1024;
const OAUTH_SCAN_OVERLAP_BYTES = 256;
const OAUTH_SCAN_MAX_EACH = 6;
// 所有组合都被拒（令牌被撤销、退出登录）后，同一个刷新令牌这段时间内不再重试，免得每 2 分钟连发一串请求。
const OAUTH_FAILURE_BACKOFF_MS = 10 * 60_000;

let cloudTokenCache = null;
let oauthClientCache = { key: null, pairs: [] };
let oauthWorkingPair = null;
let oauthFailure = null;

// 主分组：大数字和曲线跟着它走。Antigravity 里 Gemini 是默认模型，其余（Claude、GPT-OSS）是另一组。
const MAIN_GROUP_KEY = 'gemini';

function antigravityRoot(home = os.homedir()) {
  return path.join(home, '.gemini', 'antigravity');
}

function codedError(code, message = code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// ---- 找语言服务 ----

function isProcessAlive(pid) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
}

function normalizeHub(info) {
  if (!info || typeof info !== 'object') return null;
  const httpPort = validPort(info.httpPort);
  const httpsPort = validPort(info.httpsPort);
  const csrfToken = typeof info.csrfToken === 'string' ? info.csrfToken.trim() : '';
  if ((!httpPort && !httpsPort) || !csrfToken) return null;
  return {
    pid: Number(info.pid) || null,
    httpPort,
    httpsPort,
    csrfToken,
    version: typeof info.lsVersion === 'string' ? info.lsVersion.slice(0, 40) : null
  };
}

// 退出不干净时会留下旧的 hub 文件：只认进程还活着的，按写入时间从新到旧排序，依次尝试。
async function findLanguageServers({ root = antigravityRoot(), isAlive = isProcessAlive } = {}) {
  const dir = path.join(root, 'daemon');
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const candidates = [];
  for (const name of names) {
    if (!/^hub_\d+\.json$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const [raw, stat] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)]);
      const hub = normalizeHub(JSON.parse(raw));
      if (hub && (!hub.pid || isAlive(hub.pid))) candidates.push({ ...hub, mtimeMs: stat.mtimeMs });
    } catch {
      // 正在被改写或格式不对：跳过这一个。
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates;
}

async function findLanguageServer(options = {}) {
  const hubs = await findLanguageServers(options);
  return hubs[0] || null;
}

function postOnce(transport, port, hub, method, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const request = transport.request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: `${LS_SERVICE_PATH}${method}`,
      // https 那个端口是自签证书；只连本机回环地址，不校验证书。
      rejectUnauthorized: false,
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'X-Codeium-Csrf-Token': hub.csrfToken,
        'Content-Length': Buffer.byteLength(payload)
      }
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > LS_MAX_RESPONSE_BYTES) {
          request.destroy(codedError('antigravity-bad-data'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (response.statusCode !== 200) {
          const error = new Error(`HTTP ${response.statusCode}`);
          error.status = response.statusCode;
          reject(error);
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(codedError('antigravity-bad-data'));
        }
      });
      response.on('error', reject);
    });
    request.on('timeout', () => {
      const error = new Error('timeout');
      error.name = 'AbortError';
      request.destroy(error);
    });
    request.on('error', reject);
    request.end(payload);
  });
}

// 先走明文端口（127.0.0.1 上没有证书问题），连不上再试 https 端口。HTTP 错误码不换端口重试。
async function callLanguageServer(hub, method, body = REQUEST_METADATA, { timeoutMs = LS_TIMEOUT_MS } = {}) {
  const payload = JSON.stringify(body || {});
  const routes = [];
  if (hub.httpPort) routes.push([http, hub.httpPort]);
  if (hub.httpsPort) routes.push([https, hub.httpsPort]);
  let lastError = null;
  for (const [transport, port] of routes) {
    try {
      return await postOnce(transport, port, hub, method, payload, timeoutMs);
    } catch (error) {
      lastError = error;
      if (error?.status || error?.code === 'antigravity-bad-data') throw error;
    }
  }
  if (lastError?.code === 'ECONNREFUSED') throw codedError('antigravity-not-running');
  throw lastError || codedError('antigravity-not-running');
}

// ---- 额度 ----

function groupKeyOf(group) {
  const ids = (Array.isArray(group?.buckets) ? group.buckets : []).map((bucket) => String(bucket?.bucketId || ''));
  const prefix = ids.map((id) => id.split('-')[0]).find(Boolean) || '';
  const text = `${group?.displayName || ''} ${group?.description || ''}`;
  if (prefix.toLowerCase() === 'gemini' || (!prefix && /gemini/i.test(text))) return 'gemini';
  if (prefix) return prefix.toLowerCase();
  if (/claude|gpt/i.test(text)) return '3p';
  return String(group?.displayName || 'group').toLowerCase().replace(/\s+/g, '-').slice(0, 24);
}

function groupLabelOf(group, key) {
  if (key === 'gemini') return 'Gemini';
  const name = String(group?.displayName || '').trim();
  if (key === '3p' || /claude|gpt/i.test(name)) {
    const hasClaude = /claude/i.test(`${name} ${group?.description || ''}`);
    const hasGpt = /gpt/i.test(`${name} ${group?.description || ''}`);
    if (hasClaude && hasGpt) return 'Claude/GPT';
    if (hasClaude) return 'Claude';
    if (hasGpt) return 'GPT';
  }
  return name.replace(/\s+models?$/i, '').slice(0, 20) || 'Other';
}

function bucketKind(bucket) {
  const window = String(bucket?.window || '').toLowerCase();
  const id = String(bucket?.bucketId || '').toLowerCase();
  const name = String(bucket?.displayName || '').toLowerCase();
  if (window === '5h' || /-5h$/.test(id) || /five hour/.test(name)) return 'five';
  if (window === 'weekly' || window === 'week' || /-weekly$/.test(id) || /week/.test(name)) return 'week';
  return window || id || 'other';
}

// proto3 的 JSON 会省掉 0：用尽的窗口可能根本没有 remainingFraction。用过的窗口一定有重置时间，
// 所以「有重置时间、没剩余比例」按 0 算；两样都没有的不认。
// 剩余 100% 又没有重置时间：窗口还没开始（这一组还没用过），按 Claude 的 inactive 显示。
function bucketWindow(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  const resetAt = Date.parse(bucket.resetTime);
  const hasReset = Number.isFinite(resetAt);
  let fraction = Number(bucket.remainingFraction);
  if (bucket.remainingFraction === undefined || bucket.remainingFraction === null || !Number.isFinite(fraction)) {
    if (!hasReset) return null;
    fraction = 0;
  }
  fraction = clamp(fraction, 0, 1);
  const usedPercent = clamp(Math.round((1 - fraction) * 100), 0, 100);
  const windowValue = {
    usedPercent,
    remainingPercent: 100 - usedPercent,
    resetAt: hasReset ? resetAt : null
  };
  if (!hasReset && fraction >= 1) windowValue.inactive = true;
  return windowValue;
}

const TIER_LABELS = new Map([
  ['g1-pro-tier', 'Google AI Pro'], ['g1-ultra-tier', 'Google AI Ultra'], ['free-tier', 'Starter']
]);

function planLabelOf(status) {
  // 付费账号也可能同时返回 currentTier = Antigravity (free-tier)。
  // 只看套餐字段。userStatus.name 是用户姓名，allowedTiers 是可升级项。
  const roots = [status, status?.response, status?.userStatus, status?.response?.userStatus];
  for (const key of ['paidTier', 'userTier', 'currentTier']) {
    for (const root of roots) {
      const tier = root?.[key];
      if (!tier) continue;
      for (const raw of typeof tier === 'string' ? [tier] : [tier.name, tier.displayName]) {
        if (typeof raw !== 'string') continue;
        const name = raw.trim().replace(/^(?:google\s+)?antigravity(?:\s+|$)/i, '')
          .replace(/\s+quota$/i, '').trim();
        if (name && !/^(quota|unknown|default)$/i.test(name)) return TIER_LABELS.get(name) || name.slice(0, 40);
      }
      if (TIER_LABELS.has(tier.id)) return TIER_LABELS.get(tier.id);
    }
  }
  return null;
}

// 重置卡（3.0.1）：重置页最上面和 GPT、Claude 一样放「重置卡」一块。Google 说有这个接口，但现在还没开放：
// Antigravity 1.x 的额度接口（RetrieveUserQuotaSummary 的 bucket 只有剩余比例、剩余量、重置时间）和套餐信息里
// 都没有重置卡，所以固定返回「暂未开放」。等 Google 开放后在这里接上真实数据（字段照 Codex 的 resetCredits 归一）。
// 3.0.0 在这个位置显示过 Google One 的 AI 点数，那不是重置卡，3.0.1 去掉了。
function resetCreditsOf() {
  return { availableCount: 0, credits: [], unavailableReason: 'not_released' };
}

// 映射到 GPT / Claude 的两张卡：
//   「一周」卡：默认显示 Gemini 的一周；另一组的一周放进 extraWindows（fold: 'week'），
//     卡片右上角的切换按钮在两组之间切（2.2.0 起，和 Claude 的 Fable 同一套）。
//   「5 小时」卡：Gemini 有 5 小时窗口就用它，另一组的 5 小时同样可切过去（fold: 'five'）；Gemini 没有（免费档就没有）时
//     直接显示另一组的 5 小时，卡片右上角注明是哪一组。
// group 字段是分组名（界面上 Gemini 写 Antigravity、Claude/GPT 写 GPT/Claude）；extraWindows 里的 fold 指明属于哪张卡，label 是显示名，
// name 是历史采样和提醒用的唯一键（一周就是组名，5 小时加「 · 5h」）。
function normalizeAntigravityUsage(summary, status = null) {
  const groups = quotaGroupsOf(summary);
  return groups.length ? usageFromGroups(groups, planLabelOf(status) || planLabelOf(summary)) : null;
}

function quotaGroupsOf(summary) {
  const rawGroups = Array.isArray(summary?.response?.groups)
    ? summary.response.groups
    : Array.isArray(summary?.groups) ? summary.groups : [];
  const groups = [];
  for (const group of rawGroups) {
    if (!group || typeof group !== 'object') continue;
    const key = groupKeyOf(group);
    const label = groupLabelOf(group, key);
    const windows = { five: null, week: null, others: [] };
    for (const bucket of Array.isArray(group.buckets) ? group.buckets : []) {
      const windowValue = bucketWindow(bucket);
      if (!windowValue) continue;
      const kind = bucketKind(bucket);
      if ((kind === 'five' || kind === 'week') && !windows[kind]) windows[kind] = windowValue;
      else windows.others.push({ ...windowValue, kind });
    }
    if (windows.five || windows.week || windows.others.length) groups.push({ key, label, ...windows });
  }
  return groups;
}

function usageFromGroups(groups, planType = null) {
  const main = groups.find((group) => group.key === MAIN_GROUP_KEY) || groups[0];
  const others = groups.filter((group) => group !== main);
  const fiveGroup = main.five ? main : others.find((group) => group.five) || null;
  const weekGroup = main.week ? main : others.find((group) => group.week) || null;
  const primaryWindow = fiveGroup ? { ...fiveGroup.five, group: fiveGroup.label } : null;
  const secondaryWindow = weekGroup ? { ...weekGroup.week, group: weekGroup.label } : null;

  const extraWindows = [];
  for (const group of groups) {
    // shortLabel：手机窄屏上大数字右侧放不下「Claude/GPT」时用的短名。
    const shortLabel = group.label === 'Claude/GPT' ? 'Claude' : group.label;
    if (group.week && group !== weekGroup) {
      extraWindows.push({ ...group.week, name: group.label, label: group.label, shortLabel, fold: 'week', group: group.label });
    }
    if (group.five && group !== fiveGroup) {
      extraWindows.push({ ...group.five, name: `${group.label} · 5h`, label: group.label, shortLabel, fold: 'five', group: group.label });
    }
    for (const other of group.others) {
      const { kind, ...windowValue } = other;
      extraWindows.push({ ...windowValue, name: `${group.label} · ${String(kind).slice(0, 12)}`, label: group.label, group: group.label });
    }
  }
  // 只有一组时卡片标题不必注明分组。
  if (groups.length === 1) {
    if (primaryWindow) delete primaryWindow.group;
    if (secondaryWindow) delete secondaryWindow.group;
  }
  return {
    planType,
    resetCredits: resetCreditsOf(),
    limitReached: [primaryWindow, secondaryWindow, ...extraWindows].some((item) => item && item.usedPercent >= 100),
    primaryWindow,
    secondaryWindow,
    extraWindows
  };
}

// ---- 保留最后一次真实读数（4.1.0） ----

// 一组额度里有没有真的在计时或已经用掉的窗口。占位数据全是「剩余 100%、没有重置时间」。
const groupWindows = (group) => [group?.five, group?.week, ...(group?.others || [])].filter(Boolean);
const isLive = (windowValue, now) => windowValue.usedPercent > 0 && (!windowValue.resetAt || windowValue.resetAt > now);
const hasReading = (group) => groupWindows(group).some((item) => item.usedPercent > 0 || item.resetAt);

// Antigravity 关着就不会再用掉额度：没到重置时间照旧，过了重置时间就是满的、还没开始计时。
function rollWindow(windowValue, now) {
  if (!windowValue?.resetAt || windowValue.resetAt > now) return windowValue || null;
  return { ...(windowValue.kind ? { kind: windowValue.kind } : {}), usedPercent: 0, remainingPercent: 100, resetAt: null, inactive: true };
}

function rollGroup(group, now) {
  return { ...group, five: rollWindow(group.five, now), week: rollWindow(group.week, now),
    others: (group.others || []).map((item) => rollWindow(item, now)) };
}

const LOCAL_PLACEHOLDER_LIMIT_MS = 15 * 60_000;

// 把这次读到的和上次存下的合成要显示的一份。reading 是 { source, groups, planType, account }，没读到就是 null。
// 后台接口 2026-12 实测只回「Claude/GPT 剩余 100%、没有重置时间」，连 Gemini 那组都没有：
// 照单全收就是用户看到的「一关 Antigravity 就变 100%」。规则：
//   本机语言服务给的是准的；刚启动、还没登录好时也可能给占位数据，同一账号最多等 15 分钟就认它。
//   后台给的按组看：有用量或重置时间的组才采用，其余沿用存下的。
function settleQuota(reading, last, now = Date.now()) {
  const known = last?.version === 1 && Array.isArray(last.groups) && last.groups.length > 0;
  const { blankSince = null, ...stored } = known ? last : {};
  const fresh = () => ({
    store: { version: 1, account: reading.account || null, planType: reading.planType || null, groups: reading.groups.map((group) => ({ ...group, at: now })) },
    at: now,
    held: false
  });
  if (!reading) return known ? hold(stored, now) : null;
  if (reading.source === 'local') {
    const samePerson = !reading.account || !stored.account || reading.account === stored.account;
    const running = known && stored.groups.some((group) => groupWindows(group).some((item) => isLive(item, now)));
    const since = blankSince || now;
    if (running && samePerson && !reading.groups.some(hasReading) && now - since < LOCAL_PLACEHOLDER_LIMIT_MS) {
      return hold({ ...stored, blankSince: since }, now);
    }
    return fresh();
  }
  const real = new Map(reading.groups.filter(hasReading).map((group) => [group.key, { ...group, at: now }]));
  if (!known) {
    // 没存过，后台又只有占位数据（连主分组都没有）：不知道就说不知道，不能写成 100%。
    return real.size || reading.groups.some((group) => group.key === MAIN_GROUP_KEY) ? fresh() : null;
  }
  const groups = stored.groups.map((group) => real.get(group.key) || group);
  for (const group of reading.groups) if (!groups.some((item) => item.key === group.key)) groups.push({ ...group, at: now });
  return hold({ ...stored, groups, planType: reading.planType || stored.planType }, now);
}

// 时间以主分组为准：它是这次刚读到的就不算沿用。
function hold(store, now) {
  const main = store.groups.find((group) => group.key === MAIN_GROUP_KEY) || store.groups[0];
  return { store, at: Number(main.at) || null, held: Number(main.at) !== now };
}

// 从 4.0 升上来还没有存档：用额度曲线里最后一个真实采样顶上。
function quotaFromSample(samples) {
  const sample = (samples || []).findLast((item) => item?.weekReset || item?.fiveReset);
  if (!sample) return null;
  const windowOf = (used, resetAt) => (Number.isFinite(used)
    ? { usedPercent: used, remainingPercent: 100 - used, resetAt: resetAt || null, ...(!used && !resetAt ? { inactive: true } : {}) } : null);
  return { version: 1, account: null, planType: null, groups: [{ key: MAIN_GROUP_KEY, label: 'Gemini',
    five: windowOf(sample.five, sample.fiveReset), week: windowOf(sample.week, sample.weekReset), others: [], at: sample.t }] };
}

// 4.0 及以前把占位数据也记进了额度曲线（两个窗口都是 0、都没有重置时间），曲线一关 Antigravity 就掉到 0。
// 同一周里前面有真实读数、周额度还没到重置时间的，肯定是假的，去掉；到了重置时间以后的留着。
function dropPlaceholderSamples(samples) {
  let weekReset = 0;
  return (samples || []).filter((item) => {
    if (item?.weekReset) weekReset = item.weekReset;
    return !(!item?.weekReset && !item?.fiveReset && !item?.five && !item?.week && !item?.ex && weekReset > item?.t);
  });
}

// 应用用的读取入口：每次读完和存盘的那份合一下，再存回去。file 为空时只留在内存里。
function createAntigravityUsageReader({ file = null, read = readAntigravityQuota, now = Date.now, seed = () => null } = {}) {
  let last;
  const load = async () => {
    if (last !== undefined) return;
    try { last = file ? JSON.parse(await fs.readFile(file, 'utf8')) : null; } catch { last = null; }
    last ||= seed();
  };
  return async () => {
    await load();
    let reading = null;
    let failure = null;
    try { reading = await read(); } catch (error) { failure = error; }
    // Antigravity 开着却读不到，是真的出错了：照旧报错（界面上次的数还在）。
    if (failure?.running) throw failure;
    const at = now();
    const settled = settleQuota(reading, last, at);
    if (!settled) throw failure || codedError('antigravity-not-running');
    if (file && JSON.stringify(settled.store) !== JSON.stringify(last || null)) {
      await writeFileAtomic(file, JSON.stringify(settled.store)).catch(() => {});
    }
    last = settled.store;
    const usage = usageFromGroups(settled.held ? last.groups.map((group) => rollGroup(group, at)) : last.groups, last.planType);
    return settled.held ? { ...usage, heldAt: settled.at } : usage;
  };
}

// ---- 后台 OAuth 回退（Antigravity 未运行或关闭窗口退出时） ----

function parseKeyringCredentials(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  let jsonText = text;
  if (text.startsWith('go-keyring-base64:')) {
    try {
      jsonText = Buffer.from(text.slice('go-keyring-base64:'.length), 'base64').toString('utf8');
    } catch {
      return null;
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const token = parsed?.token && typeof parsed.token === 'object' ? parsed.token : parsed;
  const accessToken = typeof token?.access_token === 'string' ? token.access_token.trim() : '';
  const refreshToken = typeof token?.refresh_token === 'string' ? token.refresh_token.trim() : '';
  if (!accessToken && !refreshToken) return null;
  const parsedExpiry = Date.parse(token?.expiry);
  return {
    accessToken,
    refreshToken,
    expiresAt: Number.isFinite(parsedExpiry) ? parsedExpiry : null
  };
}

async function readAntigravityCredentials() {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await execFileAsync(
      '/usr/bin/security',
      ['find-generic-password', '-s', ANTIGRAVITY_KEYCHAIN_SERVICE, '-a', ANTIGRAVITY_KEYCHAIN_ACCOUNT, '-w'],
      { timeout: 5_000, maxBuffer: 1024 * 1024 }
    );
    return parseKeyringCredentials(stdout);
  } catch {
    return null;
  }
}

function httpsPostJson(host, requestPath, headers, payload, timeoutMs = LS_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
    const request = https.request({
      host,
      path: requestPath,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        ...headers,
        'Content-Length': Buffer.byteLength(body)
      }
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > LS_MAX_RESPONSE_BYTES) {
          request.destroy(codedError('antigravity-bad-data'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          if (response.statusCode === 200) {
            reject(codedError('antigravity-bad-data'));
            return;
          }
        }
        if (response.statusCode !== 200) {
          const error = new Error(`HTTP ${response.statusCode}`);
          error.status = response.statusCode;
          error.oauthError = parsed?.error || null;
          reject(error);
          return;
        }
        resolve(parsed);
      });
      response.on('error', reject);
    });
    request.on('timeout', () => {
      const error = new Error('timeout');
      error.name = 'AbortError';
      request.destroy(error);
    });
    request.on('error', reject);
    request.end(body);
  });
}

// 在程序文件里找 OAuth 客户端 ID 和密钥：分块按 latin1 读（块之间留一段重叠，跨块的也找得到），
// 不把两百多 MB 的程序整个读进内存。
async function scanOAuthClients(file, { chunkBytes = OAUTH_SCAN_CHUNK_BYTES } = {}) {
  const ids = new Set();
  const secrets = new Set();
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(chunkBytes + OAUTH_SCAN_OVERLAP_BYTES);
    let carry = 0;
    let position = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, carry, chunkBytes, position);
      if (!bytesRead) break;
      position += bytesRead;
      const length = carry + bytesRead;
      const text = buffer.toString('latin1', 0, length);
      for (const match of text.matchAll(OAUTH_CLIENT_ID_PATTERN)) if (ids.size < OAUTH_SCAN_MAX_EACH) ids.add(match[0]);
      for (const match of text.matchAll(OAUTH_CLIENT_SECRET_PATTERN)) if (secrets.size < OAUTH_SCAN_MAX_EACH) secrets.add(match[0]);
      carry = Math.min(OAUTH_SCAN_OVERLAP_BYTES, length);
      buffer.copy(buffer, 0, length - carry, length);
    }
  } finally {
    await handle.close();
  }
  const pairs = [];
  for (const id of ids) for (const secret of secrets) pairs.push({ id, secret });
  return pairs;
}

async function discoverOAuthClients({ appPaths = ANTIGRAVITY_APP_PATHS } = {}) {
  for (const appPath of appPaths) {
    const file = path.join(appPath, LANGUAGE_SERVER_IN_APP);
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const key = `${file}:${stat.size}:${stat.mtimeMs}`;
    if (oauthClientCache.key !== key) {
      oauthClientCache = { key, pairs: await scanOAuthClients(file) };
    }
    return oauthClientCache.pairs;
  }
  return [];
}

function pairKey(pair) {
  return `${pair.id}\n${pair.secret}`;
}

function oauthAuthError() {
  const authError = new Error('Antigravity OAuth expired');
  authError.status = 401;
  return authError;
}

async function refreshAntigravityOAuth(refreshToken, {
  timeoutMs = LS_TIMEOUT_MS,
  findClients = discoverOAuthClients,
  post = httpsPostJson,
  now = Date.now()
} = {}) {
  if (oauthFailure && oauthFailure.refreshToken === refreshToken && now - oauthFailure.at < OAUTH_FAILURE_BACKOFF_MS) {
    throw oauthAuthError();
  }
  const pairs = await findClients();
  // 装的 Antigravity 里找不到客户端：等同于没装，按「没在运行」报。
  if (!pairs.length) throw codedError('antigravity-not-running');
  const known = oauthWorkingPair && pairs.find((pair) => pairKey(pair) === oauthWorkingPair);
  const ordered = known ? [known, ...pairs.filter(pair => pair !== known)] : pairs;
  for (const pair of ordered) {
    const form = new URLSearchParams({
      client_id: pair.id,
      client_secret: pair.secret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    }).toString();
    let raw;
    try {
      raw = await post(
        GOOGLE_OAUTH_HOST,
        GOOGLE_OAUTH_TOKEN_PATH,
        { 'Content-Type': 'application/x-www-form-urlencoded' },
        form,
        timeoutMs
      );
    } catch (error) {
      // 4xx：这对客户端不对（invalid_client / unauthorized_client）或令牌失效，换下一对；网络和 5xx 直接报，下次再试。
      if (Number(error?.status) >= 400 && Number(error?.status) < 500) continue;
      throw error;
    }
    const accessToken = typeof raw?.access_token === 'string' ? raw.access_token.trim() : '';
    if (!accessToken) throw codedError('antigravity-bad-data');
    oauthWorkingPair = pairKey(pair);
    oauthFailure = null;
    const expiresIn = Number(raw?.expires_in);
    return {
      accessToken,
      refreshToken: typeof raw?.refresh_token === 'string' && raw.refresh_token.trim() ? raw.refresh_token.trim() : refreshToken,
      expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : Date.now() + 3000_000
    };
  }
  oauthFailure = { refreshToken, at: now };
  throw oauthAuthError();
}

async function callCloudCodeApi(accessToken, endpointPath, body, { timeoutMs = LS_TIMEOUT_MS } = {}) {
  return httpsPostJson(
    CLOUD_CODE_HOST,
    endpointPath,
    {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': CLOUD_CODE_USER_AGENT
    },
    body || {},
    timeoutMs
  );
}

async function resolveCloudAccessToken(creds, { forceRefresh = false, refreshOAuth = refreshAntigravityOAuth, now = Date.now() } = {}) {
  const cachedMatches = cloudTokenCache
    && (!creds.refreshToken || cloudTokenCache.sourceRefreshToken === creds.refreshToken);
  const candidate = !forceRefresh && cachedMatches
    ? cloudTokenCache
    : !forceRefresh
      ? creds
      : null;

  if (candidate?.accessToken && candidate.expiresAt && candidate.expiresAt - now >= CLOUD_ACCESS_MARGIN_MS) {
    return { accessToken: candidate.accessToken, refreshed: false };
  }

  const activeRefreshToken = (cachedMatches && cloudTokenCache?.refreshToken) || creds.refreshToken;
  if (!activeRefreshToken) {
    if (!forceRefresh && creds.accessToken) return { accessToken: creds.accessToken, refreshed: false };
    const authError = new Error('Antigravity OAuth expired');
    authError.status = 401;
    throw authError;
  }
  const refreshed = await refreshOAuth(activeRefreshToken);
  cloudTokenCache = {
    sourceRefreshToken: creds.refreshToken || activeRefreshToken,
    refreshToken: refreshed.refreshToken || activeRefreshToken,
    accessToken: refreshed.accessToken,
    expiresAt: refreshed.expiresAt
  };
  return { accessToken: refreshed.accessToken, refreshed: true };
}

// 只缓存成功的套餐查询，限同一登录，防止偶发超时让标题闪烁。缓存不落盘。
let lastCloudPlan = null;
async function readCloudPlan(creds, accessToken, callCloud, now) {
  const account = creds.refreshToken || creds.accessToken;
  const status = await callCloud(accessToken, CLOUD_CODE_ASSIST_PATH, CLOUD_ASSIST_BODY, { timeoutMs: 6_000 }).catch(() => null);
  const label = planLabelOf(status);
  if (label) lastCloudPlan = { account, label, at: now };
  if (!status && account && lastCloudPlan?.account === account && now - lastCloudPlan.at < 30 * 60_000) {
    return lastCloudPlan.label;
  }
  return label;
}

async function readAntigravityQuotaFromCloud({
  readCredentials = readAntigravityCredentials,
  refreshOAuth = refreshAntigravityOAuth,
  callCloud = callCloudCodeApi,
  now = Date.now()
} = {}) {
  const creds = await readCredentials();
  if (!creds) return null;

  let { accessToken, refreshed } = await resolveCloudAccessToken(creds, { forceRefresh: false, refreshOAuth, now });
  let summary;
  try {
    summary = await callCloud(accessToken, CLOUD_CODE_QUOTA_PATH, {});
  } catch (error) {
    if ((error?.status === 401 || error?.status === 403) && !refreshed && creds.refreshToken) {
      ({ accessToken } = await resolveCloudAccessToken(creds, { forceRefresh: true, refreshOAuth, now }));
      summary = await callCloud(accessToken, CLOUD_CODE_QUOTA_PATH, {});
    } else {
      throw error;
    }
  }
  const groups = quotaGroupsOf(summary);
  if (!groups.length) throw codedError('antigravity-bad-data');
  return { source: 'cloud', groups, planType: await readCloudPlan(creds, accessToken, callCloud, now) || planLabelOf(summary), account: null };
}

function clearAntigravityCloudTokenCache() {
  oauthWorkingPair = oauthFailure = null;
  lastCloudPlan = null;
  cloudTokenCache = null;
}

// 账号只用来判断换没换人：邮箱取哈希，原文不进状态、不落盘。
function accountOf(status) {
  const user = status?.userStatus || status?.response?.userStatus || status;
  return typeof user?.email === 'string' && user.email ? createHash('sha256').update(user.email.trim().toLowerCase()).digest('hex').slice(0, 24) : null;
}

async function readAntigravityUsage(options) {
  const { groups, planType } = await readAntigravityQuota(options);
  return usageFromGroups(groups, planType);
}

async function readAntigravityQuota({
  root = antigravityRoot(),
  isAlive = isProcessAlive,
  call = callLanguageServer,
  readCredentials = null,
  refreshOAuth = refreshAntigravityOAuth,
  callCloud = callCloudCodeApi,
  allowCloudFallback = null
} = {}) {
  // 显式传了自定义 root（如隔离单测）且未指定云端依赖时，不触碰宿主机钥匙串。
  const canUseCloud = allowCloudFallback !== null
    ? Boolean(allowCloudFallback)
    : Boolean(readCredentials) || root === antigravityRoot();
  const hubs = await findLanguageServers({ root, isAlive });
  let localError = null;
  for (const hub of hubs) {
    const [summary, status] = await Promise.all([
      call(hub, 'RetrieveUserQuotaSummary').catch((error) => ({ error })),
      // 套餐只是标题上的一个标注，读不到不能拖住额度本身。
      call(hub, 'GetUserStatus', REQUEST_METADATA, { timeoutMs: 6_000 }).catch(() => null)
    ]);
    if (summary?.error) {
      localError = summary.error;
      if (summary.error?.status === 401 || summary.error?.status === 403 || summary.error?.code === 'antigravity-bad-data') {
        break;
      }
      continue;
    }
    const usage = { source: 'local', groups: quotaGroupsOf(summary), planType: planLabelOf(status) || planLabelOf(summary), account: accountOf(status) };
    if (usage.groups.length) {
      // 本机额度正常但套餐名缺失时只补查套餐，失败不丢掉已读到的窗口。
      if ((!usage.planType || usage.planType === 'Starter') && canUseCloud) {
        try {
          const creds = await (readCredentials || readAntigravityCredentials)();
          if (creds) {
            const { accessToken } = await resolveCloudAccessToken(creds, { refreshOAuth });
            usage.planType = await readCloudPlan(creds, accessToken, callCloud, Date.now()) || usage.planType;
          }
        } catch { /* 套餐可选 */ }
      }
      return usage;
    }
    localError = codedError('antigravity-bad-data');
  }

  if (canUseCloud) {
    try {
      const cloudUsage = await readAntigravityQuotaFromCloud({
        readCredentials: readCredentials || readAntigravityCredentials,
        refreshOAuth,
        callCloud
      });
      if (cloudUsage) return cloudUsage;
    } catch (error) {
      if (hubs.length) error.running = true;
      throw error;
    }
  }

  const failure = localError || codedError('antigravity-not-running');
  if (hubs.length) failure.running = true;
  throw failure;
}

// ---- 本机 token 记录 ----

// 极简 protobuf 读取：这里用到的字段只有 varint 和长度前缀两种线型，64/32 位定长字段按长度跳过。
// 数值按 JS Number 累加：token 数远小于 2^53，超大的 varint（比如 uint64 最大值）只是被跳过，精度无所谓。
function readVarint(buffer, offset) {
  let value = 0;
  let factor = 1;
  let position = offset;
  for (let count = 0; count < 10; count += 1) {
    if (position >= buffer.length) throw new Error('truncated varint');
    const byte = buffer[position++];
    value += (byte & 0x7f) * factor;
    if (!(byte & 0x80)) return [value, position];
    factor *= 128;
  }
  throw new Error('varint too long');
}

function decodeMessage(buffer) {
  const fields = new Map();
  if (!buffer || !buffer.length) return fields;
  let position = 0;
  while (position < buffer.length) {
    let tag;
    [tag, position] = readVarint(buffer, position);
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!field) throw new Error('bad field');
    let value;
    if (wire === 0) {
      [value, position] = readVarint(buffer, position);
    } else if (wire === 2) {
      let length;
      [length, position] = readVarint(buffer, position);
      if (position + length > buffer.length) throw new Error('truncated field');
      value = buffer.subarray(position, position + length);
      position += length;
    } else if (wire === 1) {
      position += 8;
      continue;
    } else if (wire === 5) {
      position += 4;
      continue;
    } else {
      throw new Error('unsupported wire type');
    }
    if (!fields.has(field)) fields.set(field, []);
    fields.get(field).push(value);
  }
  return fields;
}

function firstValue(fields, field) {
  return fields.get(field)?.[0];
}

function messageField(fields, field) {
  const value = firstValue(fields, field);
  if (!Buffer.isBuffer(value)) return null;
  try {
    return decodeMessage(value);
  } catch {
    return null;
  }
}

function stringField(fields, field) {
  const value = firstValue(fields, field);
  return Buffer.isBuffer(value) ? value.toString('utf8') : '';
}

function numberField(fields, field) {
  const value = firstValue(fields, field);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function timestampMs(fields) {
  if (!fields) return null;
  const seconds = numberField(fields, 1);
  const nanos = numberField(fields, 2);
  if (!seconds) return null;
  return seconds * 1000 + Math.floor(nanos / 1e6);
}

// repeated uint32 可能是打包的（一个长度前缀字段）也可能是逐个的 varint，两种都认。
function repeatedVarints(fields, field) {
  const out = [];
  for (const value of fields.get(field) || []) {
    if (typeof value === 'number') {
      out.push(value);
      continue;
    }
    let position = 0;
    try {
      while (position < value.length) {
        let item;
        [item, position] = readVarint(value, position);
        out.push(item);
      }
    } catch {
      // 半截数据：已读出的照用。
    }
  }
  return out;
}

const FIELD = Object.freeze({
  // CortexStepGeneratorMetadata
  generatorChatModel: 1,
  generatorStepIndices: 2,
  generatorExecutionId: 4,
  // ChatModelMetadata
  chatUsage: 4,
  chatResponseModel: 19,
  chatCustomMetadata: 20,
  chatModelDisplayName: 21,
  chatResponseModelFull: 22,
  // ModelUsageStats
  usageInput: 2,
  usageOutput: 3,
  usageCacheWrite: 4,
  usageCacheRead: 5,
  usageMessageId: 7,
  usageThinking: 9,
  usageResponse: 10,
  usageResponseId: 11,
  // CortexStepMetadata
  stepCreatedAt: 1
});

function customMetadata(fields) {
  const map = {};
  for (const value of fields.get(FIELD.chatCustomMetadata) || []) {
    if (!Buffer.isBuffer(value)) continue;
    try {
      const entry = decodeMessage(value);
      const key = stringField(entry, 1);
      if (key) map[key] = stringField(entry, 2);
    } catch {
      // 跳过坏条目。
    }
  }
  return map;
}

// 显示名「Gemini 4 Hydrogen (High)」→ gemini-4-hydrogen：只在没有 response_model 时兜底。
function modelIdFromDisplay(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
}

function parseGeneration(data) {
  let generator;
  try {
    generator = decodeMessage(data);
  } catch {
    return null;
  }
  const chat = messageField(generator, FIELD.generatorChatModel);
  if (!chat) return null;
  const usage = messageField(chat, FIELD.chatUsage);
  if (!usage) return null;
  const input = numberField(usage, FIELD.usageInput);
  const cacheWrite = numberField(usage, FIELD.usageCacheWrite);
  const cacheRead = numberField(usage, FIELD.usageCacheRead);
  const thinking = numberField(usage, FIELD.usageThinking);
  const response = numberField(usage, FIELD.usageResponse);
  // output_tokens 已含思考；旧记录只有分项时按分项相加。
  const output = Math.max(numberField(usage, FIELD.usageOutput), thinking + response);
  const custom = customMetadata(chat);
  const model = stringField(chat, FIELD.chatResponseModel).trim()
    || stringField(chat, FIELD.chatResponseModelFull).trim()
    || modelIdFromDisplay(stringField(chat, FIELD.chatModelDisplayName));
  const lastStep = Number.parseInt(custom.last_step_index, 10);
  return {
    stepIndices: repeatedVarints(generator, FIELD.generatorStepIndices),
    lastStepIndex: Number.isInteger(lastStep) ? lastStep : null,
    responseId: stringField(usage, FIELD.usageResponseId) || stringField(usage, FIELD.usageMessageId) || '',
    model: model.slice(0, 80) || null,
    input,
    cacheWrite,
    cacheRead,
    output
  };
}

function parseStepCreatedAt(metadata) {
  try {
    return timestampMs(messageField(decodeMessage(metadata), FIELD.stepCreatedAt));
  } catch {
    return null;
  }
}

function toBuffer(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

// rows：gen_metadata 的 { idx, data }；steps：steps 的 { idx, metadata }。
// 口径和 Claude 对齐：总量 = 未缓存输入 + 缓存写 + 缓存读 + 输出；命中 = 缓存读 / 总输入；读写 = 未缓存输入 + 缓存写 + 输出。
// 加权按 Gemini 牌价的大致比例：输出 6×、缓存读 0.1×（隐式缓存不收写入费，缓存写按输入算）。
function entriesFromRows(rows, steps, { sessionId = null, cwd = null, fallbackTs = null } = {}) {
  const stepTimes = new Map();
  for (const step of steps || []) {
    const ts = parseStepCreatedAt(toBuffer(step.metadata));
    if (ts) stepTimes.set(Number(step.idx), ts);
  }
  const entries = [];
  let lastTs = null;
  for (const row of rows || []) {
    const generation = parseGeneration(toBuffer(row.data));
    if (!generation) continue;
    const tokens = generation.input + generation.cacheWrite + generation.cacheRead + generation.output;
    if (tokens <= 0) continue;
    let ts = null;
    for (const index of [...generation.stepIndices, generation.lastStepIndex]) {
      if (index === null || index === undefined) continue;
      ts = stepTimes.get(Number(index)) || null;
      if (ts) break;
    }
    ts = ts || lastTs || fallbackTs;
    if (!ts) continue;
    lastTs = ts;
    const totalInput = generation.input + generation.cacheWrite + generation.cacheRead;
    entries.push({
      id: generation.responseId ? `ag:${generation.responseId}` : `ag:${sessionId || '?'}:${row.idx}`,
      ts,
      tokens,
      inputTokens: totalInput,
      cachedInputTokens: generation.cacheRead,
      weighted: generation.input + generation.cacheWrite + generation.output * 6 + generation.cacheRead * 0.1,
      ioTokens: generation.input + generation.cacheWrite + generation.output,
      baseInputTokens: generation.input,
      cacheWrite5mTokens: generation.cacheWrite,
      cacheWrite1hTokens: 0,
      outputTokens: generation.output,
      speed: 'standard',
      model: generation.model,
      sessionId,
      cwd
    });
  }
  return entries;
}

function loadSqlite() {
  try {
    return require('node:sqlite').DatabaseSync;
  } catch {
    throw codedError('antigravity-sqlite-unavailable');
  }
}

// Antigravity 开着时数据库处在 WAL 模式、随时在写：复制一份（连同 -wal）到临时目录再读，
// 不在它的目录里留下我们的 -shm，也不和它抢锁。复制不是原子的，偶尔读到半截就等下一轮。
async function withSnapshot(file, tmpDir, read) {
  await fs.mkdir(tmpDir, { recursive: true, mode: 0o700 });
  const copy = path.join(tmpDir, `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`);
  try {
    await fs.copyFile(file, copy);
    try {
      await fs.copyFile(`${file}-wal`, `${copy}-wal`);
    } catch {
      // 没有 -wal：数据都在主文件里。
    }
    return await read(copy);
  } finally {
    await Promise.all([copy, `${copy}-wal`, `${copy}-shm`].map((item) => fs.rm(item, { force: true }).catch(() => {})));
  }
}

function queryAll(DatabaseSync, file, statements) {
  const db = new DatabaseSync(file);
  try {
    return statements.map((sql) => {
      try {
        return db.prepare(sql).all();
      } catch (error) {
        if (!/no such table/i.test(error.message)) throw error;
        return [];
      }
    });
  } finally {
    db.close();
  }
}

function workspacePath(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  for (const part of text.split(/[\n,;]+/)) {
    const item = part.trim().replace(/^"|"$/g, '');
    if (!item) continue;
    if (item.startsWith('file://')) {
      try {
        return fileURLToPath(item);
      } catch {
        continue;
      }
    }
    if (item.startsWith('/')) return item;
  }
  return null;
}

async function fileSignature(file) {
  const stat = await fs.stat(file);
  let wal = '';
  try {
    const walStat = await fs.stat(`${file}-wal`);
    wal = `${walStat.mtimeMs}:${walStat.size}`;
  } catch {
    // 没有 -wal。
  }
  return { mtimeMs: Math.max(stat.mtimeMs, wal ? Number(wal.split(':')[0]) : 0), key: `${stat.mtimeMs}:${stat.size}:${wal}` };
}

// 按文件签名缓存每个会话的解析结果；会话摘要库（项目目录）也一样缓存。
function createAntigravityActivityReader({
  root = antigravityRoot(),
  tmpDir = path.join(os.tmpdir(), 'glaudex-antigravity'),
  sqlite = null
} = {}) {
  const conversationCache = new Map();
  let summaryCache = { key: null, workspaces: new Map() };

  async function readWorkspaces(DatabaseSync) {
    const file = path.join(root, 'conversation_summaries.db');
    let signature;
    try {
      signature = await fileSignature(file);
    } catch {
      return new Map();
    }
    if (summaryCache.key === signature.key) return summaryCache.workspaces;
    const workspaces = new Map();
    try {
      const [rows] = await withSnapshot(file, tmpDir, (copy) => queryAll(DatabaseSync, copy, [
        'SELECT conversation_id AS id, workspace_uris AS uris FROM conversation_summaries'
      ]));
      for (const row of rows) {
        const cwd = workspacePath(row.uris);
        if (row.id && cwd) workspaces.set(String(row.id), cwd);
      }
      summaryCache = { key: signature.key, workspaces };
    } catch {
      return summaryCache.workspaces;
    }
    return workspaces;
  }

  async function listConversationFiles(onReadError) {
    const dir = path.join(root, 'conversations');
    try {
      return (await fs.readdir(dir)).filter((name) => /\.db$/.test(name)).map((name) => path.join(dir, name));
    } catch (error) {
      if (error.code !== 'ENOENT') onReadError?.(error);
      return [];
    }
  }

  // sinceTs：最后改动早于它的会话里不会有更晚的记录（记录先产生、后写盘），不读。
  async function collect({ sinceTs = 0, onReadError } = {}) {
    const files = await listConversationFiles(onReadError);
    if (!files.length) return [];
    const DatabaseSync = sqlite || loadSqlite();
    const workspaces = await readWorkspaces(DatabaseSync);
    const fileSet = new Set(files);
    for (const cached of conversationCache.keys()) {
      if (!fileSet.has(cached)) conversationCache.delete(cached);
    }
    const seen = new Set();
    const entries = [];
    for (const file of files) {
      let signature;
      try {
        signature = await fileSignature(file);
      } catch (error) {
        onReadError?.(error);
        continue;
      }
      if (sinceTs && signature.mtimeMs < sinceTs) {
        conversationCache.delete(file);
        continue;
      }
      const sessionId = path.basename(file, '.db');
      const cwd = workspaces.get(sessionId) || null;
      let cached = conversationCache.get(file);
      if (!cached || cached.key !== signature.key || cached.cwd !== cwd) {
        try {
          const [rows, steps] = await withSnapshot(file, tmpDir, (copy) => queryAll(DatabaseSync, copy, [
            'SELECT idx, data FROM gen_metadata ORDER BY idx',
            'SELECT idx, metadata FROM steps'
          ]));
          cached = { key: signature.key, cwd, entries: entriesFromRows(rows, steps, { sessionId, cwd, fallbackTs: signature.mtimeMs }) };
          conversationCache.set(file, cached);
        } catch (error) {
          onReadError?.(error);
          // 复制时正好在写，或文件坏了：用上一次的结果，下一轮再读。
          if (!cached) continue;
        }
      }
      for (const entry of cached.entries) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        entries.push(entry);
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    return entries;
  }

  return { collect, root, cacheSize: () => conversationCache.size };
}

module.exports = {
  antigravityRoot,
  findLanguageServer,
  findLanguageServers,
  normalizeHub,
  callLanguageServer,
  parseKeyringCredentials,
  readAntigravityCredentials,
  refreshAntigravityOAuth,
  callCloudCodeApi,
  createAntigravityUsageReader,
  quotaFromSample,
  dropPlaceholderSamples,
  settleQuota,
  clearAntigravityCloudTokenCache,
  normalizeAntigravityUsage,
  readAntigravityUsage,
  decodeMessage,
  parseGeneration,
  entriesFromRows,
  workspacePath,
  createAntigravityActivityReader,
  FIELD
};
