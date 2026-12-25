'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { readChatActivity, accountKey, chatSince, mergeChatActivity } = require('../src/chat-activity');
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
  insert.run('private', 'chatgpt', today, today + 60, 0);
  insert.run('private', 'chatgpt', today, today + 120, 0);
  insert.run('across', 'chatgpt', start, today + 600, 0);
  insert.run('older', 'chatgpt', start - 1, today + 1200, 0);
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
  assert.match(cards.chatActivityHtml(1, 'zh-CN'), /普通对话 1 个，OpenAI 不提供用量。/);
  assert.match(cards.chatActivityHtml(1, 'en-US'), /Regular chats: 1\. OpenAI reports no usage/);
  assert.match(cards.chatActivityHtml(1, 'ja-JP'), /チャット 1 件/);
  assert.equal(cards.chatActivityHtml(0, 'zh-CN'), '');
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
    } else assert.match(cards.bucketDetailHtml(v,null,{ lang:'zh-CN' }), /有普通对话的日子 1 天/);
  }
  assert.match(cards.sessionLabel('zh-CN',1,'2 个会话'), /^2 个会话 · 普通对话 1 个$/);
  assert.equal(cards.sessionLabel('zh-CN',0,'2 个会话'), '2 个会话');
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

// 2026-12-23 14:30：六个旧对话在 8 秒里一起被改了更新时间，4.0.3 把它们算成当天聊了六个。
test('a batch rewrite of update times is not activity, creations and single updates are', t => {
  const file = fixture(t);
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE local_thread_catalog(thread_id, source_kind, source_created_at, source_updated_at, missing_candidate, host_id)');
  const insert = db.prepare("INSERT INTO local_thread_catalog VALUES (?, 'chatgpt', ?, ?, 0, 'chatgpt:a')");
  const at = (d, h, m = 0, sec = 0) => new Date(2026, 11, d, h, m, sec).getTime() / 1000;
  [0, 1.8, 3.6, 4.7, 5.8, 7.4].forEach((offset, i) => insert.run('batch' + i, at(17, 9 + i), at(23, 14, 30) + offset));
  // 当天新建、随后也被这一批碰到的：新建那一刻仍然算。
  insert.run('created-today', at(23, 10), at(23, 14, 30, 9));
  insert.run('pair-1', at(20, 9), at(22, 9));
  insert.run('pair-2', at(20, 10), at(22, 9, 0, 2));
  db.close();
  const now = at(24, 12) * 1000;
  const events = readChatActivity(file, 0, { accountId: 'a', nowMs: now });
  const { store, counts } = mergeChatActivity(null, events, now);
  assert.deepEqual(counts, { '2026-12-17': 6, '2026-12-20': 2, '2026-12-22': 2, '2026-12-23': 1 });
  assert.equal(store.version, 2);
  // 再读一次结果不变，也不会把这一批补回来。
  assert.deepEqual(mergeChatActivity(store, events, now), { store, counts });
});

test('upgrading a version 1 store drops batch updates and old token samples once', () => {
  const now = new Date(2026, 11, 25).getTime();
  const a = 'aaaaaaaaaaaaaaaa', b = 'bbbbbbbbbbbbbbbb', c = 'cccccccccccccccc';
  const saved = { version: 1, days: { '2026-12-17': [a], '2026-12-23': [a, b, c] },
    samples: { ['2026-12-17/' + a]: { input: 284, output: 3520, turns: 3, through: 1 } }, observations: { ['2026-12-23/' + b]: { at: 1, rounds: 1 } } };
  const day = '2026-12-23';
  const events = [{ day, id: a, at: 1, bulk: true }, { day, id: b, at: 1, bulk: true }, { day, id: b, at: 2 }];
  // 库被锁住读不到时先不动，等下次读到了再清。
  assert.deepEqual(mergeChatActivity(saved, null, now).store, { version: 1, days: saved.days });
  const { store, counts } = mergeChatActivity(saved, events, now);
  assert.deepEqual(store, { version: 2, days: { '2026-12-17': [a], [day]: [b, c] } });
  assert.deepEqual(counts, { '2026-12-17': 1, [day]: 2 });
  // 版本 2 里已经记下的真实活动，不会因为后来的批量刷新被删。
  assert.deepEqual(mergeChatActivity(store, [{ day, id: c, at: 3, bulk: true }], now).store, store);
});

test('chats never add tokens, unpriced usage or an unknown model to any range', () => {
  const day = '2026-12-10', now = new Date(2026, 11, 16);
  const days = [{ day, tokens: 300, value: 300, costUsd: 2, threads: 1, models: [{ model: 'gpt-6.3-astra', value: 300, costUsd: 2 }] }];
  const chatDays = { [day]: 3 };
  const report = require('../src/usage-recap').buildWeeklyReport([], { now: now.getTime(), mergedDays: days, chatDays });
  assert.equal(report.tokens, 300);
  assert.equal(report.unpricedTokens, 0);
  const mobile = createMobilePayload({ tokenActivity: { data: { chatDays, days, weeklyReport: report } } }).providers.codex.activity.data;
  for (const range of ['week', 'month', 'year', 'recap']) {
    const view = cards.buildView(range, mobile, { now });
    assert.equal(view.totals.tokens, 300, range);
    assert.deepEqual(view.totals.models.map(row => row.model), ['gpt-6.3-astra'], range);
  }
  const recap = cards.recapDetailHtml(cards.buildView('recap', mobile, { now }), { lang: 'zh-CN' });
  assert.doesNotMatch(recap, /未知型号|未定价/);
});
