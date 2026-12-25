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
  assert.equal(rows[0].ioTokens, 19);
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

test('DeepSeek balance keeps currency and paid/gift split, missing prices mark the budget partial', () => {
  const usage = normalizeBalance({ balance_infos: [{ currency: 'CNY', total_balance: '120.50', topped_up_balance: '110.50', granted_balance: '10' }] });
  assert.deepEqual(usage.balance, { currency: 'CNY', total: 120.5, toppedUp: 110.5, granted: 10 });
  assert.equal(usage.secondaryWindow, undefined);
  assert.equal(normalizeBalance({ balance_infos: [{ currency: 'USD', total_balance: null }] }), null);
  const today = new Date(2026, 11, 16);
  assert.equal(monthlyBudget([{ day: '2026-12-01', costUsd: 2 }], 10, 'USD', today).remainingPercent, 80);
  assert.equal(monthlyBudget([{ day: '2026-12-01', costUsd: null }], 10, 'USD', today).partial, true);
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
  assert.equal(result.failures.has('glm'), false);
  assert.equal(result.sharedFailures.has('opencode'), true);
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

test('GLM falls back on business errors, identifies unit-only windows and remembers the working index', async () => {
  const { normalizeGlmUsage, readQuotaEndpoints } = require('../src/providers/usage');
  const calls = [];
  const request = async url => {
    calls.push(url);
    if (!url) return { code:401, data:{limits:[{type:'MCP_LIMIT',percentage:2}]} };
    return { code:200, data: { level:'Pro', limits: [6,3].map(unit => ({ type:'TOKENS_LIMIT',unit,percentage:unit })) } };
  };
  const endpoints = [0,1];
  const { usage,index } = await readQuotaEndpoints(endpoints,0,request,normalizeGlmUsage);
  assert.deepEqual([index,usage.primaryWindow.usedPercent,usage.secondaryWindow.usedPercent,usage.planType],[1,3,6,'Pro']);
  await readQuotaEndpoints(endpoints,index,request,normalizeGlmUsage);
  assert.deepEqual(calls,[0,1,1]);
});

test('Kimi envelopes retain the outer timestamp and deduplicate repeated message IDs', () => {
  const { tokenParts } = require('../src/providers/local-activity');
  const usage = { input_tokens:20, cache_creation_input_tokens:6, output_tokens:3 };
  assert.deepEqual(tokenParts(usage), [20,0,6,3]);
  const message = { type:'StatusUpdate',payload:{message_id:'message',token_usage:usage} };
  const records = [time, time+1].map(timestamp => ({timestamp, message}));
  const rows = distinct(parseLines(lines(records),{},meta('kimi-code')));
  assert.equal(rows.length,1);
  assert.deepEqual([rows[0].ts,rows[0].ioTokens,rows[0].tokens],[time+1,29,29]);
});

test('pretty OpenCode files and SQLite records share a session source and count reasoning once', async t => {
  const write = await fixture(t);
  const home = await write();
  const dir = '.local/share/opencode/';
  const msg = { id:'m1',sessionID:'sess',modelID:'zai:glm-4.7',role:'assistant',time:{created:time},
    tokens:{input:8,output:4,reasoning:3,cache:{read:7,write:1}} };
  const file = dir+'storage/message/sess/m1.json';
  await write(file, JSON.stringify(msg,null,2));
  const scan = createScanner({ home, env:{} });
  const first = (await scan(['glm'],time-1000)).get('glm');
  assert.deepEqual(first.map(e=>[e.tokens,e.ioTokens,e.source]),[[23,16,'opencode:sess']]);
  const db = new (require('node:sqlite').DatabaseSync)(path.join(home,dir,'opencode.db'));
  db.exec('CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT)');
  db.prepare('INSERT INTO message VALUES(?,?,?,?)').run(msg.id,'sess',time,JSON.stringify(msg));
  db.close();
  const second = (await scan(['glm'],time-1000,{}, {force:true})).get('glm');
  assert.equal(second.length,1);
  const store = normalizeStore(null);
  for (const batch of [first,second]) ingestEntries(store.providers.glm,batch,{provider:'glm'});
  assert.equal(Object.values(store.providers.glm.days)[0].t,23);
});

test('DSH inherits metadata but skips seeded calls, accepts seconds and separate usage JSON', async t => {
  const write = await fixture(t);
  const raw = lines([{type:'session',isSeeded:true,id:'id'}, {type:'request/header',model:'deepseek_v3',cwd:'/project'},
    {usage:{output:10}},{type:'session/end-seed'}, {time:{},timestamp:time,usage:{output:2}}]);
  const rows = parseLines(raw,{},meta('dsh'));
  assert.deepEqual(rows.map(e=>[e.tokens,e.model,e.cwd]),[[2,'deepseek-v3','/project']]);
  const file = path.join(await write(),'data.db');
  const db = new (require('node:sqlite').DatabaseSync)(file);
  db.exec('CREATE TABLE events(time INTEGER, session_id TEXT, data TEXT, usage TEXT)');
  db.prepare('INSERT INTO events VALUES(?,?,?,?)').run(Math.floor(time/1000),'id','{"model":"deepseek-chat"}','{"output":4}');
  db.close();
  assert.deepEqual(databaseRows(file,'dsh',time-2000).map(e=>[e.model,e.tokens]),[['deepseek-chat',4]]);
});

test('multi-provider configuration never borrows the next key and prefers the coding endpoint', async t => {
  const { keyFromConfig, detectLocal, claudeGlmKey } = require('../src/providers/credentials');
  const write = await fixture(t);
  const home = await write();
  const yaml = 'providers:\n  other:\n    api_key: wrong\n  deepseek:\n    base_url: https://api.deepseek.com\n  another:\n    api_key: wrong';
  assert.equal(keyFromConfig(yaml,'deepseek'),'');
  assert.equal(keyFromConfig(yaml.replace('  another:', '    api_key: right\n  another:'),'deepseek'),'right');
  const toml = '[providers.moonshot]\nbase_url="https://api.moonshot.cn"\napi_key="standard"';
  assert.equal(keyFromConfig(toml,'kimi'),'standard');
  await write('.kimi/config.toml', toml);
  assert.equal(await discoverKey('kimi',home,{ KIMI_CODING_API_KEY:'coding' }),'coding');
  assert.equal(keyFromConfig(toml+'\n[providers.kimi]\nbase_url="https://api.kimi.com/coding"\napi_key="plan"','kimi'),'plan');
  await write('cc/settings.local.json',JSON.stringify({env:{ANTHROPIC_BASE_URL:'https://api.z.ai/api/anthropic',ANTHROPIC_API_KEY:'zai'}}));
  const env = { CLAUDE_CONFIG_DIR:path.join(home,'cc'), QWEN_HOME:path.join(home,'qw') };
  await write('qw/settings.json','{}');
  assert.equal(await claudeGlmKey(home,env),'zai');
  const config = await detectLocal(home,env,{glm:'~/cc'});
  assert.ok(config.glm.logs && config.glm.configured && config.kimi.configured && config.qwen.configured);
});

test('provider aliases, model strength and cached tier prices preserve model identity', () => {
  const { priceForModel, normalizeLiteLlmTable } = require('../src/model-pricing');
  const week = require('../src/mobile/token-week');
  for (const [name,id] of [['zai:glm-4.7','glm'],['glm4.7','glm'],['chatglm3','glm'],['deepseek_v3','deepseek'],['k2p5','kimi'],['qvq-72b','qwen']])
    assert.equal(resolveModelProvider(name,'claude'),id);
  assert.ok(week.modelStrength('qwq-32b') < week.modelStrength('qwen3-coder-plus'));
  for (const name of ['deepseek-chat','deepseek-v3','deepseek-r1','deepseek-reasoner','qwen3-coder-plus','qwen3-coder-flash','glm-4.6','kimi-k2.6','minimax-m2.1'])
    assert.ok(priceForModel(name), name);
  const raw = {};
  for (const [provider,model] of [['moonshot','moonshot-v1'],['dashscope','qwq-32b'],['minimax','abab6'],['zhipuai','glm-4.7']])
    raw[provider+'/'+model]={litellm_provider:provider,input_cost_per_token:1e-6,output_cost_per_token:2e-6};
  raw['dashscope/qwen3-coder-plus'] = { litellm_provider:'dashscope',
    tiered_pricing:[0,32000].map(lo=>({ range:[lo,lo+32000], input_cost_per_token:1e-6,output_cost_per_token:2e-6 })) };
  const table = normalizeLiteLlmTable(raw);
  assert.equal(Object.keys(table.models).length,5);
  assert.equal(normalizeLiteLlmTable(table.entries).models['qwen3-coder-plus'].tiers[0].above,32000);
});

test('budget, negative balance, MiniMax packs and a year of Chat counts survive mobile sanitization', () => {
  const today = new Date(2026,11,16);
  const models = ['deepseek-chat','deepseek-v3','deepseek-reasoner','deepseek-r1'].map(model=>({model,costUsd:1}));
  const budget = monthlyBudget([{day:'2026-12-16',costUsd:4,models}],100,'CNY',today);
  assert.ok(budget.spent>26 && budget.spent<32 && !budget.partial);
  const mm = normalizeMiniMax({model_remains:['a','b 5h'].map((model_name,i)=>({model_name,
    current_interval_total_count:10,current_interval_usage_count:1-i,remains_time:5000})),credit_packs:[{limit:5,remaining:2}]},time);
  assert.ok(mm.limitReached && mm.extraWindows[0].limitReached);
  assert.equal(mm.primaryWindow.resetAt,time+5000);
  assert.equal(mm.extraWindows[0].name,'b 5h');
  assert.ok(mm.extraWindows[1].creditPack && !mm.extraWindows[1].fold);
  const chatDays=Object.fromEntries(Array.from({length:366},(_,i)=>[new Date(time-i*86400000).toISOString().slice(0,10),1]));
  const payload = createMobilePayload({enabledProviders:PROVIDER_IDS,tokenActivity:{data:{chatDays}},
    deepseekUsage:{data:{localOnly:true,secondaryWindow:budget}}, deepseekActivity:{data:{harnesses:['dsh','/private']}},
    minimaxUsage:{data:mm}}).providers;
  assert.equal(payload.deepseek.usage.data.secondaryWindow.spent,budget.spent);
  assert.equal(payload.deepseek.usage.data.localOnly,true);
  assert.deepEqual(payload.deepseek.activity.data.harnesses,['dsh']);
  assert.ok(payload.minimax.usage.data.extraWindows[1].creditPack);
  assert.deepEqual(payload.codex.activity.data.chatDays,chatDays);
  assert.match(cards.localCards('deepseek',{balance:{currency:'CNY',total:-1.5}}, {},'zh-CN'),/-¥1.50/);
});

test('history skips unchanged signatures and manual refresh pierces a scanner snapshot', async t => {
  const write = await fixture(t);
  const home = await write();
  const scan = createScanner({home,env:{}});
  const log = '.kimi/sessions/s/wire.jsonl';
  const row = n => lines([{type:'StatusUpdate', payload:{token_usage:{input_other:n,output:1}}}])+'\n';
  await write(log,row(10));
  const first = await scan(['kimi'],0,{},{owner:'kimi',scanned:{}});
  assert.equal(first.get('kimi')[0].tokens,11);
  assert.equal((await scan(['kimi'],0,{},{owner:'kimi',scanned:first.scanned})).has('kimi'),false);
  await write(log,row(100));
  assert.equal((await scan(['kimi'],0,{},{force:true})).get('kimi')[0].tokens,101);
  await write(log,row(200));
  assert.equal((await scan(['kimi'],0,{},{force:true})).get('kimi')[0].tokens,201);
});

test('old OpenCode source keys migrate to one session total when the log is read again', () => {
  const data = normalizeStore(null).providers.glm;
  const row = { ts:time,model:'glm-4.7',baseInputTokens:20,harness:'opencode',sessionId:'s' };
  for (const source of ['opencode:db:s','opencode:file.json']) ingestEntries(data,[{ ...row,source }],{provider:'glm'});
  ingestEntries(data,[{...row,source:'opencode:s',legacySource:'opencode:file.json'}],{provider:'glm'});
  assert.equal(Object.values(data.days)[0].t,20);
});
