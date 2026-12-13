const test = require('node:test');
const assert = require('node:assert/strict');
const CARDS = require('../src/mobile/cards.js');

const NOW = new Date(2026, 10, 23, 15, 30); // 2026-11-23（周一）下午

function iso(offsetDays) {
  return CARDS.isoDate(new Date(2026, 10, 23 + offsetDays));
}

function day(offsetDays, tokens, extra = {}) {
  return {
    day: iso(offsetDays),
    tokens,
    ioTokens: Math.round(tokens / 10),
    inputTokens: tokens,
    cachedInputTokens: Math.round(tokens * 0.9),
    costUsd: tokens / 1e6,
    threads: 1,
    models: [{ model: 'gpt-6.1-sol', value: tokens }],
    ...extra
  };
}

const HOUR = 3_600_000;

function sampleReport(extra = {}) {
  return {
    start: '2026-11-16',
    end: '2026-11-22',
    previousStart: '2026-11-09',
    tokens: 3000,
    ioTokens: 300,
    inputTokens: 2800,
    cachedInputTokens: 2700,
    costUsd: 12.5,
    unpricedTokens: 40,
    sessions: 6,
    activeDays: 4,
    busiestDay: { day: '2026-11-19', tokens: 1500 },
    busiestHour: { hour: 14, tokens: 900 },
    models: [
      { model: 'claude-opus-5-5', tokens: 2000, costUsd: 10 },
      { model: 'claude-fable-5-2', tokens: 600, costUsd: 2 },
      { model: 'claude-sonnet-5-5', tokens: 300, costUsd: 0.5 },
      { model: null, other: 2, tokens: 100, costUsd: null }
    ],
    projects: [
      { name: 'alpha', tokens: 1800, costUsd: 8, sessions: 3 },
      { name: 'beta', tokens: 900, costUsd: 3, sessions: 2 },
      { name: null, other: 3, tokens: 300, costUsd: 1.5, sessions: 1 }
    ],
    previousTokens: 2000,
    quotaLow: { usedPercent: 87.6, at: new Date(2026, 10, 21, 21, 10).getTime() },
    ...extra
  };
}

test('7-day view has one bucket per day ending today, and compares with the 7 days before', () => {
  const days = [];
  for (let offset = -29; offset <= 0; offset += 1) days.push(day(offset, 1000));
  const view = CARDS.buildView('week', { days }, { now: NOW });
  assert.equal(view.buckets.length, 7);
  assert.equal(view.buckets[0].key, iso(-6));
  assert.equal(view.buckets.at(-1).key, iso(0));
  assert.ok(view.buckets.every((bucket) => bucket.kind === 'day' && bucket.totals.dayCount === 1));
  assert.equal(view.totals.tokens, 7000);
  assert.equal(view.dayCount, 7);
  // 记录从 29 天前开始，前 7 天完整：可以对比；两段一样多 → 持平。
  assert.ok(view.change);
  assert.equal(view.change.days, 7);
  assert.equal(CARDS.changeInfo(view, 'zh-CN').direction, 'flat');
});

test('the 90-day view is gone: a stored "quarter" choice falls back to 30 days', () => {
  assert.equal(CARDS.normalizeRange('quarter'), 'month');
  assert.deepEqual(CARDS.RANGES, ['week', 'month', 'year', 'recap']);
  assert.equal(CARDS.buildView('quarter', { days: [day(0, 10)] }, { now: NOW }).range, 'month');
});

test('1-year view is 12 calendar months, the current one counted up to today', () => {
  const view = CARDS.buildView('year', { days: [day(0, 10)] }, { now: NOW });
  assert.equal(view.buckets.length, 12);
  assert.equal(view.buckets[0].start, '2025-12-01');
  assert.equal(view.buckets[0].end, '2025-12-31');
  assert.equal(view.buckets[2].end, '2026-02-28');
  assert.equal(view.buckets.at(-1).start, '2026-11-01');
  assert.equal(view.buckets.at(-1).end, '2026-11-23');
  assert.equal(view.change, null, 'the year view never compares');
});

test('history days (stored summaries) fill in before the 30-day live window; live days win on overlap', () => {
  const activity = {
    days: [day(0, 500), { ...day(1, 999), future: true }],
    history: {
      status: 'ready',
      coverageStart: iso(-200),
      days: [day(-40, 100), day(-100, 300), { ...day(0, 1) }]
    }
  };
  const month = CARDS.buildView('month', activity, { now: NOW });
  assert.equal(month.totals.tokens, 500, 'today counts the live 500, not the stored 1; -40 is outside 30 days');
  const year = CARDS.buildView('year', activity, { now: NOW });
  assert.equal(year.totals.tokens, 900);
  assert.equal(year.historyStatus, 'ready');
});

test('comparison needs the whole previous period on record and some usage in it', () => {
  const recent = [day(0, 2000), day(-3, 1000)];
  // 记录最早一天晚于上一段开头：不比。
  let view = CARDS.buildView('month', { days: recent, history: { status: 'ready', coverageStart: iso(-40), days: [day(-40, 500)] } }, { now: NOW });
  assert.equal(view.change, null);
  // 上一段完整（记录从 70 天前起）：3000 对 1500 → 多 100%。
  view = CARDS.buildView('month', { days: recent, history: { status: 'ready', coverageStart: iso(-70), days: [day(-40, 1500)] } }, { now: NOW });
  assert.ok(view.change);
  assert.equal(Math.round(view.change.ratio * 100), 100);
  const info = CARDS.changeInfo(view, 'zh-CN');
  assert.equal(info.direction, 'up');
  assert.equal(info.short, '↑100%');
  assert.equal(info.title, '比前 30 天多 100%');
  // 上一段完全没用：不比（避免「多了无穷大」）。
  view = CARDS.buildView('month', { days: recent, history: { status: 'ready', coverageStart: iso(-70), days: [day(-70, 5)] } }, { now: NOW });
  assert.equal(view.change, null);
  assert.equal(CARDS.changeHtml(view, 'zh-CN'), '');
});

test('sparse axis labels count from the right; the selected bar always gets its label', () => {
  assert.deepEqual(
    CARDS.labelVisibility(13, 3, 12).map((value, index) => (value ? index : null)).filter((index) => index !== null),
    [0, 3, 6, 9, 12]
  );
  const selected = CARDS.labelVisibility(13, 3, 11);
  assert.equal(selected[11], true);
  assert.equal(selected[12], false, 'the neighbour gives way');
  assert.equal(selected[9], true);
  assert.deepEqual(CARDS.labelVisibility(7, 1, 2), Array(7).fill(true));
});

test('both skins render the same chart structure with their own class names', () => {
  const days = [day(0, 3000), day(-1, 1000, { models: [{ model: 'claude-opus-5-5', value: 600 }, { model: 'claude-fable-5-2', value: 400 }] })];
  const view = CARDS.buildView('week', { days }, { now: NOW });
  const desktop = CARDS.chartHtml(view, { lang: 'zh-CN', skin: 'desktop', selectedKey: iso(-1), columnAttrs: () => 'data-extra="1"' });
  const mobile = CARDS.chartHtml(view, { lang: 'zh-CN', skin: 'mobile', selectedKey: iso(-1) });
  assert.equal((desktop.match(/class="token-week-col/g) || []).length, 7);
  assert.equal((mobile.match(/class="week-col/g) || []).length, 7);
  assert.match(desktop, /token-week-col selected" tabindex="0" role="button" aria-pressed="true" data-day="2026-11-22"/);
  assert.match(mobile, /<button class="week-col active" type="button" aria-pressed="true" data-day="2026-11-22"/);
  assert.equal((desktop.match(/data-extra="1"/g) || []).length, 7);
  // 图例：三个模型各一色。
  assert.match(desktop, /GPT-6\.1 Sol/);
  assert.match(mobile, /Opus 5\.5/);
  assert.doesNotMatch(desktop, /is-blank|sparse/, 'every day of the week gets its label');
});

test('the 1-year view is a line: one point per month, nothing drawn before local records start', () => {
  const days = [day(0, 3000), day(-1, 1000)];
  // 记录从 3 月 10 日开始：12 月、1 月、2 月不画线；5 月最多
  const activity = { days, history: { status: 'ready', coverageStart: '2026-03-10', days: [day(-200, 5000)] } };
  const view = CARDS.buildView('year', activity, { now: NOW });
  const mobile = CARDS.chartHtml(view, { lang: 'en-US', skin: 'mobile' });
  assert.match(mobile, /class="week-chart is-line"/);
  assert.match(mobile, /class="week-plot line-plot" style="--week-cols:12"/);
  assert.equal((mobile.match(/class="week-col line-col/g) || []).length, 12);
  assert.equal((mobile.match(/is-uncovered/g) || []).length, 3);
  assert.match(mobile, /<path class="line-stroke" d="M291\.7 /, 'the line starts in the first covered month (March)');
  assert.match(mobile, /<path class="line-area" d="M291\.7 [^"]+ L958\.3 100 L291\.7 100 Z"/);
  assert.match(mobile, /<button class="week-col line-col active" type="button" aria-pressed="true" data-bucket="2026-11-01~2026-11-23"/);
  assert.equal((mobile.match(/is-blank/g) || []).length, 6, 'every other month is labelled, counting from this month');
  assert.match(mobile, /Peak May · 5,000 tokens/);
  assert.doesNotMatch(mobile, /week-bar|week-seg/, 'no bars in the year view');
  // 最高的月份画在 84% 高，不贴着顶
  assert.match(mobile, /data-bucket="2026-05-01~2026-05-31"[^>]*style="--y:84\.0%"/);

  let calls = 0;
  const desktop = CARDS.chartHtml(view, { lang: 'zh-CN', skin: 'desktop', selectedKey: '2026-05-01~2026-05-31', columnAttrs: () => { calls += 1; return 'data-extra="1"'; } });
  assert.match(desktop, /class="token-week is-line"/);
  assert.match(desktop, /token-week-col line-col selected" tabindex="0" role="button" aria-pressed="true" data-bucket="2026-05-01~2026-05-31"/);
  assert.equal(calls, 12);
  assert.match(desktop, /最高 5月 · 5,000 token/);
});

test('bucket details list both the bucket and the whole range, with notes', () => {
  const activity = {
    pricingAsOf: '2026-11-20',
    days: [day(0, 4000), day(-2, 2000, { unpricedTokens: 50, unpricedModels: ['gpt-x'] })],
    history: { status: 'pending', coverageStart: iso(-29), days: [] }
  };
  const view = CARDS.buildView('year', activity, { now: NOW });
  const bucket = CARDS.selectedBucket(view, null);
  assert.equal(bucket.key, '2026-11-01~2026-11-23');
  assert.equal(bucket.totals.activeDays, 2);
  const html = CARDS.bucketDetailHtml(view, bucket, { lang: 'zh-CN' });
  assert.match(html, /2026年11月/);
  assert.match(html, /近 12 个月/);
  assert.match(html, /2\/23 天有用量/);
  assert.match(html, /正在整理更早的本地记录/);
  assert.match(html, /未定价型号/);
  assert.match(html, /11\/20 的公开牌价/);
  assert.match(html, /range-models/);
  assert.equal(CARDS.summaryText(bucket, 'zh-CN'), '2026年11月 · 6,000 token');
});

test('the weekly report shows last Monday to Sunday from the main process and compares with the week before', () => {
  const activity = {
    pricingAsOf: '2026-11-20',
    days: [day(0, 10)],
    history: { status: 'ready', coverageStart: iso(-60), days: [] },
    weeklyReport: sampleReport()
  };
  const view = CARDS.buildView('recap', activity, { now: NOW });
  assert.equal(view.range, 'recap');
  assert.equal(view.totals.tokens, 3000);
  assert.equal(view.todayTotals.tokens, 10);
  assert.deepEqual(view.buckets, []);
  assert.equal(view.change.kind, 'week');
  assert.equal(CARDS.changeInfo(view, 'zh-CN').title, '比前一周多 50%');
  assert.equal(CARDS.changeInfo(view, 'en-US').title, '50% more than the week before');
  assert.equal(CARDS.statLabel(view, 'zh-CN'), '上周已使用');
  assert.equal(CARDS.summaryText(null, 'zh-CN', view), '上周 11/16–11/22 · 3,000 token');

  const html = CARDS.chartHtml(view, { lang: 'zh-CN', skin: 'mobile' });
  assert.match(html, /class="token-recap" role="group" aria-label="上周回顾（周一至周日） · 11\/16–11\/22"/);
  assert.equal((html.match(/<div><dt>/g) || []).length, 5);
  assert.match(html, /最忙的一天<\/dt><dd><span class="recap-text">周四 11\/19 · 1,500 token/);
  assert.match(html, /range-dot series-claude-\d+" aria-hidden="true"><\/i><span>Opus 5\.5<\/span> <em>67%/);
  assert.match(html, /<span>Fable 5\.2<\/span> <em>20%/);
  assert.match(html, /<span>alpha<\/span> <em>60%<\/em><\/span><span class="recap-item"><span>beta<\/span> <em>30%/);
  assert.match(html, /剩 12% · 周六 21:10/);
  assert.match(html, /≈ \$12\.5 · 6 个会话 · 4\/7 天/);
  assert.equal(CARDS.chartHtml(view, { lang: 'zh-CN', skin: 'desktop' }), html, 'both skins share one recap');

  const detail = CARDS.bucketDetailHtml(view, null, { lang: 'zh-CN' });
  assert.match(detail, /读写 300/);
  assert.match(detail, /缓存命中率 96\.4%/);
  assert.match(detail, /高峰时段<\/dt><dd>14:00–15:00/);
  assert.match(detail, /6 个会话 · 4\/7 天有用量/);
  assert.match(detail, /range-models/);
  assert.match(detail, /class="project-breakdown"[^]*上周各项目[^]*alpha[^]*其他 3 个/);
  assert.match(detail, /折算 API 成本：上周 ≈ \$12\.5</);
  assert.match(detail, /另有 40 token 来自未定价型号/);
  assert.match(detail, /11\/20 的公开牌价/);

  // 本地记录没盖到前一周：不比
  const short = CARDS.buildView('recap', { ...activity, history: { status: 'ready', coverageStart: iso(-10), days: [] } }, { now: NOW });
  assert.equal(short.change, null);
});

test('the weekly report waits for the first refresh, and an empty week still lists its rows', () => {
  const missing = CARDS.buildView('recap', { days: [day(0, 10)] }, { now: NOW });
  assert.equal(missing.report, null);
  assert.equal(missing.totals.tokens, 0);
  assert.equal(CARDS.summaryText(null, 'zh-CN', missing), '上周');
  assert.match(CARDS.chartHtml(missing, { lang: 'zh-CN' }), /token-recap is-message[^]*下一次刷新后显示周报/);
  assert.match(CARDS.bucketDetailHtml(missing, null, { lang: 'en-US' }), /The weekly report shows up after the next refresh/);

  const quiet = CARDS.buildView('recap', {
    days: [],
    weeklyReport: sampleReport({ tokens: 0, ioTokens: 0, costUsd: 0, unpricedTokens: 0, sessions: 0, activeDays: 0, busiestDay: null, busiestHour: null, models: [], projects: [], previousTokens: 0, quotaLow: null })
  }, { now: NOW });
  const html = CARDS.chartHtml(quiet, { lang: 'en-US' });
  assert.equal((html.match(/<div><dt>/g) || []).length, 5);
  assert.equal((html.match(/<span class="recap-text">—<\/span>/g) || []).length, 3);
  assert.match(html, /No quota samples that week/);
  assert.match(html, /≈ \$0\.00 · 0 sessions · 0\/7 days/);
  assert.equal(quiet.change, null);
});

test('the day detail shows usage by hour and the five-hour windows that touched that day', () => {
  const hours = Array(24).fill(0);
  hours[9] = 100;
  hours[14] = 400;
  hours[15] = 50;
  const item = { day: '2026-11-22', hours };
  const start = new Date(2026, 10, 22).getTime();
  const windows = [
    { startAt: start + 10 * HOUR, endAt: start + 15 * HOUR, peak: 78 },
    // 跨过零点的窗口：只画这天里的那一段
    { startAt: start - 2 * HOUR, endAt: start + 3 * HOUR, peak: 20 },
    // 第二天的窗口：不算
    { startAt: start + 30 * HOUR, endAt: start + 35 * HOUR, peak: 50 }
  ];
  const html = CARDS.hoursHtml(item, { lang: 'zh-CN', windows });
  assert.equal((html.match(/class="hours-bar/g) || []).length, 24);
  assert.equal((html.match(/is-peak/g) || []).length, 1);
  assert.match(html, /hours-bar is-peak" style="height:100\.0%"/);
  assert.match(html, /高峰 14:00–15:00 · 400 token/);
  assert.equal((html.match(/class="hours-window"/g) || []).length, 2);
  assert.match(html, /left:0\.00%;width:12\.50%/);
  assert.match(html, /left:41\.67%;width:20\.83%/);
  assert.match(html, /class="hours-windows" title="22:00–03:00 用到 20% · 10:00–15:00 用到 78%">5 小时窗口 2 个 · 最高 78%（10:00–15:00）</);
  assert.match(html, /class="hours-window" title="10:00–15:00 用到 78%"/);
  assert.match(CARDS.hoursHtml(item, { lang: 'en-US', windows: windows.slice(0, 1) }), />5-hour window 10:00–15:00 · peaked at 78%</);

  // GPT 不限 5 小时额度：写「不限」，这一行照样占着，两个平台一样高
  const unlimited = CARDS.hoursHtml(item, { lang: 'en-US', windows: [], fiveHourUnlimited: true });
  assert.match(unlimited, /class="hours-windows"[^>]*>No 5-hour limit</);
  assert.equal((unlimited.match(/class="hours-window"/g) || []).length, 0);

  const many = Array.from({ length: 5 }, (_, index) => ({ startAt: start + index * 4 * HOUR, endAt: start + (index * 4 + 5) * HOUR, peak: index === 1 ? 60 : 10 }));
  assert.match(CARDS.hoursHtml(item, { lang: 'ja-JP', windows: many }), />5時間枠 5 件 · 最大 60%（04:00–09:00）</);

  // Antigravity 两组额度各有 5 小时窗口（2.2.0）：文字里写明是哪一组，另一组的色块换颜色
  const grouped = CARDS.hoursHtml(item, { lang: 'zh-CN', windows: [
    { startAt: start + 10 * HOUR, endAt: start + 15 * HOUR, peak: 30, group: 'Antigravity' },
    { startAt: start + 11 * HOUR, endAt: start + 16 * HOUR, peak: 64, group: 'GPT/Claude', alt: true }
  ] });
  assert.match(grouped, />5 小时窗口 2 个 · 最高 GPT\/Claude 64%（11:00–16:00）</);
  assert.match(grouped, /title="10:00–15:00 用到 Antigravity 30% · 11:00–16:00 用到 GPT\/Claude 64%"/);
  assert.equal((grouped.match(/class="hours-window is-alt"/g) || []).length, 1);

  const quiet = CARDS.hoursHtml({ day: '2026-11-21', hours: Array(24).fill(0) }, { lang: 'zh-CN' });
  assert.match(quiet, /按小时<\/span><b>这天没有用量/);
  assert.match(quiet, /这天没有 5 小时窗口的记录/);
  assert.match(CARDS.hoursHtml({ day: '2026-11-20', tokens: 0 }, { lang: 'zh-CN' }), /这天没有用量/, 'a day with no records still gets the strip');
  assert.equal(CARDS.hoursHtml({ day: '2026-11-21', tokens: 5 }, { lang: 'zh-CN' }), '', 'older payloads without hours draw nothing');
  assert.equal(CARDS.hourRange(23), '23:00–24:00');
});

test('attribution converts the weekly used percent into per-project points', () => {
  const model = CARDS.attributionModel(
    { usedPercent: 40, remainingPercent: 60 },
    { attribution: { costUsd: 100, pricedTokens: 8e8, projects: [
      { name: 'alpha', costUsd: 60, tokens: 5e8 },
      { name: 'beta', costUsd: 30, tokens: 2e8 },
      { name: null, other: 3, costUsd: 10, tokens: 1e8 }
    ] } }
  );
  assert.equal(model.ready, true);
  assert.equal(model.perPointUsd, 2.5);
  assert.equal(model.tokensPerPoint, 2e7);
  assert.deepEqual(model.rows.map((row) => Math.round(row.points)), [24, 12, 4]);
  assert.equal(model.rows[2].other, 3);
  const html = CARDS.attributionHtml(model, { lang: 'zh-CN' });
  assert.equal((html.match(/<li class="attribution-row/g) || []).length, 3);
  assert.match(html, /1% ≈ \$2\.50 · 2000\.00 万 token/);
  assert.match(html, /其他 3 个/);
  assert.match(html, /≈24%/);
});

test('attribution keeps three rows: older payloads with more projects fold into "other", too little usage shows a note', () => {
  const folded = CARDS.attributionModel(
    { usedPercent: 10 },
    { attribution: { costUsd: 10, pricedTokens: 1000, projects: [
      { name: 'a', costUsd: 4, tokens: 1 },
      { name: 'b', costUsd: 3, tokens: 1 },
      { name: 'c', costUsd: 2, tokens: 1 },
      { name: null, other: 2, costUsd: 1, tokens: 1 }
    ] } }
  );
  assert.equal(folded.rows.length, 3);
  assert.equal(folded.rows[2].other, 3);
  assert.equal(folded.rows[2].costUsd, 3);

  const early = CARDS.attributionModel({ usedPercent: 0 }, { attribution: { costUsd: 5, pricedTokens: 10, projects: [{ name: 'a', costUsd: 5, tokens: 10 }] } });
  assert.equal(early.ready, false);
  const html = CARDS.attributionHtml(early, { lang: 'en-US' });
  assert.equal((html.match(/<li class="attribution-row/g) || []).length, 3);
  assert.match(html, /Too little usage this week/);

  assert.equal(CARDS.attributionModel(null, { attribution: {} }), null);
  assert.equal(CARDS.attributionModel({ usedPercent: 5, inactive: true }, { attribution: { costUsd: 1 } }), null);
  assert.equal(CARDS.attributionHtml(null, { lang: 'zh-CN' }), '');
});

test('range toggle has four equal buttons and unknown ranges fall back to 30 days', () => {
  const html = CARDS.toggleHtml('recap', 'ja-JP', 'trend-range-button');
  assert.equal((html.match(/<button/g) || []).length, 4);
  assert.match(html, /data-token-range="week"[^>]*>7日<\/button>[^]*data-token-range="month"[^>]*>30日<\/button>[^]*data-token-range="year"[^>]*>1年<\/button>/);
  assert.match(html, /class="trend-range-button active" data-token-range="recap" aria-pressed="true">週報/);
  assert.equal(CARDS.normalizeRange('decade'), 'month');
  assert.equal(CARDS.statLabel(CARDS.buildView('year', {}, { now: NOW }), 'en-US'), '12-month used');
  assert.equal(CARDS.statLabel(CARDS.buildView('recap', {}, { now: NOW }), 'zh-CN'), '上周已使用');
  assert.equal(CARDS.rangeLabel('recap', 'en-US'), 'Recap');
});

test('formatting matches the panel: tokens, dollars, cache hit and points', () => {
  assert.equal(CARDS.formatTokens('zh-CN', 123456789), '1.23 亿 token');
  assert.equal(CARDS.formatTokens('ja-JP', 12345, false), '1.23 万');
  assert.equal(CARDS.formatTokens('en-US', 2.5e9), '2.50B tokens');
  assert.equal(CARDS.formatUsd(123.4), '$123');
  assert.equal(CARDS.formatUsd(12.34), '$12.3');
  assert.equal(CARDS.formatCacheHit('zh-CN', 99, 100), '99%');
  assert.equal(CARDS.formatCacheHit('zh-CN', null, 100), '--');
  assert.equal(CARDS.cacheHitTone(96, 100), 'cache-hit-warning');
  // 分界 97 / 93，按保留 1 位小数后显示出来的数判色。
  assert.equal(CARDS.cacheHitTone(97, 100), 'cache-hit-good');
  assert.equal(CARDS.cacheHitTone(96.96, 100), 'cache-hit-good');
  assert.equal(CARDS.cacheHitTone(96.94, 100), 'cache-hit-warning');
  assert.equal(CARDS.cacheHitTone(93, 100), 'cache-hit-warning');
  assert.equal(CARDS.cacheHitTone(92.94, 100), 'cache-hit-critical');
  assert.equal(CARDS.cacheHitTone(null, 100), 'cache-hit-neutral');
  assert.equal(CARDS.formatPoints(0.05), '<0.1%');
  assert.equal(CARDS.formatPoints(3.44), '≈3.4%');
  assert.equal(CARDS.formatPoints(23.6), '≈24%');
});

// 3.1.1：对话占了 15 点的那一周，额度去向把周已用全摊给本机项目（三行合起来 94%），而官方算给 Claude Code 的只有 78%。
// 现在对话 · Cowork 用官方的数单列一行，项目只分剩下的。用合成数据检查本机项目与云端的总和。
test('attribution lists Chats · Cowork from the official surfaces and splits only the rest across local projects', () => {
  const surfaces = { rows: [
    { key: 'claude_code', sharePercent: 83, limitPercent: 78 },
    { key: 'chat', sharePercent: 16, limitPercent: 15 },
    { key: 'cowork', sharePercent: 0, limitPercent: 0 },
    { key: 'claude_duet', label: 'Claude Duet', sharePercent: 1, limitPercent: 1 },
    { key: 'other', sharePercent: 0, limitPercent: 0 }
  ] };
  const activity = { attribution: { costUsd: 795.6, pricedTokens: 2730000000, projects: [
    { name: '~', costUsd: 530.4, tokens: 1820000000 },
    { name: 'demo-project', costUsd: 183.6, tokens: 630000000 },
    { name: null, other: 11, costUsd: 81.6, tokens: 280000000 }
  ] } };
  const before = CARDS.attributionModel({ usedPercent: 94 }, activity);
  assert.equal(Math.round(before.rows.reduce((sum, row) => sum + row.points, 0)), 94, 'without the surfaces the old behaviour stays');
  assert.equal(before.cloudPoints, 0);

  const model = CARDS.attributionModel({ usedPercent: 94 }, activity, { surfaces });
  assert.equal(model.cloudPoints, 16);
  assert.equal(model.localPoints, 78);
  assert.deepEqual(model.rows.map((row) => (row.cloud ? 'cloud' : row.other ? 'other' : row.name)), ['~', 'demo-project', 'cloud', 'other']);
  assert.deepEqual(model.rows.map((row) => Math.round(row.points)), [52, 18, 16, 8]);
  assert.equal(Math.round(model.rows.reduce((sum, row) => sum + row.points, 0)), 94);
  // 每点合多少只按 Claude Code 那 78 点算：和云端折算用的每点 token 数是同一个口径。
  assert.equal(Math.round(model.perPointUsd * 100), 1020);
  assert.equal(Math.round(model.tokensPerPoint / 1e5), 350);

  const html = CARDS.attributionHtml(model, { lang: 'zh-CN' });
  assert.equal((html.match(/<li class="attribution-row/g) || []).length, 4);
  assert.match(html, /<li class="attribution-row is-cloud"[^>]*>\s*<span class="attribution-name">对话 · Cowork<\/span>/);
  assert.match(html, /<b>16%<\/b>\s*<small>官方<\/small>/);
  assert.match(html, /≈52%/);
  assert.match(html, /1% ≈ \$10\.2 · 3500\.00 万 token/);
  assert.match(html, /对话 · Cowork 取官方数字/);
  assert.doesNotMatch(html, /网页和其他设备的用量不在其中/);

  // 云端比哪个项目都多：排在最前。
  const heavy = CARDS.attributionModel({ usedPercent: 50 }, activity, { surfaces: { rows: [{ key: 'chat', sharePercent: 80, limitPercent: 40 }] } });
  assert.equal(heavy.rows[0].cloud, true);
  assert.equal(heavy.localPoints, 10);
  // 官方没给占周额度的数：用份额 × 周已用。
  const shareOnly = CARDS.attributionModel({ usedPercent: 50 }, activity, { surfaces: { rows: [{ key: 'chat', sharePercent: 20 }] } });
  assert.equal(shareOnly.cloudPoints, 10);
  // 官方的数比周已用还大（周中用了重置卡、两边不同步）：不超过周已用，项目不出负数。
  const capped = CARDS.attributionModel({ usedPercent: 5 }, activity, { surfaces: { rows: [{ key: 'chat', sharePercent: 50, limitPercent: 30 }] } });
  assert.equal(capped.cloudPoints, 5);
  assert.ok(capped.rows.every((row) => row.points >= 0));
  assert.equal(capped.perPointUsd, null, 'no per-point figure when the local part is under one point');
  assert.doesNotMatch(CARDS.attributionHtml(capped, { lang: 'zh-CN' }), /1% ≈/);
});

test('attribution with only cloud usage or no cloud usage keeps its shape', () => {
  // 本周只用了对话，本机没有日志：一行对话 · Cowork，补两行空的。
  const cloudOnly = CARDS.attributionModel({ usedPercent: 12 }, { attribution: { costUsd: 0, pricedTokens: 0, projects: [] } }, {
    surfaces: { rows: [{ key: 'chat', sharePercent: 100, limitPercent: 12 }] }
  });
  assert.equal(cloudOnly.ready, true);
  assert.equal(cloudOnly.rows.length, 1);
  const html = CARDS.attributionHtml(cloudOnly, { lang: 'en-US' });
  assert.equal((html.match(/<li class="attribution-row/g) || []).length, 3);
  assert.match(html, /Chats · Cowork/);
  assert.match(html, /<b>12%<\/b>\s*<small>official<\/small>/);
  // 本周没用云端入口：和以前一样三行，不多出一行 0%。
  const none = CARDS.attributionModel({ usedPercent: 40 }, { attribution: { costUsd: 100, pricedTokens: 8e8, projects: [{ name: 'alpha', costUsd: 100, tokens: 8e8 }] } }, {
    surfaces: { rows: [{ key: 'claude_code', sharePercent: 100, limitPercent: 40 }, { key: 'chat', sharePercent: 0, limitPercent: 0 }, { key: 'cowork', sharePercent: 0, limitPercent: 0 }] }
  });
  assert.equal(none.cloudPoints, 0);
  assert.equal(none.perPointUsd, 2.5);
  assert.equal(none.rows.some((row) => row.cloud), false);
  assert.match(CARDS.attributionHtml(none, { lang: 'zh-CN' }), /网页和其他设备的用量不在其中/);
});

// 3.0.2：Claude 本周按入口拆分。3.1.1：对话、Cowork 等 Claude Code 以外的入口合成一行「对话 · Cowork」
// 这一行总是列出；各入口原来的数在悬停提示里。
test('surface breakdown shows Claude Code and one combined Chats · Cowork row', () => {
  const html = CARDS.surfaceBreakdownHtml({
    rows: [
      { key: 'claude_code', label: 'Claude Code', sharePercent: 83, limitPercent: 78 },
      { key: 'chat', label: 'Chats', sharePercent: 16, limitPercent: 15 },
      { key: 'cowork', label: 'Cowork', sharePercent: 0, limitPercent: 0 },
      { key: 'claude_duet', label: 'Claude Duet <b>', sharePercent: 1, limitPercent: 1 },
      { key: 'other', label: 'Other', sharePercent: 0, limitPercent: 0 }
    ]
  }, { lang: 'zh-CN' });
  const keys = [...html.matchAll(/data-surface="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(keys, ['claude_code', 'cloud']);
  assert.match(html, /各入口用量 · 本周/);
  assert.match(html, /<span class="attribution-name">对话 · Cowork<\/span>/);
  assert.match(html, /<b>16%<\/b>\s*<small>占本周 17%<\/small>/);
  assert.match(html, /<b>78%<\/b>\s*<small>占本周 83%<\/small>/);
  // 悬停提示里留着各入口原来的数，没用量的不列。
  assert.match(html, /title="对话 · Cowork · 占周额度 16% · 占本周 17% · 对话 15% \/ Claude Duet &lt;b&gt; 1%"/);
  assert.doesNotMatch(html, /Cowork 0%/);
  assert.match(html, /data-detail="quota-activity"/);
  assert.equal((html.match(/<li class="attribution-row/g) || []).length, 2);

  // 云端比 Claude Code 多：排前面。不到 1% 写 <1%。
  const cloudFirst = CARDS.surfaceBreakdownHtml({
    rows: [
      { key: 'cowork', label: 'Cowork', sharePercent: 44, limitPercent: 6 },
      { key: 'claude_code', label: 'Claude Code', sharePercent: 56, limitPercent: 5 },
      { key: 'new_surface', label: 'Design', sharePercent: 0.4, limitPercent: 0.2 }
    ]
  }, { lang: 'zh-CN' });
  assert.deepEqual([...cloudFirst.matchAll(/data-surface="([^"]+)"/g)].map((match) => match[1]), ['cloud', 'claude_code']);
  assert.match(cloudFirst, /Cowork 6% \/ Design &lt;1%/);
  // 本周还没用云端入口：照样列出 0%。
  const idle = CARDS.surfaceBreakdownHtml({ rows: [{ key: 'cowork', sharePercent: 0, limitPercent: 0 }] }, { lang: 'en-US' });
  assert.match(idle, /Chats · Cowork/);
  assert.match(idle, /<b>0%<\/b>/);
  assert.match(idle, /By surface this week/);
  const idleChat = CARDS.surfaceBreakdownHtml({ rows: [{ key: 'chat', sharePercent: 0, limitPercent: 0 }] }, { lang: 'zh-CN' });
  assert.match(idleChat, /对话 · Cowork/);
  assert.equal(CARDS.surfaceBreakdownHtml(null, { lang: 'zh-CN' }), '');
  // 官方只给了 Claude Code 一行、而且是 0：没有可列的。
  assert.equal(CARDS.surfaceBreakdownHtml({ rows: [{ key: 'claude_code', sharePercent: 0, limitPercent: 0 }] }, { lang: 'zh-CN' }), '');
});

test('the 30-day view colours each model exactly like the 7-day bars (3.0.3)', () => {
  const activity = {
    days: [
      { day: '2026-12-02', tokens: 300, models: [{ model: 'claude-opus-5-5', value: 200 }, { model: 'glaudex:cowork-estimate', value: 100 }] },
      { day: '2026-11-10', tokens: 900, models: [{ model: 'claude-sonnet-5-5', value: 900 }] }
    ],
    modelColors: {
      'claude-opus-5-5': { family: 'claude', shade: 0 },
      'claude-sonnet-5-5': { family: 'claude', shade: 5 },
      'glaudex:cowork-estimate': { family: 'misc', shade: 0 }
    }
  };
  const now = new Date('2026-12-03T10:00:00');
  const week = CARDS.seriesFor(CARDS.buildView('week', activity, { now }));
  const month = CARDS.seriesFor(CARDS.buildView('month', activity, { now }));
  for (const model of ['claude-opus-5-5', 'glaudex:cowork-estimate']) {
    assert.equal(month.slots.get(model), week.slots.get(model));
  }
  assert.equal(month.slots.get('claude-sonnet-5-5'), 'claude-5');
  assert.deepEqual(CARDS.dayTooltipModels(activity.days[0], month).map((item) => [item.model, item.slot]), [
    ['claude-opus-5-5', 'claude-0'],
    ['glaudex:cowork-estimate', 'misc-0']
  ]);
  // 3.0.8：对话、Cowork 等云端入口合成一项；3.0.3–3.0.7 分型号的两个旧名字也写成同一项。
  assert.equal(CARDS.modelLabel('glaudex:cowork-estimate', 'zh-CN'), '对话 · Cowork');
  assert.equal(CARDS.modelLabel('glaudex:cowork-estimate:fable', 'zh-CN'), '对话 · Cowork');
  assert.equal(CARDS.modelLabel('glaudex:cowork-estimate:opus', 'en-US'), 'Chats · Cowork');
  assert.equal(CARDS.modelLabel('glaudex:cowork-estimate', 'ja-JP'), 'チャット · Cowork');
});

test('cloud usage is one legend item without the estimate wording; expanded details carry the note instead (3.0.5, one item since 3.0.8)', () => {
  const activity = {
    days: [
      { day: '2026-12-02', tokens: 400, models: [{ model: 'claude-opus-5-5', value: 200 }, { model: 'glaudex:cowork-estimate', value: 200 }] },
      { day: '2026-12-01', tokens: 50, models: [{ model: 'claude-opus-5-5', value: 50 }] }
    ],
    modelColors: {
      'claude-opus-5-5': { family: 'claude', shade: 0 },
      'glaudex:cowork-estimate': { family: 'misc', shade: 0 }
    }
  };
  const now = new Date('2026-12-03T10:00:00');
  const view = CARDS.buildView('week', activity, { now });
  const series = CARDS.seriesFor(view);
  for (const [skin, prefix] of [['desktop', 'token-week'], ['mobile', 'week']]) {
    const html = CARDS.chartHtml(view, { lang: 'zh-CN', skin });
    const legend = html.slice(html.indexOf(`class="${prefix}-legend"`), html.indexOf(`class="${prefix}-plot"`));
    // 图例里只有一项，不分 Fable / Opus，不带「估算」字样
    assert.match(legend, new RegExp(`title="对话 · Cowork"><i class="[^"]*series-misc-0"[^>]*></i><span class="${prefix}-key-text">对话 · Cowork</span>`));
    assert.equal(legend.match(/Cowork<\/span>/g).length, 1);
    assert.doesNotMatch(html, /估算|<small|Fable|Opus ·|· Opus/);
  }
  // 展开的按模型拆分：有这一项才注一句是估算
  const withCloud = CARDS.modelsHtml(activity.days[0], { lang: 'zh-CN', series });
  assert.match(withCloud, /<span>对话 · Cowork<\/span>/);
  assert.match(withCloud, /class="detail-note cowork-note">对话、Cowork 等入口在云端运行，本机没有记录：这一项是按 Claude 官方各入口用量估算的，合在一起、不分型号</);
  assert.match(CARDS.modelsHtml(activity.days[0], { lang: 'en-US', series }), /cowork-note">Chats, Cowork and other cloud surfaces leave no logs/);
  assert.doesNotMatch(CARDS.modelsHtml(activity.days[1], { lang: 'zh-CN', series }), /cowork-note/);
  // 旧快照（3.0.7 的手机缓存、云同步）里还分两段：两段用同一个颜色、图例仍然只有一项。
  const old = {
    days: [{ day: '2026-12-02', tokens: 400, models: [
      { model: 'claude-opus-5-5', value: 200 },
      { model: 'glaudex:cowork-estimate:fable', value: 120 },
      { model: 'glaudex:cowork-estimate:opus', value: 80 }
    ] }],
    modelColors: activity.modelColors
  };
  const oldHtml = CARDS.chartHtml(CARDS.buildView('week', old, { now }), { lang: 'zh-CN', skin: 'desktop' });
  const oldLegend = oldHtml.slice(oldHtml.indexOf('class="token-week-legend"'), oldHtml.indexOf('class="token-week-plot"'));
  assert.equal(oldLegend.match(/对话 · Cowork<\/span>/g).length, 1);
  assert.match(oldLegend, /series-misc-0/);
});

test('expanded cloud details give quota points and identify equivalent token counts on both surfaces', () => {
  for (const source of [{ coworkEstimate: { points: 15.43 } }, { cloudPoints: 15.43 }]) {
    const view = CARDS.buildView('week', {
      days: [{ ...source, day: '2026-12-11', tokens: 300, models: [{ model: 'glaudex:cowork-estimate', value: 300 }] }]
    }, { now: new Date('2026-12-11T12:00:00') });
    const html = CARDS.modelsHtml(view.totals, { lang: 'zh-CN' });
    assert.match(html, /15.43%/);
    assert.match(html, /等效 token/);
    assert.match(html, /≈300/);
  }
});

test('desktop and mobile tooltip escapes labels and orders model shares', () => {
  const html = CARDS.tokenTooltipHtml({
    lang: 'en', title: '<date>', used: '500 tokens', io: 'I/O', cache: '80%', meta: '2 sessions',
    models: [{ model: '<img onerror=x>', value: 100, slot: 0 }, { model: 'gpt-5.5', value: 400, slot: 1 }]
  });
  assert.doesNotMatch(html, /<date>|<img/);
  assert.match(html, /&lt;date&gt;/);
  assert.match(html, /series-1[\s\S]+80%[\s\S]+series-0[\s\S]+20%/);
});
