const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeManualCredits, changeManualCredits } = require('../src/manual-credits');

const now = Date.UTC(2026, 11, 1);
const later = now + 120_000;
const add = { action: 'add', provider: 'codex', count: 2, expiresAt: later };

test('manual batches merge by minute, retain expired records and strip unknown fields', () => {
  const raw = {
    codex: [{ count: 1, expiresAt: later + 1 }, { count: 2, expiresAt: later, secret: 'private' },
      { count: 1, expiresAt: now }, { count: -1, expiresAt: later }, null],
    unknown: [{ count: 1, expiresAt: later }]
  };
  const normalized = normalizeManualCredits(raw);
  assert.deepEqual(normalized, {
    codex: [{ count: 1, expiresAt: now }, { count: 3, expiresAt: later }], claude: [], antigravity: [], kimi: [], deepseek: [], glm: [], qwen: [], minimax: []
  });
  assert.deepEqual(normalizeManualCredits(JSON.parse(JSON.stringify(normalized))), normalized);
});

test('add, edit to an existing expiry, remove and reject stale edits without touching another provider', () => {
  let state = changeManualCredits(null, add, now);
  state = changeManualCredits(state, { ...add, provider: 'antigravity' }, now);
  const original = later + 60_000;
  state = changeManualCredits(state, { ...add, expiresAt: original }, now);
  const next = changeManualCredits(state, { ...add, action: 'edit', original, count: 3 }, now);
  assert.equal(state.codex.length, 2);
  assert.deepEqual(next.codex, [{ count: 5, expiresAt: later }]);
  assert.throws(() => changeManualCredits(next, { ...add, action: 'edit', original }, now));
  const removed = changeManualCredits(next, { action: 'remove', provider: 'codex', original: later }, later);
  assert.deepEqual(removed.codex, []);
  assert.deepEqual(removed.antigravity, [{ count: 2, expiresAt: later }]);
});

test('invalid count, timestamp, action or provider cannot mutate manual cards', () => {
  const state = changeManualCredits({}, add, now);
  for (const invalid of [
    { provider: '__proto__' }, { provider: 'unknown' }, { action: 'redeem' }, { count: 0 }, { count: 1.5 },
    { count: '2' }, { count: Number.MAX_SAFE_INTEGER }, { expiresAt: Infinity }, { expiresAt: now },
    { expiresAt: later + 1 }, { expiresAt: 253402300800000 }
  ]) assert.throws(() => changeManualCredits(state, { ...add, ...invalid }, now));
  assert.deepEqual(state.codex, [{ count: 2, expiresAt: later }]);
});
