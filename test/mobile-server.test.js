const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const {
  createMobileManifest,
  createMobilePayload,
  createMobileServer,
  findPreferredLanAddress,
  mobilePayloadSignature
} = require('../src/mobile-server');

function sampleState() {
  return {
    language: 'zh-CN',
    enabledProviders: ['codex', 'claude'],
    usage: {
      status: 'ok',
      fetchedAt: 1234,
      data: {
        primaryWindow: { remainingPercent: 61, resetAt: 5000 },
        secondaryWindow: { remainingPercent: 72, resetAt: 9000 },
        accessToken: 'must-not-leak',
        resetCredits: {
          availableCount: 1,
          credits: [{ status: 'available', title: 'Reset credit', expiresAt: 10_000, secret: 'hidden' }]
        }
      }
    },
    tokenActivity: {
      status: 'ok',
      data: {
        source: 'codex_local',
        units: 'tokens',
        windowDays: 30,
        windows: {
          fiveHour: {
            startAt: 1000,
            endAt: 2000,
            basis: 'cycle',
            tokens: 60,
            ioTokens: 20,
            inputTokens: 50,
            cachedInputTokens: 40,
            threads: 1
          },
          week: {
            startAt: 500,
            endAt: 2000,
            basis: 'cycle',
            tokens: 120,
            ioTokens: 80,
            inputTokens: 100,
            cachedInputTokens: 40,
            threads: 2
          }
        },
        days: [{
          day: '2026-07-23',
          tokens: 120,
          ioTokens: 80,
          inputTokens: 100,
          cachedInputTokens: 40,
          threads: 2,
          costUsd: 0.12
        }]
      }
    },
    radar: {
      status: 'ok',
      data: {
        sourceUrl: 'https://codexradar.com/',
        modelIq: {
          updatedAt: '2026-07-23T10:00:00Z',
          scoreMode: 'codex-four-weighted-150-v2',
          roundTestedAt: '2026-11-19T14:27:52.091213+00:00',
          items: [{
            label: 'GPT-5.6', score: 101, status: 'green',
            totalCostUsd: 0.36, totalTaskSeconds: 411.9,
            taskScores: [{ key: 'combined', points: 40.8, max: 60, secret: 'must-not-leak' }]
          }]
        },
        quotaRadar: { rows: [{ tier: 'Plus', five_h: 12, seven_d: 30 }] }
      }
    },
    claudeUsage: { status: 'idle', data: null },
    claudeActivity: { status: 'idle', data: null },
    claudeRadar: { status: 'idle', data: null }
  };
}

test('mobile payload includes display data and excludes credential-shaped fields', () => {
  const payload = createMobilePayload(sampleState());
  assert.equal(payload.providers.codex.usage.data.primaryWindow.remainingPercent, 61);
  assert.equal(payload.providers.codex.activity.data.days[0].threads, 2);
  assert.equal(payload.providers.codex.activity.data.days[0].cachedInputTokens, 40);
  assert.equal(payload.providers.codex.activity.data.windows.fiveHour.tokens, 60);
  assert.equal(payload.providers.codex.radar.data.modelIq.items[0].score, 101);
  assert.equal(payload.providers.codex.radar.data.modelIq.roundTestedAt, '2026-11-19T14:27:52.091213+00:00');
  assert.deepEqual(payload.providers.codex.radar.data.modelIq.items[0].taskScores, [{ key: 'combined', points: 40.8, max: 60 }]);
  assert.equal(payload.providers.codex.radar.data.modelIq.items[0].totalTaskSeconds, 411.9);
  assert.equal(payload.providers.codex.usage.data.resetCredits.credits[0].title, 'Reset credit');
  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('must-not-leak'), false);
  assert.equal(serialized.includes('hidden'), false);
});

test('mobile payload keeps reset credit details from both providers', () => {
  const state = sampleState();
  // Codex 的到期时间是 ISO 字符串，Claude 的是毫秒数；手机端两种都要拿到。
  state.usage.data.resetCredits.credits[0].expiresAt = '2026-12-01T22:15:13.264738Z';
  state.claudeUsage = {
    status: 'ok',
    data: {
      primaryWindow: { remainingPercent: 70, resetAt: 5000 },
      secondaryWindow: { remainingPercent: 96, resetAt: 9000 },
      resetCredits: {
        availableCount: 2,
        unavailableReason: null,
        credits: [{ status: 'pending', title: '', kind: 'session', resetsLeft: 2, resetsTotal: 3, expiresAt: 20_000, id: 'grant-id' }]
      }
    }
  };
  const payload = createMobilePayload(state);
  assert.equal(payload.providers.codex.usage.data.resetCredits.credits[0].expiresAt, Date.parse('2026-12-01T22:15:13.264738Z'));
  assert.deepEqual(payload.providers.claude.usage.data.resetCredits, {
    availableCount: 2,
    error: null,
    unavailableReason: null,
    credits: [{ status: 'pending', title: null, kind: 'session', resetsLeft: 2, resetsTotal: 3, expiresAt: 20_000 }]
  });

  state.claudeUsage.data.resetCredits = { availableCount: 0, credits: [], unavailableReason: 'surface', error: null };
  assert.equal(createMobilePayload(state).providers.claude.usage.data.resetCredits.unavailableReason, 'surface');
});

test('mobile payload carries the Claude per-surface weekly breakdown (3.0.2, Cowork)', () => {
  const state = sampleState();
  state.claudeUsage = {
    status: 'ok',
    data: {
      primaryWindow: { remainingPercent: 70, resetAt: 5000 },
      secondaryWindow: { remainingPercent: 88, resetAt: 9000 },
      surfaceBreakdown: {
        asOf: 1000,
        windowStart: 500,
        rows: [
          { key: 'claude_code', label: 'Claude Code', sharePercent: 56, limitPercent: 7, secret: 'x' },
          { key: 'cowork', label: 'Cowork', sharePercent: 44, limitPercent: 6 },
          { key: '', label: 'nameless', sharePercent: 1, limitPercent: 1 },
          { key: 'chat', label: 'Chats', sharePercent: null, limitPercent: null }
        ]
      }
    }
  };
  assert.deepEqual(createMobilePayload(state).providers.claude.usage.data.surfaceBreakdown, {
    asOf: 1000,
    windowStart: 500,
    rows: [
      { key: 'claude_code', label: 'Claude Code', sharePercent: 56, limitPercent: 7 },
      { key: 'cowork', label: 'Cowork', sharePercent: 44, limitPercent: 6 }
    ]
  });
  state.claudeUsage.data.surfaceBreakdown = null;
  assert.equal(createMobilePayload(state).providers.claude.usage.data.surfaceBreakdown, null);
});

test('mobile payload carries stored daily summaries and weekly attribution for the long-range views (2.0.0)', () => {
  const state = sampleState();
  const data = state.tokenActivity.data;
  data.pricingAsOf = '2026-11-20';
  data.windows.week.attribution = {
    costUsd: 12.5,
    pricedTokens: 1000,
    unpricedTokens: 0,
    projects: [{ name: 'alpha', costUsd: 10, tokens: 800, secret: 'x' }, { name: null, other: 2, costUsd: 2.5, tokens: 200 }]
  };
  data.history = {
    status: 'ready',
    coverageStart: '2025-12-01',
    days: Array.from({ length: 400 }, (_, index) => ({
      day: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`,
      tokens: index,
      ioTokens: 1,
      inputTokens: 2,
      cachedInputTokens: 1,
      costUsd: 0.5,
      threads: 3,
      value: 99,
      projects: [{ name: 'should-not-travel' }],
      models: Array.from({ length: 9 }, (_, model) => ({ model: `m${model}`, value: model, costUsd: 1 }))
    })).concat([{ day: 'not-a-day', tokens: 5 }])
  };
  const activity = createMobilePayload(state).providers.codex.activity.data;
  assert.equal(activity.pricingAsOf, '2026-11-20');
  assert.equal(activity.history.status, 'ready');
  assert.equal(activity.history.coverageStart, '2025-12-01');
  assert.equal(activity.history.days.length, 340);
  const stored = activity.history.days.at(-1);
  assert.equal(stored.tokens, 399);
  assert.equal(stored.models.length, 9);
  assert.equal(stored.projects, undefined);
  assert.equal(stored.value, undefined);
  assert.deepEqual(activity.windows.week.attribution.projects, [
    { name: 'alpha', other: 0, costUsd: 10, tokens: 800 },
    { name: null, other: 2, costUsd: 2.5, tokens: 200 }
  ]);
  assert.equal(activity.windows.fiveHour.attribution, undefined);
});

test('mobile payload carries the model color book so the phone uses the same colors (3.0.1)', () => {
  const state = sampleState();
  state.tokenActivity.data.modelColors = {
    'gpt-6.2-astra': { family: 'gpt', shade: null, main: true },
    'gpt-6.2-sol': { family: 'gpt', shade: 1, main: false, secret: 'x' },
    'kimi-k3': { family: 'misc', shade: 0, main: true },
    'bad-family': { family: 'oops', shade: 0 },
    'bad-shade': { family: 'gpt', shade: -2 },
    'no-entry': null
  };
  const book = createMobilePayload(state).providers.codex.activity.data.modelColors;
  assert.deepEqual(book, {
    'gpt-6.2-astra': { family: 'gpt', shade: null, main: true },
    'gpt-6.2-sol': { family: 'gpt', shade: 1, main: false },
    'kimi-k3': { family: 'misc', shade: 0, main: false }
  });
  delete state.tokenActivity.data.modelColors;
  assert.equal(createMobilePayload(state).providers.codex.activity.data.modelColors, null);
});

test('mobile payload carries hours, five-hour windows and the weekly report for the day detail and 周报 (2.0.0)', () => {
  const state = sampleState();
  const data = state.tokenActivity.data;
  data.days[0].hours = Array.from({ length: 24 }, (_, hour) => (hour === 14 ? 90 : hour === 3 ? -5 : 1));
  data.days.push({ day: '2026-07-22', tokens: 5, hours: [1, 2, 3] });
  data.fiveHourWindows = [
    { startAt: 1000, endAt: 2000, peak: 40, secret: 'x' },
    { startAt: 3000, endAt: 2000, peak: 10 },
    { startAt: 'soon', endAt: 4000, peak: 5 }
  ];
  data.fiveHourUnlimited = true;
  data.weeklyReport = {
    start: '2026-07-13',
    end: '2026-07-19',
    previousStart: '2026-07-06',
    tokens: 900,
    busiestDay: { day: '2026-07-15', tokens: 500 },
    busiestHour: { hour: 25, tokens: 1 },
    models: Array.from({ length: 6 }, (_, index) => ({ model: `m${index}`, tokens: 10, costUsd: 1, token: 'must-not-leak' })),
    projects: [{ name: 'p'.repeat(200), tokens: 800, costUsd: 2, sessions: 3, cwd: '/Users/someone/secret' }],
    previousTokens: 300,
    quotaLow: { usedPercent: 140, at: 5000 }
  };
  const activity = createMobilePayload(state).providers.codex.activity.data;
  assert.equal(activity.days[0].hours.length, 24);
  assert.equal(activity.days[0].hours[14], 90);
  assert.equal(activity.days[0].hours[3], 0, 'negative counts are clamped');
  assert.equal(activity.days[1].hours, undefined, 'a malformed hours list is dropped');
  assert.deepEqual(activity.fiveHourWindows, [{ startAt: 1000, endAt: 2000, peak: 40 }]);
  assert.equal(activity.fiveHourUnlimited, true);
  const report = activity.weeklyReport;
  assert.equal(report.start, '2026-07-13');
  assert.equal(report.busiestHour, null);
  assert.equal(report.models.length, 4);
  assert.equal(report.models[0].token, undefined);
  assert.equal(report.projects[0].name.length, 80);
  assert.equal(report.projects[0].cwd, undefined);
  assert.deepEqual(report.quotaLow, { usedPercent: 100, at: 5000 });
  assert.equal(JSON.stringify(activity).includes('must-not-leak'), false);

  data.weeklyReport = { start: 'last week' };
  assert.equal(createMobilePayload(state).providers.codex.activity.data.weeklyReport, null);
});

test('mobile payload carries compact history and the relevant status summary', () => {
  const state = sampleState();
  const day = Array.from({ length: 200 }, (_, index) => ({ t: 1_000 + index * 60_000, five: index / 3, week: 20.04, ex: { Fable: 41.26 } }));
  state.usageHistory = { codex: day };
  state.usageHistoryWeek = { codex: day.slice(0, 50) };
  state.codexStatus = {
    status: 'ok',
    fetchedAt: 99,
    data: {
      level: 'minor',
      home: 'https://status.openai.com/',
      components: [{ name: 'Codex', status: 'degraded_performance', level: 'minor' }],
      incidents: [{ name: 'Elevated errors', impact: 'minor', status: 'investigating', updatedAt: 50 }],
      pageDescription: 'not forwarded'
    }
  };
  const payload = createMobilePayload(state);
  const history = payload.providers.codex.history;
  assert.ok(history.day.length <= 96);
  assert.equal(history.day.at(-1).t, day.at(-1).t);
  assert.equal(history.day[0].week, 20);
  assert.deepEqual(history.day[0].ex, { Fable: 41.3 });
  assert.equal(history.week.length, 50);
  assert.equal(payload.providers.codex.serviceStatus.level, 'minor');
  assert.equal(payload.providers.codex.serviceStatus.components[0].name, 'Codex');
  assert.equal(JSON.stringify(payload).includes('not forwarded'), false);
  assert.equal(payload.providers.claude.history, null);
});

test('payload signature ignores timestamps and transient refreshing state', () => {
  const state = sampleState();
  const first = createMobilePayload(state);
  state.usage = { ...state.usage, status: 'refreshing', fetchedAt: 9_999 };
  state.usageHistory = { codex: [{ t: 5, five: 1, week: 2 }] };
  const second = createMobilePayload(state);
  second.sync = { generatedAt: 123 };
  assert.equal(mobilePayloadSignature(first), mobilePayloadSignature(second));
  state.usage = { ...state.usage, data: { ...state.usage.data, primaryWindow: { remainingPercent: 60, resetAt: 5000 } } };
  assert.notEqual(mobilePayloadSignature(first), mobilePayloadSignature(createMobilePayload(state)));
});

test('preferred LAN address favors Wi-Fi and ignores loopback and link-local interfaces', () => {
  const address = findPreferredLanAddress({
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    en7: [{ address: '169.254.8.253', family: 'IPv4', internal: false }],
    utun3: [{ address: '100.84.2.5', family: 'IPv4', internal: false }],
    en0: [{ address: '192.168.0.23', family: 'IPv4', internal: false }]
  });
  assert.equal(address, '192.168.0.23');
  assert.equal(findPreferredLanAddress({
    utun3: [{ address: '10.88.1.12', family: 'IPv4' }],
    en4: [{ address: '100.84.2.5', family: 'IPv4' }]
  }), null);
});

test('mobile manifest keeps the access token in the installed start URL', () => {
  const manifest = createMobileManifest('install-token');
  assert.equal(manifest.id, '/mobile/');
  assert.equal(manifest.start_url, '/mobile/?token=install-token');
});

test('mobile server requires the access token for state data', async (context) => {
  const token = 'test-token-12345678901234567890';
  const server = createMobileServer({
    assetsDir: path.join(__dirname, '..', 'src', 'mobile'),
    getAccessToken: () => token,
    getState: sampleState,
    onRefresh: () => {},
    port: 0
  });
  context.after(() => server.stop());
  const address = await server.start();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);

  for (const route of ['/', '/mobile']) {
    const redirect = await fetch(`${baseUrl}${route}?token=demo`, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/mobile/?token=demo');
    assert.equal(redirect.headers.get('cache-control'), 'no-store');
  }
  const unauthorized = await fetch(`${baseUrl}/api/state`);
  assert.equal(unauthorized.status, 401);

  const authorized = await fetch(`${baseUrl}/api/state`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(authorized.status, 200);
  const body = await authorized.json();
  assert.equal(body.providers.codex.label, 'GPT');

  const page = await fetch(`${baseUrl}/mobile/`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const pageText = await page.text();
  const scriptPath = pageText.match(/src="\.\/(mobile\.js\?v=[^"]+)"/)?.[1];
  assert.ok(scriptPath);
  assert.equal((await fetch(`${baseUrl}/mobile/${scriptPath}`)).status, 200);
  assert.match(pageText, /AI 用量/);
  // 节奏模块和桌面面板共用，手机页面要能单独加载到它（放在 mobile.js 之前）。
  assert.ok(pageText.indexOf('./usage-pace.js') > 0 && pageText.indexOf('./usage-pace.js') < pageText.indexOf('./mobile.js'));
  const paceScript = await fetch(`${baseUrl}/mobile/usage-pace.js`);
  assert.equal(paceScript.status, 200);
  assert.match(paceScript.headers.get('content-type'), /javascript/);
  assert.match(await paceScript.text(), /CMM_PACE/);
  // 7 天直方图的计算也和桌面共用（1.1.0），同样要能单独加载、放在 mobile.js 之前。
  assert.ok(pageText.indexOf('./token-week.js') > 0 && pageText.indexOf('./token-week.js') < pageText.indexOf('./mobile.js'));
  const weekScript = await fetch(`${baseUrl}/mobile/token-week.js`);
  assert.equal(weekScript.status, 200);
  assert.match(weekScript.headers.get('content-type'), /javascript/);
  assert.match(await weekScript.text(), /CMM_TOKEN_WEEK/);
  // 2.0.0：卡片渲染（1 年折线、周报、对比、按小时分布、额度去向）两端共用，排在 token-week.js 之后、mobile.js 之前。
  assert.ok(pageText.indexOf('./cards.js') > pageText.indexOf('./token-week.js') && pageText.indexOf('./cards.js') < pageText.indexOf('./mobile.js'));
  const cardsScript = await fetch(`${baseUrl}/mobile/cards.js`);
  assert.equal(cardsScript.status, 200);
  assert.match(cardsScript.headers.get('content-type'), /javascript/);
  assert.match(await cardsScript.text(), /CMM_CARDS/);
  // 新界面共用图表与样式在白名单内可正常获取，且 charts.js 排在 cards.js 之后、mobile.js 之前。
  assert.ok(pageText.indexOf('./charts.js') > pageText.indexOf('./cards.js') && pageText.indexOf('./charts.js') < pageText.indexOf('./mobile.js'));
  const chartsScript = await fetch(`${baseUrl}/mobile/charts.js`);
  assert.equal(chartsScript.status, 200);
  assert.match(chartsScript.headers.get('content-type'), /javascript/);
  assert.match(await chartsScript.text(), /CMM_CHARTS/);
  const uiCssResp = await fetch(`${baseUrl}/mobile/ui.css`);
  assert.equal(uiCssResp.status, 200);
  assert.match(uiCssResp.headers.get('content-type'), /css/);
  assert.match(await uiCssResp.text(), /\.ui\[data-p=codex\]/);

  const installPage = await fetch(`${baseUrl}/mobile/?token=${token}`);
  assert.match(await installPage.text(), /manifest\.webmanifest\?token=/);

  const manifest = await fetch(`${baseUrl}/mobile/manifest.webmanifest?token=${token}`);
  assert.equal(manifest.status, 200);
  assert.equal((await manifest.json()).start_url, `/mobile/?token=${token}`);

  const session = await fetch(`${baseUrl}/api/session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(session.status, 204);
  const cookie = session.headers.get('set-cookie');
  assert.match(cookie, /cmm_mobile_token=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);

  const cookieAuthorized = await fetch(`${baseUrl}/api/state`, {
    headers: { Cookie: cookie.split(';')[0] }
  });
  assert.equal(cookieAuthorized.status, 200);
});

test('disconnecting clients revokes an existing event stream', async (context) => {
  const token = 'event-token-12345678901234567890';
  const server = createMobileServer({
    assetsDir: path.join(__dirname, '..', 'src', 'mobile'),
    getAccessToken: () => token,
    getState: sampleState,
    onRefresh: () => {},
    port: 0
  });
  context.after(() => server.stop());
  const address = await server.start();
  // 事件流不接受 URL 里的密钥，只认 Cookie / 请求头。
  const viaQuery = await fetch(`http://127.0.0.1:${address.port}/api/events?token=${token}`);
  assert.equal(viaQuery.status, 401);
  const response = await fetch(`http://127.0.0.1:${address.port}/api/events`, {
    headers: { Cookie: `cmm_mobile_token=${token}` }
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  await reader.read();
  server.disconnectClients();
  const closed = await reader.read();
  assert.equal(closed.done, true);
});

test('local-only scope rejects requests forwarded by a proxy', async (context) => {
  const token = 'local-token-123456789012345678901';
  const server = createMobileServer({
    assetsDir: path.join(__dirname, '..', 'src', 'mobile'),
    getAccessToken: () => token,
    getState: sampleState,
    onRefresh: () => {},
    port: 0,
    rejectProxied: true
  });
  context.after(() => server.stop());
  const address = await server.start();
  const base = `http://127.0.0.1:${address.port}`;
  const direct = await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(direct.status, 200);
  const proxied = await fetch(`${base}/api/state`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': '100.101.102.103' }
  });
  assert.equal(proxied.status, 403);
});

// 修复手册第 09 项。
test('phone snapshots keep every named model, so named totals match the desktop', () => {
  const state = sampleState();
  const data = state.tokenActivity.data;
  data.days = [{
    day: '2026-11-30', tokens: 2_600, ioTokens: 1, inputTokens: 1, cachedInputTokens: 0, threads: 1, costUsd: 0,
    // 25 个型号各 100，外加日志里真没记型号的 100（不在 models 里）。
    models: Array.from({ length: 25 }, (_, index) => ({ model: `m${index}`, value: 100, costUsd: 0 }))
  }];
  data.history = {
    status: 'ready',
    coverageStart: '2026-10-01',
    days: [{ day: '2026-10-01', tokens: 700, models: Array.from({ length: 7 }, (_, index) => ({ model: `h${index}`, value: 100 })) }]
  };
  const activity = createMobilePayload(state).providers.codex.activity.data;
  const recent = activity.days.at(-1);
  assert.equal(recent.models.length, 25);
  assert.equal(recent.models.reduce((sum, model) => sum + model.value, 0), 2_500);
  assert.equal(recent.tokens - 2_500, 100);
  assert.equal(activity.history.days[0].models.length, 7);
});

test('an oversized cloud snapshot folds only the smallest models into a labelled entry', async () => {
  const { FOLDED_MODELS_KEY, foldPayloadModels } = require('../src/mobile-server');
  const crypto = require('../src/mobile/cloud-sync-crypto.js');
  const state = sampleState();
  const data = state.tokenActivity.data;
  const longName = (index) => `gpt-very-long-experimental-model-name-${String(index).padStart(3, '0')}-preview-2026-12-01`;
  data.history = {
    status: 'ready',
    coverageStart: '2025-12-01',
    days: Array.from({ length: 340 }, (_, day) => {
      const date = new Date(Date.UTC(2025, 11, 1) + day * 86_400_000).toISOString().slice(0, 10);
      return { day: date, tokens: 61_770 + 77, models: Array.from({ length: 60 }, (_, index) => ({ model: longName(index), value: 1_000 + index, costUsd: 0.01 })) };
    })
  };
  const payload = createMobilePayload(state);
  const credentials = crypto.createCredentials();
  const LIMIT = 1024 * 1024 - 8 * 1024;
  const size = async (value) => Buffer.byteLength(JSON.stringify(await crypto.encryptPayload(value, credentials, 1_800_000_000_000)));
  assert.ok(await size(payload) > LIMIT, 'fixture should exceed the cloud limit');
  const folded = foldPayloadModels(payload, 6);
  assert.ok(await size(folded) <= LIMIT);
  assert.equal(folded.foldedModels, true);
  const day = folded.providers.codex.activity.data.history.days[0];
  const original = payload.providers.codex.activity.data.history.days[0];
  assert.equal(day.models.length, 7);
  const foldedEntry = day.models.find((model) => model.model === FOLDED_MODELS_KEY);
  assert.equal(foldedEntry.folded, 54);
  // 折叠前后具名合计一样，没记型号的 77 照旧在 models 之外（显示为未知），不会和折叠的混在一起。
  const sum = (models) => models.reduce((total, model) => total + model.value, 0);
  assert.equal(sum(day.models), sum(original.models));
  assert.equal(day.tokens - sum(day.models), 77);
  // 原快照没有被改动。
  assert.equal(original.models.length, 60);
});

test('cloud-only Claude usage reaches the phone before a token conversion is available', () => {
  const cards = require('../src/mobile/cards');
  const state = sampleState();
  const day = { day: '2026-12-11', tokens: 0, pendingCloudPoints: 2.5 };
  state.claudeActivity = { status: 'ok', data: { days: [day] } };
  const activity = createMobilePayload(state).providers.claude.activity.data;
  const { totals } = cards.buildView('week', activity, { now: new Date(2026, 11, 11, 12) });
  assert.equal(totals.tokens, 0);
  assert.equal(totals.activeDays, 1);
  assert.equal(totals.pendingCloudPoints, 2.5);
  assert.match(cards.pendingCloudHtml(totals, 'zh-CN'), /2\.5/);
});

test('phone exposes only enabled manual batches, separate from provider cards and private estimator data', () => {
  const state = sampleState();
  const batch = { count: 3, expiresAt: 180_000 };
  state.manualCredits = { claude: [{ ...batch, note: 'secret-note' }], antigravity: [batch] };
  state.claudeActivity = { status: 'ok', data: {
    days: [{ day: '2026-12-12', coworkEstimate: { points: 0.345, calibration: 'secret-rate' } }]
  } };
  const payload = createMobilePayload(state);
  assert.deepEqual(payload.providers.claude.manualCredits, [batch]);
  assert.equal(payload.providers.antigravity, undefined);
  assert.equal(payload.providers.codex.usage.data.resetCredits.availableCount, 1);
  assert.equal(payload.providers.claude.activity.data.days[0].cloudPoints, 0.345);
  assert.doesNotMatch(JSON.stringify(payload), /secret-note|secret-rate/);
});
