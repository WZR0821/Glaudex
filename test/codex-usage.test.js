const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeUsage, normalizeWindow, parseUsedPercent } = require('../src/codex-usage.js');
const pace = require('../src/mobile/usage-pace.js');

const NOW = 1_800_000_000_000;
const now = () => NOW;
const week = (used) => ({ used_percent: used, limit_window_seconds: 604800, reset_after_seconds: 3600 });
const five = (used) => ({ used_percent: used, limit_window_seconds: 18000, reset_after_seconds: 600 });
const usage = (...windows) => ({ plan_type: 'pro', rate_limit: { primary_window: windows[0] || null, secondary_window: windows[1] || null } });

// 修复手册第 06 项。
test('a real 0% used window shows 100% remaining', () => {
  const result = normalizeUsage(usage(five(0), week(0)), null, null, { now });
  assert.equal(result.primaryWindow.usedPercent, 0);
  assert.equal(result.primaryWindow.remainingPercent, 100);
  assert.equal(result.primaryWindow.stale, undefined);
  assert.equal(result.secondaryWindow.asOf, NOW);
});

test('missing, null, empty or non-numeric used_percent is never read as 0%', () => {
  for (const bad of [undefined, null, '', '  ', 'abc', NaN, -5, {}, []]) {
    const windowValue = week(bad);
    if (bad === undefined) delete windowValue.used_percent;
    const fresh = normalizeUsage(usage(windowValue), null, null, { now });
    assert.equal(fresh.secondaryWindow, null, `fresh ${JSON.stringify(bad)}`);
    // 有上一次的有效值（同一个周期：重置时间和这次给的一样）：沿用它，标成 stale，带上那次的时间。
    const previous = { primaryWindow: null, secondaryWindow: { usedPercent: 42, remainingPercent: 58, resetAt: NOW + 3_600_000, asOf: NOW - 60_000 } };
    const kept = normalizeUsage(usage(windowValue), null, previous, { now });
    assert.equal(kept.secondaryWindow.usedPercent, 42, `kept ${JSON.stringify(bad)}`);
    assert.equal(kept.secondaryWindow.stale, true);
    assert.equal(kept.secondaryWindow.asOf, NOW - 60_000);
    // 沿用的值不做节奏预测（提醒和额度采样在主进程里同样跳过 stale）。
    assert.equal(pace.computePace(kept.secondaryWindow, { durationMs: 604_800_000, now: NOW }), null);
  }
});

test('numeric strings are accepted and values over 100 count as fully used', () => {
  assert.equal(parseUsedPercent('37.4'), 37.4);
  assert.equal(parseUsedPercent(120), 100);
  assert.equal(parseUsedPercent(-1), null);
  const result = normalizeUsage(usage(five('12'), week('99.6')), null, null, { now });
  assert.equal(result.primaryWindow.usedPercent, 12);
  assert.equal(result.secondaryWindow.usedPercent, 100);
});

test('5-hour "unlimited" comes only from a confirmed weekly-only structure', () => {
  // 只回一个周窗口：5 小时无限制，哪怕这次周窗口的百分比读不出来。
  assert.equal(normalizeUsage(usage(week(30)), null, null, { now }).fiveHourUnlimited, true);
  assert.equal(normalizeUsage(usage(week(undefined)), null, null, { now }).fiveHourUnlimited, true);
  // 窗口长度读不出来、或者两个窗口都在：不算无限制。
  assert.equal(normalizeUsage(usage({ used_percent: 30 }), null, null, { now }).fiveHourUnlimited, false);
  assert.equal(normalizeUsage(usage(five(10), week(30)), null, null, { now }).fiveHourUnlimited, false);
});

test('a response without rate_limit is still rejected', () => {
  assert.throws(() => normalizeUsage({ plan_type: 'pro' }, null, null, { invalidMessage: 'bad' }), /bad/);
});

test('a missing percentage keeps the previous value only within the same cycle (3.0.3)', () => {
  const at = (iso) => () => Date.parse(iso);
  const previous = { usedPercent: 92, remainingPercent: 8, resetAt: Date.parse('2026-12-03T10:00:00+09:00'), asOf: Date.parse('2026-12-03T09:00:00+09:00') };
  // 同一个周期里读不到：沿用上一次，标 stale。
  const same = normalizeWindow({ reset_at: previous.resetAt / 1000 }, previous, at('2026-12-03T09:30:00+09:00'));
  assert.equal(same.usedPercent, 92);
  assert.equal(same.stale, true);
  // 重置时间已经过了、这次给的是下一个周期：不能再显示上个周期的 92%。
  assert.equal(normalizeWindow({ reset_at: Date.parse('2026-12-03T17:00:00+09:00') / 1000 }, previous, at('2026-12-03T12:00:00+09:00')), null);
  // 重置时间还没到、但换了一个：也是新周期。
  assert.equal(normalizeWindow({ reset_at: Date.parse('2026-12-03T14:00:00+09:00') / 1000 }, previous, at('2026-12-03T09:30:00+09:00')), null);
});

test('Codex plan identifiers are readable in the desktop and mobile payload', () => {
  const plan = (fields) => normalizeUsage({ rate_limit: {}, ...fields }, null).planType;
  assert.equal(plan({ plan_type: 'prolite' }), 'Pro 100');
  assert.equal(plan({ plan_type: 'chatgpt_pro_lite' }), 'Pro 100');
  assert.equal(plan({ planType: 'plus' }), 'Plus');
  assert.equal(plan({ plan_type: 'pro', planType: 'free' }), 'Pro 200');
  assert.equal(plan({ plan_type: {}, subscription: { plan_type: 'team' } }), 'Business');
  assert.equal(plan({ plan_type: 'promax' }), 'Pro 500');
  assert.equal(plan({ plan_type: 'PRO_MAX' }), 'Pro 500');
  assert.equal(plan({ plan_type: 'unknown' }), null);
});
