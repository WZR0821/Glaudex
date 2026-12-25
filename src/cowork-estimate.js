'use strict';

// 云端用量估算：对话、Cowork 等不在本机留日志的入口，合成一项（3.0.8）。
//
// 这些入口在云端跑，本机没有记录，官方用量接口只给百分比：
//   seven_day_breakdown：本周各入口（Claude Code、对话、Cowork、Claude Duet、其他）各占本周用量的百分比（整数）。
// 换算办法（下面的「点」= 周额度的 1%）：
//   1. 云端的点数 = Claude Code 以外各入口的份额 × 周已用的精确百分比，加起来，
//      再减去本机 Cowork（虚拟机里跑的、本机有日志，官方算在 Cowork 里）折出的点数；
//   2. 每点多少美元：本机 Claude Code 这一周的等价 API 费用 ÷ 官方给 Claude Code 的点数
//      （Fable 每美元扣的额度约是其他型号的 2 倍，按存档里学到的倍数折，没学到过按 2）；
//   3. token 数：点数 × 本机 Claude Code 这一周「每点多少 token」。云端这一段在图里占的高度，
//      大致就是它占周额度的比例，和本机的柱子可以直接比。
// 都是估算：份额是取整后的整数，每次读数有 ±0.5% × 周已用 的误差。
//
// 沿革：
//   3.0.2 只算 Cowork 一行；3.0.3–3.0.7 再拆成 Fable / Opus 两段（按周分、按天分、留不留余量，改了四版）。
//   3.0.8：用户说的用量一直在「对话」那一行（12-11 本周对话占 12%、约 10 点，Cowork 是 0%），应用只盯 Cowork，
//   所以一直不显示、不更新。改成 Claude Code 以外的入口全算，合成一项，不再分型号（用户原话「只显示综合的用量，不分模型了」）。
//   以前存档里分好型号的天照旧按当时的比例折 token（数字不变），显示时并成一项。
// 周中归零（3.0.6）：用了重置卡，周额度会在同一个周期里掉回 0，重置时间和周期开始时间都不变，各入口的份额也从 0 重新算。
//   从额度采样里认出来（findCycleRestart），之后从 0 记起；本机用量也从归零时刻算起，不然换算比例把归零前的本机用量也算进去。
// 补记摊回各天（3.0.6）：一次读数比上一次多出来的点数，要是跨了几天（应用关着、刚认出归零、刚升级），
//   按这几天周额度的涨幅减去本机日志折出的点数分到各天（cloudUsageByDay），不全记在今天。

const COWORK_MODEL_KEY = 'glaudex:cowork-estimate';
// 本机有日志的入口：它的用量已经在 Token 活动里，不算云端。
const LOCAL_SURFACE_KEY = 'claude_code';
const STORE_VERSION = 3;
const MIN_CALIBRATION_POINTS = 0.5;
// Fable 每美元扣的额度是其他型号的几倍：存档里没有学到过的倍数时用（本机 12 月几次解出来 1.86–2.2）。
const DEFAULT_FABLE_WEIGHT = 2;
const WINDOW_TOLERANCE_MS = 10 * 60 * 1000;
// 周中归零：同一个周期里周额度一次掉了这么多点、下一次读数没有弹回去，才算用了重置卡（单次读数抽风掉到 0 不算）。
const RESTART_DROP_POINTS = 10;
// 同一次归零前后两次认出来的时间差这么多以内算同一次（采样压缩、补读不会让它变，留个余量）。
const RESTART_TOLERANCE_MS = 60 * 60 * 1000;
// lastAt 挪动这么多才写存档：每 5 分钟读一次额度，不必每次都写。
const LAST_AT_SAVE_MS = 15 * 60 * 1000;
// 整数读数重建曲线时，两次读数隔这么久以内的跳变才当成「刚过整数」。
const TICK_GAP_MS = 15 * 60 * 1000;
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

// 以前分型号时的两个名字（glaudex:cowork-estimate:fable / :opus）也认，旧的快照里可能还有。
function isCoworkKey(name) {
  return typeof name === 'string' && (name === COWORK_MODEL_KEY || name.startsWith(`${COWORK_MODEL_KEY}:`));
}

// 型号归哪一类：Fable（Mythos 是同一个型号的别名）单独一类，其余（Opus、Sonnet…）一类。
function modelClass(model) {
  return /fable|mythos/i.test(String(model || '')) ? 'fable' : 'other';
}

function rowPoints(row, weeklyWindow) {
  const ofLimit = finite(row?.limitPercent);
  if (ofLimit !== null && (row.preciseLimit || !Number.isInteger(ofLimit))) return Math.max(0, ofLimit);
  const share = finite(row?.sharePercent);
  const used = finite(weeklyWindow?.usedPrecise ?? weeklyWindow?.usedPercent);
  if (share !== null && used !== null) return Math.max(0, (share / 100) * used);
  return ofLimit === null ? null : Math.max(0, ofLimit);
}

// 将入口明细与同一时刻的周额度配对。接口若返回了较早的明细，直接使用
// 明细自身的绝对点数，避免把当时的份额乘上现在的周用量。
function cloudObservation(usage, fetchedAt, history) {
  const breakdown = usage?.surfaceBreakdown;
  const week = usage?.secondaryWindow;
  if (!breakdown?.rows?.length || !week || week.stale || !positive(fetchedAt)) return null;
  const windowStart = breakdown.windowStart || (week.resetAt && week.resetAt - 7 * 86_400_000);
  const at = Math.min(breakdown.asOf || fetchedAt, fetchedAt);
  if (!windowStart || at < windowStart || (week.resetAt && at >= week.resetAt)) return null;
  const delayed = fetchedAt - at > 5 * 60_000;
  const samples = history.filter((sample) => sample.t <= at);
  let weekly = week;
  if (delayed) {
    weekly = {};
    const nearby = history.filter(sample => sample.t >= windowStart && sample.t <= fetchedAt
      && Math.abs(at - sample.t) <= 15 * 60_000 && finite(sample.week) !== null && sameCycleSample(sample, week.resetAt))
      .sort((a, b) => Math.abs(at - a.t) - Math.abs(at - b.t))[0];
    // 同刻小数优于隔了一段时间的整数，也优于逐行取整后相加。
    if (finite(nearby?.wp) !== null || breakdown.rows.some((row) => finite(row.limitPercent) === null)) {
      if (!nearby) return null;
      weekly = { usedPrecise: nearby.wp, usedPercent: nearby.week };
    }
  }
  if (!delayed && samples.at(-1)?.t !== at) {
    samples.push({ t: at, week: week.usedPercent, wp: week.usedPrecise, weekReset: week.resetAt });
  }
  return { breakdown, weekly, windowStart, at, samples, resetAt: week.resetAt };
}

// 入口点数优先取精确绝对值，再取份额 × 周已用，最后才用绝对整数。
function surfacePoints(breakdown, weeklyWindow, key) {
  const row = (Array.isArray(breakdown?.rows) ? breakdown.rows : []).find((item) => item?.key === key);
  return row ? rowPoints(row, weeklyWindow) : null;
}

// 以周额度百分点计。份额取整约 ±0.5 个百分点，拆成多行相加时误差也会相加。
// 入口齐全时，非 Code 的总量又等于周总量减 Code。两个区间取交集，
// 可以把 Chat、Cowork、Duet 等多行累积的舍入误差压到一行以内。
function rowRange(row, weekly) {
  const points = rowPoints(row, weekly);
  if (points === null) return null;
  const share = finite(row.sharePercent);
  const used = finite(weekly?.usedPrecise ?? weekly?.usedPercent);
  const absolute = finite(row.limitPercent);
  if (row.preciseLimit || (absolute !== null && !Number.isInteger(absolute))) {
    return { low: points, high: points, points };
  }
  if (share === null || used === null) {
    // 只有绝对整数时兼容向上取整与四舍五入。
    return { low: Math.max(0, points - 1), high: points + 0.5, points };
  }
  const margin = Number.isInteger(share) && !row.preciseShare ? 0.5 : 0;
  const minUsed = finite(weekly.usedPrecise) === null ? Math.max(0, used - 1) : used;
  return {
    low: minUsed * Math.max(0, share - margin) / 100,
    high: used * Math.min(100, share + margin) / 100,
    points
  };
}

function cloudRange(breakdown, weekly) {
  const rows = Array.isArray(breakdown?.rows) ? breakdown.rows.filter(Boolean) : [];
  if (!rows.length) return null;
  const parts = rows.filter((r) => r.key !== LOCAL_SURFACE_KEY);
  const result = { low: 0, high: 0, points: 0 };
  for (const row of parts) {
    const range = rowRange(row, weekly);
    if (!range) return null;
    for (const key of ['low', 'high', 'points']) result[key] += range[key];
  }
  const used = finite(weekly?.usedPrecise);
  const code = rows.find((r) => r.key === LOCAL_SURFACE_KEY);
  const complete = result.points > 0 && code && used !== null && rows.every((r) => finite(r.sharePercent) !== null)
    && Math.abs(rows.reduce((sum, r) => sum + Number(r.sharePercent), 0) - 100) <= 1;
  if (complete) {
    const local = rowRange(code, weekly);
    const low = Math.max(result.low, used - local.high);
    const high = Math.min(result.high, used - local.low);
    if (low <= high + 1e-9) {
      // 总和恰好 100 时保留中心值。舍入后为 99 / 101 时取可行区间中点。
      const center = Math.abs(used - local.points - result.points) < 1e-9 ? result.points : (low + high) / 2;
      return { low, high: Math.max(low, high), points: Math.max(low, Math.min(high, center)) };
    }
  }
  return result;
}

function cloudSurfacePoints(breakdown, weekly, lowerBound = false) {
  const range = cloudRange(breakdown, weekly);
  return range ? (lowerBound ? range.low : range.points) : null;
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
 *   coworkLocal 本周本机 Cowork（虚拟机）的等价费用和 token——官方把它算在 Cowork 里，要从云端的点数里扣掉
 *   mix         近 30 天两类型号各自的等价费用和 token（以前分好型号的天折 token 用）
 * 未定价记录仍有真实 token，但含有它的费用合计不能用于换算。
 */
function summarizeLocal(entries, { weekStart, weekEnd = Infinity, mixFrom = -Infinity, costOf, isLocalCowork = () => false }) {
  const out = { code: emptyPair(), coworkLocal: emptyPair(), mix: emptyPair() };
  for (const entry of entries || []) {
    const ts = Number(entry?.ts);
    if (!Number.isFinite(ts)) continue;
    const inWeek = weekStart !== null && weekStart !== undefined && ts >= weekStart && ts <= weekEnd;
    if (!inWeek && ts < mixFrom) continue;
    const cost = costOf(entry);
    const priced = cost !== null && cost !== undefined && Number.isFinite(Number(cost));
    const tokens = Math.max(0, Number(entry.tokens) || 0);
    const kind = modelClass(entry.model);
    if (ts >= mixFrom && ts <= weekEnd && priced) {
      out.mix[kind].usd += Number(cost);
      out.mix[kind].tokens += tokens;
    }
    if (inWeek) {
      const target = isLocalCowork(entry) ? out.coworkLocal : out.code;
      if (priced) target[kind].usd += Number(cost);
      else if (tokens > 0) target.unpriced = true;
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

/**
 * 一条累计曲线每天涨了多少：{ 天: 涨了多少 }，只含涨了的天。
 * valueOf 取值（有小数用小数）；exactOf 这次读数是不是官方的小数（3.0.7 起采样里另存，以前只有整数）。
 *
 * 重建：官方的整数是向上取整的（85.3% 给 86），一次读数只说明真实值在 (n − 1, n]，直接拿整数相减，一天两头最多差 1 点。
 * 但整数刚跳上去的那次读数（上一次还是 n − 1，五分钟以后是 n），真实值刚过 n − 1：这些「跳变」几乎是准的。
 * 所以用小数读数和跳变点作锚点（相隔超过 TICK_GAP_MS、或一次跳了不止 1 的，只知道在这一格里，取 n − 0.5），
 * 锚点之间按时间线性插，再夹在前后读数给的范围里；一天的涨幅 = 当天结束时的值 − 开始时的值。
 * 归零（restartIndexes）处分段：新的一段从归零前那次读数的时间、值 0 起算，各段的涨幅接着累加。
 * 夹在小数中间、偶尔缺小数的读数跳过（累计曲线少一个点不丢总数）。
 */
function growthByDay(list, start, valueOf, exactOf = () => false) {
  const valued = list.filter((sample) => valueOf(sample) !== null);
  const exactAt = valued.map((sample) => Boolean(exactOf(sample)));
  const firstExact = exactAt.indexOf(true);
  const lastExact = exactAt.lastIndexOf(true);
  const kept = valued.filter((_, index) => exactAt[index] || index < firstExact || index > lastExact || firstExact === -1);
  const growth = {};
  if (!kept.length) return growth;
  const restarts = restartIndexes(kept, valueOf);

  // 分段：每段 { samples: [{ t, value, exact }], anchors: [{ t, value, exact }] }
  const segments = [];
  for (const [index, sample] of kept.entries()) {
    const point = { t: Number(sample.t), value: valueOf(sample), exact: Boolean(exactOf(sample)) };
    if (!segments.length || restarts.has(index)) {
      const from = segments.length ? { t: Number(kept[index - 1].t), value: 0, exact: true } : null;
      segments.push({ samples: from ? [from] : [], anchors: [] });
    }
    segments[segments.length - 1].samples.push(point);
  }
  for (const segment of segments) {
    let high = null;
    let highAt = null;
    for (const point of segment.samples) {
      if (point.exact) {
        segment.anchors.push({ t: point.t, value: point.value, exact: true });
      } else if (high === null) {
        segment.anchors.push({ t: point.t, value: Math.max(0, point.value - 0.5), exact: false });
      } else if (point.value - 1 >= high - 1e-9) {
        const tight = point.value - high <= 1 + 1e-9 && point.t - highAt <= TICK_GAP_MS;
        segment.anchors.push({ t: point.t, value: Math.max(0, point.value - (tight ? 1 : 0.5)), exact: false });
      }
      if (high === null || point.value >= high) high = point.value;
      highAt = point.t;
    }
    // 锚点不往回走：整数推出来的锚点不高于它后面的小数读数（小数为准），然后从前往后取不减。
    let cap = Infinity;
    for (let index = segment.anchors.length - 1; index >= 0; index -= 1) {
      const anchor = segment.anchors[index];
      if (anchor.exact) cap = Math.min(cap, anchor.value);
      else anchor.value = Math.min(anchor.value, cap);
    }
    let top = -Infinity;
    for (const anchor of segment.anchors) {
      top = Math.max(top, anchor.value);
      anchor.value = top;
    }
    segment.start = segment.samples[0].t;
    segment.end = segment.samples[segment.samples.length - 1].t;
  }

  // 一段里某一刻的值：锚点之间线性插，再夹在前后读数给的范围里。
  const valueAt = (segment, t) => {
    const { anchors, samples } = segment;
    let value;
    if (!anchors.length) value = 0;
    else if (t <= anchors[0].t) value = anchors[0].value;
    else if (t >= anchors[anchors.length - 1].t) {
      // 最后一个锚点以后又有整数读数、没再跳：只知道在那一格里，取中间（不然一直停在跳变那一刻的值，少算最多 1 点）。
      const lastAnchor = anchors[anchors.length - 1];
      const latest = [...samples].reverse().find((point) => point.t <= t);
      value = latest && !latest.exact && latest.t > lastAnchor.t ? Math.max(lastAnchor.value, latest.value - 0.5) : lastAnchor.value;
    } else {
      const after = anchors.findIndex((anchor) => anchor.t >= t);
      const left = anchors[after - 1];
      const right = anchors[after];
      value = right.t === left.t ? right.value : left.value + ((right.value - left.value) * (t - left.t)) / (right.t - left.t);
    }
    const before = [...samples].reverse().find((point) => point.t <= t);
    const after = samples.find((point) => point.t >= t);
    const low = before ? (before.exact ? before.value : before.value - 1) : -Infinity;
    const high = after ? after.value : Infinity;
    if (low <= high) value = Math.min(high, Math.max(low, value));
    return value;
  };
  // 从最早的读数起累计涨了多少（跨归零接着加）。
  const total = (t) => {
    let sum = 0;
    for (const segment of segments) {
      if (t <= segment.start) break;
      sum += valueAt(segment, Math.min(t, segment.end)) - valueAt(segment, segment.start);
      if (t <= segment.end) break;
    }
    return sum;
  };

  const last = segments[segments.length - 1].end;
  if (!(last > start)) return growth;
  const first = Math.max(start, segments[0].start);
  for (let dayStart = startOfLocalDay(first); dayStart < last; dayStart = nextLocalDay(dayStart)) {
    const from = Math.max(first, dayStart);
    const to = Math.min(last, nextLocalDay(dayStart));
    if (!(to > from)) continue;
    const grew = total(to) - total(from);
    if (grew > 1e-9) growth[localDay(from)] = grew;
  }
  return growth;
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
 * 一段时间里按天的云端用量（点）：每天周额度涨了几点，减去本机日志那天折出的点数。{ 'YYYY-MM-DD': 点数 }，只含大于 0 的天。
 * 只用来定形状（一次补记的点数分到哪几天），总数仍以官方的份额为准。
 * @param samples 额度采样 [{ t, week, wp, weekReset }]（wp 是官方的小数，3.0.7 起才有）；from / to 毫秒；resetAt 本周期的重置时间
 * @param entries 本机日志；costOf 费用；usdPerPoint 其他型号每点多少美元，没有就不扣本机；weight Fable 倍数
 */
function cloudUsageByDay({ samples, from, to = Infinity, resetAt = null, entries = [], costOf = () => null, usdPerPoint = null, weight = null }) {
  const start = finite(from);
  if (start === null) return {};
  const list = cycleSamples(samples, { to, resetAt });
  const weekly = growthByDay(list, start, (sample) => finite(sample.wp) ?? finite(sample.week), (sample) => finite(sample.wp) !== null);
  const local = {};
  const perPoint = positive(usdPerPoint);
  if (perPoint) {
    const r = fableWeightOf(weight);
    for (const entry of entries || []) {
      const ts = finite(entry?.ts);
      if (ts === null || ts <= start || ts > to) continue;
      const cost = finite(costOf(entry));
      if (cost === null || cost <= 0) continue;
      const day = localDay(ts);
      local[day] = (local[day] || 0) + (cost * (modelClass(entry.model) === 'fable' ? r : 1)) / perPoint;
    }
  }
  const out = {};
  for (const [day, grew] of Object.entries(weekly)) {
    const cloud = round3(grew - (local[day] || 0));
    if (cloud > 0.005) out[day] = cloud;
  }
  return out;
}

function clampWeight(value) {
  return Math.min(8, Math.max(0.25, value));
}

function fableWeightOf(value) {
  const known = positive(value);
  return known ? clampWeight(known) : DEFAULT_FABLE_WEIGHT;
}

/**
 * 一次官方读数加上本机汇总，算出这一刻云端各入口合起来的点数和换算比例。
 * @param breakdown   normalizeClaudeSurfaceBreakdown 的结果
 * @param weekly      周额度窗口（usedPrecise / usedPercent）
 * @param local       summarizeLocal 的结果，没有就 null
 * @param fableWeight 存档里的 Fable 倍数，没有就按 DEFAULT_FABLE_WEIGHT
 * @returns { points, minimumPoints, maximumPoints, calibration, evidence } 或 null（读数不够，这次不记）
 *
 * 本机日志还没扫过（local 为 null，启动后第一次读额度通常比扫日志早）时不记（3.0.5）：本机虚拟机里的 Cowork 扣不掉，
 * 点数偏大，而存档只记「比见过的最高值多出来的部分」，之后正确的读数改不回来。
 */
function estimateSample({ breakdown, weekly, local = null, fableWeight = null }) {
  const range = cloudRange(breakdown, weekly);
  if (!range || !local) return null;
  const cloudPoints = range.points;
  const codePoints = surfacePoints(breakdown, weekly, LOCAL_SURFACE_KEY);
  const code = local.code || emptyPair();
  const coworkLocal = local.coworkLocal || emptyPair();
  const weight = fableWeightOf(fableWeight);
  const enough = codePoints !== null && codePoints >= MIN_CALIBRATION_POINTS;
  const codeTokens = code.fable.tokens + code.other.tokens;
  const tokensPerPoint = enough && codeTokens > 0 ? codeTokens / codePoints : null;
  // Claude Code 的点数 = (本机 Fable 费用 × 倍数 + 本机其他型号费用) × y，解出 y（其他型号每美元扣几点）。
  const base = code.fable.usd * weight + code.other.usd;
  const y = enough && !code.unpriced && base > 0 ? codePoints / base : null;
  const usdPerPoint = y ? 1 / y : null;

  // 本机 Cowork 只和官方 cowork 行重合。缺乏换算比例时暂缓这一行，其余入口照记。
  const localCoworkUsd = coworkLocal.fable.usd + coworkLocal.other.usd;
  const coworkPoints = surfacePoints(breakdown, weekly, 'cowork') || 0;
  const localCoworkPoints = y && !coworkLocal.unpriced ? (coworkLocal.fable.usd * weight + coworkLocal.other.usd) * y : coworkPoints;
  const deduction = localCoworkUsd > 0 || coworkLocal.unpriced ? Math.min(coworkPoints, localCoworkPoints) : 0;
  const points = Math.max(0, cloudPoints - deduction);

  const mix = local.mix || emptyPair();
  const fablePerToken = perToken(mix.fable);
  const otherPerToken = perToken(mix.other);
  const calibration = usdPerPoint || tokensPerPoint
    ? {
        usdPerPoint,
        fableWeight: weight,
        tokensPerPoint,
        usdPerToken: fablePerToken || otherPerToken
          ? { fable: fablePerToken || otherPerToken, other: otherPerToken || fablePerToken }
          : null
      }
    : null;
  const minimumPoints = Math.max(0, range.low - deduction);
  const maximumPoints = Math.max(points, range.high - deduction);
  // 只保留同一周期内推算增量所需的汇总，不能从存档还原会话。
  const used = finite(weekly?.usedPrecise);
  const evidence = used !== null && usdPerPoint && !coworkLocal.unpriced
    ? { used, cost: base + coworkLocal.fable.usd * weight + coworkLocal.other.usd }
    : null;
  return { points, minimumPoints, maximumPoints, calibration, evidence };
}

function emptyStore() {
  // segment（3.0.6）：本周期里最近一次周中归零的时间，没有就 null；lastAt：上一次读数的时间，补记时从这里摊起。
  // weight：以前学到的 Fable 倍数（3.0.8 起不再学，留着用）。
  return { version: STORE_VERSION, window: null, segment: null, lastAt: null, seen: { total: 0 }, weight: null, latest: null, days: {} };
}

function normalizePerToken(raw) {
  const fable = positive(raw?.fable);
  const other = positive(raw?.other);
  return fable || other ? { fable: fable || other, other: other || fable } : null;
}

// 换算比例：usdPerPoint 是其他型号（Opus 等）每点多少美元，Fable 每点 = usdPerPoint ÷ fableWeight；
// tokensPerPoint 是本机 Claude Code 每点多少 token；usdPerToken 是两类型号每个 token 多少美元（以前分好型号的天用）。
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

/**
 * 读存档。每天一项 { points, fable, opus, 换算比例… }：
 *   points 这一天云端的点数；fable / opus 是 3.0.3–3.0.7 分好型号的那部分（照旧按当时各自的比例折 token），
 *   其余（points − fable − opus）不分型号。
 * 旧存档：
 *   version 2（3.0.3–3.0.7，只算 Cowork、分型号）：型号未定的点数按当时的 Fable 占比（那天自己的 share，没有就本周最新的）定下来；
 *     lastAt 清掉——下一次读数里多出来的点数（对话等以前没算的入口）从本周期开始摊回各天，不全记在今天。
 *   version 1（3.0.2，不分型号）：点数原样留着。
 */
function normalizeStore(raw) {
  const store = emptyStore();
  if (!raw || typeof raw !== 'object') return store;
  const version = raw.version === STORE_VERSION ? 3 : raw.version === 2 ? 2 : 1;
  store.window = finite(raw.window);
  if (version >= 2) {
    store.segment = store.window === null ? null : finite(raw.segment);
    store.lastAt = version === 3 ? finite(raw.lastAt) : null;
    store.seen.total = Math.max(0, finite(raw.seen?.total) || 0);
    const anchor = raw.seen?.anchor;
    if (positive(anchor?.at) && finite(anchor.used) !== null && positive(anchor.cost)) {
      store.seen.anchor = { at: Number(anchor.at), used: Number(anchor.used), cost: Number(anchor.cost) };
    }
    const weight = positive(raw.weight);
    store.weight = weight ? clampWeight(weight) : null;
    store.latest = normalizeCalibration(raw.latest);
  } else {
    store.seen.total = Math.max(0, finite(raw.points) || 0);
    store.latest = normalizeCalibration(raw.ratio);
  }
  const weekShare = version === 2 ? clampShare(raw.latest?.fableShare) : null;
  for (const [day, value] of Object.entries(raw.days || {})) {
    const points = finite(value?.points);
    if (!ISO_DAY.test(day) || !(points > 0)) continue;
    const entry = { points, fable: 0, opus: 0 };
    if (version === 3) {
      entry.fable = Math.min(points, Math.max(0, finite(value.fable) || 0));
      entry.opus = Math.min(points - entry.fable, Math.max(0, finite(value.opus) || 0));
    } else if (version === 2) {
      const fable = Math.min(points, Math.max(0, finite(value.fable) || 0));
      const unsplit = Math.min(points - fable, Math.max(0, finite(value.unsplit) || 0));
      const share = unsplit > 0 ? clampShare(value.share) ?? weekShare : null;
      entry.fable = round3(fable + (share === null ? 0 : unsplit * share));
      entry.opus = round3(Math.max(0, points - fable - unsplit) + (share === null ? 0 : unsplit * (1 - share)));
      entry.fable = Math.min(points, entry.fable);
      entry.opus = round3(Math.min(points - entry.fable, entry.opus));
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
 * @param sample.segmentStart 本周期里最近一次周中归零的时间（segmentStartOf 的结果，等于周期开始就是没归零过）（3.0.6）
 * @param sample.points 云端各入口合起来占周额度的点数（estimateSample 的 points）
 * @param sample.day 读数所在的本地日期
 * @param sample.at 这次读数的时间（毫秒）
 * @param sample.calibration estimateSample 的 calibration（可为 null）
 * @param sample.shapeFor (since) => { 'YYYY-MM-DD': 点数 }：涨幅跨了几天时按它分到各天（cloudUsageByDay），没有就全记在 day（3.0.6）
 */
function recordSample(store, { windowStart, segmentStart = null, points, minimumPoints = points, maximumPoints = points, evidence = null, day, at = Date.now(), calibration = null, shapeFor = null }) {
  let value = finite(points);
  if (value === null || !ISO_DAY.test(String(day || ''))) return { changed: false, daysChanged: false };
  let changed = false;
  let daysChanged = false;
  // 这次从 0 记起时，读到的点数是从什么时候开始累计的（补记摊回各天用）。
  let freshSince = null;
  const window = finite(windowStart);
  // 接口每次给的周期开始时间小数秒都不一样（…800998、…800763），相差 10 分钟以内算同一周。
  const sameWindow = window !== null && store.window !== null && Math.abs(window - store.window) < WINDOW_TOLERANCE_MS;
  if (window !== null && store.window !== null && window < store.window - WINDOW_TOLERANCE_MS) return { changed: false, daysChanged: false };
  if (window !== null && !sameWindow) {
    // 新的一周：从 0 算起（第一次看到这个周期时，之前几天的点数按 shapeFor 摊回去）。
    store.window = window;
    store.segment = null;
    store.seen = { total: 0 };
    changed = true;
    freshSince = window;
  }
  // 周中归零（3.0.6）：各入口的份额也从 0 重新算，「只记比最高值多出来的部分」要从 0 重新比。
  const segment = finite(segmentStart);
  if (window !== null && segment !== null && segment > window + WINDOW_TOLERANCE_MS
    && (store.segment === null || segment - store.segment > RESTART_TOLERANCE_MS)) {
    store.segment = segment;
    store.seen = { total: 0 };
    changed = true;
    freshSince = segment;
  }
  const next = normalizeCalibration(calibration);
  if (next) {
    const before = store.latest;
    store.latest = next;
    if (!before || !sameCalibration(before, next)) {
      changed = true;
      // 没记比例的天按最新的比例算：这些天要跟着重画。
      if (Object.values(store.days).some((entry) => !(entry.usdPerPoint || entry.tokensPerPoint))) daysChanged = true;
    }
    // 今天还在累计：今天这一项跟着用最新的比例（差 5% 以内不算变）。
    const todayEntry = store.days[day];
    if (todayEntry && !sameCalibration(todayEntry, next)) {
      stampCalibration(todayEntry, next);
      changed = true;
      daysChanged = true;
    }
  }
  // 以最后一次实际入账为基准。只让官方区间下界确认增长，防止只用 Code 时误记。
  // 在区间内用同期周增量减本机增量选点，避免份额刚跳一格就一次记满一格。
  // 间隔太长、费用回退（删日志、价格表变化）、换周或用卡后放弃差额法。
  const anchor = store.seen.anchor;
  const comparable = evidence && anchor && next?.usdPerPoint > 0 && at > anchor.at
    && at - anchor.at <= 6 * 3600_000 && evidence.used >= anchor.used && evidence.cost >= anchor.cost;
  if (comparable && minimumPoints > store.seen.total && store.seen.total > 0) {
    const growth = evidence.used - anchor.used;
    const localGrowth = (evidence.cost - anchor.cost) / next.usdPerPoint;
    const predicted = store.seen.total + Math.max(0, growth - localGrowth);
    value = Math.max(minimumPoints, Math.min(maximumPoints, predicted));
  }
  const delta = value - store.seen.total;
  if (delta > 0.005 && (store.seen.total === 0 || minimumPoints > store.seen.total + 1e-9)) {
    // 从上一次读数（或这次从 0 记起的时间）到现在跨了几天：按这几天的云端用量分（3.0.6）。
    // 不知道上一次读数是什么时候（刚从旧存档升级）：从本周期（或最近一次归零）起分。
    const floor = Math.max(finite(store.window) ?? -Infinity, finite(store.segment) ?? -Infinity);
    const lastAt = finite(anchor?.at) ?? finite(store.lastAt);
    const since = freshSince ?? (lastAt === null ? (Number.isFinite(floor) ? floor : null) : Math.max(lastAt, floor));
    const calibrated = store.latest && (store.latest.usdPerPoint || store.latest.tokensPerPoint);
    for (const [target, share] of spreadOver(since, day, shapeFor)) {
      const entry = store.days[target] || { points: 0, fable: 0, opus: 0 };
      entry.points = round3(entry.points + delta * share);
      // 以前的天已经有当天的比例就不动；今天和新补的天用最新的。
      if (calibrated && (target === day || !(entry.usdPerPoint || entry.tokensPerPoint))) stampCalibration(entry, store.latest);
      store.days[target] = entry;
    }
    store.seen.total = value;
    delete store.seen.anchor;
    changed = true;
    daysChanged = true;
  }
  // 无变化的读数也可以前移基准。未确认的小额增长则保留原基准，避免跨午夜记错日期。
  if (evidence && (!store.seen.anchor || (anchor.used === evidence.used && anchor.cost === evidence.cost
    && at - anchor.at >= LAST_AT_SAVE_MS))) {
    store.seen.anchor = { at, ...evidence };
    changed = true;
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

function startOfLocalDay(ms) {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function nextLocalDay(ms) {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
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

/**
 * 某一天的估算：{ points, tokens, costUsd, parts: [{ key, points, tokens, costUsd }] }，parts 只有合起来的一项。
 * 换算比例用当天记下的（没有就用最新的）。不分型号的点数：费用按其他型号每点多少美元，token 按本机 Claude Code 每点多少 token；
 * 以前分好型号的（fable / opus）照旧按各自每个 token 的费用折，所以旧日子的数字和 3.0.7 一样。
 */
function estimateForDay(store, day) {
  const entry = store?.days?.[day];
  if (!entry || !(entry.points > 0)) return null;
  const latest = store.latest || {};
  const usdPerPoint = entry.usdPerPoint || latest.usdPerPoint || null;
  const weight = fableWeightOf(entry.fableWeight || latest.fableWeight || store.weight);
  const tokensPerPoint = entry.tokensPerPoint || latest.tokensPerPoint || null;
  const usdPerToken = entry.usdPerToken || latest.usdPerToken || null;
  const fablePoints = Math.min(entry.points, Math.max(0, Number(entry.fable) || 0));
  const opusPoints = Math.min(entry.points - fablePoints, Math.max(0, Number(entry.opus) || 0));
  const plainPoints = Math.max(0, entry.points - fablePoints - opusPoints);
  let tokens = 0;
  let costUsd = null;
  for (const piece of [
    { points: fablePoints, usd: usdPerPoint ? usdPerPoint / weight : null, rate: usdPerToken?.fable },
    { points: opusPoints, usd: usdPerPoint, rate: usdPerToken?.other },
    { points: plainPoints, usd: usdPerPoint, rate: null }
  ]) {
    if (!(piece.points > 0.0005)) continue;
    const cost = piece.usd ? piece.points * piece.usd : null;
    if (cost !== null && piece.rate) tokens += Math.round(cost / piece.rate);
    else if (tokensPerPoint) tokens += Math.round(piece.points * tokensPerPoint);
    if (cost !== null) costUsd = (costUsd || 0) + cost;
  }
  return {
    points: entry.points,
    tokens,
    costUsd,
    parts: [{ key: COWORK_MODEL_KEY, points: round3(entry.points), tokens, costUsd }]
  };
}

// 把估算并进一份日汇总（Token 活动的 days 或存档的 history.days 里的一项）。
function applyToDay(input, estimate) {
  if (!estimate && !input.coworkEstimate && !input.pendingCloudPoints) return input;
  if (input.pendingCloudPoints) {
    input = { ...input };
    delete input.pendingCloudPoints;
  }
  // 已经并过一次的（同一份数据再并一次）先把上次的减掉，免得翻倍。
  const previous = input.coworkEstimate;
  const day = previous ? {
    ...input,
    value: Math.max(0, (Number(input.value) || 0) - (Number(previous.value) || 0)),
    tokens: Math.max(0, (Number(input.tokens) || 0) - (Number(previous.tokens) || 0)),
    costUsd: (Number(input.costUsd) || 0) - (Number(previous.costUsd) || 0),
    ...(finite(input.costUsdHigh) !== null ? { costUsdHigh: Number(input.costUsdHigh) - (Number(previous.costUsd) || 0) } : {})
  } : input;
  if (previous) {
    delete day.coworkEstimate;
    day.models = (day.models || []).filter(row => !isCoworkKey(row.model));
    if (previous.costUsd === null) {
      day.unpricedTokens = Math.max(0, (day.unpricedTokens || 0) - previous.tokens);
      day.unpricedModels = (day.unpricedModels || []).filter(name => !isCoworkKey(name));
    }
  }
  if (!estimate) return day;
  if (!(estimate.tokens > 0)) return { ...day, pendingCloudPoints: estimate.points };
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
    ...(finite(day.costUsdHigh) !== null ? { costUsdHigh: Number(day.costUsdHigh) + costUsd } : {}),
    models,
    ...(estimate.costUsd === null ? { unpricedTokens: (day.unpricedTokens || 0) + estimate.tokens,
      unpricedModels: [...(day.unpricedModels || []), COWORK_MODEL_KEY] } : {}),
    coworkEstimate: {
      tokens: estimate.tokens,
      value: Math.round(estimate.tokens * ratio),
      points: Math.round(estimate.points * 100) / 100,
      costUsd: estimate.costUsd,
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

// 并进一份日汇总列表：已有的天叠上去，没有本机用量、只有云端的天补一项。只管 [fromDay, toDay) 里的天。
function mergeIntoDays(days, store, { fromDay = '0000-00-00', toDay = '9999-99-99' } = {}) {
  const list = Array.isArray(days) ? days : [];
  const byDay = new Map(list.map((item) => [item.day, item]));
  for (const day of Object.keys(store?.days || {})) {
    if (day < fromDay || day >= toDay || byDay.has(day)) continue;
    if (!(store.days[day]?.points > 0)) continue;
    byDay.set(day, emptyDay(day));
  }
  return [...byDay.values()]
    .map((item) => (item.day >= fromDay && item.day < toDay ? applyToDay(item, estimateForDay(store, item.day)) : item))
    .sort((a, b) => a.day.localeCompare(b.day));
}

module.exports = {
  COWORK_MODEL_KEY,
  DEFAULT_FABLE_WEIGHT,
  applyToDay,
  cloudObservation,
  cloudSurfacePoints,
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
  summarizeLocal,
  surfacePoints
};
