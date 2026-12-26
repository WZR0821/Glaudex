'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CHARTS = require('../src/mobile/charts');
const PROVIDERS = require('../src/provider-config');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

function makeDays(count, fn) {
  const out = [];
  const start = Date.UTC(2026, 10, 26); // 2026-11-26
  for (let i = 0; i < count; i += 1) {
    const d = new Date(start + i * DAY);
    const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    out.push(fn(iso, i));
  }
  return out;
}

function assertNoBadNumbers(html) {
  assert.equal(html.includes('NaN'), false, 'output must not contain NaN');
  assert.equal(html.includes('Infinity'), false, 'output must not contain Infinity');
  assert.equal(html.includes('undefined'), false, 'output must not contain undefined');
}

test('weekChart: 全是 0 的一周不画柱子、无 NaN，图例显示无用量', () => {
  const days = makeDays(7, (day) => ({ day, tokens: 0, models: [] }));
  const html = CHARTS.weekChart({ days }, { width: 370, height: 174, lang: 'zh' });
  assertNoBadNumbers(html);
  assert.equal((html.match(/class="bc/g) || []).length, 7);
  assert.equal((html.match(/class="ly"/g) || []).length, 0);
  assert.equal((html.match(/class="vt"/g) || []).length, 0);
  assert.match(html, /这天没有用量/);
  assert.match(html, />今天</);
});

test('weekChart: 只有一个型号时正常画出 7 根柱和 1 行图例', () => {
  const days = makeDays(7, (day, i) => ({
    day,
    tokens: (i + 1) * 1e6,
    models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5', tokens: (i + 1) * 1e6, color: '#d97757' }]
  }));
  const html = CHARTS.weekChart({ days }, { width: 370, height: 174, lang: 'zh' });
  assertNoBadNumbers(html);
  assert.equal((html.match(/class="ly"/g) || []).length, 7);
  assert.equal((html.match(/<li data-val=/g) || []).length, 1);
  assert.match(html, /Opus 5\.5/);
  assert.match(html, /<b>100%<\/b>/);
  assert.doesNotMatch(html, /其余/);
});

test('weekChart: 8 个型号放不下时合并成「其余 N 个」，且各项用量之和等于当天总量', () => {
  const values = [30e6, 20e6, 15e6, 12e6, 10e6, 6e6, 4e6, 3e6];
  const dayTotal = values.reduce((a, b) => a + b, 0);
  const models = values.map((v, i) => ({
    id: `model-${i}`,
    label: `Model ${i + 1}`,
    tokens: v,
    color: `#11223${i}`
  }));
  const days = makeDays(7, (day) => ({ day, tokens: dayTotal, models }));

  // 桌面高 174：room = floor((174 - 20) / 34) = 4 -> 展示前 3 个 + 其余 5 个
  const deskHtml = CHARTS.weekChart({ days }, { width: 370, height: 174, phone: false, lang: 'zh' });
  assertNoBadNumbers(deskHtml);
  assert.match(deskHtml, /其余 5 个/);
  const deskVals = [...deskHtml.matchAll(/<li data-val="(\d+)"[^>]*>/g)].map((m) => Number(m[1]));
  assert.equal(deskVals.length, 4);
  assert.equal(deskVals.reduce((a, b) => a + b, 0), dayTotal);

  // 手机高 238：room = floor((238 - 20) / 38) = 5 -> 展示前 4 个 + 其余 4 个
  const phoneHtml = CHARTS.weekChart({ days }, { width: 350, height: 238, phone: true, lang: 'en' });
  assertNoBadNumbers(phoneHtml);
  assert.match(phoneHtml, /4 more/);
  const phoneVals = [...phoneHtml.matchAll(/<li data-val="(\d+)"[^>]*>/g)].map((m) => Number(m[1]));
  assert.equal(phoneVals.length, 5);
  assert.equal(phoneVals.reduce((a, b) => a + b, 0), dayTotal);
});

test('weekChart: 最大值相差 1000 倍时极小柱保留可见最小高度且无 NaN', () => {
  const amounts = [1e5, 2e5, 5e5, 1e6, 1e7, 5e7, 1e8];
  const days = makeDays(7, (day, i) => ({
    day,
    tokens: amounts[i],
    models: [{ id: 'gpt-6.2', label: 'GPT-6.2', tokens: amounts[i], color: '#007aff' }]
  }));
  const html = CHARTS.weekChart({ days }, { width: 370, height: 174, lang: 'zh' });
  assertNoBadNumbers(html);
  const paths = [...html.matchAll(/<path d="M([\d.]+),([\d.]+)V([\d.]+)Q/g)];
  assert.equal(paths.length, 7);
  // B = 174 - 24 = 150，最小柱高应 >= 6px
  const firstY = Number(paths[0][2]);
  assert.equal(firstY, 150);
  // 验证路径顶点至少比底边高 6px（M x,y+h 中 y+h=150，第一根柱顶 y <= 144）
  const topMatches = [...html.matchAll(/Q[\d.]+,([\d.]+) /g)].map((m) => Number(m[1]));
  assert.ok(topMatches.length >= 7);
  assert.ok(150 - topMatches[0] >= 5.9, `tiny bar should be >= 6px tall, got ${150 - topMatches[0]}`);
});

test('monthChart: 30 天全空时所有格子为 0 档，统计不崩溃、无 NaN', () => {
  const days = makeDays(30, (day) => ({ day, tokens: 0, models: [] }));
  const html = CHARTS.monthChart({ days }, { width: 370, height: 174, lang: 'zh' });
  assertNoBadNumbers(html);
  assert.equal((html.match(/data-l="0"/g) || []).length, 30);
  assert.match(html, /<dt>用得最多<\/dt><dd>—<\/dd>/);
  assert.match(html, /<dt>有用量<\/dt><dd>0 天<\/dd>/);
  assert.match(html, /<dt>最长连续<\/dt><dd>0 天<\/dd>/);
  assert.doesNotMatch(html, /class="rm"/);

  // 手机高屏（>=230）应显示图例行
  const tallHtml = CHARTS.monthChart({ days }, { width: 350, height: 238, lang: 'zh' });
  assert.match(tallHtml, /class="rm"/);
});

test('yearChart: 1 年里前半年没记录时前 26 周画灰点、后 26 周画细条和均线', () => {
  const startMs = Date.UTC(2025, 11, 29);
  const weeks = [];
  for (let i = 0; i < 52; i += 1) {
    const s = new Date(startMs + i * WEEK);
    const e = new Date(startMs + i * WEEK + 6 * DAY);
    const fmt = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    weeks.push([fmt(s), fmt(e), i < 26 ? null : (i - 25) * 2e6]);
  }
  const html = CHARTS.yearChart({ weeks }, { width: 370, height: 174, lang: 'zh' });
  assertNoBadNumbers(html);
  assert.equal((html.match(/class="nd"/g) || []).length, 26);
  const barLines = html.match(/<g class="hl">([\s\S]*?)<\/g>/)?.[1] || '';
  assert.equal((barLines.match(/<line /g) || []).length, 26);
  assert.match(html, /class="cv"/);
  assert.match(html, /class="pt"/);
  assert.match(html, /最高一周/);
});

test('quotaChart: 点数少于 3 个时不画线，返回空态提示', () => {
  const resetAt = Date.UTC(2026, 11, 29, 0, 0, 0);
  const startAt = resetAt - WEEK;
  const now = startAt + 3 * DAY;

  for (const count of [0, 1, 2]) {
    const samples = Array.from({ length: count }, (_, i) => [startAt + (i + 1) * DAY, 100 - (i + 1) * 10]);
    const html = CHARTS.quotaChart({ samples, resetAt, now, remainingPercent: 80 }, { width: 370, height: 174 });
    assertNoBadNumbers(html);
    assert.doesNotMatch(html, /<svg/);
    assert.match(html, /class="em"/);
  }
});

test('quotaChart: 周中归零时前段变淡断开，归零后从 100% 重起且预测按归零后速度算', () => {
  const resetAt = Date.UTC(2026, 11, 29, 0, 0, 0);
  const startAt = resetAt - WEEK;
  const now = startAt + 5 * DAY;
  // 第 0~2 天用掉 60%（剩 40%）；第 3 天用了重置卡归零（已用回到 5%，剩 95%）；第 4~5 天慢慢用到 20%（剩 80%）
  // 归零前速度 30%/天（会提前用完），归零后速度仅 10%/天（到第 7 天重置时还能剩 ~60%，重置前用不完！）
  const samples = [
    [startAt + 0.5 * DAY, 85],
    [startAt + 1 * DAY, 70],
    [startAt + 2 * DAY, 40],
    [startAt + 3 * DAY, 95], // used 从 60 降到 5（降 55 >= 10）
    [startAt + 4 * DAY, 88], // 没弹回（used = 12）
    [startAt + 5 * DAY, 80]
  ];
  const html = CHARTS.quotaChart(
    { samples, resetAt, now, remainingPercent: 80 },
    { width: 370, height: 174, lang: 'zh', patternId: 'burn-hatch-test' }
  );
  assertNoBadNumbers(html);
  assert.match(html, /id="burn-hatch-test"/);
  // 必须有归零前变淡的独立路径，且归零后有独立当前路径
  assert.match(html, /class="cv prev"/);
  assert.match(html, /class="cv"/);
  // 归零后速率慢（2 天用 20% -> 剩 2 天再耗 20% -> 重置时剩 60%），不应报「用完」
  assert.doesNotMatch(html, /用完/);
  assert.match(html, /剩 60%/);

  // 单点噪声（后一次立刻弹回）不能误判为归零
  const noisy = [
    { used: 30 },
    { used: 50 },
    { used: 20 }, // 骤降 30
    { used: 52 }  // 立刻弹回
  ];
  assert.equal(CHARTS.detectRestartIndexes(noisy).size, 0);
});

test('quotaChart: 斜纹 id 固定，窗口刚开始不画预测线，含悬停读数属性', () => {
  const resetAt = Date.UTC(2026, 11, 29, 0, 0, 0);
  const startAt = resetAt - WEEK;
  const now = startAt + 3 * DAY;
  const samples = [
    [startAt + 0.5 * DAY, 94],
    [startAt + 1.5 * DAY, 82],
    [startAt + 2.5 * DAY, 68],
    [now, 59]
  ];
  const first = CHARTS.quotaChart({ samples, resetAt, now, remainingPercent: 59 }, { width: 370, height: 174 });
  const second = CHARTS.quotaChart({ samples, resetAt, now, remainingPercent: 59 }, { width: 370, height: 174 });
  assert.equal(first, second, 'same inputs must produce deterministic SVG (fixed pattern id)');
  assert.match(first, /id="burn-hatch-desk"/);
  assert.match(first, /data-burn-tip=/);

  // 窗口刚开始（开窗 1 小时 < 5% 周期）：不画预测虚线
  const earlyNow = startAt + HOUR;
  const earlySamples = [
    [startAt + 10 * 60_000, 99],
    [startAt + 30 * 60_000, 98],
    [earlyNow, 97]
  ];
  const earlyHtml = CHARTS.quotaChart(
    { samples: earlySamples, resetAt, now: earlyNow, remainingPercent: 97 },
    { width: 370, height: 174 }
  );
  assertNoBadNumbers(earlyHtml);
  assert.doesNotMatch(earlyHtml, /class="pj/);
  assert.doesNotMatch(earlyHtml, /class="eo/);
});

test('recommendRadarItem: 三种目标按规划 7.4 节规则推荐，低分便宜型号不会排到最划算第一', () => {
  const items = [
    { modelLabel: 'GPT-6 Luna', reasoningEffort: 'medium', score: 63, averageCostUsd: 0.01, averageTaskSeconds: 15 },
    { modelLabel: 'GPT-6.2 Sol', reasoningEffort: 'high', score: 131, averageCostUsd: 0.14, averageTaskSeconds: 90 },
    { modelLabel: 'GPT-6.3 Astra', reasoningEffort: 'medium', score: 128, averageCostUsd: 0.08, averageTaskSeconds: 180 },
    { modelLabel: 'GPT-6.2 Astra', reasoningEffort: 'max', score: 149, averageCostUsd: 1.86, averageTaskSeconds: 660 },
    { modelLabel: 'GPT-6.2 Astra', reasoningEffort: 'high', score: 149, averageCostUsd: 1.20, averageTaskSeconds: 500 }
  ];

  // 最聪明：分数最高，同分取便宜的
  const smart = CHARTS.recommendRadarItem(items, 'smart');
  assert.equal(smart.modelLabel, 'GPT-6.2 Astra');
  assert.equal(smart.reasoningEffort, 'high');

  // 最划算：先过 125 分，再取每题费用最低（不是 63 分的 Luna）
  const value = CHARTS.recommendRadarItem(items, 'value');
  assert.equal(value.modelLabel, 'GPT-6.3 Astra');
  assert.equal(value.reasoningEffort, 'medium');

  // 最快：先过 125 分，再取每题耗时最短（不是 15 秒但 63 分的 Luna）
  const fast = CHARTS.recommendRadarItem(items, 'fast');
  assert.equal(fast.modelLabel, 'GPT-6.2 Sol');
  assert.equal(fast.reasoningEffort, 'high');

  // 非 150 分制（规划 7.3）：退回旧规则（分数 ÷ 费用，不设 125 分门槛）
  const legacyValue = CHARTS.recommendRadarItem(items, 'value', { scoreMode: 'legacy-100' });
  assert.equal(legacyValue.modelLabel, 'GPT-6 Luna');
});

test('recommendRadarItem: 没有任何一档过 125 分时，最划算和最快都退回分数最高的一档', () => {
  const items = [
    { modelLabel: 'GPT-6 Luna', reasoningEffort: 'low', score: 60, averageCostUsd: 0.005, averageTaskSeconds: 10 },
    { modelLabel: 'GPT-6.1 Terra', reasoningEffort: 'xhigh', score: 120, averageCostUsd: 0.80, averageTaskSeconds: 400 },
    { modelLabel: 'GPT-6.1 Terra', reasoningEffort: 'high', score: 120, averageCostUsd: 0.50, averageTaskSeconds: 320 }
  ];
  for (const goal of ['smart', 'value', 'fast']) {
    const pick = CHARTS.recommendRadarItem(items, goal);
    assert.equal(pick.modelLabel, 'GPT-6.1 Terra', `${goal} should fall back to highest score`);
    assert.equal(pick.reasoningEffort, 'high', `${goal} should pick cheaper on tied top score`);
  }
});

test('kiteChart / radarMapChart / recapChart / hoursChart 正常与边界行为', () => {
  // 风筝图：支持 App 的 taskScores，日文手机半径 31，旧分制无 taskScores 返回空串
  const item = {
    modelLabel: 'GPT-6.2 Astra',
    reasoningEffort: 'max',
    score: 149,
    averageCostUsd: 1.86,
    averageTaskSeconds: 660,
    isLatest: true,
    taskScores: [
      { key: 'combined', points: 60, max: 60 },
      { key: 'pompeii', points: 45, max: 45 },
      { key: 'pelican', points: 21.8, max: 22.5 },
      { key: 'candy', points: 22.5, max: 22.5 }
    ]
  };
  const zhKite = CHARTS.kiteChart(item, { lang: 'zh', phone: false });
  assertNoBadNumbers(zhKite);
  assert.match(zhKite, /秦始皇 100%/);
  assert.match(zhKite, /width="164"/);

  const jaPhoneKite = CHARTS.kiteChart(item, { lang: 'ja', phone: true });
  assertNoBadNumbers(jaPhoneKite);
  assert.match(jaPhoneKite, /キャンディ/);
  assert.match(jaPhoneKite, /width="188"/);
  // 半径 31：cy = 90，上顶点 90 - 31 = 59
  assert.match(jaPhoneKite, /M94 59V121/);

  assert.equal(CHARTS.kiteChart({ modelLabel: 'Old', score: 90 }), '');

  // 选型图：标准 150 分制有 125 浅底，非 150 分制没有
  const mapItems = [
    item,
    { modelLabel: 'GPT-6.2 Astra', reasoningEffort: 'high', score: 144, averageCostUsd: 0.52, averageTaskSeconds: 300, isLatest: true },
    { modelLabel: 'GPT-6.2 Sol', reasoningEffort: 'high', score: 131, averageCostUsd: 0.14, averageTaskSeconds: 120, isLatest: true }
  ];
  const map150 = CHARTS.radarMapChart({ items: mapItems }, { width: 370, height: 178, lang: 'zh' });
  assertNoBadNumbers(map150);
  assert.match(map150, /class="zn"/);
  assert.match(map150, /125 分以上才推荐/);

  const mapLegacy = CHARTS.radarMapChart({ items: mapItems, scoreMode: 'legacy-100' }, { width: 370, height: 178, lang: 'zh' });
  assertNoBadNumbers(mapLegacy);
  assert.doesNotMatch(mapLegacy, /class="zn"/);

  // 周报与按小时图
  const recapDays = makeDays(7, (day, i) => ({ day, tokens: i === 1 ? 5e7 : 1e7, models: [] }));
  const recapHtml = CHARTS.recapChart({ days: recapDays, recap: { bd: { day: recapDays[1].day, tokens: 5e7 }, bh: 15, m: [['opus', 100]], pj: [['notes-app', 100]], low: '剩 20%' } });
  assertNoBadNumbers(recapHtml);
  assert.match(recapHtml, /周二/);
  assert.match(recapHtml, /15–16 点/);

  const hoursHtml = CHARTS.hoursChart({ day: '2026-12-22', hours: Array(24).fill(0) }, { width: 370 });
  assertNoBadNumbers(hoursHtml);
  assert.equal((hoursHtml.match(/class="wt"/g) || []).length, 24);
  assert.equal((hoursHtml.match(/class="wf/g) || []).length, 0);
});

test('provider-config 含八家平台的 deepLight / deepDark / textDark 颜色', () => {
  const expected = {
    codex: ['#0b57c9', '#0b3f8f', '#7db8ff'],
    claude: ['#a8461f', '#7d3519', '#ffab8e'],
    antigravity: ['#176c32', '#14582a', '#62dd83'],
    kimi: ['#5b21b6', '#43188a', '#c4b5fd'],
    deepseek: ['#0b5c86', '#084661', '#7dd3fc'],
    glm: ['#0f625b', '#0c4a45', '#5eead4'],
    qwen: ['#3f37b8', '#2f2a8c', '#a5b4fc'],
    minimax: ['#a3143c', '#780f2d', '#fda4af']
  };
  for (const [id, [deepLight, deepDark, textDark]] of Object.entries(expected)) {
    const p = PROVIDERS.PROVIDER_BY_ID[id];
    assert.ok(p, `provider ${id} exists`);
    assert.equal(p.deepLight, deepLight);
    assert.equal(p.deepDark, deepDark);
    assert.equal(p.textDark, textDark);
  }
});

test('登记校验：charts.js 与 ui.css 已在两端 HTML 与白名单登记', () => {
  const root = path.join(__dirname, '..');
  const deskHtml = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
  const mobileHtml = fs.readFileSync(path.join(root, 'src', 'mobile', 'index.html'), 'utf8');
  const serverJs = fs.readFileSync(path.join(root, 'src', 'mobile-server.js'), 'utf8');
  const uiCss = fs.readFileSync(path.join(root, 'src', 'mobile', 'ui.css'), 'utf8');

  assert.match(deskHtml, /<script src="\.\/mobile\/charts\.js"><\/script>/);
  assert.match(deskHtml, /<link rel="stylesheet" href="\.\/mobile\/ui\.css" \/>/);

  assert.match(mobileHtml, /<script src="\.\/charts\.js\?v=[^"]+"><\/script>/);
  assert.match(mobileHtml, /<link rel="stylesheet" href="\.\/ui\.css\?v=[^"]+" \/>/);

  assert.match(serverJs, /\['\/mobile\/charts\.js',\s*'charts\.js'\]/);
  assert.match(serverJs, /\['\/mobile\/ui\.css',\s*'ui\.css'\]/);

  assert.match(uiCss, /body:not\(\.keyboard-focus\) :focus-visible \{\s*outline: none !important;/);
});

test('week legend uses stable IDs, segment units, and opaque theme-aware fills for overlapping paths', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/mobile/ui.css'), 'utf8');
  const muted = css.match(/\.gx \.ly\.muted\s*\{([^}]*)\}/)[1];
  assert.match(muted, /fill:\s*color-mix\(in srgb, var\(--layer-fill\) 22%, var\(--card\)\)/);
  assert.doesNotMatch(muted, /opacity/);
  for (const dark of [false, true]) {
    const days = [{ day: '2026-12-26', tokens: 60000, models: [
      { id: 'one&two', label: 'Same', tokens: 40000, color: '#116622' },
      { id: 'other-id', label: 'Same', tokens: 20000, color: '#884433' }
    ] }];
    const html = CHARTS.weekChart({ days }, { dark, lang: 'zh' });
    assert.match(html, /<path [^>]+--layer-fill:#884433[^>]+data-model="other-id" data-amount="2.0"/);
    assert.match(html, /<path [^>]+--layer-fill:#116622[^>]+data-model="one&amp;two" data-amount="4.0"/);
    assert.match(html, /<li [^>]+data-model="one&amp;two" role="button" tabindex="0" aria-pressed="false" aria-label="Same，占 67%，点按只看它"/);
  }
});

test('quota preview requires two active hours and a current window, has a 44 px phone hit area and three languages', () => {
  const samples = [[0, 100], [HOUR, 94], [2 * HOUR, 90]];
  const chart = (options, now = 2 * HOUR) => CHARTS.quotaChart({ samples, now, resetAt: WEEK }, options);
  assert.match(chart({ phone: true }), /class="burn-handle"[^>]*width="44" height="44" data-rate="5"/);
  assert.doesNotMatch(chart({ disablePreview: true }), /burn-handle/);
  assert.doesNotMatch(chart({}, HOUR), /burn-handle/);
  assert.doesNotMatch(chart({}, WEEK), /burn-handle/);
  const partial = CHARTS.quotaChart({
    samples: [{ t: 0, left: 100 }, { t: HOUR, left: 95, missing: true }, { t: 2 * HOUR, left: 90 }],
    now: 72 * HOUR, resetAt: WEEK
  });
  assert.match(partial, /class="projection"/);
  assert.doesNotMatch(partial, /burn-handle/);
  const result = { left: 41, exhausted: false };
  assert.equal(CHARTS.whatIfLabel('zh', 3, result), '再跑 3 小时：剩 41%');
  assert.match(CHARTS.whatIfLabel('en', 3, result), /41% left/);
  assert.match(CHARTS.whatIfLabel('ja', 3, result), /残り 41%/);
});
