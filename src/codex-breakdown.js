'use strict';

// The usage dashboard reports relative activity (or credits), not token counts.
// Normalize *within* each UTC day. Model totals and surface totals are two views
// of the same activity, so never add them or count a Work model a second time.
const { dayKey } = require('./chat-activity');
const DAY = 86_400_000;
const CHAT_WORK = 'glaudex:chat-work';
const OTHER = '?';
const CODEX_SURFACES = new Set(['cli', 'vscode', 'web', 'mobile', 'slack', 'linear', 'jetbrains',
  'sdk', 'exec', 'github', 'desktop_app', 'github_code_review', 'agent_identity', 'codex']);
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const isChatWork = (key) => /^(?:chatgpt|chat|work)(?:_|$)/.test(key);
const number = (v) => (typeof v === 'number' || typeof v === 'string') && Number.isFinite(+v) && +v > 0 ? +v : 0;
const modelKey = (v) => typeof v === 'string' && /^[a-z0-9][a-z0-9._-]{0,95}$/i.test(v) ? v.toLowerCase() : OTHER;

function add(map, key, value) {
  if (value > 0) map.set(key, (map.get(key) || 0) + value);
}

// Model and surface totals use the same scale. The attribution breakdown may
// use a different denominator. Use its within-surface ratios to subtract Work
// from each model, only when every non-Codex surface can be reconciled.
function reconcileModels(day, surfaces, split, total) {
  if (!Array.isArray(day.models)) return null;
  const remaining = new Map();
  for (const item of day.models) add(remaining, modelKey(item?.model), number(item?.credits));
  if (!remaining.size || remaining.has(OTHER)) return null;
  const modelTotal = sum(remaining);
  if (!Number.isFinite(modelTotal)) return null;
  const hasWork = [...surfaces.keys()].some(isChatWork);
  if (hasWork && Math.abs(modelTotal - total) > total * 1e-8) return null;
  const result = new Map();
  for (const [key, amount] of surfaces) {
    if (CODEX_SURFACES.has(key)) continue;
    const parts = split.get(key);
    if (!isChatWork(key) || !parts || parts.has(OTHER)) return null;
    const weight = sum(parts);
    for (const [model, value] of parts) {
      const rest = (remaining.get(model) || 0) - amount * value / weight;
      if (!Number.isFinite(rest) || rest < -total * 1e-8) return null;
      remaining.set(model, Math.max(0, rest));
    }
    add(result, CHAT_WORK, amount);
  }
  for (const [model, value] of remaining) add(result, model, value * total / modelTotal);
  return result;
}

function sum(map) {
  return [...map.values()].reduce((total, value) => total + value, 0);
}

function dayShares(day) {
  const surfaces = new Map();
  const values = day?.product_surface_usage_values;
  if (values && typeof values === 'object' && !Array.isArray(values)) {
    for (const [key, value] of Object.entries(values)) add(surfaces, key, number(value));
  }
  const split = new Map();
  for (const item of Array.isArray(day?.attribution) ? day.attribution : []) {
    if (!item?.surface || !number(item.value)) continue;
    if (!split.has(item.surface)) split.set(item.surface, new Map());
    add(split.get(item.surface), modelKey(item.model), number(item.value));
  }
  if (!surfaces.size) {
    for (const [key, parts] of split) add(surfaces, key, sum(parts));
  }
  const total = sum(surfaces);
  if (!(total > 0 && Number.isFinite(total))) return null;
  const reconciled = reconcileModels(day, surfaces, split, total);
  const models = reconciled || new Map();
  if (!reconciled) {
    for (const [key, value] of surfaces) {
      if (isChatWork(key)) {
        add(models, CHAT_WORK, value);
        continue;
      }
      const parts = CODEX_SURFACES.has(key) && split.get(key);
      if (!parts) {
        add(models, OTHER, value);
        continue;
      }
      // Some replies omit part of the attribution or round the two totals differently.
      const attributed = sum(parts);
      const scale = Math.min(1, value / attributed);
      for (const [model, amount] of parts) add(models, model, amount * scale);
      if (value - attributed > total * 1e-8) add(models, OTHER, value - attributed);
    }
  }
  const denominator = sum(models);
  if (!denominator || !Number.isFinite(denominator)) return null;
  const local = ['desktop_app', 'vscode', 'cli', 'exec', 'jetbrains', 'sdk', 'codex']
    .reduce((v, key) => v + (surfaces.get(key) || 0), 0);
  const rows = [...models].map(([model, value]) => ({ model, share: value / denominator }))
    .sort((a, b) => b.share - a.share);
  return { rows, work: models.get(CHAT_WORK) || 0, local };
}

function normalizeDailyReport(raw) {
  if (!Array.isArray(raw?.data) || raw.group_by !== 'day' || !['percent', 'credits'].includes(raw.units)) {
    throw new Error('Invalid Codex daily usage report');
  }
  const days = {};
  for (const item of raw.data) {
    if (!/^\d{4}-\d\d-\d\d$/.test(item?.date)) continue;
    const day = dayShares(item);
    if (day) days[item.date] = day;
  }
  return days;
}

// Fetch at most once per ten minutes per account. Don't delay or invalidate
// the quota/credits when the separate reporting service fails.
function createReportReader(fetchReport, now = Date.now) {
  let cache = null;
  return function read(account, headers) {
    const time = now();
    const end = utcDay(time);
    if (cache?.account === account && cache.end === end && time < cache.retryAt) return cache.promise;
    const query = new URLSearchParams({ start_date: utcDay(time - 30 * DAY), end_date: end, group_by: 'day' });
    const entry = { account, end, retryAt: time + 10 * 60_000 };
    entry.promise = fetchReport(query, headers).then(normalizeDailyReport).catch(error => {
      entry.retryAt = Math.max(entry.retryAt, now() + (number(error?.retryAfterMs) || 0));
      return null;
    });
    cache = entry;
    return entry.promise;
  };
}

// Match reported proportions to the quota increase on that day. A UTC bucket
// spanning a reset can include the old cycle. Never assign it to the new one.
// Missing days and gaps at midnight remain explicitly unallocated.
function weeklyBreakdown(entries, window, weekly, samples, days) {
  if (window?.basis !== 'cycle' || !Number.isFinite(weekly?.usedPercent) || weekly.stale) return null;
  const { startAt, endAt } = window;
  const used = weekly.usedPercent;
  if (![startAt, endAt, weekly.resetAt].every(Number.isFinite) || weekly.resetAt <= endAt || Math.abs(weekly.resetAt - startAt - 7 * DAY) > 300_000) return null;
  const tokens = new Map();
  const points = new Map();
  let assigned = 0;
  let previous = { t: startAt, week: 0 };
  let readings = (samples || []).filter(s => s.t >= startAt && s.t <= endAt && Number.isFinite(s.week)
    && Math.abs(s.weekReset - weekly.resetAt) <= 300_000);
  readings.push({ t: endAt, week: used });
  // A reset card can restart consumption without changing the scheduled reset.
  // Skip the mixed UTC day and pre-card logs, even if they have the same resetAt.
  let restart = 0;
  for (let i = 1; i < readings.length; i++) {
    if (readings[i - 1].week - readings[i].week >= 10 && readings[i + 1]?.week < readings[i - 1].week
        && readings[i + 1].t > readings[i].t) restart = i;
  }
  const from = restart ? readings[restart].t : startAt;
  if (restart) {
    previous = readings[restart];
    readings = readings.slice(restart + 1);
  }
  for (const e of entries) {
    if (e.ts >= from && e.ts <= endAt) add(tokens, e.chatWork ? CHAT_WORK : modelKey(e.model), number(e.tokens));
  }
  for (const sample of readings) {
    if (sample.week < previous.week || sample.week > used || sample.t < previous.t) continue;
    const day = utcDay(sample.t);
    const delta = sample.week - previous.week;
    const sameDay = utcDay(previous.t) === day;
    if (days?.[day] && delta > 0 && Date.parse(day) >= from && (sameDay || sample.t - previous.t <= 300_000)) {
      for (const item of days[day].rows) add(points, item.model, delta * item.share);
      assigned += delta;
    }
    previous = sample;
  }
  const pending = Math.max(0, used - assigned);
  const names = new Set([CHAT_WORK, ...tokens.keys(), ...points.keys()]);
  const rows = [...names].map(model => ({
    model, tokens: tokens.get(model) || null,
    // A missing surface is not evidence that Chat used zero quota.
    points: points.get(model) ?? null
  })).sort((a, b) => (b.points - a.points) || (b.tokens - a.tokens));
  return { rows, pending, unavailable: days === null, startAt: from };
}


// Keep reset cycles separate. A transient drop followed by a rebound cannot
// create new points. A sample describes consumption up to its own timestamp.
function quotaIncreases(samples, now) {
  const increases = [];
  const list = samples.filter(s => s.t <= now && Number.isFinite(s.week)).sort((a,b) => a.t - b.t);
  let high = 0, cycle = 0;
  for (let i = 0; i < list.length; i++) {
    const sample = list[i], prev = list[i-1];
    const value = sample.wp ?? sample.week;
    const reset = prev?.weekReset && sample.weekReset && Math.abs(sample.weekReset - prev.weekReset) > 300000;
    const drop = high - value >= 10 && list[i+1]?.week < high;
    if (!prev || reset || drop) {
      cycle++;
      high = value;
    } else if (value > high) {
      increases.push({ ts: sample.t, delta: value - high, cycle });
      high = value;
    }
  }
  return increases;
}

// Split at real local midnights (including DST). No inferred future activity.
function segmentsFor(start, end) {
  const parts = [];
  for (let at = start; at < end;) {
    const date = new Date(at);
    const next = Math.min(end, new Date(date.getFullYear(), date.getMonth(), date.getDate()+1).getTime());
    parts.push({ day: dayKey(date), start: at, end: next, duration: next-at, points: 0, events: 0 });
    at = next;
  }
  return parts;
}

function sumSources(sources) {
  const parts = Object.values(sources);
  const tokens = parts.reduce((n, p) => n + p.tokens, 0);
  const costUsd = parts.reduce((n, p) => n + (p.costUsd || 0), 0);
  const unpriced = parts.reduce((n, p) => n + (p.costUsd == null ? p.tokens : 0), 0);
  return { tokens, costUsd: unpriced && unpriced === tokens ? null : costUsd,
    ...(unpriced ? { unpricedTokens: unpriced } : {}), utcSources: sources };
}

function estimateChatWork(days, entries, costOf, cutoff, now, samples = [], events = []) {
  const local = new Map(), anchors = new Map(), estimates = {};
  const basis = { tokens: 0, cost: 0, weight: 0 };
  const first = Math.floor(cutoff / DAY) * DAY;
  const byWeek = new Map();
  const increases = quotaIncreases(samples, now).filter(s => s.ts >= first && s.ts < now && days?.[utcDay(s.ts)]);
  // Calibrate the local share of each cycle independently of cloud-only days.
  for (const point of increases) {
    const report = days[utcDay(point.ts)];
    if (!byWeek.has(point.cycle)) byWeek.set(point.cycle, { points: 0, cost: 0, weighted: 0 });
    const group = byWeek.get(point.cycle);
    group.points += point.delta * report.local / (report.local + report.work || 1);
  }
  const segmentMap = new Map();
  for (const date of Object.keys(days || {})) {
    const start = Date.parse(date);
    if (start + DAY <= cutoff || start >= now) continue;
    segmentMap.set(date, segmentsFor(start, Math.min(start + DAY, now)));
  }
  const partAt = ts => segmentMap.get(utcDay(ts))?.find(p => ts >= p.start && ts < p.end);
  for (const point of increases) {
    const part = partAt(point.ts);
    if (part) part.points += point.delta;
  }
  for (const event of events || []) {
    const ts = event.at ?? event;
    if (!Number.isFinite(ts)) continue;
    const part = partAt(ts);
    if (part) part.events++;
  }
  const ranges = [];
  for (const point of increases) {
    if (ranges.at(-1)?.cycle !== point.cycle) ranges.push(point);
  }
  const charges = [];
  for (const entry of entries) {
    if (!Number.isFinite(entry.ts) || entry.ts < first || entry.ts >= now) continue;
    const date = utcDay(entry.ts);
    if (!segmentMap.has(date)) continue;
    const totals = local.get(date) || { tokens: 0, cost: 0, work: 0 };
    local.set(date, totals);
    if (entry.chatWork) { totals.work += entry.tokens; continue; }
    const cost = costOf(entry) || 0, weighted = entry.weighted || entry.tokens;
    totals.tokens += entry.tokens;
    totals.cost += cost;
    const group = byWeek.get((ranges.findLast(r => r.ts <= entry.ts) || ranges[0])?.cycle);
    if (group) {
      group.cost += cost;
      group.weighted += weighted;
      charges.push({ part: partAt(entry.ts), group, cost, weighted });
    }
  }
  for (const { part, group, cost, weighted } of charges) {
    const fraction = group.cost ? cost / group.cost : weighted / (group.weighted || 1);
    part.points = Math.max(0, part.points - group.points * fraction);
  }
  for (const [date, totals] of local) {
    const weight = days[date].local;
    if (!totals.tokens || !weight || weight < days[date].work / 100 || Date.parse(date) < cutoff) continue;
    anchors.set(date, { ...totals, weight });
    basis.tokens += totals.tokens;
    basis.cost += totals.cost;
    basis.weight += weight;
  }
  for (const [date, parts] of segmentMap) {
    const anchor = anchors.get(date) || basis;
    if (!days[date].work || !anchor.weight) continue;
    const gross = Math.round(days[date].work * anchor.tokens / anchor.weight);
    if (!Number.isSafeInteger(gross)) continue;
    const net = Math.max(0, gross - (local.get(date)?.work || 0));
    const field = ['points', 'events', 'duration'].find(key => parts.some(p => p[key] > 0.005));
    const total = parts.reduce((n,p) => n + p[field], 0);
    let assigned = 0, weight = 0;
    for (const p of parts) {
      weight += p[field];
      const cumulative = Math.round(net * (weight / total));
      const tokens = cumulative - assigned;
      assigned = cumulative;
      if (!tokens && net) continue;
      const costUsd = anchor.cost > 0 ? tokens * (anchor.cost / anchor.tokens) : null;
      estimates[p.day] = sumSources({ ...estimates[p.day]?.utcSources, [date]: { tokens, costUsd } });
    }
  }
  return estimates;
}

// Replace only refreshed UTC contributions, never the entire adjacent local day.
function updateEstimates(saved, recent, days, fromDay, today) {
  const result = {};
  const replaced = new Set(Object.values(recent).flatMap(e => Object.keys(e.utcSources)));
  for (const date of new Set([...Object.keys(saved), ...Object.keys(recent)])) {
    if (date < fromDay || date > today) continue;
    const sources = { ...saved[date]?.utcSources };
    for (const utc of Object.keys(sources)) {
      if (replaced.has(utc) || days?.[utc]?.work === 0) delete sources[utc];
    }
    Object.assign(sources, recent[date]?.utcSources);
    const value = sumSources(sources);
    if (value.tokens > 0) result[date] = value;
  }
  return result;
}

function mergeChatWorkDays(days, estimates, fromDay, toDay) {
  const byDay = new Map(days.map(day => [day.day, day]));
  for (const [key, estimate] of Object.entries(estimates || {})) {
    if (key < fromDay || key >= toDay || !/^\d{4}-\d\d-\d\d$/.test(key)) continue;
    const extra = number(estimate?.tokens);
    if (!extra) continue;
    const day = byDay.get(key) || { day: key, hours: Array(24).fill(0), threads: 0, ioTokens: 0, inputTokens: 0, cachedInputTokens: 0, projects: [] };
    const previous = day.chatWorkEstimate;
    const tokens = number(day.tokens) - number(previous?.tokens);
    const value = number(day.value) - number(previous?.value);
    const weighted = Math.round(extra * (tokens > 0 && value > 0 ? value / tokens : 1));
    const costUsd = estimate.costUsd == null ? null : number(estimate.costUsd);
    const costDelta = (costUsd || 0) - number(previous?.costUsd);
    const unpriced = estimate.unpricedTokens ?? (costUsd === null ? extra : 0);
    const unpricedTokens = Math.max(0, (day.unpricedTokens || 0) - (previous?.unpricedTokens || 0)) + unpriced;
    const unpricedModels = (day.unpricedModels || []).filter(name => name !== CHAT_WORK);
    if (unpriced) unpricedModels.push(CHAT_WORK);
    const models = (day.models || []).filter(m => m.model !== CHAT_WORK);
    const local = day.models?.find(m => m.model === CHAT_WORK);
    models.push({ model: CHAT_WORK, value: number(local?.value) - number(previous?.tokens) + extra,
      costUsd: local?.costUsd === null || costUsd === null ? null : number(local?.costUsd) + costDelta });
    models.sort((a, b) => b.value - a.value);
    byDay.set(key, { ...day, tokens: tokens + extra, value: value + weighted, models,
      costUsd: day.costUsd == null && costUsd === null ? null : number(day.costUsd) + costDelta, unpricedTokens, unpricedModels,
      ...(day.costEstimated ? { costUsdHigh: number(day.costUsdHigh) + costDelta } : {}),
      chatWorkEstimate: { tokens: extra, value: weighted, costUsd, unpricedTokens } });
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

module.exports = { updateEstimates, CHAT_WORK, normalizeDailyReport, createReportReader, weeklyBreakdown, estimateChatWork, mergeChatWorkDays };
