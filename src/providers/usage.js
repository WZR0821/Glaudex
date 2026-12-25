'use strict';

const { toFiniteNumber } = require('../core/utils');
const { parseClaudeTimestamp } = require('../claude-usage');
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
function normalizeBalance(raw, currency) {
  const balances = (Array.isArray(raw?.balance_infos) ? raw.balance_infos : [])
    .filter(b => ['CNY', 'USD'].includes(b?.currency) && toFiniteNumber(b.total_balance) !== null)
    .map(b => ({ currency: b.currency, total: toFiniteNumber(b.total_balance),
      granted: toFiniteNumber(b.granted_balance), toppedUp: toFiniteNumber(b.topped_up_balance) }));
  const balance = balances.find(b => b.currency === currency) || balances[0];
  if (!balance) return null;
  return { balance, limitReached: raw.is_available === false || balance.total <= 0, extraWindows: [] };
}

function monthlyBudget(days, amount, currency, now = new Date()) {
  if (!(amount > 0) || !Array.isArray(days)) return null;
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const resetAt = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
  let spent = 0, partial = false;
  for (const day of days) {
    const date = new Date(day.day + 'T00:00:00');
    if (!Number.isFinite(+date) || date < start || date > now) continue;
    if (day.unpricedTokens || day.costUsd == null) partial = true;
    if (currency !== 'CNY') { spent += day.costUsd || 0; continue; }
    if (!day.models?.length && (day.tokens || day.costUsd)) partial = true;
    for (const row of day.models || []) {
      if (row.costUsd == null || !/^deepseek[-_]/i.test(row.model)) { partial = true; continue; }
      // Reference currency ratios by model family. Override neither usage nor balance.
      const ratio = /v4-pro/i.test(row.model) ? 9 / 1.32 : /flash/i.test(row.model) ? 2 / 0.30
        : /-r1\b/i.test(row.model) ? 4 / 0.55 : /-v3$/i.test(row.model) ? 2 / 0.27 : 2 / 0.28;
      spent += row.costUsd * ratio;
    }
  }
  const usedPercent = clamp(Math.round(100 * spent / amount), 0, 100);
  return { amount, spent, currency, resetAt, partial, durationMs: resetAt - start.getTime(), usedPercent, remainingPercent: 100 - usedPercent };
}

async function readQuotaEndpoints(urls, first, fetch, normalize) {
  let failure;
  for (let i = 0; i < urls.length; i++) {
    const index = (first + i) % urls.length;
    try {
      const usage = normalize(await fetch(urls[index]));
      if (usage) return { usage, index };
    } catch (err) { failure ||= err; }
  }
  throw failure || Object.assign(new Error('Invalid quota response'), { code: 'bad-data' });
}

function normalizeMiniMax(raw, now = Date.now()) {
  const data = raw?.data || raw;
  const models = Array.isArray(data?.model_remains) ? data.model_remains : [data];
  const windows = { primaryWindow: null, secondaryWindow: null, extraWindows: [] };
  for (const item of models) {
    if (!item) continue;
    for (const [span, key] of [['interval', 'primaryWindow'], ['weekly', 'secondaryWindow']]) {
      // MiniMax's usage_count is remaining quota despite the field name.
      const prefix = 'current_' + span;
      const total = toFiniteNumber(item[prefix + '_total_count']);
      const remaining = toFiniteNumber(item[prefix + '_remaining_count'] ?? item[prefix + '_usage_count']);
      if (!(total > 0) || remaining === null) continue;
      const remainingPercent = clamp(Math.round(100 * remaining / total), 0, 100);
      let resetAt = parseClaudeTimestamp(item[prefix + '_end_time'] ?? (span === 'weekly' ? item.weekly_end_time : item.end_time));
      const remains = toFiniteNumber(item[prefix + '_remains_time'] ?? (span === 'weekly' ? item.weekly_remains_time : item.remains_time));
      if (!resetAt && remains > 0) resetAt = now + remains;
      const win = { remainingPercent, usedPercent: 100 - remainingPercent, resetAt, limitReached: remaining <= 0 };
      if (!windows[key]) windows[key] = win;
      else {
        const label = String(item.model_name || 'Plan').replace(/(?:\s*[·-]?\s*(?:5h|7d))+$/i,'');
        windows.extraWindows.push({ ...win, label, name: label + (span === 'weekly' ? ' 7d' : ' 5h'),
          fold: span === 'weekly' ? 'week' : 'five' });
      }
    }
  }
  for (const pack of Array.isArray(data?.credit_packs) ? data.credit_packs : []) {
    const win = countBasedWindow(pack);
    if (win) windows.extraWindows.push({ ...win, creditPack: true, limitReached: win.remainingPercent === 0, name: String(pack.name || 'Credits') });
  }
  if (!windows.primaryWindow && !windows.secondaryWindow && !windows.extraWindows.length) return null;
  return { ...windows, planType: data.plan_name || data.plan || data.tier || null,
    limitReached: [windows.primaryWindow, windows.secondaryWindow, ...windows.extraWindows].some(w => w?.remainingPercent === 0) };
}

function normalizeKimiUsage(raw) {
  let summary = null;
  const limitEntries = [];
  if (Array.isArray(raw?.data)) {
    for (const item of raw.data) {
      if (!item || typeof item !== 'object') continue;
      if (item.model_name === 'all') summary = summary || item;
      else limitEntries.push({ detail: item, window: item.window || {} });
    }
  } else {
    if (raw?.usage && typeof raw.usage === 'object') summary = raw.usage;
    if (Array.isArray(raw?.limits)) {
      for (const item of raw.limits) {
        if (!item || typeof item !== 'object') continue;
        limitEntries.push({
          detail: item.detail && typeof item.detail === 'object' ? item.detail : item,
          window: item.window && typeof item.window === 'object' ? item.window : {}
        });
      }
    }
  }

  // Kimi 的汇总（model_name=all）是周用量，映射到周卡；5 小时类窗口映射到 5h 卡。
  const secondaryWindow = countBasedWindow(summary);
  let primaryWindow = null;
  const extraWindows = [];
  for (const { detail, window } of limitEntries) {
    const normalized = countBasedWindow(detail);
    if (!normalized) continue;
    if (!primaryWindow && isFiveHourWindow(window)) primaryWindow = normalized;
    else extraWindows.push({ ...normalized, name: kimiWindowName(window, detail) });
  }

  if (!primaryWindow && !secondaryWindow && !extraWindows.length) return null;
  return {
    planType: raw?.plan || raw?.tier || raw?.membership || null,
    limitReached: [primaryWindow, secondaryWindow, ...extraWindows].some((item) => item && item.usedPercent >= 100),
    primaryWindow,
    secondaryWindow,
    extraWindows
  };
}

function countBasedWindow(detail) {
  if (!detail || typeof detail !== 'object') return null;
  const limit = toFiniteNumber(detail.limit ?? detail.limit_amount);
  let used = toFiniteNumber(detail.used ?? detail.used_amount);
  const remaining = toFiniteNumber(detail.remaining);
  if (!Number.isFinite(used) && Number.isFinite(remaining) && Number.isFinite(limit)) used = limit - remaining;
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(used)) return null;
  const usedPercent = clamp(Math.round((used / limit) * 100), 0, 100);
  let resetAt = parseClaudeTimestamp(detail.resetTime ?? detail.reset_at ?? detail.reset_time);
  if (!resetAt && toFiniteNumber(detail.reset_in) > 0) {
    resetAt = Date.now() + toFiniteNumber(detail.reset_in) * 1000;
  }
  return { usedPercent, remainingPercent: clamp(100 - usedPercent, 0, 100), resetAt };
}

function windowSpanMinutes(window) {
  const duration = Number(window?.duration);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const unit = String(window?.timeUnit || window?.time_unit || '').toUpperCase();
  if (unit.includes('MINUTE')) return duration;
  if (unit.includes('HOUR')) return duration * 60;
  if (unit.includes('DAY')) return duration * 1440;
  if (unit.includes('MONTH')) return duration * 43_200;
  return null;
}

function isFiveHourWindow(window) {
  return windowSpanMinutes(window) === 300;
}

function kimiWindowName(window, detail) {
  const named = String(detail?.name || detail?.title || '').trim();
  if (named) return named;
  const minutes = windowSpanMinutes(window);
  if (!minutes) return 'Limit';
  if (minutes % 43_200 === 0) return `${minutes / 43_200}mo`;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function normalizeGlmUsage(raw) {
  if (raw?.success === false || (raw?.code != null && ![0, 200].includes(Number(raw.code)))) return null;
  const limits = Array.isArray(raw?.data?.limits)
    ? raw.data.limits
    : Array.isArray(raw?.limits)
      ? raw.limits
      : [];
  const tokenLimits = limits.filter((item) => item?.type === 'TOKENS_LIMIT');
  // number=5 的 TOKENS_LIMIT 是 5 小时窗，另一个是周窗，与 Codex/Claude 的双窗结构一致。
  const fiveHour = tokenLimits.find((item) => Number(item?.unit) === 3 || Number(item?.number) === 5) || null;
  const weekly = tokenLimits.find(item => item !== fiveHour && Number(item.unit) === 6) || tokenLimits.find((item) => item !== fiveHour) || null;
  const mcp = limits.find((item) => item?.type === 'MCP_LIMIT' || item?.type === 'TIME_LIMIT') || null;

  const primaryWindow = glmWindow(fiveHour);
  const secondaryWindow = glmWindow(weekly);
  const extraWindows = [];
  const mcpWindow = glmWindow(mcp);
  if (mcpWindow) extraWindows.push({ ...mcpWindow, name: 'MCP' });

  if (!primaryWindow && !secondaryWindow && !extraWindows.length) return null;
  return {
    planType: raw?.data?.level || raw?.level || null,
    limitReached: [primaryWindow, secondaryWindow, ...extraWindows].some((item) => item && item.usedPercent >= 100),
    primaryWindow,
    secondaryWindow,
    extraWindows
  };
}

function glmWindow(limit) {
  if (!limit || typeof limit !== 'object') return null;
  const usedPercent = glmUsedPercent(limit);
  if (usedPercent === null) return null;
  return {
    usedPercent,
    remainingPercent: clamp(100 - usedPercent, 0, 100),
    resetAt: parseClaudeTimestamp(limit.nextResetTime)
  };
}

function glmUsedPercent(limit) {
  const remaining = toFiniteNumber(limit.remaining);
  const current = toFiniteNumber(limit.currentValue);
  const usage = toFiniteNumber(limit.usage);
  const totalFromParts = remaining !== null && current !== null ? remaining + current : null;
  const total = totalFromParts !== null && totalFromParts > 0
    ? totalFromParts
    : usage !== null && usage > 0
      ? usage
      : null;
  if (total !== null) {
    if (remaining !== null && remaining >= 0 && remaining <= total) {
      return clamp(Math.round(100 - (remaining / total) * 100), 0, 100);
    }
    if (current !== null && current >= 0 && current <= total) {
      return clamp(Math.round((current / total) * 100), 0, 100);
    }
  }
  const percentage = toFiniteNumber(limit.percentage);
  return percentage === null ? null : clamp(Math.round(percentage), 0, 100);
}

module.exports = { readQuotaEndpoints, normalizeBalance, monthlyBudget, normalizeMiniMax, normalizeGlmUsage, normalizeKimiUsage, glmUsedPercent, countBasedWindow };
