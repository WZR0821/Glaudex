const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const {
  normalizeAntigravityUsage,
  normalizeHub,
  findLanguageServer,
  findLanguageServers,
  parseKeyringCredentials,
  clearAntigravityCloudTokenCache,
  refreshAntigravityOAuth,
  readAntigravityUsage,
  parseGeneration,
  entriesFromRows,
  workspacePath
} = require('../src/antigravity');
const pace = require('../src/mobile/usage-pace');
const { formatModelName } = require('../src/mobile/token-week');

// 2026-11-27 本机 Antigravity 2.35.2（免费档）RetrieveUserQuotaSummary 的原样结构（描述文字略去）。
const FREE_SUMMARY = {
  response: {
    groups: [
      {
        displayName: 'Gemini Models',
        description: 'Models within this group: Gemini 4 Hydrogen, Gemini 3.8 Flash',
        buckets: [
          { bucketId: 'gemini-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', remainingFraction: 0.703012, resetTime: '2026-12-04T14:42:12Z' }
        ]
      },
      {
        displayName: 'Claude and GPT models',
        description: 'Models within this group: Claude Sonnet 4.6, Claude Opus 4.6, GPT-OSS 120B',
        buckets: [
          { bucketId: '3p-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', remainingFraction: 1 },
          { bucketId: '3p-5h', displayName: 'Five Hour Limit Remaining', window: '5h', remainingFraction: 1 }
        ]
      }
    ]
  }
};

const STATUS = { userStatus: { name: 'x', email: 'x@example.com', userTier: { id: 'free-tier', name: 'Antigravity Starter Quota' } } };

test('free tier: Gemini weekly is the big number, Claude/GPT 5h fills the 5h card, Claude/GPT weekly folds into the weekly card', () => {
  const usage = normalizeAntigravityUsage(FREE_SUMMARY, STATUS);
  assert.equal(usage.planType, 'Starter');
  assert.deepEqual(usage.secondaryWindow, { usedPercent: 30, remainingPercent: 70, resetAt: Date.parse('2026-12-04T14:42:12Z'), group: 'Gemini' });
  assert.deepEqual(usage.primaryWindow, { usedPercent: 0, remainingPercent: 100, resetAt: null, inactive: true, group: 'Claude/GPT' });
  assert.equal(usage.extraWindows.length, 1);
  assert.equal(usage.extraWindows[0].name, 'Claude/GPT');
  assert.equal(usage.extraWindows[0].fold, 'week');
  assert.equal(usage.limitReached, false);
  // 不把姓名、邮箱带进状态。
  assert.ok(!JSON.stringify(usage).includes('example.com'));
});

test('paid tier: both groups have 5h windows, the other group folds into each card', () => {
  const summary = JSON.parse(JSON.stringify(FREE_SUMMARY));
  summary.response.groups[0].buckets.push({ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.4, resetTime: '2026-11-28T03:00:00Z' });
  summary.response.groups[1].buckets[1] = { bucketId: '3p-5h', window: '5h', resetTime: '2026-11-28T04:00:00Z' };
  const usage = normalizeAntigravityUsage(summary, null);
  assert.equal(usage.planType, null);
  assert.equal(usage.primaryWindow.group, 'Gemini');
  assert.equal(usage.primaryWindow.remainingPercent, 40);
  const five = usage.extraWindows.find((item) => item.fold === 'five');
  // proto3 JSON 省掉了 0：有重置时间、没剩余比例 = 用尽。
  assert.equal(five.remainingPercent, 0);
  assert.equal(five.name, 'Claude/GPT · 5h');
  assert.equal(five.label, 'Claude/GPT');
  assert.equal(usage.limitReached, true);
  assert.equal(pace.windowDurationMs(`extra:${five.name}`, 'antigravity'), pace.FIVE_HOUR_MS);
  assert.equal(pace.windowDurationMs('extra:Claude/GPT', 'antigravity'), pace.WEEK_MS);
  const keys = pace.listWindows(usage, { provider: 'antigravity' }).map((entry) => entry.key);
  // 还没开始的 Claude/GPT 一周窗口（剩 100%、没有重置时间）不参与节奏和提醒。
  assert.deepEqual(keys, ['five', 'week', 'extra:Claude/GPT · 5h']);
});

test('reset credits say the Google API is not open yet, and AI credits are no longer reported', () => {
  // 3.0.1：Google 说有重置卡接口但还没开放；套餐里的 AI 点数不是重置卡，不再放进状态。
  const usage = normalizeAntigravityUsage(FREE_SUMMARY, {
    userStatus: { userTier: { name: 'Google AI Pro', availableCredits: [{ creditType: 'GOOGLE_ONE_AI', minimumCreditAmountForUsage: '50' }] } }
  });
  assert.deepEqual(usage.resetCredits, { availableCount: 0, credits: [], unavailableReason: 'not_released' });
  assert.equal('aiCredits' in usage, false);
});

test('quota summary without groups is rejected', () => {
  assert.equal(normalizeAntigravityUsage({ response: {} }, STATUS), null);
  assert.equal(normalizeAntigravityUsage(null, null), null);
});

test('hub file: needs a port and a token; stale pids are skipped', async () => {
  assert.equal(normalizeHub({ httpPort: 1, csrfToken: '' }), null);
  assert.equal(normalizeHub({ csrfToken: 'x' }), null);
  assert.deepEqual(normalizeHub({ pid: 5, httpsPort: 59969, httpPort: 59970, csrfToken: ' t ', lsVersion: '2.35.2' }), {
    pid: 5, httpPort: 59970, httpsPort: 59969, csrfToken: 't', version: '2.35.2'
  });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cmm-ag-'));
  try {
    await fs.mkdir(path.join(root, 'daemon'));
    await fs.writeFile(path.join(root, 'daemon', 'hub_1.json'), JSON.stringify({ pid: 111, httpPort: 1, csrfToken: 'dead' }));
    await fs.writeFile(path.join(root, 'daemon', 'hub_2.json'), JSON.stringify({ pid: 222, httpPort: 2, csrfToken: 'live' }));
    const hub = await findLanguageServer({ root, isAlive: (pid) => pid === 222 });
    assert.equal(hub.csrfToken, 'live');
    assert.equal(await findLanguageServer({ root, isAlive: () => false }), null);
    await assert.rejects(readAntigravityUsage({ root, isAlive: () => false }), { code: 'antigravity-not-running' });
    const usage = await readAntigravityUsage({
      root,
      isAlive: () => true,
      call: async (_hub, method) => (method === 'RetrieveUserQuotaSummary' ? FREE_SUMMARY : STATUS)
    });
    assert.equal(usage.secondaryWindow.remainingPercent, 70);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// ---- protobuf ----

function varint(value) {
  const bytes = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 128) | 0x80);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}
const vField = (field, value) => Buffer.concat([varint(field * 8), varint(value)]);
const lField = (field, payload) => {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  return Buffer.concat([varint(field * 8 + 2), varint(body.length), body]);
};
const msg = (...parts) => Buffer.concat(parts);

function generation({ input, output, cacheRead = 0, cacheWrite = 0, thinking = 0, response = 0, model = 'gemini-4-hydrogen', step = 3, responseId = 'r1' }) {
  const usage = msg(vField(1, 1525), vField(2, input), vField(3, output), cacheWrite ? vField(4, cacheWrite) : Buffer.alloc(0), vField(5, cacheRead),
    vField(9, thinking), vField(10, response), lField(11, responseId), vField(6, 24));
  const custom = lField(20, msg(lField(1, 'last_step_index'), lField(2, String(step))));
  const chat = msg(vField(3, 1525), lField(4, usage), lField(19, model), custom, lField(21, 'Gemini 4 Hydrogen (High)'),
    // 未知的 64 位字段（fixed64）要能跳过
    Buffer.concat([varint(13 * 8 + 1), Buffer.alloc(8)]));
  return msg(lField(1, chat), lField(2, varint(step)), lField(4, 'exec-1'));
}

function stepMetadata(seconds) {
  return msg(lField(1, msg(vField(1, seconds), vField(2, 5_000_000))), vField(3, 5));
}

test('generation metadata: usage, model and step index come out of the protobuf', () => {
  const parsed = parseGeneration(generation({ input: 4905, output: 1124, cacheRead: 24570, thinking: 686, response: 438 }));
  assert.equal(parsed.input, 4905);
  assert.equal(parsed.output, 1124);
  assert.equal(parsed.cacheRead, 24570);
  assert.equal(parsed.cacheWrite, 0);
  assert.equal(parsed.model, 'gemini-4-hydrogen');
  assert.deepEqual(parsed.stepIndices, [3]);
  assert.equal(parsed.lastStepIndex, 3);
  assert.equal(parsed.responseId, 'r1');
  assert.equal(parseGeneration(Buffer.from([0xff, 0xff])), null);
});

test('entries: Claude-style token fields, step timestamps, dedupe key', () => {
  const rows = [
    { idx: 0, data: generation({ input: 100, output: 20, cacheRead: 900, step: 1, responseId: 'a' }) },
    { idx: 1, data: generation({ input: 50, output: 0, thinking: 7, response: 3, cacheRead: 0, step: 9, responseId: 'b' }) },
    { idx: 2, data: msg(lField(1, msg(vField(3, 1)))) }
  ];
  const steps = [{ idx: 1, metadata: stepMetadata(1795790572) }];
  const entries = entriesFromRows(rows, steps, { sessionId: 'conv', cwd: '/tmp/p', fallbackTs: 1 });
  assert.equal(entries.length, 2);
  const [first, second] = entries;
  assert.equal(first.id, 'ag:a');
  assert.equal(first.ts, 1795790572005);
  assert.equal(first.tokens, 1020);
  assert.equal(first.inputTokens, 1000);
  assert.equal(first.cachedInputTokens, 900);
  assert.equal(first.ioTokens, 120);
  assert.equal(first.baseInputTokens, 100);
  assert.equal(first.outputTokens, 20);
  assert.equal(first.sessionId, 'conv');
  assert.equal(first.cwd, '/tmp/p');
  // 第 9 步不在 steps 表里：沿用上一条的时间。
  assert.equal(second.ts, first.ts);
  // 只有分项时按思考 + 回答相加。
  assert.equal(second.outputTokens, 10);
});

test('workspace uris become a local path', () => {
  assert.equal(workspacePath('file:///Users/me/My%20Project'), '/Users/me/My Project');
  assert.equal(workspacePath(''), null);
  assert.equal(workspacePath('https://example.com'), null);
});

test('Gemini model ids get a readable name', () => {
  assert.equal(formatModelName('gemini-4-hydrogen'), 'Gemini 4 Hydrogen');
  assert.equal(formatModelName('gemini-3.8-flash'), 'Gemini 3.8 Flash');
  assert.equal(formatModelName('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(formatModelName('claude-opus-5-5-high'), 'Opus 5.5');
  assert.equal(formatModelName('gpt-oss-120b'), 'GPT-OSS 120B');
});

test('multi-hub fallback: tries the next live hub when the newest one fails', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cmm-ag-multi-'));
  try {
    await fs.mkdir(path.join(root, 'daemon'));
    const older = path.join(root, 'daemon', 'hub_1.json');
    const newer = path.join(root, 'daemon', 'hub_2.json');
    await fs.writeFile(older, JSON.stringify({ pid: 101, httpPort: 1001, csrfToken: 'good' }));
    await fs.writeFile(newer, JSON.stringify({ pid: 102, httpPort: 1002, csrfToken: 'stale' }));
    const oldTime = new Date(Date.now() - 10_000);
    await fs.utimes(older, oldTime, oldTime);

    const hubs = await findLanguageServers({ root, isAlive: () => true });
    assert.equal(hubs.length, 2);
    assert.equal(hubs[0].csrfToken, 'stale');

    const tried = [];
    const usage = await readAntigravityUsage({
      root,
      isAlive: () => true,
      call: async (hub, method) => {
        if (method === 'RetrieveUserQuotaSummary') tried.push(hub.csrfToken);
        if (hub.csrfToken === 'stale') throw Object.assign(new Error('refused'), { code: 'antigravity-not-running' });
        return method === 'RetrieveUserQuotaSummary' ? FREE_SUMMARY : STATUS;
      }
    });
    assert.deepEqual(tried, ['stale', 'good']);
    assert.equal(usage.secondaryWindow.remainingPercent, 70);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('cloud fallback: reads Antigravity quota via OAuth keyring credentials when app is closed', async () => {
  clearAntigravityCloudTokenCache();
  const payload = Buffer.from(JSON.stringify({
    token: {
      access_token: 'old-access',
      refresh_token: 'r-token',
      expiry: '2020-01-01T00:00:00Z'
    }
  }), 'utf8').toString('base64');
  const parsed = parseKeyringCredentials(`go-keyring-base64:${payload}`);
  assert.equal(parsed.accessToken, 'old-access');
  assert.equal(parsed.refreshToken, 'r-token');
  assert.equal(parseKeyringCredentials('not-json'), null);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cmm-ag-cloud-'));
  try {
    let refreshCount = 0;
    const calledPaths = [];
    const usage = await readAntigravityUsage({
      root,
      isAlive: () => false,
      readCredentials: async () => parsed,
      refreshOAuth: async (rt) => {
        refreshCount += 1;
        assert.equal(rt, 'r-token');
        return { accessToken: 'fresh-access', refreshToken: rt, expiresAt: Date.now() + 3600_000 };
      },
      callCloud: async (token, endpoint) => {
        assert.equal(token, 'fresh-access');
        calledPaths.push(endpoint);
        if (endpoint.includes('retrieveUserQuotaSummary')) return { groups: FREE_SUMMARY.response.groups };
        return { currentTier: { name: 'Antigravity' }, paidTier: { name: 'Google AI Pro' } };
      }
    });
    assert.equal(refreshCount, 1);
    assert.deepEqual(calledPaths, ['/v1internal:retrieveUserQuotaSummary', '/v1internal:loadCodeAssist']);
    assert.equal(usage.planType, 'Google AI Pro');
    assert.equal(usage.secondaryWindow.remainingPercent, 70);
  } finally {
    clearAntigravityCloudTokenCache();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('cloud fallback: retries once with refreshed OAuth token on 401', async () => {
  clearAntigravityCloudTokenCache();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cmm-ag-401-'));
  try {
    let attempts = 0;
    const usage = await readAntigravityUsage({
      root,
      isAlive: () => false,
      readCredentials: async () => ({
        accessToken: 'revoked-access',
        refreshToken: 'r2',
        expiresAt: Date.now() + 3600_000
      }),
      refreshOAuth: async () => ({ accessToken: 'new-access', refreshToken: 'r2', expiresAt: Date.now() + 3600_000 }),
      callCloud: async (token, endpoint) => {
        if (endpoint.includes('retrieveUserQuotaSummary')) {
          attempts += 1;
          if (token === 'revoked-access') {
            const err = new Error('HTTP 401');
            err.status = 401;
            throw err;
          }
          return { groups: FREE_SUMMARY.response.groups };
        }
        return { currentTier: { name: 'Antigravity Starter Quota' } };
      }
    });
    assert.equal(attempts, 2);
    assert.equal(usage.planType, 'Starter');
  } finally {
    clearAntigravityCloudTokenCache();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('OAuth refresh tries the client pairs found in the app until one works, then remembers it', async () => {
  const pairs = [{ id: 'a.apps.googleusercontent.com', secret: 'GOCSPX-a' }, { id: 'b.apps.googleusercontent.com', secret: 'GOCSPX-b' }];
  const tried = [];
  const post = async (host, requestPath, headers, form) => {
    const clientId = new URLSearchParams(form).get('client_id');
    tried.push(clientId);
    if (clientId.startsWith('a.')) throw Object.assign(new Error('HTTP 401'), { status: 401 });
    return { access_token: 'fresh', expires_in: 3600 };
  };
  const first = await refreshAntigravityOAuth('rt-1', { findClients: async () => pairs, post });
  assert.equal(first.accessToken, 'fresh');
  assert.deepEqual(tried, ['a.apps.googleusercontent.com', 'b.apps.googleusercontent.com']);
  // 记住了能用的那对：下次只试它
  tried.length = 0;
  await refreshAntigravityOAuth('rt-1', { findClients: async () => pairs, post });
  assert.deepEqual(tried, ['b.apps.googleusercontent.com']);
  // 网络错误直接报出来，不当成令牌失效
  await assert.rejects(
    refreshAntigravityOAuth('rt-1', { findClients: async () => pairs, post: async () => { throw Object.assign(new Error('timeout'), { name: 'AbortError' }); } }),
    /timeout/
  );
  // 找不到客户端：按「没在运行」报
  await assert.rejects(refreshAntigravityOAuth('rt-2', { findClients: async () => [], post }), (error) => error.code === 'antigravity-not-running');
});

test('OAuth refresh backs off after every client pair is rejected for the same token', async () => {
  const pairs = [{ id: 'c.apps.googleusercontent.com', secret: 'GOCSPX-c' }];
  let calls = 0;
  const post = async () => { calls += 1; throw Object.assign(new Error('HTTP 400'), { status: 400 }); };
  const now = Date.now();
  await assert.rejects(refreshAntigravityOAuth('revoked', { findClients: async () => pairs, post, now }), (error) => error.status === 401);
  await assert.rejects(refreshAntigravityOAuth('revoked', { findClients: async () => pairs, post, now: now + 60_000 }), (error) => error.status === 401);
  assert.equal(calls, 1, 'no second round of requests inside the back-off');
});

test('Antigravity prefers paid tiers, accepts nested status and never uses account names', () => {
  const plan = (status) => normalizeAntigravityUsage(FREE_SUMMARY, status).planType;
  assert.equal(plan({ ...STATUS, paidTier: { id: 'g1-pro-tier' } }), 'Google AI Pro');
  assert.equal(plan({ response: { userStatus: { userTier: { displayName: 'Antigravity Ultra Quota' } } } }), 'Ultra');
  assert.equal(plan({ paidTier: { name: 'Antigravity' }, currentTier: { name: 'Google AI Pro' } }), 'Google AI Pro');
  assert.equal(plan({ userStatus: { name: 'private', userTier: { name: 'Antigravity' } } }), null);
});

test('local quota without a tier only fetches the plan and survives a plan outage or account switch', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cmm-ag-tier-'));
  t.after(() => { clearAntigravityCloudTokenCache(); return fs.rm(root, { recursive: true, force: true }); });
  await fs.mkdir(path.join(root, 'daemon'));
  await fs.writeFile(path.join(root, 'daemon', 'hub_1.json'), JSON.stringify({ pid: 111, httpPort: 1, csrfToken: 'local' }));
  const paths = [];
  const read = (account, fail = false, tierId) => readAntigravityUsage({
    root, isAlive: () => true,
    call: async (_, method) => method === 'RetrieveUserQuotaSummary' ? FREE_SUMMARY : { userStatus: { userTier: { name: 'Antigravity', id: tierId } } },
    readCredentials: async () => ({ accessToken: account, expiresAt: Date.now() + 3600_000 }),
    callCloud: async (_, endpoint) => {
      paths.push(endpoint);
      if (fail) throw new Error('timeout');
      return { paidTier: { name: 'Google AI Pro' } };
    }
  });
  assert.equal((await read('A')).planType, 'Google AI Pro');
  assert.equal((await read('A', true)).planType, 'Google AI Pro');
  const next = await read('B', true);
  assert.equal(next.planType, null);
  assert.equal(next.secondaryWindow.remainingPercent, 70);
  assert.equal((await read('B', false, 'free-tier')).planType, 'Google AI Pro');
  assert.deepEqual(paths, Array(4).fill('/v1internal:loadCodeAssist'));
});

// ---- 4.1.0：关掉 Antigravity 后保留最后一次真实读数 ----
const { createAntigravityUsageReader, settleQuota, quotaFromSample, dropPlaceholderSamples } = require('../src/antigravity');
const HOUR = 3600_000;
const T0 = Date.UTC(2026, 11, 25, 4, 39);
const live = (used, resetAt) => ({ usedPercent: used, remainingPercent: 100 - used, resetAt });
const idle = () => ({ usedPercent: 0, remainingPercent: 100, resetAt: null, inactive: true });
const gemini = (five, week) => ({ key: 'gemini', label: 'Gemini', five, week, others: [] });
const other = (five = idle(), week = idle()) => ({ key: '3p', label: 'Claude/GPT', five, week, others: [] });
const localReading = (extra = {}) => ({ source: 'local', planType: 'Google AI Pro', account: 'me', groups: [gemini(live(26, T0 + 3 * HOUR), live(7, T0 + 80 * HOUR)), other()], ...extra });
// 2026-12-25 用真实账号读到的后台返回：只有 Claude/GPT 一组，剩余 100%、没有重置时间。
const CLOUD_PLACEHOLDER = () => ({ source: 'cloud', planType: 'Google AI Pro', account: null, groups: [other()] });

async function readerFixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'glaudex-ag-hold-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const box = { now: T0, next: localReading(), file: path.join(dir, 'antigravity-quota.json') };
  box.open = (options = {}) => createAntigravityUsageReader({ file: box.file, now: () => box.now, ...options, read: async () => {
    if (box.next instanceof Error) throw box.next;
    return box.next;
  } });
  return box;
}

test('closing Antigravity keeps the last real reading until each window resets', async (t) => {
  const box = await readerFixture(t);
  let read = box.open();
  const before = await read();
  assert.equal(before.heldAt, undefined);
  box.next = CLOUD_PLACEHOLDER();
  box.now += HOUR;
  const held = await read();
  assert.equal(held.heldAt, T0);
  assert.deepEqual([held.primaryWindow, held.secondaryWindow, held.extraWindows, held.planType],
    [before.primaryWindow, before.secondaryWindow, before.extraWindows, before.planType]);
  // 关掉 Glaudex 再开，读的是存盘的那份；断网也一样。
  read = box.open();
  assert.equal((await read()).primaryWindow.usedPercent, 26);
  box.next = Object.assign(new Error('offline'), { code: 'ENOTFOUND' });
  assert.equal((await read()).secondaryWindow.usedPercent, 7);
  // 5 小时到点：这一张恢复成满的、还没开始计时，一周不动。
  box.now = T0 + 3 * HOUR;
  const later = await read();
  assert.deepEqual([later.primaryWindow.remainingPercent, later.primaryWindow.inactive, later.primaryWindow.resetAt], [100, true, null]);
  assert.equal(later.secondaryWindow.usedPercent, 7);
  box.now = T0 + 81 * HOUR;
  assert.equal((await read()).secondaryWindow.remainingPercent, 100);
  // 重新打开，换成真实读数，不再标沿用。
  box.next = localReading({ groups: [gemini(live(3, box.now + 5 * HOUR), live(1, box.now + 160 * HOUR)), other()] });
  const reopened = await read();
  assert.equal(reopened.heldAt, undefined);
  assert.equal(reopened.primaryWindow.usedPercent, 3);
  assert.doesNotMatch(await fs.readFile(box.file, 'utf8'), /@|token/i);
});

test('without any stored reading a placeholder is reported as not running instead of 100%', async (t) => {
  const box = await readerFixture(t);
  box.next = CLOUD_PLACEHOLDER();
  await assert.rejects(box.open()(), { code: 'antigravity-not-running' });
  // 新账号两组都给了、都没用过：这是真的 100%。
  box.next = { ...CLOUD_PLACEHOLDER(), groups: [gemini(idle(), idle()), other()] };
  assert.equal((await box.open()()).primaryWindow.remainingPercent, 100);
});

test('an upgrade without a stored file starts from the last real quota sample', async (t) => {
  const box = await readerFixture(t);
  const samples = [
    { t: T0 - HOUR, five: 26, week: 7, fiveReset: T0 + 3 * HOUR, weekReset: T0 + 80 * HOUR },
    { t: T0, five: 0, week: 0, fiveReset: null, weekReset: null }
  ];
  box.next = CLOUD_PLACEHOLDER();
  const usage = await box.open({ seed: () => quotaFromSample(samples) })();
  assert.equal(usage.heldAt, T0 - HOUR);
  assert.deepEqual([usage.primaryWindow.usedPercent, usage.primaryWindow.group, usage.secondaryWindow.usedPercent], [26, 'Gemini', 7]);
  assert.deepEqual(usage.extraWindows.map((item) => [item.label, item.inactive]), [['Claude/GPT', true], ['Claude/GPT', true]]);
  assert.equal(quotaFromSample([samples[1]]), null);
  // 曲线里的假 0 去掉；真的到了重置时间以后的 0 留着。
  const afterReset = { ...samples[1], t: T0 + 81 * HOUR };
  assert.deepEqual(dropPlaceholderSamples([samples[1], ...samples, afterReset]), [samples[1], samples[0], afterReset]);
});

test('cloud groups with real numbers replace only themselves', () => {
  const { store } = settleQuota(localReading(), null, T0);
  const now = T0 + HOUR;
  const mixed = settleQuota({ ...CLOUD_PLACEHOLDER(), groups: [other(live(40, now + HOUR), live(9, now + 90 * HOUR))] }, store, now);
  assert.equal(mixed.held, true);
  assert.equal(mixed.at, T0);
  assert.deepEqual(mixed.store.groups.map((group) => [group.key, group.five.usedPercent, group.at]), [['gemini', 26, T0], ['3p', 40, now]]);
  const full = settleQuota({ ...localReading(), source: 'cloud', groups: [gemini(live(30, now + HOUR), live(8, now + 80 * HOUR))] }, store, now);
  assert.equal(full.held, false);
  assert.equal(full.store.groups[0].five.usedPercent, 30);
});

test('a blank local answer right after launch waits, another account or 15 minutes of it does not', () => {
  const { store } = settleQuota(localReading(), null, T0);
  const blank = localReading({ groups: [gemini(idle(), idle()), other()] });
  const first = settleQuota(blank, store, T0 + 60_000);
  assert.equal(first.held, true);
  assert.equal(settleQuota(blank, first.store, T0 + 10 * 60_000).held, true);
  assert.equal(settleQuota(blank, first.store, T0 + 17 * 60_000).held, false);
  assert.equal(settleQuota({ ...blank, account: 'someone-else' }, store, T0 + 60_000).held, false);
  // 中间关掉过就重新计时。
  const closed = settleQuota(CLOUD_PLACEHOLDER(), first.store, T0 + 2 * 60_000);
  assert.equal(closed.store.blankSince, undefined);
});

test('a running Antigravity that fails to answer is still an error', async (t) => {
  const box = await readerFixture(t);
  const read = box.open();
  await read();
  box.next = Object.assign(new Error('timeout'), { running: true });
  await assert.rejects(read(), /timeout/);
});
