'use strict';

// Cowork（云端）用量估算（3.0.2 起；3.0.3 起按型号拆开）。
//
// 在云端跑的 Cowork 不在本机留日志，官方用量接口只给百分比：
//   - seven_day_breakdown：本周各入口（Claude Code、对话、Cowork…）各占本周用量的百分比；
//   - limits[] 里 Fable 的周限额（精确到一位小数）和 weekly_scoped_shares 里它占周额度的比例（目前 50%）。
// 换算办法（下面的「点」= 周额度的 1%）：
//   1. Cowork 的点数 = Cowork 份额 × 周已用的精确百分比，减去本机 Cowork（虚拟机里跑的、本机有日志）折出的点数；
//   2. 等价费用：本机 Claude Code 这一周的等价 API 费用 ÷ 官方给 Claude Code 的点数 = 每点多少美元，
//      额度大体按等价费用扣（实测 12-02、12-03 两次读数和这个假设相差在 1 个点以内）；
//   3. 型号：Fable 限额折成周额度的点数，减去本机（Claude Code + 本机 Cowork）Fable 用掉的，剩下的就是云端各入口用的 Fable，
//      先算给 Cowork（3.0.5 起；以前按 Cowork 在云端各入口里的占比摊），Cowork 里不够的算 Opus（Cowork 只有这两种型号可选）；
//   4. token 数：等价费用 ÷ 本机近 30 天同一型号「每个 token 多少美元」。Fable 单价是 Opus 的两倍、
//      缓存读取占比也不同，本机实测每个 token 的费用约是 Opus 的 2.6 倍，所以必须分型号换算；
//      3.0.2 一律按 Opus 的比例换算，Fable 的 token 数会高估两三倍。
// 都是估算：份额是取整后的整数，每次读数有 ±0.5% 的误差。
// 型号按周分（3.0.5）：本周的点数按本周最新一次读数的 Fable 占比整周一起分，换周时按上一周最后的占比定下来。
// 型号按天分（3.0.6）：Opus 一共多少仍按本周的占比，但分给周额度涨了、Fable 限额没跟着涨的那几天（splitDays）；看不出来时照旧按周。
// 周中归零（3.0.6）：用了重置卡，周额度会在同一个周期里掉回 0，重置时间和周期开始时间都不变，各入口的份额也从 0 重新算。
//   从额度采样里认出来（findCycleRestart），归零前的点数按那时的占比定下来，之后从 0 记起；本机用量也从归零时刻算起，
//   不然换算比例把归零前的本机用量也算进去（本机 12-04 用了重置卡，每点美元从 14 被算成 34，Cowork 一点没记）。
// 补记摊回各天（3.0.6）：一次读数比上一次多出来的点数，要是跨了几天（应用关着、刚认出归零），
//   按这几天周额度的涨幅减去本机日志折出的点数分到各天（cloudUsageByDay），不再全记在今天。

const COWORK_MODEL_KEY = 'glaudex:cowork-estimate';
const COWORK_FABLE_KEY = `${COWORK_MODEL_KEY}:fable`;
const COWORK_OPUS_KEY = `${COWORK_MODEL_KEY}:opus`;
const STORE_VERSION = 2;
const MIN_CALIBRATION_POINTS = 0.5;
const WINDOW_TOLERANCE_MS = 10 * 60 * 1000;
// 周中归零：同一个周期里周额度一次掉了这么多点、下一次读数没有弹回去，才算用了重置卡（单次读数抽风掉到 0 不算）。
const RESTART_DROP_POINTS = 10;
// 同一次归零前后两次认出来的时间差这么多以内算同一次（采样压缩、补读不会让它变，留个余量）。
const RESTART_TOLERANCE_MS = 60 * 60 * 1000;
// lastAt 挪动这么多才写存档：每 5 分钟读一次额度，不必每次都写。
const LAST_AT_SAVE_MS = 15 * 60 * 1000;
const MAX_DAYS = 800;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positive(value) {
  const number = finite(value);
  return number !== null && number > 0 ? number : null;
}

function isCoworkKey(name) {
  return typeof name === 'string' && (name === COWORK_MODEL_KEY || name.startsWith(`${COWORK_MODEL_KEY}:`));
}

// 型号归哪一类：Fable（Mythos 是同一个型号的别名）单独一类，其余（Opus、Sonnet…）一类。
function modelClass(model) {
  return /fable|mythos/i.test(String(model || '')) ? 'fable' : 'other';
}

// 某个入口占周额度的点数：优先用份额 × 周已用的精确百分比（两位小数），没有再用接口给的整数。
function surfacePoints(breakdown, weeklyWindow, key) {
  const row = (Array.isArray(breakdown?.rows) ? breakdown.rows : []).find((item) => item?.key === key);
  if (!row) return null;
  const share = finite(row.sharePercent);
  const used = finite(weeklyWindow?.usedPrecise ?? weeklyWindow?.usedPercent);
  if (share !== null && used !== null) return Math.max(0, (share / 100) * used);
  const ofLimit = finite(row.limitPercent);
  return ofLimit === null ? null : Math.max(0, ofLimit);
}

function emptyBucket() {
  return { usd: 0, tokens: 0 };
}

function emptyPair() {
  return { fable: emptyBucket(), other: emptyBucket() };
}

/**
 * 本机日志里换算要用的几个数：
 *   code        本周 Claude Code 的等价费用和 token（按型号两类）
 *   coworkLocal 本周本机 Cowork（虚拟机）的等价费用和 token——官方把它算在 Cowork 里，要从 Cowork 的点数里扣掉
 *   mix         近 30 天两类型号各自的等价费用和 token，用来把费用折回 token
 * 没有价格的记录（costOf 返回 null）不算：它们的费用是未知的。
 */
function summarizeLocal(entries, { weekStart, weekEnd = Infinity, mixFrom = -Infinity, costOf, isLocalCowork = () => false }) {
  const out = { code: emptyPair(), coworkLocal: emptyPair(), mix: emptyPair() };
  for (const entry of entries || []) {
    const ts = Number(entry?.ts);
    if (!Number.isFinite(ts)) continue;
    const inWeek = weekStart !== null && weekStart !== undefined && ts >= weekStart && ts <= weekEnd;
    if (!inWeek && ts < mixFrom) continue;
    const cost = costOf(entry);
    if (cost === null || cost === undefined || !Number.isFinite(Number(cost))) continue;
    const tokens = Math.max(0, Number(entry.tokens) || 0);
    const kind = modelClass(entry.model);
    if (ts >= mixFrom) {
      out.mix[kind].usd += Number(cost);
      out.mix[kind].tokens += tokens;
    }
    if (inWeek) {
      const target = isLocalCowork(entry) ? out.coworkLocal : out.code;
      target[kind].usd += Number(cost);
      target[kind].tokens += tokens;
    }
  }
  return out;
}

function perToken(bucket) {
  return bucket && bucket.tokens > 0 && bucket.usd > 0 ? bucket.usd / bucket.tokens : null;
}

function sameCycleSample(sample, resetAt) {
  const sampleReset = finite(sample?.weekReset);
  return !resetAt || sampleReset === null || Math.abs(sampleReset - resetAt) <= RESTART_TOLERANCE_MS;
}

// 同一周期、有周已用百分比的读数，按时间排好。
function cycleSamples(samples, { from = -Infinity, to = Infinity, resetAt = null } = {}) {
  return (Array.isArray(samples) ? samples : [])
    .filter((sample) => {
      const t = finite(sample?.t);
      return t !== null && t >= from && t <= to && finite(sample.week) !== null && sameCycleSample(sample, resetAt);
    })
    .sort((left, right) => Number(left.t) - Number(right.t));
}

// 归零后第一次读数的下标：比前一次少 RESTART_DROP_POINTS 以上，而且后一次也没弹回去。
// valueOf 取要看的那条曲线（默认周已用；Fable 限额用 ex 里的值，没有的读数跳过）。
function restartIndexes(list, valueOf = (sample) => finite(sample.week)) {
  const out = new Set();
  const points = list.map((sample, index) => [index, valueOf(sample)]).filter(([, value]) => value !== null);
  for (let at = 1; at < points.length - 1; at += 1) {
    const before = points[at - 1][1];
    if (before - points[at][1] < RESTART_DROP_POINTS) continue;
    if (points[at + 1][1] > before - RESTART_DROP_POINTS) continue;
    out.add(points[at][0]);
  }
  return out;
}

// 一条累计曲线每天涨了多少：归零处从 0 重涨，取整往下抖、抽风弹回都不算，回到原来的高度也不重复算。
function growthByDay(list, start, valueOf) {
  const restarts = restartIndexes(list, valueOf);
  const out = {};
  let level = null;
  for (const [index, sample] of list.entries()) {
    const value = valueOf(sample);
    if (value === null) continue;
    const t = Number(sample.t);
    if (t <= start) {
      level = value;
      continue;
    }
    let grew = 0;
    if (level === null) level = value;
    else if (restarts.has(index)) {
      grew = value;
      level = value;
    } else {
      grew = Math.max(0, value - level);
      level = Math.max(level, value);
    }
    if (grew > 0) {
      const day = localDay(t);
      out[day] = (out[day] || 0) + grew;
    }
  }
  return out;
}

/**
 * 本周期里最近一次周中归零（用了重置卡）：返回归零前最后一次读数的时间，没有就 null（3.0.6）。
 * @param samples 额度采样 [{ t, week, weekReset }]（week 是整数百分比；压缩过的也行，归零前的峰值会留着）
 * @param windowStart 本周期开始时间；resetAt 本周期的重置时间（用来排除上一周期的读数）；now 之后的读数不看
 * 归零要确认：掉下来之后的下一次读数也没回到归零前附近（单次读数抽风掉到 0 又弹回去不算）；刚掉下来、还没有下一次读数的见 pendingCycleDrop。
 * 返回归零前那次读数的时间：那时多半已经用满、停着，从那以后的本机用量都算归零以后的。
 */
function findCycleRestart(samples, { windowStart, resetAt = null, now = Infinity } = {}) {
  const start = finite(windowStart);
  if (start === null) return null;
  const list = cycleSamples(samples, { from: start, to: now, resetAt });
  const found = [...restartIndexes(list)].pop();
  return found === undefined ? null : Number(list[found - 1].t);
}

/**
 * 最新一次读数比前一次掉了一大截、还没有下一次读数来确认（3.0.6）。可能刚用了重置卡（官方份额已经从 0 重算，
 * 本机用量的起点却还是旧的，这时换算会把比例带偏），也可能是读数抽风。两种情况这次都不记，等下一次。
 */
function pendingCycleDrop(samples, { windowStart, resetAt = null, now = Infinity } = {}) {
  const start = finite(windowStart);
  if (start === null) return false;
  const list = cycleSamples(samples, { from: start, to: now, resetAt });
  return list.length >= 2 && Number(list[list.length - 2].week) - Number(list[list.length - 1].week) >= RESTART_DROP_POINTS;
}

/**
 * 换算用的「本周」从什么时候算起：周期开始，或者本周期里最近一次归零（这次认出来的、存档里记着的取晚的）。
 * 采样历史丢了也不会退回周期开始：存档记着这一周期认出过的归零。
 */
function segmentStartOf(store, { windowStart, restartAt = null } = {}) {
  const window = finite(windowStart);
  if (window === null) return null;
  const sameWindow = store?.window !== null && store?.window !== undefined && Math.abs(window - store.window) < WINDOW_TOLERANCE_MS;
  const candidates = [window, finite(restartAt), sameWindow ? finite(store.segment) : null].filter((value) => value !== null && value >= window);
  return Math.max(...candidates);
}

/**
 * 一段时间里按天的云端用量（点，3.0.6）：
 *   all   每天周额度涨了几点，减去本机日志那天折出的点数；
 *   fable 每天 Fable 限额涨了几点（按它占周额度的比例折成周额度的点），减去本机 Fable 那天折出的点数；不知道就 null；
 *   noise 这一天的读数误差：周额度和 Fable 限额都是整数百分比，周额度一天两头各差 0.5 点、Fable 限额折成周额度两头各差 0.25 点，
 *         合起来最多 1.5 点；本机折出的点数按 5% 算。按 1 点算时，12-08 上午取整就冒出 0.25 点假的 Opus。
 * 只用来定形状（补记分到哪几天、每周的 Opus 分到哪几天），总数仍以官方的份额为准。
 * @param samples 额度采样 [{ t, week, weekReset, ex }]；from / to 毫秒；resetAt 本周期的重置时间
 * @param fableKey 采样 ex 里 Fable 限额的名字（如 'Fable'）；allowance 它占周额度的百分比（如 50）
 * @param entries 本机日志；costOf 费用；usdPerPoint 其他型号每点多少美元，没有就不扣本机；weight Fable 倍数
 * @returns { 'YYYY-MM-DD': { all, fable, noise } }
 */
function cloudByDay({
  samples, from, to = Infinity, resetAt = null, fableKey = null, allowance = null, entries = [], costOf = () => null, usdPerPoint = null, weight = 1
}) {
  const start = finite(from);
  if (start === null) return {};
  const list = cycleSamples(samples, { to, resetAt });
  const weekly = growthByDay(list, start, (sample) => finite(sample.week));
  const share = positive(allowance);
  const fableGrowth = fableKey && share
    ? growthByDay(list, start, (sample) => finite(sample.ex?.[fableKey]))
    : null;
  const local = {};
  const perPoint = positive(usdPerPoint);
  if (perPoint) {
    const r = positive(weight) ? clampWeight(weight) : 1;
    for (const entry of entries || []) {
      const ts = finite(entry?.ts);
      if (ts === null || ts <= start || ts > to) continue;
      const cost = finite(costOf(entry));
      if (cost === null || cost <= 0) continue;
      const day = localDay(ts);
      const bucket = local[day] || (local[day] = { all: 0, fable: 0 });
      const isFable = modelClass(entry.model) === 'fable';
      const points = (cost * (isFable ? r : 1)) / perPoint;
      bucket.all += points;
      if (isFable) bucket.fable += points;
    }
  }
  const out = {};
  for (const day of new Set([...Object.keys(weekly), ...Object.keys(fableGrowth || {})])) {
    const mine = local[day] || { all: 0, fable: 0 };
    out[day] = {
      all: round3((weekly[day] || 0) - mine.all),
      fable: fableGrowth ? round3(((fableGrowth[day] || 0) * share) / 100 - mine.fable) : null,
      noise: round3(1.5 + 0.05 * mine.all)
    };
  }
  return out;
}

// 补记分到各天用的形状：只要云端总用量，{ 'YYYY-MM-DD': 点数 }，只含大于 0 的天。
function cloudUsageByDay(options) {
  const out = {};
  for (const [day, value] of Object.entries(cloudByDay(options))) {
    if (value.all > 0.005) out[day] = value.all;
  }
  return out;
}

// 把 amount 按 weight 分给各项，每项最多 room，分满的项不再分、剩下的按其余的 weight 再分。返回 { out, left }。
function allocate(amount, items) {
  const out = Object.fromEntries(items.map((item) => [item.key, 0]));
  let left = amount;
  let open = items.filter((item) => item.weight > 0 && item.room > 0);
  while (left > 1e-9 && open.length) {
    const sum = open.reduce((total, item) => total + item.weight, 0);
    const full = open.filter((item) => out[item.key] + (left * item.weight) / sum >= item.room - 1e-9);
    if (!full.length) {
      for (const item of open) out[item.key] += (left * item.weight) / sum;
      left = 0;
      break;
    }
    for (const item of full) {
      left -= item.room - out[item.key];
      out[item.key] = item.room;
    }
    open = open.filter((item) => !full.includes(item));
  }
  return { out, left: Math.max(0, left) };
}

/**
 * 型号按天分（3.0.6，用户 12-08 选的「按天分」）：本周（或本次归零以来）型号未定的点数里，Opus 一共多少仍按本周最新的 Fable 占比算，
 * 但分给「周额度涨了、Fable 限额没跟着涨」超出误差的那几天（cloudByDay 的 all − fable − noise），而不是每天都切同样的比例。
 * 用户的习惯是零碎的用 Fable、大任务用 Opus：本机 12-07 一次大任务 4.85 点几乎没扣 Fable 限额，12-08 上午 10 点多全扣在 Fable 上，
 * 按周一个比例分，两天都画反了。看不出哪天用了 Opus（都在误差以内、或者没有 Fable 限额的曲线）时，照旧每天按同一个比例。
 * 结果记在每一天的 share（这一天型号未定的点数里 Fable 占多少），estimateForDay 和换周时的 freezeWeek 都按它。
 * @returns 有没有哪天的比例变了（变了要写存档、重画 Token 活动）
 */
function splitDays(store, cloud) {
  const share = finite(store?.latest?.fableShare);
  const days = Object.entries(store?.days || {}).filter(([, entry]) => entry.unsplit > 0);
  if (share === null || !days.length) return false;
  const total = days.reduce((sum, [, entry]) => sum + entry.unsplit, 0);
  const opus = (1 - Math.min(1, Math.max(0, share))) * total;
  const evidence = (day) => {
    const value = cloud?.[day];
    if (!value || finite(value.fable) === null) return 0;
    return Math.max(0, Math.max(0, value.all) - Math.max(0, value.fable) - Math.max(0, value.noise || 0));
  };
  const first = allocate(opus, days.map(([day, entry]) => ({ key: day, weight: evidence(day), room: entry.unsplit })));
  // 有 Opus 迹象的天放不下（或者哪天都看不出来）的，按各天剩下的点数平摊。
  const rest = allocate(first.left, days.map(([day, entry]) => {
    const room = entry.unsplit - first.out[day];
    return { key: day, weight: room, room };
  }));
  let changed = false;
  for (const [day, entry] of days) {
    const next = Math.round((1 - (first.out[day] + rest.out[day]) / entry.unsplit) * 10000) / 10000;
    const clamped = Math.min(1, Math.max(0, next));
    if (finite(entry.share) === null || Math.abs(entry.share - clamped) > 0.005) changed = true;
    entry.share = clamped;
  }
  return changed;
}

/**
 * 一次官方读数加上本机汇总，算出这一刻云端 Cowork 的点数、其中 Fable 的点数和换算比例。
 *
 * 未知数是两类型号「每点多少美元」和云端用了多少 Fable，已知两条等式（x、y 是 Fable、其他型号每美元扣几点）：
 *   Claude Code 的点数 = 本机 Fable 费用·x + 本机其他型号费用·y
 *   Fable 限额折成的点数 = 本机 Fable 费用（含本机 Cowork）·x + 云端的 Fable 点数
 * 少一条，所以分两种情况：
 *   - 云端全是 Fable（按 x = y 算出来的云端 Fable 已经不少于云端总点数时就是这样）：解出 x、y，
 *     同时记下 Fable 的倍数 r = x / y（本机 12-02、12-03 两次读数解出其他型号都是 13.94 美元一点，Fable 约 1.9 倍）；
 *   - 云端有一部分不是 Fable：x = r·y，r 用以前解出来的（从没解出过就按 1），云端的 Fable 先算给 Cowork，不够的部分算 Opus。
 * @param breakdown   normalizeClaudeSurfaceBreakdown 的结果
 * @param weekly      周额度窗口（usedPrecise / usedPercent、resetAt）
 * @param fable       Fable 的周限额窗口（usedPrecise / usedPercent、allowancePercent、resetAt），没有就 null
 * @param local       summarizeLocal 的结果，没有就 null
 * @param fableWeight 以前解出来的 Fable 倍数，没有就 null
 * @returns { points, fablePoints, calibration } 或 null（读数不够，这次不记）
 *
 * 3.0.5：本机日志还没扫过（local 为 null，启动后第一次读额度通常比扫日志早）时不记。以前先记点数：
 * 本机虚拟机里的 Cowork 没扣掉、本机 Claude Code 用的 Fable 也没从 Fable 限额里扣掉，点数和 Fable 占比都偏大，
 * 而存档只记「比见过的最高值多出来的部分」，之后正确的读数改不回来。
 */
function estimateSample({ breakdown, weekly, fable = null, local = null, fableWeight = null }) {
  const coworkPoints = surfacePoints(breakdown, weekly, 'cowork');
  if (coworkPoints === null || !local) return null;
  const used = finite(weekly?.usedPrecise ?? weekly?.usedPercent);
  const codePoints = surfacePoints(breakdown, weekly, 'claude_code');
  const code = local?.code || emptyPair();
  const coworkLocal = local?.coworkLocal || emptyPair();
  const codeTokens = code.fable.tokens + code.other.tokens;
  const enough = codePoints !== null && codePoints >= MIN_CALIBRATION_POINTS;
  const tokensPerPoint = enough && codeTokens > 0 ? codeTokens / codePoints : null;
  const known = positive(fableWeight);
  let weight = known ? clampWeight(known) : 1;
  let learned = null;

  // 按 x = r·y 解出 y（其他型号每美元扣几点）。
  const solveWithWeight = (r) => {
    const base = code.fable.usd * r + code.other.usd;
    return enough && base > 0 ? codePoints / base : null;
  };
  let y = solveWithWeight(weight);

  // Fable 限额要和周额度同一个周期、知道它占周额度多少，才折得成同一种点数。
  const fableUsed = finite(fable?.usedPrecise ?? fable?.usedPercent);
  const allowance = finite(fable?.allowancePercent);
  const sameCycle = !fable?.resetAt || !weekly?.resetAt || Math.abs(fable.resetAt - weekly.resetAt) < 60 * 60 * 1000;
  const fableLimitPoints = fableUsed !== null && allowance !== null && allowance > 0 && sameCycle ? (fableUsed * allowance) / 100 : null;

  let fableShare = null;
  if (fableLimitPoints !== null && used !== null && codePoints !== null) {
    // 各入口的份额是整数百分比，Claude Code 的点数（份额 × 周额度）最多差 0.5% × 周额度；
    // 云端是不是全用 Fable 要按这个误差判断。以前只留 0.05 点，周额度 40% 时误差约 0.2 点，
    // 全是 Fable 的云端也会被算成「98% Fable + 2% Opus」，图例里多出一个几乎看不见的「Cowork · Opus」（3.0.5 修）。
    const slack = 0.005 * used + 0.05;
    const localFableUsd = code.fable.usd + coworkLocal.fable.usd;
    const cloudOf = (yy, r) => {
      const localCowork = yy ? (coworkLocal.fable.usd * r + coworkLocal.other.usd) * yy : 0;
      const all = Math.max(0, used - codePoints - localCowork);
      const cloudFable = Math.max(0, fableLimitPoints - (yy ? localFableUsd * r * yy : 0));
      return { all, cloudFable };
    };
    if (y || localFableUsd === 0) {
      const { all, cloudFable } = cloudOf(y, weight);
      if (all > 0.01 && cloudFable >= all - slack) {
        // 云端全是 Fable：两条等式正好解出 x、y。本机 Fable 用得太少（不到 2 美元、折不到半点）时解出来不稳，不学。
        fableShare = 1;
        const localFablePoints = fableLimitPoints - all;
        if (code.fable.usd >= 2 && localFablePoints >= 0.5 && enough) {
          // 解 [codeF, codeO; codeF, -cwO]·[x; y] = [codePts; fableLimit - used + codePts]
          const a = code.fable.usd;
          const b = code.other.usd;
          const d = coworkLocal.other.usd;
          const rhs = fableLimitPoints - used + codePoints;
          const det = -a * d - b * a;
          if (Math.abs(det) > 1e-9) {
            const x = (codePoints * -d - b * rhs) / det;
            const yy = (a * rhs - a * codePoints) / det;
            if (x > 0 && yy > 0) {
              const r = x / yy;
              if (r >= 0.25 && r <= 8) {
                learned = clampWeight(r);
                weight = learned;
                y = yy;
              }
            }
          }
        }
      } else if (all > 0.01) {
        // 云端不全是 Fable：云端的 Fable 先算给 Cowork，够了 Cowork 就全是 Fable，剩下的才算别的云端入口（对话、claude_duet…）。
        // 以前按 Cowork 在云端各入口里的占比摊，只要有别的入口，Cowork 必然被分走一点：本机 12-03 下午 claude_duet 占 1%，
        // 云端 Fable 11.46 点、Cowork 11.47 点几乎相等，按比例却算成 96% Fable，图例里又多出一小段「Cowork · Opus」（3.0.5 修）。
        // 代价：要是别的入口用了不少 Fable、Cowork 反而用 Opus，这样会把 Cowork 的 Fable 算多。
        // 误差：Cowork 和 Claude Code 的份额各差最多 0.5% × 周额度；学到的 Fable 倍数前后会差 5% 上下（本机 12-03 先后解出 2.105、1.991），
        // 本机 Fable 折出的点数也跟着差这么多。Opus 只算超出这些误差的部分，不然读数一抖就冒出一小段「Cowork · Opus」。
        const localCowork = y ? (coworkLocal.fable.usd * weight + coworkLocal.other.usd) * y : 0;
        const coworkCloud = Math.max(0, coworkPoints - localCowork);
        const localFablePoints = y ? localFableUsd * weight * y : 0;
        const noise = 0.01 * used + 0.05 * localFablePoints + 0.05;
        if (coworkCloud > 0.01) fableShare = Math.min(1, Math.max(0, (cloudFable + noise) / coworkCloud));
      }
    }
  }

  const usdPerPoint = y ? 1 / y : null;
  const localCoworkUsd = coworkLocal.fable.usd + coworkLocal.other.usd;
  // 本机这周有虚拟机里的 Cowork、却还折不成点数（Claude Code 这周用得太少，比例不稳）：扣不掉，这次不记，等比例出来再记。
  if (!y && localCoworkUsd > 0) return null;
  const localCoworkPoints = y ? (coworkLocal.fable.usd * weight + coworkLocal.other.usd) * y : 0;
  // 本机 Cowork 的日志已经记过了，从官方的 Cowork 点数里扣掉，剩下的才是云端的。
  const points = Math.max(0, coworkPoints - localCoworkPoints);
  const fablePoints = fableShare === null ? null : points * fableShare;

  const mix = local?.mix || emptyPair();
  const fablePerToken = perToken(mix.fable);
  const otherPerToken = perToken(mix.other);
  const calibration = usdPerPoint || tokensPerPoint
    ? {
        usdPerPoint,
        // 只记真有依据的倍数（这次解出来的或以前学到的）；都没有时留空，日后学到了旧日子也能跟着改。
        fableWeight: learned || (known ? clampWeight(known) : null),
        tokensPerPoint,
        // 某一类型号近 30 天本机没用过时，借另一类的比例（会偏，但比没有强）。
        usdPerToken: fablePerToken || otherPerToken
          ? { fable: fablePerToken || otherPerToken, other: otherPerToken || fablePerToken }
          : null
      }
    : null;
  return { points, fablePoints, calibration, learnedWeight: learned };
}

function clampWeight(value) {
  return Math.min(8, Math.max(0.25, value));
}

function emptyStore() {
  // weekSplit（3.0.5）：本周的天都按本周最新的 Fable 占比分，见 recordSample。
  // segment（3.0.6）：本周期里最近一次周中归零的时间，没有就 null；lastAt：上一次读数的时间，补记时从这里摊起。
  return { version: STORE_VERSION, window: null, segment: null, lastAt: null, weekSplit: false, seen: { total: 0, fable: null }, weight: null, latest: null, days: {} };
}

function normalizePerToken(raw) {
  const fable = positive(raw?.fable);
  const other = positive(raw?.other);
  return fable || other ? { fable: fable || other, other: other || fable } : null;
}

// 换算比例：usdPerPoint 是其他型号（Opus 等）每点多少美元，Fable 每点 = usdPerPoint ÷ fableWeight；
// usdPerToken 是两类型号每个 token 多少美元；tokensPerPoint 只在型号未定、又没有费用时兜底（3.0.2 的算法）。
function normalizeCalibration(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const weight = positive(raw.fableWeight);
  const out = {
    usdPerPoint: positive(raw.usdPerPoint),
    fableWeight: weight ? clampWeight(weight) : null,
    tokensPerPoint: positive(raw.tokensPerPoint),
    usdPerToken: normalizePerToken(raw.usdPerToken)
  };
  return out.usdPerPoint || out.tokensPerPoint ? out : null;
}

function clampShare(value) {
  const number = finite(value);
  return number === null ? null : Math.min(1, Math.max(0, number));
}

function normalizeStore(raw) {
  const store = emptyStore();
  if (!raw || typeof raw !== 'object') return store;
  store.window = finite(raw.window);
  const v2 = raw.version === STORE_VERSION;
  if (v2) {
    store.weekSplit = raw.weekSplit === true;
    store.segment = store.window === null ? null : finite(raw.segment);
    store.lastAt = finite(raw.lastAt);
    store.seen.total = Math.max(0, finite(raw.seen?.total) || 0);
    const seenFable = finite(raw.seen?.fable);
    store.seen.fable = seenFable === null ? null : Math.min(store.seen.total, Math.max(0, seenFable));
    const weight = positive(raw.weight);
    store.weight = weight ? clampWeight(weight) : null;
    const latest = normalizeCalibration(raw.latest);
    const share = clampShare(raw.latest?.fableShare);
    if (latest || share !== null) {
      store.latest = { ...(latest || { usdPerPoint: null, fableWeight: null, tokensPerPoint: null, usdPerToken: null }), fableShare: share };
    }
  } else {
    // 3.0.2 的存档（version 1）：没分型号。已记的点数先算作「型号未定」，
    // 下一次读到 Fable 限额时按那时的 Fable 占比分（见 estimateForDay）。
    store.seen.total = Math.max(0, finite(raw.points) || 0);
    const latest = normalizeCalibration(raw.ratio);
    if (latest) store.latest = { ...latest, fableShare: null };
  }
  for (const [day, value] of Object.entries(raw.days || {})) {
    const points = finite(value?.points);
    if (!ISO_DAY.test(day) || !(points > 0)) continue;
    const entry = { points, fable: 0, unsplit: points };
    if (v2) {
      entry.fable = Math.min(points, Math.max(0, finite(value.fable) || 0));
      entry.unsplit = Math.min(points - entry.fable, Math.max(0, finite(value.unsplit) || 0));
      // 这一天型号未定的点数里 Fable 占多少（3.0.6 按天分，splitDays 记的）。
      const share = clampShare(value.share);
      if (share !== null && entry.unsplit > 0) entry.share = share;
    }
    const calibration = normalizeCalibration(value);
    if (calibration) Object.assign(entry, calibration);
    store.days[day] = entry;
  }
  return store;
}

function close(left, right) {
  if (!left && !right) return true;
  return Boolean(left && right && Math.abs(left - right) / right <= 0.05);
}

function sameCalibration(left, right) {
  return close(left?.usdPerPoint, right?.usdPerPoint)
    && close(left?.fableWeight, right?.fableWeight)
    && close(left?.tokensPerPoint, right?.tokensPerPoint)
    && close(left?.usdPerToken?.fable, right?.usdPerToken?.fable)
    && close(left?.usdPerToken?.other, right?.usdPerToken?.other);
}

function stampCalibration(entry, calibration) {
  entry.usdPerPoint = calibration?.usdPerPoint || null;
  entry.fableWeight = calibration?.fableWeight || null;
  entry.tokensPerPoint = calibration?.tokensPerPoint || null;
  entry.usdPerToken = calibration?.usdPerToken || null;
}

/**
 * 记一次读数。返回 { changed: 存档要不要写, daysChanged: 某天的估算变了没有（要重画 Token 活动） }。
 * @param store normalizeStore 的结果（就地修改）
 * @param sample.windowStart 本周周期的开始时间（毫秒）
 * @param sample.points 云端 Cowork 占周额度的点数（estimateSample 的 points）
 * @param sample.fablePoints 其中 Fable 的点数，不知道就 null
 * @param sample.day 读数所在的本地日期
 * @param sample.calibration estimateSample 的 calibration（可为 null）
 * @param sample.learnedWeight 这次解出来的 Fable 倍数（可为 null），存下来给以后型号混用的周用
 * @param sample.segmentStart 本周期里最近一次周中归零的时间（segmentStartOf 的结果，等于周期开始就是没归零过）（3.0.6）
 * @param sample.at 这次读数的时间（毫秒）
 * @param sample.shapeFor (since) => { 'YYYY-MM-DD': 点数 }：涨幅跨了几天时按它分到各天（cloudUsageByDay），没有就全记在 day（3.0.6）
 */
function recordSample(store, {
  windowStart, segmentStart = null, points, fablePoints = null, day, at = Date.now(), calibration = null, learnedWeight = null, shapeFor = null
}) {
  const value = finite(points);
  if (value === null || !ISO_DAY.test(String(day || ''))) return { changed: false, daysChanged: false };
  let changed = false;
  let daysChanged = false;
  // 这次从 0 记起时，读到的点数是从什么时候开始累计的（补记摊回各天用）。
  let freshSince = null;
  const window = finite(windowStart);
  // 接口每次给的周期开始时间小数秒都不一样（…800998、…800763），相差 10 分钟以内算同一周。
  const sameWindow = window !== null && store.window !== null && Math.abs(window - store.window) < WINDOW_TOLERANCE_MS;
  if (window !== null && !sameWindow) {
    // 新的一周：上一周的点数按它最后的 Fable 占比定下来，再从 0 算起（第一次看到这个周期时，之前几天的点数按 shapeFor 摊回去）。
    if (store.window !== null && freezeWeek(store)) daysChanged = true;
    store.window = window;
    store.segment = null;
    store.seen = { total: 0, fable: 0 };
    store.weekSplit = true;
    changed = true;
    freshSince = window;
  } else if (window !== null && !store.weekSplit) {
    // 3.0.3、3.0.4 按天记型号：某次读数的 Fable 点数低于见过的最高值（取整、倍数抖动），那次的涨幅就整段记成 Opus，改不回来。
    // 升级后把本周的天改回型号未定，统一按本周最新的占比分。
    const from = localDay(store.window);
    for (const [day, entry] of Object.entries(store.days)) {
      if (day < from || entry.unsplit === entry.points) continue;
      entry.fable = 0;
      entry.unsplit = entry.points;
      daysChanged = true;
    }
    store.weekSplit = true;
    changed = true;
  }
  // 周中归零（3.0.6）：各入口的份额也从 0 重新算，「只记比最高值多出来的部分」要从 0 重新比。
  // 归零前的点数按那时最后的 Fable 占比定下来（这次读数的占比是归零以后的，下面才更新）。
  const segment = finite(segmentStart);
  if (window !== null && segment !== null && segment > window + WINDOW_TOLERANCE_MS
    && (store.segment === null || segment - store.segment > RESTART_TOLERANCE_MS)) {
    // 从 3.0.5 升级时：旧版认不出归零，归零以后比旧最高值多出来的那点已经记在归零之后的日子里（本机 12-08 记了 1.1 点，比例也是歪的）。
    // 下面会按这次的读数把归零以后的整个重记一遍，这些先去掉，免得记两遍。正常运行时归零一确认就到这里，那些日子还没有记录。
    const restartDay = localDay(segment);
    for (const [day, entry] of Object.entries(store.days)) {
      if (day <= restartDay || !(entry.unsplit > 0)) continue;
      entry.points = round3(entry.points - entry.unsplit);
      entry.unsplit = 0;
      delete entry.share;
      if (!(entry.points > 0.0005)) delete store.days[day];
      daysChanged = true;
    }
    if (freezeWeek(store)) daysChanged = true;
    store.segment = segment;
    store.seen = { total: 0, fable: 0 };
    changed = true;
    freshSince = segment;
  }
  const learned = positive(learnedWeight);
  if (learned && !close(store.weight, learned)) {
    store.weight = clampWeight(learned);
    changed = true;
  }
  const fableNow = finite(fablePoints) === null ? null : Math.min(Math.max(0, value), Math.max(0, Number(fablePoints)));
  const shareNow = fableNow !== null && value > 0 ? fableNow / value : null;
  const nextCalibration = normalizeCalibration(calibration);
  if (nextCalibration || shareNow !== null) {
    const before = store.latest;
    const next = {
      ...(nextCalibration || {
        usdPerPoint: before?.usdPerPoint || null,
        fableWeight: before?.fableWeight || null,
        tokensPerPoint: before?.tokensPerPoint || null,
        usdPerToken: before?.usdPerToken || null
      }),
      fableShare: shareNow !== null ? shareNow : before?.fableShare ?? null
    };
    store.latest = next;
    // 3.0.5：份额变了 0.5% 就存（以前 2%：本机存着的 98.1% 改成 100% 时存不下来，重启后又是 98.1%）。
    const shareMoved = Math.abs((before?.fableShare ?? -1) - (next.fableShare ?? -1)) > 0.005;
    if (!before || !sameCalibration(before, next) || shareMoved) {
      changed = true;
      // 型号未定的点数按最新的 Fable 占比分、没记比例的天按最新的比例算：这些天要跟着重画。
      const affected = Object.values(store.days).some((entry) => entry.unsplit > 0 || !(entry.usdPerPoint || entry.tokensPerPoint));
      if (affected) daysChanged = true;
    }
    // 今天还在累计：今天这一项跟着用最新的比例（差 5% 以内不算变）。
    const todayEntry = store.days[day];
    if (todayEntry && nextCalibration && !sameCalibration(todayEntry, next)) {
      stampCalibration(todayEntry, next);
      changed = true;
      daysChanged = true;
    }
  }
  // 份额和百分比都是取整后的数，读数会上下抖；只记比见过的最高值多出来的部分。
  // 型号（3.0.5 起）：本周的涨幅一律先记作型号未定，按本周最新的 Fable 占比分（estimateForDay），一周结束才定下来（freezeWeek）。
  // 官方的数都是整周累计的，按周分比按每次涨幅分稳：单次读数抖一下，下一次就改回来。
  if (fableNow !== null) store.seen.fable = Math.min(value, Math.max(store.seen.fable || 0, fableNow));
  const delta = value - store.seen.total;
  if (delta > 0.005) {
    // 从上一次读数（或这次从 0 记起的时间）到现在跨了几天：按这几天的云端用量分（3.0.6）。
    const floor = Math.max(finite(store.window) ?? -Infinity, finite(store.segment) ?? -Infinity);
    const lastAt = finite(store.lastAt);
    const since = freshSince ?? (lastAt === null ? null : Math.max(lastAt, floor));
    const calibrated = store.latest && (store.latest.usdPerPoint || store.latest.tokensPerPoint);
    for (const [target, share] of spreadOver(since, day, shapeFor)) {
      const entry = store.days[target] || { points: 0, fable: 0, unsplit: 0 };
      entry.unsplit = round3(entry.unsplit + delta * share);
      entry.points = round3(entry.points + delta * share);
      // 以前的天已经有当天的比例就不动；今天和新补的天用最新的。
      if (calibrated && (target === day || !(entry.usdPerPoint || entry.tokensPerPoint))) stampCalibration(entry, store.latest);
      store.days[target] = entry;
    }
    store.seen.total = value;
    changed = true;
    daysChanged = true;
  }
  // 上一次读数的时间：挪了 15 分钟以上、或者这次本来就要写存档时才更新（每 5 分钟写一次没必要）。
  const time = finite(at);
  if (time !== null && (changed || store.lastAt === null || time - store.lastAt >= LAST_AT_SAVE_MS)) {
    store.lastAt = time;
    changed = true;
  }
  const days = Object.keys(store.days).sort();
  for (const old of days.slice(0, Math.max(0, days.length - MAX_DAYS))) {
    delete store.days[old];
    changed = true;
  }
  return { changed, daysChanged };
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function localDay(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 一次涨幅分到哪几天：[[日期, 比例], …]。没跨天、没有形状、形状里这几天都是 0 时全记在 day。
function spreadOver(since, day, shapeFor) {
  const start = finite(since);
  if (start === null || typeof shapeFor !== 'function') return [[day, 1]];
  const from = localDay(start);
  if (from >= day) return [[day, 1]];
  let shape = null;
  try {
    shape = shapeFor(start);
  } catch {
    shape = null;
  }
  const parts = Object.entries(shape || {})
    .map(([target, points]) => [target, finite(points)])
    .filter(([target, points]) => ISO_DAY.test(target) && target >= from && target <= day && points !== null && points > 0);
  const sum = parts.reduce((total, [, points]) => total + points, 0);
  if (!(sum > 0)) return [[day, 1]];
  return parts.sort(([left], [right]) => left.localeCompare(right)).map(([target, points]) => [target, points / sum]);
}

// 一周结束：这一周型号未定的点数按这一周最后读到的 Fable 占比分好、定下来。
// 3.0.6 起按天分：哪天记了自己的比例（splitDays）就按它，没记的按这一周最后的占比。
function freezeWeek(store) {
  const latest = finite(store.latest?.fableShare);
  let frozen = false;
  for (const entry of Object.values(store.days)) {
    if (!(entry.unsplit > 0)) continue;
    const share = finite(entry.share) ?? latest;
    if (share === null) continue;
    entry.fable = round3(Math.min(entry.points, entry.fable + entry.unsplit * share));
    entry.unsplit = 0;
    delete entry.share;
    frozen = true;
  }
  return frozen;
}

/**
 * 某一天的估算：{ points, tokens, costUsd, parts: [{ key, points, tokens, costUsd }] }。
 * 换算比例用当天记下的（没有就用最新的）；型号未定的点数按最新的 Fable 占比分，一直不知道就单列一段「型号未定」。
 */
function estimateForDay(store, day) {
  const entry = store?.days?.[day];
  if (!entry || !(entry.points > 0)) return null;
  const latest = store.latest || {};
  const usdPerPoint = entry.usdPerPoint || latest.usdPerPoint || null;
  const weight = entry.fableWeight || latest.fableWeight || store.weight || 1;
  const tokensPerPoint = entry.tokensPerPoint || latest.tokensPerPoint || null;
  const usdPerToken = entry.usdPerToken || latest.usdPerToken || null;
  // 这一天自己的比例（3.0.6 按天分），没有就按本周最新的占比。
  const share = finite(entry.share) ?? finite(latest.fableShare);
  const unsplit = Math.max(0, Number(entry.unsplit) || 0);
  const fablePoints = Math.max(0, Number(entry.fable) || 0) + (share !== null ? unsplit * share : 0);
  const unknownPoints = share !== null ? 0 : unsplit;
  const opusPoints = Math.max(0, entry.points - fablePoints - unknownPoints);
  const parts = [
    { key: COWORK_FABLE_KEY, points: fablePoints, usd: usdPerPoint ? usdPerPoint / weight : null, rate: usdPerToken?.fable },
    { key: COWORK_OPUS_KEY, points: opusPoints, usd: usdPerPoint, rate: usdPerToken?.other },
    // 型号未定：费用按其他型号的比例，token 按本机 Claude Code 这一周的整体比例（3.0.2 的算法）。
    { key: COWORK_MODEL_KEY, points: unknownPoints, usd: usdPerPoint, rate: null }
  ]
    .filter((part) => part.points > 0.0005)
    .map((part) => {
      const costUsd = part.usd ? part.points * part.usd : null;
      let tokens = 0;
      if (costUsd !== null && part.rate) tokens = Math.round(costUsd / part.rate);
      else if (tokensPerPoint) tokens = Math.round(part.points * tokensPerPoint);
      return { key: part.key, points: round3(part.points), tokens, costUsd };
    });
  const costs = parts.map((part) => part.costUsd).filter((cost) => cost !== null);
  return {
    points: entry.points,
    tokens: parts.reduce((sum, part) => sum + part.tokens, 0),
    costUsd: costs.length ? costs.reduce((sum, cost) => sum + cost, 0) : null,
    parts
  };
}

// 把估算并进一份日汇总（Token 活动的 days 或存档的 history.days 里的一项）。
function applyToDay(input, estimate) {
  if (!estimate || !(estimate.tokens > 0)) return input;
  // 已经并过一次的（同一份数据再并一次）先把上次的减掉，免得翻倍。
  const previous = input.coworkEstimate;
  const day = previous ? {
    ...input,
    value: Math.max(0, (Number(input.value) || 0) - (Number(previous.value) || 0)),
    tokens: Math.max(0, (Number(input.tokens) || 0) - (Number(previous.tokens) || 0)),
    costUsd: (Number(input.costUsd) || 0) - (Number(previous.costUsd) || 0),
    ...(Number.isFinite(Number(input.costUsdHigh)) ? { costUsdHigh: Number(input.costUsdHigh) - (Number(previous.costUsd) || 0) } : {})
  } : input;
  const ratio = day.tokens > 0 && Number(day.value) > 0 ? Number(day.value) / day.tokens : 1;
  const models = (Array.isArray(day.models) ? day.models : []).filter((model) => !isCoworkKey(model?.model));
  const parts = (estimate.parts || []).filter((part) => part.tokens > 0);
  for (const part of parts) {
    models.push({ model: part.key, value: part.tokens, costUsd: part.costUsd, estimated: true });
  }
  models.sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0));
  const costUsd = estimate.costUsd || 0;
  return {
    ...day,
    value: Math.round((Number(day.value) || 0) + estimate.tokens * ratio),
    tokens: (Number(day.tokens) || 0) + estimate.tokens,
    costUsd: (Number(day.costUsd) || 0) + costUsd,
    ...(Number.isFinite(Number(day.costUsdHigh)) ? { costUsdHigh: Number(day.costUsdHigh) + costUsd } : {}),
    models,
    coworkEstimate: {
      tokens: estimate.tokens,
      value: Math.round(estimate.tokens * ratio),
      points: Math.round(estimate.points * 100) / 100,
      costUsd,
      parts: parts.map((part) => ({ key: part.key, points: Math.round(part.points * 100) / 100, tokens: part.tokens }))
    }
  };
}

function emptyDay(day) {
  return {
    day,
    value: 0,
    tokens: 0,
    ioTokens: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    costUsd: 0,
    unpricedTokens: 0,
    unpricedModels: [],
    threads: 0,
    models: [],
    projects: [],
    hours: new Array(24).fill(0)
  };
}

// 并进一份日汇总列表：已有的天叠上去，没有本机用量、只有 Cowork 的天补一项。只管 [fromDay, toDay) 里的天。
function mergeIntoDays(days, store, { fromDay = '0000-00-00', toDay = '9999-99-99' } = {}) {
  const list = Array.isArray(days) ? days : [];
  const byDay = new Map(list.map((item) => [item.day, item]));
  for (const day of Object.keys(store?.days || {})) {
    if (day < fromDay || day >= toDay || byDay.has(day)) continue;
    if (!(estimateForDay(store, day)?.tokens > 0)) continue;
    byDay.set(day, emptyDay(day));
  }
  return [...byDay.values()]
    .map((item) => (item.day >= fromDay && item.day < toDay ? applyToDay(item, estimateForDay(store, item.day)) : item))
    .sort((a, b) => a.day.localeCompare(b.day));
}

module.exports = {
  COWORK_FABLE_KEY,
  COWORK_MODEL_KEY,
  COWORK_OPUS_KEY,
  applyToDay,
  cloudByDay,
  cloudUsageByDay,
  emptyStore,
  estimateForDay,
  estimateSample,
  findCycleRestart,
  isCoworkKey,
  mergeIntoDays,
  modelClass,
  normalizeStore,
  pendingCycleDrop,
  recordSample,
  segmentStartOf,
  splitDays,
  summarizeLocal,
  surfacePoints
};
