const test = require('node:test');
const assert = require('node:assert/strict');
const pace = require('../src/mobile/usage-pace.js');

const NOW = Date.parse('2026-11-13T03:20:00Z');

function weekWindow(usedPercent, elapsedRatio) {
  return { usedPercent, remainingPercent: 100 - usedPercent, resetAt: NOW + (1 - elapsedRatio) * pace.WEEK_MS };
}

test('ahead of pace projects a run-out before reset', () => {
  const result = pace.computePace(weekWindow(41, 0.23), { durationMs: pace.WEEK_MS, now: NOW });
  assert.equal(result.status, 'ahead');
  assert.equal(result.tier, 'serious');
  assert.equal(Math.round(result.elapsedPercent), 23);
  assert.equal(Math.round(result.delta), 18);
  assert.equal(result.lastsUntilReset, false);
  assert.ok(result.runOutAt > NOW && result.runOutAt < result.resetAt);
  assert.ok(result.earlyByMs > 2 * pace.DAY_MS);
});

test('slightly ahead is a warning, behind stays good', () => {
  assert.equal(pace.computePace(weekWindow(30, 0.22), { durationMs: pace.WEEK_MS, now: NOW }).tier, 'warning');
  const behind = pace.computePace(weekWindow(10, 0.5), { durationMs: pace.WEEK_MS, now: NOW });
  assert.equal(behind.status, 'behind');
  assert.equal(behind.tier, 'good');
  assert.equal(behind.lastsUntilReset, true);
  assert.equal(behind.runOutAt, null);
});

test('early in the window no projection is made', () => {
  const windowValue = { usedPercent: 6, resetAt: NOW + pace.FIVE_HOUR_MS - 5 * 60_000 };
  const result = pace.computePace(windowValue, { durationMs: pace.FIVE_HOUR_MS, now: NOW });
  assert.equal(result.status, 'early');
  assert.equal(result.runOutAt, null);
});

test('past resetAt is reported as reset, exhausted as critical', () => {
  assert.equal(pace.computePace({ usedPercent: 80, resetAt: NOW - 1000 }, { durationMs: pace.FIVE_HOUR_MS, now: NOW }).status, 'reset');
  const exhausted = pace.computePace({ usedPercent: 100, resetAt: NOW + 3600_000 }, { durationMs: pace.FIVE_HOUR_MS, now: NOW });
  assert.equal(exhausted.status, 'exhausted');
  assert.equal(exhausted.tier, 'critical');
});

test('listWindows skips the codex 5h card when unlimited and keeps claude extras as weekly', () => {
  const codex = pace.listWindows({ fiveHourUnlimited: true, primaryWindow: null, secondaryWindow: weekWindow(20, 0.4) }, { provider: 'codex', now: NOW });
  assert.deepEqual(codex.map((item) => item.key), ['week']);
  const claude = pace.listWindows({
    primaryWindow: { usedPercent: 10, resetAt: NOW + 3600_000 },
    secondaryWindow: weekWindow(12, 0.23),
    extraWindows: [{ ...weekWindow(41, 0.23), name: 'Fable' }, { usedPercent: 0, resetAt: null, inactive: true, name: 'Opus' }]
  }, { provider: 'claude', now: NOW });
  assert.deepEqual(claude.map((item) => item.key), ['five', 'week', 'extra:Fable']);
  assert.equal(claude[2].durationMs, pace.WEEK_MS);
  assert.equal(pace.tightestWindow(claude).key, 'extra:Fable');
  assert.equal(pace.mostUrgent(claude).key, 'extra:Fable');
});

test('compactSamples keeps the last sample per bucket and the peak before a reset', () => {
  const t0 = Date.parse('2026-11-10T00:00:00Z');
  const samples = [
    { t: t0, five: 10 },
    { t: t0 + 60_000, five: 20 },
    { t: t0 + 120_000, five: 2 },
    { t: t0 + 180_000, five: 4 },
    { t: t0 + 20 * 60_000, five: 9 }
  ];
  const compacted = pace.compactSamples(samples, 15 * 60_000, ['five']);
  assert.deepEqual(compacted.map((sample) => sample.five), [20, 4, 9]);
});

test('compactSamples also keeps the peak before a per-model window resets', () => {
  const t0 = Date.parse('2026-11-10T00:00:00Z');
  const samples = [
    { t: t0, five: 10, ex: { Fable: 80 } },
    { t: t0 + 60_000, five: 11, ex: { Fable: 1 } },
    { t: t0 + 120_000, five: 12, ex: { Fable: 2 } }
  ];
  const compacted = pace.compactSamples(samples, 15 * 60_000, ['five']);
  assert.deepEqual(compacted.map((sample) => sample.ex.Fable), [80, 2]);
});

test('isStale compares fetchedAt with the allowed age', () => {
  assert.equal(pace.isStale(NOW - 10 * 60_000, 5 * 60_000, NOW), true);
  assert.equal(pace.isStale(NOW - 60_000, 5 * 60_000, NOW), false);
  assert.equal(pace.isStale(null, 5 * 60_000, NOW), false);
});

test('activeBurnRate counts drops only, caps each interval, and enforces both minimums', () => {
  const hour = pace.HOUR_MS;
  const rate = (points) => pace.activeBurnRate(points.map(([t, left]) => ({ t: t * hour, left })), { now: 8 * hour, startAt: 0 });
  assert.equal(rate([]), null);
  assert.equal(rate([[0, 100], [4, 96]]), null);
  assert.equal(rate([[0, 100], [1, 99], [2, 98]]), null);
  assert.equal(rate([[0, 100], [1, 99], [1.99, 94]]), null);
  assert.equal(rate([[0, 100], [1, 99], [2, 97]]), 1.5);
  assert.equal(rate([[-3, 100], [0, 80], [4, 74], [6, 74], [7, 70], [9, 0]]), 5);
  assert.equal(rate([[3, 84], [0, 90], [1, 87], [2, null]]), 3);
});

test('activeBurnRate starts fresh after a reset and ignores stale and future samples', () => {
  const hour = pace.HOUR_MS;
  const samples = [10, 22, 38, 0, 3, 7].map((usedPercent, i) => ({ t: i * hour, usedPercent }));
  const rate = (now) => pace.activeBurnRate(samples, { startAt: 0, now: now * hour });
  assert.equal(rate(2), 14);
  assert.equal(rate(3), null);
  assert.equal(rate(4), null);
  assert.equal(rate(5), 3.5);
  samples[4].stale = true;
  assert.equal(rate(5), null);
});

test('whatIf stops spending at the requested time or reset, including exact and already empty cases', () => {
  const run = (left, hours, until = 48) => pace.whatIf({
    left, hours, rate: 4, now: NOW, resetAt: NOW + until * pace.HOUR_MS
  });
  assert.deepEqual(run(53, 3), { left: 41, exhausted: false, runOutAt: null });
  assert.deepEqual(run(22, 5.5), { left: 0, exhausted: true, runOutAt: NOW + 5.5 * pace.HOUR_MS });
  assert.deepEqual(run(0, 0), { left: 0, exhausted: true, runOutAt: NOW });
  assert.equal(run(2, 3).runOutAt, NOW + 30 * 60000);
  assert.equal(run(30, 20, 1.5).left, 24);
  assert.equal(run(100, 26).left, 4);
  assert.equal(run(100, 3, 0).left, 100);
});
