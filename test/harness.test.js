'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { toFiniteNumber, stableUser } = require('../src/core/utils');
const { routeEntries, resolveModelProvider } = require('../src/core/harness-router');
const { createScanner, parseLines, distinct, databaseRows } = require('../src/providers/local-activity');
const { discoverKey } = require('../src/providers/credentials');
const { countBasedWindow, glmUsedPercent, normalizeBalance, monthlyBudget, normalizeMiniMax } = require('../src/providers/usage');
const { HARNESS_IDS, PROVIDER_IDS } = require('../src/provider-config');
const { parseClaudeTranscriptLines } = require('../src/claude-token-activity');
const { createMobilePayload, mobilePayloadSignature, createMobileServer } = require('../src/mobile-server');
const { changeManualCredits } = require('../src/manual-credits');
const { normalizeStore, ingestEntries, serializeStore } = require('../src/daily-store');
const { mergeChatWorkDays } = require('../src/codex-breakdown');
const cards = require('../src/mobile/cards');

const time = Date.now();
const lines = records => records.map(row => JSON.stringify({ time, ...row })).join('\n');
const meta = harness => ({ harness, sessionId: 'test-session', source: 'test-file' });
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'glaudex-local-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return async (name, contents) => {
    if (!name) return home;
    const file = path.join(home, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, contents);
    return file;
  };
}

test('absent numbers never become exhausted limits or immediate resets', () => {
  for (const v of [null, '', '  ', undefined, false, true, NaN, [], {}]) assert.equal(toFiniteNumber(v), null);
  assert.equal(glmUsedPercent({ usage: 100, percentage: 35, remaining: null }), 35);
  assert.deepEqual(countBasedWindow({ limit: 100, used: null, remaining: 40, reset_in: null }),
    { usedPercent: 60, remainingPercent: 40, resetAt: null });
});

test('mixed Claude Code transcripts are partitioned once including namespaced models', () => {
  const models = ['claude-opus-5-5', 'glm-4.7', 'deepseek/deepseek-v4-pro', 'kimi-k2.5', 'Qwen3-Coder-Plus', 'MiniMax-M2.5'];
  const raw = lines(models.map((model, i) => ({ type: 'assistant', timestamp: new Date(time).toISOString(), uuid: String(i),
    message: { model, usage: { input_tokens: 10, cache_read_input_tokens: 1, output_tokens: 2 } } })));
  const buckets = routeEntries(parseClaudeTranscriptLines(raw), 'claude', 'claude-code');
  for (const id of ['claude', ...HARNESS_IDS]) {
    assert.equal(buckets.get(id).length, 1);
    assert.equal(buckets.get(id)[0].tokens, 13);
  }
  assert.equal(buckets.get('kimi')[0].harness, 'claude-code');
  assert.equal(resolveModelProvider('gemini-4', 'claude'), 'antigravity');
  assert.equal(resolveModelProvider('unknown', 'claude'), 'claude');
});

test('Kimi turn records exclude cumulative summaries, keep model context and cache components', () => {
  const state = {};
  const metadata = meta('kimi-code');
  parseLines(lines([{ type: 'llm.request', model: 'kimi-code/k2.5' }]), state, metadata);
  const usage = { inputOther: 12, inputCacheRead: 10, inputCacheCreation: 3, output: 4 };
  const rows = distinct(parseLines(lines(['turn', 'turn', 'session'].map(usageScope =>
    ({ type: 'usage.record', usageScope, usage }))), state, metadata));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model, 'kimi-k2.5');
  assert.equal(rows[0].tokens, 29);
  assert.equal(rows[0].ioTokens, 16);
  const legacy = parseLines(lines([{ type: 'StatusUpdate', payload: { token_usage: { input_other: 30, output: 6 } } }]), {}, metadata);
  assert.equal(legacy[0].tokens, 36);
});

test('DSH folds streamed usage by step, counts uncached inputs and tolerates a torn zstd tail', async t => {
  const write = await fixture(t);
  const usage = { inputTokens: 32, cacheReadTokens: 10368, outputTokens: 1042 };
  const frame = row => zlib.zstdCompressSync(lines([row]) + '\n');
  const frames = [
    frame({ type: 'request/header', data: { header: { config: { model: 'deepseek-v4-pro' } } } }),
    frame({ type: 'assistant/chunk', data: { turn: 1, step: 1, chunk: { type: 'usage', usage } } }),
    frame({ type: 'assistant/message', data: { turn: 1, step: 1, usage } }),
    frame({ type: 'assistant/message', data: { turn: 1, step: 2, usage } })
  ];
  await write('.dsh/sessions/work/s1/session.jsonl.zstd', Buffer.concat([...frames, frames[0].subarray(0, -3)]));
  const data = await createScanner({ home: await write(), env: {} })(['deepseek'], 0);
  assert.deepEqual(data.get('deepseek').map(e => [e.model, e.tokens]), Array(2).fill(['deepseek-v4-pro', 11442]));
});

test('Qwen parses Gemini and OpenAI formats, complete EOF lines and session IDs without inventing quota', async t => {
  const write = await fixture(t);
  await write('.qwen/projects/p/chats/session-test.jsonl', lines([
    { model: 'qwen3-coder-plus', usageMetadata: { promptTokenCount: 40, cachedContentTokenCount: 20, candidatesTokenCount: 4, thoughtsTokenCount: 6 } },
    { model: 'qwen3-coder-plus', usage: { prompt_tokens: 11, completion_tokens: 2 } }
  ]));
  const result = await createScanner({ home: await write(), env: {} })(['qwen'], 0);
  assert.deepEqual(result.get('qwen').map(e => [e.tokens, e.baseInputTokens]), [[50, 20], [13, 11]]);
  assert.equal(result.get('qwen')[0].sessionId, 'session-test');
  assert.doesNotMatch(cards.localCards('qwen', {}, {}, 'zh-CN'), /%/);
});

test('OpenCode SQLite assistant messages use their model and path, skip user records', async t => {
  const write = await fixture(t);
  const file = path.join(await write(), 'opencode.db');
  const db = new (require('node:sqlite').DatabaseSync)(file);
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  for (const role of ['user', 'assistant']) db.prepare('INSERT INTO message VALUES (?,?,?,?)').run(role, 'session', time,
    JSON.stringify({ role, modelID: 'glm-4.7', path: { cwd: '/p' }, tokens: { input: 12, output: 4, cache: { read: 100 } } }));
  db.close();
  const rows = databaseRows(file, 'opencode', 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tokens, 116);
  assert.equal(rows[0].cwd, '/p');
});

test('DeepSeek balance keeps currency and paid/gift split, missing prices suppress budget', () => {
  const usage = normalizeBalance({ balance_infos: [{ currency: 'CNY', total_balance: '120.50', topped_up_balance: '110.50', granted_balance: '10' }] });
  assert.deepEqual(usage.balance, { currency: 'CNY', total: 120.5, toppedUp: 110.5, granted: 10 });
  assert.equal(usage.secondaryWindow, undefined);
  assert.equal(normalizeBalance({ balance_infos: [{ currency: 'USD', total_balance: null }] }), null);
  const today = new Date(2026, 11, 16);
  assert.equal(monthlyBudget([{ day: '2026-12-01', costUsd: 2 }], 10, 'USD', today).remainingPercent, 80);
  assert.equal(monthlyBudget([{ day: '2026-12-01', costUsd: null }], 10, 'USD', today), null);
});

test('MiniMax interval and weekly usage_count represent remaining counts, plus credit packs', () => {
  const usage = normalizeMiniMax({ model_remains: [{ current_interval_total_count: 100, current_interval_usage_count: 85,
    current_weekly_total_count: 400, current_weekly_usage_count: 200 }], credit_packs: [{ name: 'Go', limit: 50, remaining: 10 }] });
  assert.equal(usage.primaryWindow.remainingPercent, 85);
  assert.equal(usage.secondaryWindow.remainingPercent, 50);
  assert.equal(usage.extraWindows[0].remainingPercent, 20);
});

test('discovery respects local files, env overrides of roots and avoids unrelated Kimi provider keys', async t => {
  const write = await fixture(t);
  const home = await write();
  await write('.config/deepseek/api_key', ' local-test-key\n');
  await write('kimi/config.toml', '[providers.other]\napi_key="wrong"\n[providers.kimi]\napi_key="right"');
  assert.equal(await discoverKey('deepseek', home, { DEEPSEEK_API_KEY: 'env' }), 'local-test-key');
  assert.equal(await discoverKey('kimi', home, { KIMI_CODE_HOME: path.join(home, 'kimi') }), 'right');
  assert.equal(await discoverKey('minimax', home, { MINIMAX_API_KEY: 'fallback' }), 'fallback');
});

test('all providers persist once per source and expose sanitized activity, resets and history changes', () => {
  const store = normalizeStore(null);
  const state = { enabledProviders: PROVIDER_IDS, manualCredits: {} };
  const expiresAt = Math.floor(time / 60000) * 60000 + 120000;
  for (const id of HARNESS_IDS) {
    state.manualCredits = changeManualCredits(state.manualCredits, { action: 'add', provider: id, count: 1, expiresAt }, time);
    const entries = parseLines(lines([{ model: id, cwd: '/private/test', usage: { prompt_tokens: 10, completion_tokens: 5 } }]), {}, meta('custom'));
    for (let pass = 0; pass < 2; pass++) ingestEntries(store.providers[id], entries, { provider: id });
    assert.equal(Object.values(store.providers[id].days)[0].t, 15);
    state[id + 'Activity'] = { status: 'ok', data: { history: { status: 'pending', days: [] }, days: [], private: '/private/test' } };
  }
  assert.doesNotMatch(serializeStore(store), /private\/test/);
  const payload = createMobilePayload(state);
  assert.doesNotMatch(JSON.stringify(payload), /private\/test/);
  for (const id of HARNESS_IDS) assert.equal(payload.providers[id].manualCredits.length, 1);
  const first = mobilePayloadSignature(payload);
  payload.providers.kimi.activity.data.history.status = 'ready';
  assert.notEqual(mobilePayloadSignature(payload), first);
});

test('failed mobile listen can retry, SSE closes promptly', async t => {
  const options = { host: '127.0.0.1', port: 0, getAccessToken: () => 'secret', getState: () => ({}) };
  const blocker = createMobileServer(options);
  const { port } = await blocker.start();
  const retry = createMobileServer({ ...options, port });
  t.after(async () => { await blocker.stop(); await retry.stop(); });
  await assert.rejects(retry.start(), { code: 'EADDRINUSE' });
  await blocker.stop();
  await retry.start();
  const response = await fetch('http://127.0.0.1:' + port + '/api/events', { headers: { Authorization: 'Bearer secret' } });
  assert.equal(response.status, 200);
  const start = performance.now();
  await retry.stop();
  assert.ok(performance.now() - start < 100);
  await response.body.cancel().catch(() => {});
});

test('stable JWT identity and unpriced Chat Work estimates', () => {
  const token = Buffer.from(JSON.stringify({ sub: 'id' })).toString('base64url');
  assert.equal(stableUser('Bearer a.' + token + '.one'), stableUser('Bearer b.' + token + '.two'));
  const result = mergeChatWorkDays([], { '2026-12-16': { tokens: 5, costUsd: null }, '2026-12-17': { tokens: 2 } }, '2026-12-01', '2026-12-17');
  assert.equal(result.length, 1);
  assert.equal(result[0].costUsd, null);
  assert.equal(result[0].models[0].costUsd, null);
});

test('DSH prefers current JSONL generation and excludes inherited calls and SQLite imports', async t => {
  const write = await fixture(t);
  const base = '.dsh/sessions/';
  const call = step => ({ type: 'assistant/message', data: { turn: 1, step,
    message: { source: { model: 'deepseek-v4-pro' } }, usage: { inputTokens: 15, cacheReadTokens: 10, outputTokens: 2 } } });
  await write(base + 'project/id/session.jsonl', lines([call(99)]));
  await write(base + 'project/id/session.v3.jsonl', lines([{ type: 'session', id: 'id', isSeeded: true },
    call(0), { type: 'session/end-seed' }, call(1)]));
  const dbFile = await write(base + '.segments/sessions.sqlite', '');
  const db = new (require('node:sqlite').DatabaseSync)(dbFile);
  db.exec("CREATE TABLE session_summary(session_id TEXT, inherited_count INTEGER, cwd TEXT); INSERT INTO session_summary VALUES ('id', 1, '/project')");
  db.exec('CREATE TABLE session_llm_calls(session_id TEXT, seq INTEGER, time INTEGER, model TEXT, turn INTEGER, step INTEGER, input_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, output_tokens INTEGER)');
  for (const step of [0, 1, 2]) db.prepare("INSERT INTO session_llm_calls VALUES ('id', ?, ?, 'deepseek-v4-pro', 1, ?, 15, 10, 0, 2)").run(step, time, step);
  db.close();
  const data = await createScanner({ home: await write(), env: {} })(['deepseek'], 0);
  assert.deepEqual(data.get('deepseek').map(e => [e.source, e.tokens, e.cwd]), Array(2).fill(['dsh:id', 27, '/project']));
});

test('invalid shared database does not suppress local usage in a custom home-relative directory', async t => {
  const write = await fixture(t);
  await write('.local/share/opencode/opencode.db', 'invalid db');
  await write('proxy/session.jsonl', lines([{ model: 'glm-4.7', usage: { input_tokens: 12, output_tokens: 3 } }]));
  const result = await createScanner({ home: await write(), env: {} })(['glm'], 0, { glm: '~/proxy' });
  assert.equal(result.get('glm')[0].tokens, 15);
  assert.equal(result.failures.has('glm'), true);
});

test('migrate mixed archive without source logs and without doubling a re-scan', () => {
  const make = n => ({ s0: [n, 0, 0, 0, 0, 1] });
  const day = '2026-04-03';
  const src = { abc: { i: 'session', m: { 'claude-opus-5': make(3), 'zai/glm-4.7': make(20) } } };
  const store = normalizeStore({ version: 2, providers: { claude: { days: { [day]: { src } } },
    glm: { days: { [day]: { src: { abc: { i: 'session', m: { 'glm-4.7': make(15) } } } } } } } });
  const again = normalizeStore(JSON.parse(serializeStore(store)));
  assert.equal(again.providers.claude.days[day].t, 3);
  assert.equal(again.providers.glm.days[day].t, 20);
});

test('import only matches official GLM origins and ignores unrelated API endpoints', async t => {
  const { keyFromConfig, claudeGlmKey } = require('../src/providers/credentials');
  const write = await fixture(t);
  assert.equal(keyFromConfig('{"apiKey":"example","baseUrl":"https://example.com"}', 'deepseek'), '');
  for (const host of ['api.z.ai.example.com', 'api.z.ai', 'open.bigmodel.cn']) {
    await write('.claude/settings.json', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://' + host + '/api/anthropic', ANTHROPIC_AUTH_TOKEN: 'example-key' } }));
    assert.equal(await claudeGlmKey(await write()), host.endsWith('example.com') ? '' : 'example-key');
  }
});

test('model families have separate colors, labels and priority order', () => {
  const week = require('../src/mobile/token-week');
  assert.equal(new Set(HARNESS_IDS.map(id => week.FAMILY_HUES[id])).size, 5);
  for (const [id, name, label] of [['kimi','kimi-k2.5','Kimi K2.5'],['deepseek','deepseek-v4-pro','DeepSeek V4 Pro'],
    ['glm','glm-4.7','GLM 4.7'],['minimax','minimax-m2.5','MiniMax M2.5'],['qwen','qwen3-coder-plus','Qwen3 Coder Plus']]) {
    assert.equal(week.modelFamily(name), id);
    assert.equal(week.formatModelName(name), label);
  }
  assert.ok(week.modelStrength('deepseek-r1') > week.modelStrength('deepseek-v3'));
  assert.ok(week.modelStrength('kimi-k2.5') > week.modelStrength('kimi-k2-thinking'));
});

test('Codex background workers preserve hot and cold entries and append offsets', async t => {
  const { warmCodexCache } = require('../src/core/codex-scan');
  const write = await fixture(t);
  const event = ts => ({ timestamp: new Date(ts).toISOString(), type: 'event_msg',
    payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 5, output_tokens: 2 } } } });
  const file = await write('rollout.jsonl.zst', zlib.zstdCompressSync(lines([event(time - 86400000), event(time - 2000)]) + '\n'));
  const cache = new Map(), history = new Map();
  assert.ok(await warmCodexCache([file], cache, history, time - 3600000));
  assert.equal(cache.get(file).entries.length, 1);
  assert.equal(history.get(file).entries.length, 2);
  assert.equal(cache.get(file).offset, (await fs.stat(file)).size);
});
