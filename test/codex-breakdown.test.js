'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { updateEstimates, CHAT_WORK, createReportReader, normalizeDailyReport, weeklyBreakdown, estimateChatWork, mergeChatWorkDays } = require('../src/codex-breakdown');
const cards = require('../src/mobile/cards');
const { createMobilePayload } = require('../src/mobile-server');
const { normalizeStore, ingestEntries, serializeStore, summarizeDayRecord } = require('../src/daily-store');

process.env.TZ = 'UTC';
const day = '2026-12-15';
const startAt = Date.parse(day);
const hour = 3600000;
const resetAt = startAt + 168 * hour;
const report = (...data) => ({ units: 'percent', group_by: 'day', data });
const mixed = {
  date: day, product_surface_usage_values: { work_desktop: 3, work_mobile: 2, work_web: 4, chat: 1, desktop_app: 30 },
  attribution: [
    { surface: 'work_mobile', model: 'gpt-6.3-astra', value: 2 },
    { surface: 'desktop_app', model: 'gpt-6.3-astra', value: 15 },
    { surface: 'desktop_app', model: 'gpt-6.3-astra', value: 5 },
    { surface: 'desktop_app', model: 'gpt-6.2-sol', value: 10 }
  ],
  models: [{ model: 'gpt-6.3-astra', credits: 30 }, { model: 'gpt-6.2-sol', credits: 10 }]
};
const days = normalizeDailyReport(report(mixed));
const week = (usedPercent, entries = [], samples = [], data = days, endAt = startAt + hour) =>
  weeklyBreakdown(entries, { basis: 'cycle', startAt, endAt }, { usedPercent, resetAt }, samples, data);
const local = [
  { ts: startAt + 1, model: 'gpt-6.3-astra', tokens: 1000 },
  { ts: startAt + 2, model: 'gpt-6.2-sol', tokens: 500 },
  { ts: startAt + 3, model: 'gpt-6.3-astra', tokens: 80, chatWork: true }
];

test('product surfaces collapse Chat and Work once while splitting Codex by model and normalizing relative units', () => {
  assert.deepEqual(Object.fromEntries(days[day].rows.map(row => [row.model, row.share])), {
    'gpt-6.3-astra': 0.5, 'gpt-6.2-sol': 0.25, [CHAT_WORK]: 0.25
  });
  assert.deepEqual(week(24, local).rows, [
    { model: 'gpt-6.3-astra', tokens: 1000, points: 12 }, { model: 'gpt-6.2-sol', tokens: 500, points: 6 },
    { model: CHAT_WORK, tokens: 80, points: 6 }
  ]);
  const data = normalizeDailyReport({ ...report(mixed), units: 'credits' });
  assert.deepEqual(data, days);
  assert.match(cards.codexDayHtml(data[day].rows, 'zh-CN'), /Chat · Work 25%/);
});

test('no invented model cross-tab, unknown surfaces do not count as Work, incomplete attribution stays unclassified', () => {
  const parse = fields => normalizeDailyReport(report({ ...mixed, ...fields }))[day]?.rows;
  assert.deepEqual(parse({ attribution: [] }), [{ model: '?', share: .75 }, { model: CHAT_WORK, share: .25 }]);
  assert.deepEqual(parse({ attribution: [], product_surface_usage_values: { cli: 8 } }),
    [{ model: 'gpt-6.3-astra', share: .75 }, { model: 'gpt-6.2-sol', share: .25 }]);
  assert.deepEqual(parse({ product_surface_usage_values: { new_surface: 10, desktop_app: 50 } })
    .map(row => [row.model, Math.round(row.share * 60)]), [['?', 30], ['gpt-6.3-astra', 20], ['gpt-6.2-sol', 10]]);
  assert.deepEqual(parse({ attribution: [{ surface: 'work_web', model: 'gpt-6.2-sol', value: 7 }], product_surface_usage_values: {} }),
    [{ model: CHAT_WORK, share: 1 }]);
  assert.throws(() => normalizeDailyReport({ ...report(mixed), group_by: 'month' }));
  assert.throws(() => normalizeDailyReport({ ...report(mixed), units: 'tokens' }));
});

test('empty or failed daily reports show local tokens and pending status without allocating the week to local projects', () => {
  const empty = normalizeDailyReport(report({ date: day, product_surface_usage_values: { work_web: 0, desktop_app: 0 } }));
  const result = week(11, local.slice(0, 2), [], empty);
  assert.equal(result.pending, 11);
  assert.ok(result.rows.every(row => row.points === null));
  const html = cards.codexBreakdownHtml(result, { lang: 'zh-CN' });
  assert.match(html, /Chat · Work/);
  assert.match(html, /11% 待分配/);
  assert.match(html, /本机占比/);
  assert.match(html, /GPT-6.3 Astra/);
  assert.match(cards.codexBreakdownHtml(week(11, [], [], null), { lang: 'zh-CN' }), /日报暂不可用/);
  const attr = cards.attributionModel({ usedPercent: 11 }, {
    codexBreakdown: result, attribution: { costUsd: 50, projects: [{ costUsd: 50, name: 'test' }] }
  });
  assert.equal(attr.rows[0].points, 0);
  assert.equal(attr.perPointUsd, null);
  assert.match(cards.attributionHtml(attr, { lang: 'zh-CN' }), /本机费用占比/);
});

test('only reported Codex points are divided among projects, never Chat, unknown or pending usage', () => {
  const breakdown = week(32, local, [{ t: startAt + 23 * hour, weekReset: resetAt, week: 24 }], days, startAt + 26 * hour);
  assert.equal(breakdown.pending, 8);
  const attr = cards.attributionModel({ usedPercent: 32 }, {
    codexBreakdown: breakdown, attribution: { costUsd: 50, projects: [{ name: 'project', costUsd: 50 }] }
  });
  assert.equal(attr.localPoints, 18);
  assert.equal(attr.cloudPoints, 6);
  assert.equal(attr.rows[0].points, 18);
  assert.equal(attr.perPointUsd, null);
  for (const lang of ['zh-CN','en-US','ja-JP']) {
    const markup = cards.attributionHtml(attr, { lang }) + cards.codexBreakdownHtml(breakdown, { lang });
    assert.equal(markup.match(/data-surface="glaudex:chat-work"/g).length, 1);
    assert.doesNotMatch(markup, /Claude|Cowork|NaN|undefined/);
    assert.match(markup, /≈6%/);
  }
});

test('overnight gaps, reset cards and partial first UTC day do not leak previous usage', () => {
  const nextDay = normalizeDailyReport(report({ ...mixed, date: '2026-12-16' }));
  const sample = (h, week) => ({ t: startAt + h * hour, weekReset: resetAt, week });
  const gap = week(20, [], [sample(10, 7), sample(26, 13)], nextDay, startAt + 28 * hour);
  assert.equal(gap.pending, 13);
  const restart = week(6, local, [sample(1, 4), sample(2, 55), sample(3, 0)], days, startAt + 10 * hour);
  assert.equal(restart.pending, 6);
  assert.ok(restart.rows.every(row => !row.tokens));
  const partial = weeklyBreakdown([], { basis: 'cycle', startAt: startAt + hour, endAt: startAt + hour * 7 },
    { resetAt: resetAt + hour, usedPercent: 5 }, [], days);
  assert.equal(partial.pending, 5);
  assert.equal(weeklyBreakdown([], { basis: 'rolling' }, {}, [], days), null);
  assert.equal(weeklyBreakdown([], { basis: 'cycle' }, { stale: true, usedPercent: 1 }, [], days), null);
});

test('daily reports coalesce in flight, change accounts and honor retry-after', async () => {
  let now = startAt, calls = 0;
  const fetch = async query => {
    calls++;
    assert.equal(query.get('end_date'), day);
    assert.equal(query.get('group_by'), 'day');
    if (calls === 2) throw Object.assign(new Error('busy'), { retryAfterMs: 900000 });
    return report(mixed);
  };
  const read = createReportReader(fetch, () => now);
  const first = read('a');
  assert.equal(read('a'), first);
  assert.deepEqual(await first, days);
  assert.equal(await read('b'), null);
  now += 700000;
  assert.equal(await read('b'), null);
  now += 201000;
  assert.deepEqual(await read('b'), days);
  assert.equal(calls, 3);
});

test('cloud equivalent tokens subtract local Work, replace earlier estimates and never change local metrics', () => {
  const estimates = estimateChatWork(days, local, e => e.tokens / 100, startAt, startAt + hour);
  assert.deepEqual(estimates[day], { tokens: 420, costUsd: 4.2, utcSources: { [day]: { tokens: 420, costUsd: 4.2 } } });
  const raw = { day, tokens: 1580, ioTokens: 307, value: 790, costUsd: 15.8,
    models: local.map(e => ({ model: e.chatWork ? CHAT_WORK : e.model, value: e.tokens, costUsd: e.tokens / 100 })) };
  const merge = data => mergeChatWorkDays(data, estimates, day, '2026-12-16');
  const [merged] = merge([raw]);
  assert.equal(merged.tokens, 2000);
  assert.equal(merged.models.find(m => m.model === CHAT_WORK).value, 500);
  assert.equal(merged.costUsd, 20);
  assert.equal(merged.ioTokens, 307);
  assert.equal(merged.value, 1000);
  assert.deepEqual(merge([merged]), [merged]);
  assert.equal(raw.tokens, 1580);
  assert.deepEqual(estimateChatWork(days, [], () => 0, startAt, startAt + hour), {});
  assert.equal(estimateChatWork(days, [...local, { ...local[2], tokens: 1000 }], () => 0, startAt, startAt + hour)[day].tokens, 0);
  const only = normalizeDailyReport(report(mixed, { date: '2026-12-16', product_surface_usage_values: { work_web: 10 } }));
  const more = estimateChatWork(only, local, () => 0, startAt, startAt + 25 * hour);
  assert.equal(more['2026-12-16'].tokens, 500);
  const rows = mergeChatWorkDays([], more, '2026-12-16', '2026-12-17');
  assert.equal(rows[0].tokens, 500);
  assert.equal(rows[0].threads, 0);
  assert.match(cards.modelsHtml(merged, { lang: 'zh-CN' }), /Chat · Work 含云端估算/);
});

test('the archive can regroup Work by source without duplicating or losing the original price', () => {
  const store = normalizeStore({});
  const ingest = entries => ingestEntries(store.providers.codex, entries, { provider: 'codex' });
  const entries = [true, false].map((chatWork, index) => ({ chatWork, ts: startAt + hour, source: 'file' + index,
    model: 'gpt-6.1-sol', baseInputTokens: 1000000 }));
  ingest(entries.map(entry => ({ ...entry, chatWork: false })));
  ingest(entries);
  const archived = normalizeStore(JSON.parse(serializeStore(store))).providers.codex.days;
  const row = summarizeDayRecord(day, Object.values(archived)[0]);
  assert.equal(row.tokens, 2000000);
  assert.equal(row.costUsd, 4);
  assert.equal(row.models.filter(m => m.model === CHAT_WORK).length, 1);
  assert.deepEqual(row.models.map(m => m.value), [1000000,1000000]);
});

test('mobile carries aggregate rows only and the same estimated Chat · Work legend', () => {
  const codexBreakdown = { ...week(24, local), raw: 'private' };
  const activity = { windows: { week: { codexBreakdown } }, codexDays: { [day]: days[day].rows },
    days: mergeChatWorkDays([], { [day]: { tokens: 100, costUsd: 2 } }, day, '9999') };
  const mobile = createMobilePayload({ tokenActivity: { data: activity } }).providers.codex.activity.data;
  assert.deepEqual(mobile.windows.week.codexBreakdown.rows, codexBreakdown.rows);
  assert.deepEqual(mobile.codexDays, activity.codexDays);
  assert.equal(mobile.days[0].chatWorkTokens, 100);
  assert.doesNotMatch(JSON.stringify(mobile), /private/);
  assert.match(cards.modelsHtml(mobile.days[0], { lang: 'en-US' }), /equivalent tokens/);
});

test('a report without a separate Chat surface cannot assert a zero Chat quota', () => {
  const onlyCodex = normalizeDailyReport(report({ date: day, product_surface_usage_values: { cli: 10, work_web: 0 },
    attribution: [{ surface: 'cli', model: 'gpt-6.3-astra', value: 10 }] }));
  const result = week(11, local.slice(0, 1), [], onlyCodex);
  assert.equal(result.rows.find(r => r.model === CHAT_WORK).points, null);
  assert.match(cards.codexBreakdownHtml(result, { lang: 'zh-CN' }), /未单列/);
  assert.equal(weeklyBreakdown([], { basis: 'cycle', startAt, endAt: startAt + hour }, { usedPercent: 1 }, [], days), null);
});

test('unpriced Work remains unpriced in the daily archive', () => {
  const store = normalizeStore({});
  ingestEntries(store.providers.codex, [{ ts: startAt + hour, source: 'work', model: 'new-unknown-test',
    chatWork: true, baseInputTokens: 100 }], { provider: 'codex' });
  const row = summarizeDayRecord(day, Object.values(store.providers.codex.days)[0]);
  assert.equal(row.unpricedTokens, 100);
  assert.deepEqual(row.models, [{ model: CHAT_WORK, value: 100, costUsd: null }]);
});

test('reconcile differently normalized attribution using exact model totals minus identified Work', () => {
  const data = normalizeDailyReport(report({ date: day, product_surface_usage_values: { desktop_app: 90, work_desktop: 10 },
    models: [{ model: 'gpt-6.3-astra', credits: 80 }, { model: 'gpt-6.1-sol', credits: 20 }],
    attribution: [
      { surface: 'desktop_app', model: 'gpt-6.3-astra', value: 79.5 },
      { surface: 'desktop_app', model: 'gpt-6.1-sol', value: 10 },
      { surface: 'work_desktop', model: 'gpt-6.1-sol', value: 10.1 }
    ] }));
  assert.deepEqual(Object.fromEntries(data[day].rows.map(r => [r.model, r.share])),
    { 'gpt-6.3-astra': 0.8, 'gpt-6.1-sol': 0.1, [CHAT_WORK]: 0.1 });
});

for (const [zone, mid, a, b] of [['Asia/Tokyo',15,day,'2026-12-16'],['America/Los_Angeles',8,'2026-12-14',day]]) {
  test('UTC report is conserved across local midnight in ' + zone, t => {
    process.env.TZ = zone;
    t.after(() => { process.env.TZ = 'UTC'; });
    const at = h => startAt + h * hour;
    const reports = { [day]: { work: 20, local: 80 } };
    const entries = [{ ts:at(1), tokens:800 }, { ts:at(mid+1), tokens:40, chatWork:true }];
    const samples = [0, 9, 10].map((week,i) => ({ week, t:at([0,2,mid+2][i]) }));
    const calc = (samples, events = [], end=at(23)) => estimateChatWork(reports, entries, e=>e.tokens/100, startAt, end, samples, events);
    const result = calc(samples);
    assert.equal(result[a].tokens, 80);
    assert.equal(result[b].tokens, 80);
    assert.equal(result[a].costUsd + result[b].costUsd, 1.6);
    assert.equal(calc([], [at(2),at(mid+1),at(mid+2)])[a].tokens, 53);
    assert.equal(calc([])[a].tokens + calc([])[b].tokens, 160);
    assert.equal(calc([], [], at(4))[b], undefined);
    assert.deepEqual(updateEstimates(result,result,reports,'2026-11-01','2026-12-16'),result);
    assert.deepEqual(updateEstimates(result,{},null,'2026-11-01','2026-12-16'),result);
  });
}
test('a partial first UTC day borrows calibration, a later cloud revision replaces its own contribution only', () => {
  const second = '2026-12-16';
  const days = { [day]: { work:10,local:1 }, [second]:{ work:0, local:10 } };
  const result = estimateChatWork(days,[{ts:startAt+9*hour, tokens:12,chatWork:true},{ts:startAt+25*hour,tokens:100}],
    () => 0, startAt+8*hour, startAt+26*hour, [], [startAt+9*hour]);
  assert.equal(result[day].tokens, 88);
  const merged = mergeChatWorkDays([{ day, tokens:10,costUsd:4,unpricedTokens:1 }],result,day,second)[0];
  assert.equal(merged.costUsd,4);
  assert.equal(merged.unpricedTokens,89);
  assert.deepEqual(merged.unpricedModels,[CHAT_WORK]);
  const revised = updateEstimates(result, {}, { [day]:{ work:0 } },day,second);
  assert.deepEqual(revised,{});
});
test('weekly reset requires a confirmed drop of at least ten points', () => {
  const run = values => week(values.at(-1), local, values.map((n,i)=>({ t:startAt+i*60000, week:n, weekReset:resetAt })));
  assert.equal(run([34,33,36]).startAt, startAt);
  assert.equal(run([34,0,34]).startAt, startAt);
  assert.equal(run([34,24,25]).startAt, startAt+60000);
  assert.equal(normalizeDailyReport(report({ date:day,product_surface_usage_values:{codex:7} }))[day].local,7);
});
