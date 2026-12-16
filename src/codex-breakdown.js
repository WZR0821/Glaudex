'use strict';

// The usage dashboard reports relative activity (or credits), not token counts.
// Normalize *within* each UTC day. Model totals and surface totals are two views
// of the same activity, so never add them or count a Work model a second time.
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
  const local = ['desktop_app', 'vscode', 'cli', 'exec', 'jetbrains', 'sdk']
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
    const query = new URLSearchParams({ start_date: utcDay(time - 29 * DAY), end_date: end, group_by: 'day' });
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
    if (readings[i].week < readings[i - 1].week) restart = i;
  }
  const from = restart ? readings[restart].t : startAt;
  if (restart) readings = readings.slice(restart);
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


// Use the same report's local surfaces as calibration. A pure Work day can
// borrow the rate from other days of this response (never a different scale).
// Keep estimates separate from token-daily.json so repeated scans replace them.
function estimateChatWork(days, entries, costOf, cutoff, now) {
  const local = new Map();
  for (const entry of entries) {
    if (entry.ts < cutoff || entry.ts > now) continue;
    const day = utcDay(entry.ts);
    if (!days?.[day]) continue;
    const totals = local.get(day) || { tokens: 0, cost: 0, work: 0 };
    if (entry.chatWork) totals.work += entry.tokens;
    else {
      totals.tokens += entry.tokens;
      totals.cost += costOf(entry) || 0;
    }
    local.set(day, totals);
  }
  const basis = { tokens: 0, cost: 0, weight: 0 };
  const anchors = new Map();
  for (const [date, totals] of local) {
    const weight = days[date].local;
    // Never calibrate an entire report day against a truncated local log range.
    if (!totals.tokens || !weight || weight < days[date].work / 100 || Date.parse(date) < cutoff) continue;
    const anchor = { ...totals, weight };
    anchors.set(date, anchor);
    basis.tokens += totals.tokens;
    basis.cost += totals.cost;
    basis.weight += weight;
  }
  const estimates = {};
  for (const [date, day] of Object.entries(days || {})) {
    if (Date.parse(date) < cutoff || Date.parse(date) > now || !day.work) continue;
    // A near-zero local share is a poor conversion rate. Prefer the pooled
    // rate when almost all of that day's reported activity was Chat / Work.
    const anchor = anchors.get(date) || basis;
    const known = local.get(date)?.work || 0;
    const gross = anchor.weight ? Math.round(day.work * anchor.tokens / anchor.weight) : 0;
    if (anchor.weight > 0 && Number.isSafeInteger(gross)) {
      const tokens = Math.max(0, gross - known);
      estimates[date] = { tokens, costUsd: anchor.tokens > 0 && anchor.cost > 0 ? tokens * (anchor.cost / anchor.tokens) : null };
    }
  }
  return estimates;
}

// Input always consists of raw local days. Report dates are UTC, so use their
// date labels without inventing an hour, session, project or cache hit.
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
    const costDelta = costUsd - number(previous?.costUsd);
    const models = (day.models || []).filter(m => m.model !== CHAT_WORK);
    const local = day.models?.find(m => m.model === CHAT_WORK);
    models.push({ model: CHAT_WORK, value: number(local?.value) - number(previous?.tokens) + extra,
      costUsd: local?.costUsd === null || costUsd === null ? null : number(local?.costUsd) + costDelta });
    models.sort((a, b) => b.value - a.value);
    byDay.set(key, { ...day, tokens: tokens + extra, value: value + weighted, models,
      costUsd: day.costUsd === null || costUsd === null ? null : number(day.costUsd) + costDelta,
      ...(day.costEstimated ? { costUsdHigh: number(day.costUsdHigh) + costDelta } : {}),
      chatWorkEstimate: { tokens: extra, value: weighted, costUsd } });
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

module.exports = { CHAT_WORK, normalizeDailyReport, createReportReader, weeklyBreakdown, estimateChatWork, mergeChatWorkDays };
