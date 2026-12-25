'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { packLastUsage, restoreSlice, keepsRestored, normalizeArchive, swapSamples } = require('../src/usage-memory');
const { normalizeUsage } = require('../src/codex-usage');
const { createMobilePayload } = require('../src/mobile-server');

const NOW = Date.UTC(2026, 11, 25, 5);
const DAY = 86_400_000;

test('the last reading comes back after a restart, only for the same account and only while it is useful', () => {
  const data = { secondaryWindow: { usedPercent: 99 } };
  const raw = JSON.parse(JSON.stringify(packLastUsage([
    { id: 'codex', account: 'a', slice: { data, fetchedAt: NOW - DAY } },
    { id: 'claude', account: null, slice: { data, fetchedAt: NOW } },
    { id: 'glm', account: 'k', slice: { data: null, fetchedAt: null } }
  ])));
  assert.deepEqual(Object.keys(raw.slices), ['codex']);
  const slice = restoreSlice(raw, 'codex', 'a', { now: NOW, staleAfterMs: 5 });
  assert.deepEqual([slice.data, slice.fetchedAt, slice.staleAfterMs, slice.restored], [data, NOW - DAY, 5, true]);
  assert.equal(restoreSlice(raw, 'codex', 'b', { now: NOW }), null);
  assert.equal(restoreSlice(raw, 'codex', null, { now: NOW }), null);
  assert.equal(restoreSlice(raw, 'codex', 'a', { now: NOW + 8 * DAY }), null);
  assert.equal(restoreSlice({ version: 9, slices: raw.slices }, 'codex', 'a', { now: NOW }), null);
  assert.equal(restoreSlice(null, 'codex', 'a'), null);
});

test('restored numbers survive an outage but not a sign-out', () => {
  assert.equal(keepsRestored(new Error('fetch failed')), true);
  assert.equal(keepsRestored({ status: 429 }), true);
  assert.equal(keepsRestored({ status: 503 }), true);
  for (const error of [{ status: 401 }, { status: 403 }, { code: 'claude-no-creds' }, { code: 'claude-auth-expired' }, { code: 'no-api-key' }]) {
    assert.equal(keepsRestored(error), false);
  }
});

test('switching accounts puts the quota curve aside and brings it back', () => {
  const a = [{ t: NOW - 2 * DAY, week: 40 }, { t: NOW - DAY, week: 50 }];
  const first = swapSamples(undefined, a, 'a', 'b', NOW - 30 * DAY);
  assert.deepEqual(first.samples, []);
  const b = [{ t: NOW, week: 5 }];
  const back = swapSamples(first.archive, b, 'b', 'a', NOW - 30 * DAY);
  assert.deepEqual(back.samples, a);
  assert.deepEqual(back.archive, { b });
  // 过期的采样不带回来；收起来的账号数有上限。
  assert.deepEqual(swapSamples({ a }, b, 'b', 'a', NOW - DAY - 1).samples, [a[1]]);
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['k' + i, [{ t: NOW + i }]]));
  assert.deepEqual(Object.keys(normalizeArchive(many, 0)), ['k8', 'k7', 'k6', 'k5', 'k4']);
  assert.deepEqual(normalizeArchive('broken', 0), {});
});

test('one failed reset-card request keeps the cards that are still valid', () => {
  const at = () => NOW;
  const raw = (count) => ({ rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: 604800 } }, ...(count === undefined ? {} : { rate_limit_reset_credits: { available_count: count } }) });
  const cards = { available_count: 2, credits: [{ status: 'available', title: 'A', expires_at: new Date(NOW + DAY).toISOString() }, { status: 'available', title: 'B', expires_at: new Date(NOW + 1000).toISOString() }] };
  const before = normalizeUsage(raw(2), cards, null, { now: at });
  const failed = { error: 'timeout' };
  assert.deepEqual(normalizeUsage(raw(2), failed, before, { now: at }).resetCredits, before.resetCredits);
  const later = normalizeUsage(raw(), failed, before, { now: () => NOW + 5000 }).resetCredits;
  assert.deepEqual([later.availableCount, later.credits.map((card) => card.title), later.error], [1, ['A'], null]);
  // 张数变了（用掉一张）就不能沿用。
  assert.equal(normalizeUsage(raw(1), failed, before, { now: at }).resetCredits.error, 'timeout');
  assert.equal(normalizeUsage(raw(2), failed, null, { now: at }).resetCredits.error, 'timeout');
});

test('the phone learns when a held reading was taken', () => {
  const payload = (data) => createMobilePayload({ enabledProviders: ['antigravity'], antigravityUsage: { status: 'ok', fetchedAt: NOW, data } }).providers.antigravity.usage.data;
  assert.equal(payload({ heldAt: NOW, primaryWindow: { usedPercent: 26, remainingPercent: 74 } }).heldAt, NOW);
  assert.equal('heldAt' in payload({ primaryWindow: { usedPercent: 26, remainingPercent: 74 } }), false);
});
