// Codex 官方用量接口（/wham/usage）的整理（3.0.2 从 main.js 拆出来，便于测试）。
// 修复手册第 06 项：读不出已用百分比的窗口不再当成「已用 0%」，见 normalizeWindow。

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// 接口给出套餐标识（例如 prolite），两端共用同一个显示名。
// 与 OpenAI Codex 的状态页一致 https://github.com/openai/codex/blob/main/codex-rs/tui/src/subscription.rs
const PLAN_NAMES = new Map([
  ['prolite', 'Pro 100'], ['pro', 'Pro 200'], ['promax', 'Pro 500'],
  ['pro100', 'Pro 100'], ['pro200', 'Pro 200'], ['pro500', 'Pro 500'],
  ['team', 'Business'], ['selfservebusinessusagebased', 'Business'],
  ['selfservebusinessprolite', 'Business Premium'], ['business', 'Enterprise'],
  ['ent26', 'Enterprise'], ['enterprisecbpusagebased', 'Enterprise'],
  ['enterprisecbpautomation', 'Enterprise (Automation)'], ['eduplus', 'Edu Plus'], ['edupro', 'Edu Pro']
]);

function planLabel(raw) {
  for (const value of [raw?.plan_type, raw?.planType, raw?.subscription?.plan_type]) {
    if (typeof value !== 'string') continue;
    const name = value.trim().replace(/^chatgpt[_ -]+/i, '').replace(/[_-]+/g, ' ');
    if (!name || /^(unknown|null|undefined)$/i.test(name)) continue;
    const label = PLAN_NAMES.get(name.replace(/\s/g, '').toLowerCase());
    if (label) return label;
    return name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()).slice(0, 40);
  }
  return null;
}

function normalizeUsage(raw, resetCredits, previous = null, { invalidMessage = 'Invalid usage response', now = Date.now } = {}) {
  if (!raw?.rate_limit || typeof raw.rate_limit !== 'object') throw new Error(invalidMessage);
  const rateLimit = raw?.rate_limit || {};
  // 重置卡接口这次没读到：张数没变就沿用上次的卡（去掉已过期的），不要把有卡显示成读不到（4.1.0）。
  const kept = resetCredits?.error && !previous?.resetCredits?.error && previous?.resetCredits?.credits?.length ? previous.resetCredits : null;
  const count = raw?.rate_limit_reset_credits?.available_count;
  const live = kept?.credits.filter((credit) => !credit.expiresAt || Date.parse(credit.expiresAt) > now());
  const resetCreditSummary = kept && live.length && (count ?? kept.availableCount) === kept.availableCount
    ? { availableCount: Math.max(0, kept.availableCount - (kept.credits.length - live.length)), credits: live, error: null }
    : resetCredits?.error
    ? {
        availableCount: raw?.rate_limit_reset_credits?.available_count ?? 0,
        credits: [],
        error: resetCredits.error
      }
    : {
        availableCount: resetCredits?.available_count ?? raw?.rate_limit_reset_credits?.available_count ?? 0,
        credits: Array.isArray(resetCredits?.credits)
          ? resetCredits.credits.map((credit) => ({
              status: credit.status,
              title: credit.title,
              expiresAt: credit.expires_at
            }))
          : [],
        error: null
      };

  // Codex 已取消 5 小时限制的账号只返回一个周窗口（primary 位就是周），
  // 所以按 limit_window_seconds 归类，不再按位置对号入座。
  const windows = [rateLimit.primary_window, rateLimit.secondary_window].filter(Boolean);
  let fiveHour = null;
  let weekly = null;
  for (const windowValue of windows) {
    const span = Number(windowValue.limit_window_seconds) || 0;
    if (span >= 86_400) weekly = weekly || windowValue;
    else if (span > 0) fiveHour = fiveHour || windowValue;
  }
  if (!fiveHour && !weekly) {
    [fiveHour, weekly] = [rateLimit.primary_window, rateLimit.secondary_window];
  }

  // 5 小时「无限制」只由能确认的结构判定：只回了一个窗口，而且它的长度明确是一天以上（周窗口）。
  const weeklySpan = Number(weekly?.limit_window_seconds);
  return {
    planType: planLabel(raw),
    limitReached: Boolean(rateLimit.limit_reached),
    primaryWindow: normalizeWindow(fiveHour, previous?.primaryWindow, now),
    secondaryWindow: normalizeWindow(weekly, previous?.secondaryWindow, now),
    fiveHourUnlimited: windows.length === 1 && !fiveHour && Number.isFinite(weeklySpan) && weeklySpan >= 86_400,
    resetCredits: resetCreditSummary
  };
}

// used_percent 只认 0–100 的数（或数字字符串）；超过 100 当作已用满。缺失、null、空串、非数值、负数都返回 null。
function parseUsedPercent(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.min(value, 100) : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value.trim());
    return Number.isFinite(number) && number >= 0 ? Math.min(number, 100) : null;
  }
  return null;
}

// 修复手册第 06 项：读不出已用百分比的窗口不再当成「已用 0%」。
// 上一次有这个窗口的有效值就沿用它，标 stale 和那次的时间（asOf）；从来没有就返回 null（界面显示不可用）。
// stale 的窗口不进额度采样、不触发提醒、不算节奏预测。
function normalizeWindow(windowValue, previousWindow = null, now = Date.now) {
  if (!windowValue) return null;
  const resetAfterSeconds = Number(windowValue.reset_after_seconds ?? 0);
  const resetAtSeconds = Number(windowValue.reset_at ?? 0);
  const resetAt = resetAtSeconds > 0
    ? resetAtSeconds * 1000
    : resetAfterSeconds > 0
      ? now() + resetAfterSeconds * 1000
      : null;
  const used = parseUsedPercent(windowValue.used_percent);
  if (used === null) {
    // 上一次的值只在还是同一个周期时沿用：它的重置时间已经过了、或者这次给的重置时间换了（新周期），
    // 沿用就会把上个周期的「已用 92%」当成现在的（3.0.3 修）。差 5 分钟以内算同一个（reset_after_seconds 换算会有几秒抖动）。
    const previousReset = Number(previousWindow?.resetAt) || null;
    const sameCycle = !previousReset || (previousReset > now() && (!resetAt || Math.abs(previousReset - resetAt) <= 5 * 60 * 1000));
    if (previousWindow && Number.isFinite(previousWindow.usedPercent) && sameCycle) {
      return {
        ...previousWindow,
        resetAt: previousWindow.resetAt || resetAt,
        stale: true,
        asOf: Number(previousWindow.asOf) || null
      };
    }
    return null;
  }
  const usedPercent = Math.round(used);
  return {
    usedPercent,
    remainingPercent: clamp(100 - usedPercent, 0, 100),
    resetAt,
    asOf: now()
  };
}

module.exports = { normalizeUsage, normalizeWindow, parseUsedPercent };
