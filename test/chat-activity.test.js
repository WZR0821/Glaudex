'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { readChatActivity, accountKey, chatSince, mergeChatActivity, chatTokenEstimates, mergeChatTokenDays, CHAT_ESTIMATE } = require('../src/chat-activity');
const cards = require('../src/mobile/cards');
const { createMobilePayload } = require('../src/mobile-server');

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'glaudex-chat-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'test.db');
}

test('catalog counts distinct Chat creations and latest updates on local days only', t => {
  const file = fixture(t);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE local_thread_catalog(thread_id, source_kind, source_created_at, source_updated_at, missing_candidate, host_id DEFAULT 'chatgpt:a:alice')");
  const insert = db.prepare('INSERT INTO local_thread_catalog(thread_id,source_kind,source_created_at,source_updated_at,missing_candidate) VALUES (?, ?, ?, ?, ?)');
  const local = (d, h = 0) => new Date(2026, 11, d, h).getTime() / 1000;
  const start = local(14);
  const today = local(16);
  insert.run('private', 'chatgpt', today, today + 1, 0);
  insert.run('private', 'chatgpt', today, today + 2, 0);
  insert.run('across', 'chatgpt', start, today, 0);
  insert.run('older', 'chatgpt', start - 1, today, 0);
  insert.run('excluded', 'codex', today, today, 0);
  insert.run('missing', 'chatgpt', today, today, 1);
  insert.run('future', 'chatgpt', today + 3601, today + 3602, 0);
  db.prepare('INSERT INTO local_thread_catalog VALUES (?,?,?,?,?,?)').run('foreign','chatgpt', today, today, 0, 'chatgpt:ab:bob');
  db.close();
  const nowMs = (today + 3600) * 1000;
  const events = readChatActivity(file, start * 1000, { accountId: 'a', nowMs });
  assert.ok(events);
  assert.doesNotMatch(JSON.stringify(events), /private|alice|foreign/);
  assert.deepEqual(mergeChatActivity(null, events, nowMs).counts, { '2026-12-14': 1, '2026-12-16': 3 });
  assert.equal(existsSync(file + '-wal'), false);
  assert.equal(existsSync(file + '-shm'), false);
  assert.equal(readChatActivity(file, start * 1000, { accountId: 'ab', nowMs }).length, 1);
  assert.deepEqual(readChatActivity(file, start * 1000, { accountId: 'none', nowMs }), []);
});

test('an absent or incompatible catalog neither creates files nor blocks usage', t => {
  const file = fixture(t);
  assert.equal(readChatActivity(file, 0, { accountId: 'a' }), null);
  assert.equal(existsSync(file), false);
  new DatabaseSync(file).close();
  assert.equal(readChatActivity(file, 0, { accountId: 'a' }), null);
});

test('Chat without a report is visible on both clients without fabricating usage', () => {
  const day = '2026-12-16';
  const activity = { chatDays: { [day]: 1, private: 7, '2026-12-15': 'private', '2026-12-14': -1 }, days: [] };
  const mobile = createMobilePayload({ tokenActivity: { data: activity } }).providers.codex.activity.data;
  assert.deepEqual(mobile.chatDays, { [day]: 1 });
  assert.deepEqual(mobile.days, []);
  assert.match(cards.chatActivityHtml(1, 'zh-CN', true), /今天 · Chat · 1 个会话 · Token 未单列/);
  assert.match(cards.chatActivityHtml(1, 'en-US'), /Tokens unavailable/);
  assert.match(cards.chatActivityHtml(1, 'ja-JP'), /トークン/);
  assert.equal(cards.chatActivityHtml(undefined, 'en-US'), '');
  assert.equal(cards.dayTokenLabel({ day, tokens: 0 }, mobile.chatDays, '0'), '—');
  assert.equal(cards.dayTokenLabel({ day, tokens: 0 }, {}, '0'), '0');
  assert.equal(cards.dayTokenLabel({ day, tokens: 42 }, mobile.chatDays, '42'), '42');
  const opts = { now: new Date(2026, 11, 16) };
  assert.equal(cards.rangeTokenLabel(cards.buildView('month', mobile, opts), mobile.chatDays, '0'), '—');
  assert.equal(cards.rangeTokenLabel(cards.buildView('week', mobile, opts), { '2026-12-01': 1 }, '0'), '0');
  const measured = { days: [{ day, tokens: 42, costUsd: 2, threads: 1 }] };
  const view = cards.buildView('week', { ...measured, chatDays: mobile.chatDays }, opts);
  assert.deepEqual(view.totals, cards.buildView('week', measured, opts).totals);
});

test('800 local days survive a later update, repeat observations and failed reads', () => {
  const now = new Date(2026, 11, 16, 12).getTime();
  assert.equal(accountKey('a','b') === accountKey('b','a'), false);
  const id = '0011223344556677';
  const oldest = new Date(chatSince(now)).toLocaleDateString('sv-SE');
  const e = { day: '2026-12-15', id };
  const first = mergeChatActivity(null, [e,e,{ id, day: oldest },{ id, day:'2020-01-01' }], now);
  const next = mergeChatActivity(first.store, [{ id, day:'2026-12-16' }], now);
  assert.deepEqual(mergeChatActivity(next.store, null, now).counts, { [oldest]:1, '2026-12-15':1, '2026-12-16':1 });
  assert.deepEqual(mergeChatActivity(next.store, [], now + 86400000).counts, { '2026-12-15':1, '2026-12-16':1 });
});

test('chat-only days count as active without a zero token label across ranges', () => {
  const activity = { days: [], chatDays: { '2026-12-13': 1, '2026-11-01': 2 },
    weeklyReport: { start: '2026-12-07', end:'2026-12-13', tokens:0 } };
  const data = createMobilePayload({ tokenActivity: { data: activity } }).providers.codex.activity.data;
  for (const range of ['week','month','year','recap']) {
    const v = cards.buildView(range, data, { now: new Date(2026,11,16) });
    assert.ok(v.totals.activeDays > 0);
    assert.equal(cards.rangeTokenLabel(v, data.chatDays, '0'), '—');
    if (range === 'month') continue;
    const bucket = v.buckets.find(b => b.start <= '2026-12-13' && b.end >= '2026-12-13');
    assert.match(cards.summaryText(bucket,'zh-CN',v), /—/);
    if (bucket) {
      assert.equal(cards.bucketTokenLabel(bucket,data.chatDays,'0'), '—');
      assert.match(cards.chartHtml(v, { lang:'zh-CN' }), /aria-label="[^"]* · —"/);
    } else assert.match(cards.bucketDetailHtml(v,null,{ lang:'zh-CN' }), /Chat/);
  }
  assert.match(cards.sessionLabel('zh-CN',1,'2 个会话',2), /Codex · 2 个会话 · Chat · 1 个会话/);
});

test('a locked catalog yields no observation and retains the cached daily set', t => {
  const file = fixture(t);
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE local_thread_catalog (thread_id,host_id,source_kind,source_created_at,source_updated_at,missing_candidate); BEGIN EXCLUSIVE; INSERT INTO local_thread_catalog VALUES('test','chatgpt:a','chatgpt',1,1,0)");
    const events = readChatActivity(file,0,{accountId:'a'});
    assert.equal(events,null);
    const now = new Date(2026,11,16).getTime();
    const saved = { version:1, days:{ '2026-12-16':['0011223344556677'] } };
    assert.deepEqual(mergeChatActivity(saved,events,now).store,saved);
    db.exec('ROLLBACK');
  } finally { db.close(); }
});


test('visible Chat samples survive rescans and enter both daily and weekly totals exactly once', () => {
  const day = '2026-12-10', id = 'aa11223344556677', key = day + '/' + id;
  const through = new Date(2026, 11, 10, 14).getTime(), now = new Date(2026, 11, 16).getTime();
  const saved = { version: 1, days: { [day]: [id] }, samples: {
    [key]: { input: 42, output: 658, turns: 2, through, text: 'private' },
    [day + '/bbbbbbbbbbbbbbbb']: { input: 10, output: 30, turns: 1, through }
  } };
  const { store, counts } = mergeChatActivity(saved, [{ day, id, at: through }], now);
  assert.deepEqual(Object.keys(store.samples), [key]);
  assert.ok(!JSON.stringify(store).includes('private'));
  assert.deepEqual(mergeChatActivity(store, null, now).store, store);
  const estimates = chatTokenEstimates(store, {});
  const base = [{ day, tokens: 300, value: 300, costUsd: 2, models: [{ model: 'local', value: 300, costUsd: 2 }] }];
  const apply = rows => mergeChatTokenDays(rows, estimates, day, '2026-12-11');
  const days = apply(base);
  assert.deepEqual(apply(days), days);
  assert.equal(days[0].tokens, 1000);
  assert.equal(days[0].costUsd, 2);
  assert.equal(days[0].unpricedTokens, 700);
  assert.equal(days[0].models.find(m => m.model === CHAT_ESTIMATE).value, 700);
  const report = require('../src/usage-recap').buildWeeklyReport([], { now, mergedDays: days, chatDays: counts });
  assert.equal(report.tokens, 1000);
  assert.equal(report.costUsd, 2);
  assert.equal(report.sessions, 0);
  const mobile = createMobilePayload({ tokenActivity: { data: { chatDays: counts, days, weeklyReport: report } } }).providers.codex.activity.data;
  assert.ok(!JSON.stringify(mobile).includes(id));
  assert.deepEqual(mobile.days[0].chatEstimate, { tokens: 700, visible: 700 });
  assert.match(cards.chatActivityHtml(1, 'zh-CN', true, mobile.days[0]), /≈700 token · 按文本估算/);
  assert.match(cards.chatActivityHtml(1, 'en-US', true, mobile.days[0]), /Visible text/);
  for (const range of ['week', 'month', 'year', 'recap']) {
    const view = cards.buildView(range, mobile, { now: new Date(now) });
    assert.equal(view.totals.tokens, 1000);
    assert.equal(view.totals.chatEstimateTokens, 700);
  }
});

test('activity after a sample uses account-specific tokens per turn without retroactively pricing old threads', () => {
  const day = '2026-12-15', id = '1234567890abcdef', key = day + '/' + id;
  const through = new Date(2026, 11, 15, 12).getTime(), now = new Date(2026, 11, 16, 20).getTime();
  const saved = { version: 1, days: { [day]: [id], '2026-12-06': [id] },
    samples: { [key]: { input: 100, output: 800, turns: 3, through } } };
  const events = [{ day, id, at: through + 999 }, { day: '2026-12-16', id, at: now - 50000 }];
  const { store } = mergeChatActivity(saved, events, now);
  const again = mergeChatActivity(store, [...events, { day: '2026-12-16', id, at: now }], now);
  assert.deepEqual(chatTokenEstimates(again.store, {}), { [day]: { tokens: 900, visible: 900 }, '2026-12-16': { tokens: 300, visible: 0 } });
  assert.deepEqual(chatTokenEstimates(mergeChatActivity(null, events, now).store, {}), {});
  assert.deepEqual(chatTokenEstimates(mergeChatActivity(store, [], now + 802 * 86400000).store, {}), {});
  assert.match(cards.chatActivityHtml(1, 'zh-CN', true, { chatEstimate: { tokens: 300, visible: 0 } }), /按样本粗估/);
});

test('a cloud replacement or matching measured Work prevents double-counting Chat across local midnights', () => {
  const day = '2026-12-16', through = new Date(2026, 11, 16, 1).getTime();
  const id = require('node:crypto').createHash('sha256').update('session-a').digest('hex').slice(0, 16);
  const store = { samples: { [day + '/' + id]: { input: 15, output: 45, turns: 1, through } } };
  const utc = new Date(through).toISOString().slice(0,10);
  assert.deepEqual(chatTokenEstimates(store, { [day]: { tokens: 100 } }), {});
  assert.deepEqual(chatTokenEstimates(store, { '2026-12-15': { tokens: 100, utcSources: { [utc]: { tokens: 100 } } } }), {});
  assert.deepEqual(chatTokenEstimates(store, {}, [{ chatWork: true, sessionId: 'session-a', ts: through, tokens: 50 }]), {});
  const initial = mergeChatTokenDays([], chatTokenEstimates(store, {}), day, '2026-12-17');
  assert.equal(initial[0].tokens, 60);
  assert.deepEqual(mergeChatTokenDays(initial, {}, day, '2026-12-17'), []);
});
