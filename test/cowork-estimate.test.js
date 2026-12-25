const test = require('node:test');
const assert = require('node:assert/strict');
const CE = require('../src/cowork-estimate.js');

// 3.0.2 起：在云端跑的入口不在本机留日志，按官方「各入口占周额度」折算后并进 Token 活动。
// 3.0.8 起：对话、Cowork 等 Claude Code 以外的入口合成一项，不分型号（以前只算 Cowork 一行、还拆 Fable / Opus）。
const round3 = (value) => Math.round(value * 1000) / 1000;
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≉ ${expected}`);
const zero = () => ({ fable: { usd: 0, tokens: 0 }, other: { usd: 0, tokens: 0 } });

const BREAKDOWN = {
  rows: [
    { key: 'claude_code', sharePercent: 56, limitPercent: 7 },
    { key: 'chat', sharePercent: 0, limitPercent: 0 },
    { key: 'cowork', sharePercent: 44, limitPercent: 6 }
  ]
};
const WEEK = { usedPercent: 12, usedPrecise: 12.1 };

// 本机 2026-12-11 11:5x 的真实读数：周额度 82.6%，对话 12%、Cowork 0%、Claude Duet 1%。
// 用户一直说「Cowork 用量不显示」，其实用的是对话——3.0.7 以前只看 Cowork 那一行，这 10 点一点没记。
const REAL_BREAKDOWN = {
  rows: [
    { key: 'claude_code', sharePercent: 87, limitPercent: 72 },
    { key: 'chat', sharePercent: 12, limitPercent: 10 },
    { key: 'cowork', sharePercent: 0, limitPercent: 0 },
    { key: 'claude_duet', sharePercent: 1, limitPercent: 1 },
    { key: 'other', sharePercent: 0, limitPercent: 0 }
  ]
};
const REAL_WEEK = { usedPercent: 83, usedPrecise: 82.6 };
const REAL_LOCAL = {
  code: { fable: { usd: 107.1, tokens: 89.3e6 }, other: { usd: 628.9, tokens: 2448.7e6 } },
  coworkLocal: zero(),
  mix: { fable: { usd: 1273.48, tokens: 1079.2e6 }, other: { usd: 2746.1, tokens: 6146.2e6 } }
};

test('points use share × precise weekly percent, falling back to the rounded figure', () => {
  near(CE.surfacePoints(BREAKDOWN, WEEK, 'cowork'), 5.324);
  near(CE.surfacePoints(BREAKDOWN, WEEK, 'claude_code'), 6.776);
  assert.equal(CE.surfacePoints({ rows: [{ key: 'cowork', limitPercent: 6 }] }, WEEK, 'cowork'), 6);
  assert.equal(CE.surfacePoints(BREAKDOWN, WEEK, 'missing'), null);
  assert.equal(CE.surfacePoints(null, WEEK, 'cowork'), null);
});

test('every surface except Claude Code counts as cloud usage, including ones added later (3.0.8)', () => {
  near(CE.cloudSurfacePoints(BREAKDOWN, WEEK), 5.324);
  // 对话 12% + Cowork 0% + Claude Duet 1% + 其他 0% = 13% × 82.6。
  near(CE.cloudSurfacePoints(REAL_BREAKDOWN, REAL_WEEK), 10.738);
  // 没见过的入口也算（本机没有它的日志）；没有份额的行用接口给的整数。
  near(CE.cloudSurfacePoints({ rows: [{ key: 'claude_code', sharePercent: 50 }, { key: 'new_surface', sharePercent: 10 }, { key: 'chat', limitPercent: 3 }] }, { usedPrecise: 20 }), 5);
  // 只有 Claude Code：云端是 0；没有各入口的数据：不知道。
  assert.equal(CE.cloudSurfacePoints({ rows: [{ key: 'claude_code', sharePercent: 100 }] }, WEEK), 0);
  assert.equal(CE.cloudSurfacePoints({ rows: [] }, WEEK), null);
  assert.equal(CE.cloudSurfacePoints(null, WEEK), null);
});

test('local summary splits Fable from other models, the week from the 30-day mix, and local Cowork from Claude Code', () => {
  const entries = [
    { ts: 50, model: 'claude-fable-5-2', tokens: 100, cost: 1 },
    { ts: 150, model: 'claude-opus-5-5', tokens: 1000, cost: 2 },
    { ts: 160, model: 'claude-mythos-5', tokens: 10, cost: 0.5, cowork: true },
    { ts: 170, model: 'mystery', tokens: 999, cost: null },
    { ts: 5, model: 'claude-opus-5-5', tokens: 7, cost: 7 }
  ];
  const summary = CE.summarizeLocal(entries, {
    weekStart: 100,
    weekEnd: 200,
    mixFrom: 10,
    costOf: (entry) => entry.cost,
    isLocalCowork: (entry) => entry.cowork === true
  });
  assert.deepEqual(summary.code, { fable: { usd: 0, tokens: 0 }, other: { usd: 2, tokens: 1999 }, unpriced: true });
  assert.deepEqual(summary.coworkLocal, { fable: { usd: 0.5, tokens: 10 }, other: { usd: 0, tokens: 0 } });
  // 近 30 天的组成：本周以前的 Fable 也算，太早的（ts 5）和没定价的不算。
  assert.deepEqual(summary.mix, { fable: { usd: 1.5, tokens: 110 }, other: { usd: 2, tokens: 1000 } });
  assert.equal(CE.modelClass('claude-fable-5-2'), 'fable');
  assert.equal(CE.modelClass('claude-opus-5-5'), 'other');
});

test('real reading: the chat row the user meant is counted even though the Cowork row says 0% (3.0.8)', () => {
  const sample = CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK, local: REAL_LOCAL, fableWeight: 2.011 });
  near(sample.points, 10.738);
  // Claude Code 71.862 点 = (107.1 × 2.011 + 628.9) 美元 ÷ 每点美元；每点 token = 本机 token ÷ Claude Code 的点数。
  near(sample.calibration.usdPerPoint, (107.1 * 2.011 + 628.9) / 71.862, 1e-6);
  near(sample.calibration.tokensPerPoint, 2538e6 / 71.862, 1);
  assert.equal(sample.calibration.fableWeight, 2.011);
  near(sample.calibration.usdPerToken.fable, 1273.48 / 1079.2e6, 1e-12);
  near(sample.calibration.usdPerToken.other, 2746.1 / 6146.2e6, 1e-12);
  // 没有型号这回事了。
  near(sample.minimumPoints, 82.6 * 0.125);
  near(sample.maximumPoints, 82.6 * 0.135);
  assert.equal(sample.evidence.used, 82.6);
  // 存档里没学到过 Fable 倍数：按 2。
  assert.equal(CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK, local: REAL_LOCAL }).calibration.fableWeight, CE.DEFAULT_FABLE_WEIGHT);
});

test('only the Cowork row overlaps local logs, even before a calibration is available', () => {
  const local = {
    code: { fable: { usd: 0, tokens: 0 }, other: { usd: 100, tokens: 1e6 } },
    coworkLocal: { fable: { usd: 0, tokens: 0 }, other: { usd: 20, tokens: 2e5 } },
    mix: REAL_LOCAL.mix
  };
  const weekly = { usedPrecise: 20 };
  const breakdown = { rows: [{ key: 'claude_code', sharePercent: 50 }, { key: 'cowork', sharePercent: 40 }, { key: 'chat', sharePercent: 10 }] };
  // Claude Code 10 点 = 100 美元；本机 Cowork 20 美元 = 2 点，云端 10 点剩 8 点。
  let sample = CE.estimateSample({ breakdown, weekly, local });
  near(sample.points, 8);
  near(sample.calibration.usdPerPoint, 10);
  near(sample.calibration.tokensPerPoint, 1e5);
  // 没有各入口的数据：读数不够。
  assert.equal(CE.estimateSample({ breakdown: { rows: [] }, weekly, local }), null);
  // Claude Code 点数太少时仍可记下独立的对话行。
  const early = { breakdown: { rows: [{ key: 'claude_code', sharePercent: 1 }, { key: 'chat', sharePercent: 99 }] }, weekly: { usedPrecise: 20 } };
  near(CE.estimateSample({ ...early, local }).points, 19.8);
  const mixed = { rows: [{ key: 'claude_code', sharePercent: 50 }, { key: 'cowork', sharePercent: 5 }, { key: 'chat', sharePercent: 45 }] };
  near(CE.estimateSample({ breakdown: mixed, weekly, local }).points, 9);
  const unpriced = { ...local, coworkLocal: { ...zero(), unpriced: true } };
  near(CE.estimateSample({ breakdown: mixed, weekly, local: unpriced }).points, 9);
  // 本机没有 Cowork 时没什么要扣的：照记点数，只是没有比例。
  sample = CE.estimateSample({ ...early, local: { ...local, coworkLocal: undefined } });
  near(sample.points, 19.8);
  assert.equal(sample.calibration, null);
});

test('nothing is recorded before the local logs are read (3.0.5)', () => {
  // 启动后第一次读额度通常比扫日志早：这时本机 Cowork 扣不掉，记下来就偏大而且改不回来。
  assert.equal(CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK, local: null }), null);
  assert.equal(CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK }), null);
});

// 时间都按本地时区造，和 localDay 一致。
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const WINDOW = at(2, 21);
const RESET = WINDOW + 7 * 86_400_000;
const quota = (t, week, weekReset = RESET) => ({ t, week, weekReset });

test('increases are booked on the day they are seen, as one item; rounding jitter is not counted twice; a new week starts from 0', () => {
  const store = CE.normalizeStore(null);
  const calibration = { usdPerPoint: 10, fableWeight: 2, tokensPerPoint: 30e6 };
  assert.deepEqual(CE.recordSample(store, { windowStart: WINDOW, points: 2, day: '2026-12-03', at: at(3, 10), calibration }), { changed: true, daysChanged: true });
  assert.equal(store.days['2026-12-03'].points, 2);
  // 份额取整往下抖：不记、也不用重画。
  assert.deepEqual(CE.recordSample(store, { windowStart: WINDOW, points: 1.6, day: '2026-12-03', at: at(3, 10, 5), calibration }), { changed: false, daysChanged: false });
  // 再涨：只记比见过的最高值多出来的。
  CE.recordSample(store, { windowStart: WINDOW, points: 2.5, day: '2026-12-03', at: at(3, 11), calibration });
  CE.recordSample(store, { windowStart: WINDOW, points: 4, day: '2026-12-04', at: at(4, 9), calibration });
  assert.deepEqual([store.days['2026-12-03'].points, store.days['2026-12-04'].points, store.seen.total], [2.5, 1.5, 4]);
  // 一天只有一项「对话 · Cowork」：token 按本机每点多少 token，费用按每点多少美元。
  assert.deepEqual(CE.estimateForDay(store, '2026-12-03'), {
    points: 2.5,
    tokens: 75e6,
    costUsd: 25,
    parts: [{ key: CE.COWORK_MODEL_KEY, points: 2.5, tokens: 75e6, costUsd: 25 }]
  });
  assert.equal(CE.estimateForDay(store, '2026-12-05'), null);
  // 换周：从 0 算起，上一周的天不动。
  CE.recordSample(store, { windowStart: RESET, points: 0.3, day: '2026-12-09', at: at(9, 22), calibration });
  assert.deepEqual([store.window, store.seen.total, store.days['2026-12-09'].points, store.days['2026-12-04'].points], [RESET, 0.3, 0.3, 1.5]);
  // 读数不能用：不记。
  assert.deepEqual(CE.recordSample(store, { windowStart: RESET, points: null, day: '2026-12-09' }), { changed: false, daysChanged: false });
  assert.deepEqual(CE.recordSample(store, { windowStart: RESET, points: 1, day: 'today' }), { changed: false, daysChanged: false });
});

test('without any calibration the points are kept and tokens show up once a ratio exists', () => {
  const store = CE.normalizeStore(null);
  CE.recordSample(store, { windowStart: 1, points: 2, day: '2026-12-02', calibration: null });
  assert.equal(CE.estimateForDay(store, '2026-12-02').tokens, 0);
  const pending = CE.mergeIntoDays([], store);
  assert.equal(pending[0].pendingCloudPoints, 2);
  assert.equal(pending[0].tokens, 0);
  const result = CE.recordSample(store, { windowStart: 1, points: 2, day: '2026-12-02', calibration: { usdPerPoint: 10, tokensPerPoint: 10e6 } });
  assert.equal(result.daysChanged, true);
  const resolved = CE.mergeIntoDays(pending, store);
  assert.equal(resolved[0].tokens, 20_000_000);
  assert.equal(resolved[0].pendingCloudPoints, undefined);
  // 比例只差一点点：不必重画。
  assert.equal(CE.recordSample(store, { windowStart: 1, points: 2, day: '2026-12-02', calibration: { usdPerPoint: 10.2, tokensPerPoint: 10.1e6 } }).daysChanged, false);
  // 昨天那一项不跟着今天的比例变。
  CE.recordSample(store, { windowStart: 1, points: 3, day: '2026-12-03', calibration: { usdPerPoint: 50, tokensPerPoint: 50e6 } });
  assert.equal(CE.estimateForDay(store, '2026-12-02').tokens, 20_000_000);
  assert.equal(CE.estimateForDay(store, '2026-12-03').tokens, 50_000_000);
});

test('a 3.0.7 store (Cowork only, split by model): old days keep their numbers, the surfaces it never counted go back to their days (3.0.8)', () => {
  const rates = { usdPerPoint: 2, fableWeight: 2, usdPerToken: { fable: 1e-3, other: 1e-3 } };
  const store = CE.normalizeStore({
    version: 2,
    window: WINDOW,
    segment: null,
    lastAt: at(8, 11, 49),
    weekSplit: true,
    seen: { total: 0.3, fable: 0 },
    weight: 2.011,
    latest: { ...rates, tokensPerPoint: 1000, fableShare: 0.5, fableShareRaw: 0.4 },
    days: {
      '2026-12-05': { points: 4, fable: 1, unsplit: 0, ...rates }, // 已经定下来的：Fable 1 点、Opus 3 点
      '2026-12-06': { points: 4, fable: 1, unsplit: 2, share: 0.75, ...rates }, // 型号未定的 2 点按这天自己的比例
      '2026-12-07': { points: 0.3, fable: 0, unsplit: 0.3, ...rates } // 没有自己的比例：按本周最新的占比 0.5
    }
  });
  assert.deepEqual(Object.values(store.days).map((entry) => [entry.fable, entry.opus]), [[1, 3], [2.5, 1.5], [0.15, 0.15]]);
  assert.deepEqual([store.version, store.window, store.seen, store.weight, store.lastAt], [3, WINDOW, { total: 0.3 }, 2.011, null]);
  assert.equal(store.latest.fableShare, undefined);
  // 数字和 3.0.7 一样（Fable 2.5 点 × 1 美元 ÷ 0.001 + Opus 1.5 点 × 2 美元 ÷ 0.001），只是并成一项。
  assert.deepEqual(CE.estimateForDay(store, '2026-12-06').parts, [{ key: CE.COWORK_MODEL_KEY, points: 4, tokens: 5500, costUsd: 5.5 }]);

  // 升级后第一次读数：对话那 10 点以前没算过。不知道是哪天用的，从本周期开始按各天的云端用量摊，不全记在今天。
  const asked = [];
  const shapeFor = (since) => {
    asked.push(since);
    return { '2026-12-01': 5, '2026-12-07': 1, '2026-12-08': 9 };
  };
  const calibration = { ...rates, tokensPerPoint: 1000 };
  const result = CE.recordSample(store, { windowStart: WINDOW + 200, segmentStart: WINDOW + 200, points: 10.7, day: '2026-12-08', at: at(8, 12), calibration, shapeFor });
  assert.deepEqual(result, { changed: true, daysChanged: true });
  assert.deepEqual(asked, [WINDOW]);
  assert.deepEqual([store.days['2026-12-07'].points, store.days['2026-12-08'].points, store.seen.total, store.lastAt], [1.34, 9.36, 10.7, at(8, 12)]);
  // 新记的点数不分型号：每点 1000 token、2 美元；12-07 原来分好型号的 0.3 点照旧。
  assert.deepEqual(CE.estimateForDay(store, '2026-12-08').parts, [{ key: CE.COWORK_MODEL_KEY, points: 9.36, tokens: 9360, costUsd: 18.72 }]);
  const mixed = CE.estimateForDay(store, '2026-12-07');
  assert.equal(mixed.tokens, 150 + 300 + 1040);
  near(mixed.costUsd, 0.15 + 0.3 + 2.08, 1e-9);
  // 之后照常：同一天的涨幅记在今天，不再从周期开始摊。
  CE.recordSample(store, { windowStart: WINDOW, points: 11, day: '2026-12-08', at: at(8, 12, 5), calibration, shapeFor });
  assert.equal(store.days['2026-12-08'].points, 9.66);
  assert.equal(asked.length, 1);
  // 写出去再读回来一样（已经是新格式）。
  const again = CE.normalizeStore(JSON.parse(JSON.stringify(store)));
  assert.deepEqual([again.days, again.seen, again.lastAt, again.latest], [store.days, store.seen, store.lastAt, store.latest]);
});

test('a 3.0.2 store (no model split) is read as plain points; broken input gives an empty store', () => {
  const store = CE.normalizeStore({
    window: 1,
    points: 3,
    ratio: { tokensPerPoint: 1e6 },
    days: { '2026-12-02': { points: 3, tokensPerPoint: 1e6 }, 'bad-day': { points: 1 }, '2026-12-03': { points: -1 } }
  });
  assert.deepEqual(store.days, {
    '2026-12-02': { points: 3, fable: 0, opus: 0, usdPerPoint: null, fableWeight: null, tokensPerPoint: 1e6, usdPerToken: null }
  });
  assert.equal(store.seen.total, 3);
  assert.equal(CE.estimateForDay(store, '2026-12-02').tokens, 3e6);
  assert.deepEqual(CE.normalizeStore('x'), CE.emptyStore());
  assert.deepEqual(CE.normalizeStore(null), CE.emptyStore());
});

test('merging adds one segment and the totals, creates cloud-only days, and never doubles', () => {
  const rates = { usdPerPoint: 2, fableWeight: 2, tokensPerPoint: 1000 };
  const store = CE.normalizeStore({
    version: 3,
    window: 1,
    seen: { total: 3 },
    latest: rates,
    days: { '2026-12-01': { points: 1, ...rates }, '2026-12-02': { points: 2, ...rates } }
  });
  const days = [{ day: '2026-12-02', value: 500, tokens: 1000, costUsd: 1, models: [{ model: 'claude-opus-5-5', value: 1000, costUsd: 1 }] }];
  const merged = CE.mergeIntoDays(days, store, { fromDay: '2026-11-03' });
  assert.deepEqual(merged.map((day) => day.day), ['2026-12-01', '2026-12-02']);
  const today = merged[1];
  // 2 点 = 2000 token = 4 美元。
  assert.equal(today.tokens, 3000);
  assert.equal(today.costUsd, 5);
  assert.equal(today.value, 1500);
  assert.deepEqual(today.models.map((model) => [model.model, model.value]), [
    [CE.COWORK_MODEL_KEY, 2000],
    ['claude-opus-5-5', 1000]
  ]);
  assert.deepEqual(today.coworkEstimate.parts, [{ key: CE.COWORK_MODEL_KEY, points: 2, tokens: 2000 }]);
  assert.equal(merged[0].tokens, 1000);
  assert.equal(merged[0].threads, 0);
  // 再并一次（比如同一份数据重算）结果不变。
  assert.deepEqual(CE.mergeIntoDays(merged, store, { fromDay: '2026-11-03' }), merged);
  // 3.0.7 并过的一份（两段，名字带型号）再并：旧的两段换成一项，不翻倍。
  const old = {
    ...today,
    models: [{ model: 'glaudex:cowork-estimate:opus', value: 1500 }, { model: 'claude-opus-5-5', value: 1000, costUsd: 1 }, { model: 'glaudex:cowork-estimate:fable', value: 500 }]
  };
  assert.deepEqual(CE.mergeIntoDays([old], store, { fromDay: '2026-12-02' })[0], today);
  // 范围外的天不动。
  assert.deepEqual(CE.mergeIntoDays(days, store, { fromDay: '2026-12-02', toDay: '2026-12-02' }), days);
  assert.ok(CE.isCoworkKey('glaudex:cowork-estimate:fable') && CE.isCoworkKey(CE.COWORK_MODEL_KEY) && !CE.isCoworkKey('claude-opus-5-5'));
});

test('a window start that jitters by fractions of a second is still the same week', () => {
  const store = CE.normalizeStore(null);
  const calibration = { usdPerPoint: 1, tokensPerPoint: 1e6 };
  CE.recordSample(store, { windowStart: 1796212800998, points: 5.67, day: '2026-12-02', calibration });
  CE.recordSample(store, { windowStart: 1796212800763, points: 5.754, day: '2026-12-02', calibration });
  assert.equal(store.days['2026-12-02'].points, 5.754);
  // 真的换了一周（差 7 天）才从 0 算起；以前学到的倍数跨周保留。
  store.weight = 1.9;
  CE.recordSample(store, { windowStart: 1796212800763 + 7 * 86_400_000, points: 1, day: '2026-12-09', calibration });
  assert.equal(store.days['2026-12-09'].points, 1);
  assert.equal(store.weight, 1.9);
});

// ---- 3.0.6：周中用了重置卡（周额度同一个周期里归零）、补记摊回各天 ----

test('a reset card mid-week is found in the quota samples; a one-off dip or a drop not yet confirmed is not (3.0.6)', () => {
  // 本机 12-04 的真实情形：23:45 用满 100%，23:58 读到 0，重置时间仍是 12-09 21:00。
  const samples = [
    quota(at(2, 21, 1), 98, WINDOW), // 周期刚换、还是上一周期的读数
    quota(at(2, 21, 12), 0),
    quota(at(3, 12), 30),
    quota(at(4, 12), 50),
    quota(at(4, 13), 0), // 抽风：下一次弹回去了
    quota(at(4, 14), 51),
    quota(at(4, 23, 45), 100),
    quota(at(4, 23, 58), 0),
    quota(at(5, 0, 11), 1),
    quota(at(8, 10, 30), 76)
  ];
  const options = { windowStart: WINDOW, resetAt: RESET };
  assert.equal(CE.findCycleRestart(samples, options), at(4, 23, 45));
  // 顺序乱了也一样。
  assert.equal(CE.findCycleRestart([...samples].reverse(), options), at(4, 23, 45));
  // 刚掉到 0、还没有下一次读数：先不认，这次读数也不记（pendingCycleDrop），等下一次。
  assert.equal(CE.findCycleRestart(samples, { ...options, now: at(4, 23, 59) }), null);
  assert.equal(CE.pendingCycleDrop(samples, { ...options, now: at(4, 23, 59) }), true);
  assert.equal(CE.pendingCycleDrop(samples, options), false);
  assert.equal(CE.pendingCycleDrop(samples.slice(0, 5), options), true); // 抽风那一下当时也认不出，同样不记
  assert.equal(CE.pendingCycleDrop(samples, { windowStart: null }), false);
  // 只有抽风那一下：不算。
  assert.equal(CE.findCycleRestart(samples.slice(0, 7), options), null);
  // 周期开始前的读数、上一周期的读数都不看（98 → 0 是正常换周）。
  assert.equal(CE.findCycleRestart(samples.slice(0, 4), options), null);
  assert.equal(CE.findCycleRestart(samples, { windowStart: null }), null);
});

test('the week used for the local rates starts at the latest mid-week reset, remembered by the store (3.0.6)', () => {
  for (const version of [2, 3]) {
    const store = CE.normalizeStore({ version, window: WINDOW + 300, segment: at(4, 23, 45), days: {} });
    // 采样历史丢了：存档还记着这一周期的归零。
    assert.equal(CE.segmentStartOf(store, { windowStart: WINDOW, restartAt: null }), at(4, 23, 45));
    // 又用了一张：取晚的。
    assert.equal(CE.segmentStartOf(store, { windowStart: WINDOW, restartAt: at(6, 10) }), at(6, 10));
    // 下一周期：上一周期的归零不算。
    assert.equal(CE.segmentStartOf(store, { windowStart: RESET }), RESET);
    assert.equal(CE.segmentStartOf(store, { windowStart: null }), null);
  }
  assert.equal(CE.segmentStartOf(CE.normalizeStore(null), { windowStart: WINDOW }), WINDOW);
});

test('cloud usage by day: weekly growth after the reset, minus what the local logs explain (3.0.6)', () => {
  const samples = [
    quota(at(4, 23, 45), 100),
    quota(at(4, 23, 58), 0),
    quota(at(5, 0, 11), 1),
    quota(at(5, 18), 33),
    quota(at(6, 12), 40),
    quota(at(6, 13), 39), // 取整抖一下
    quota(at(6, 20), 41),
    quota(at(7, 20), 61),
    quota(at(8, 10, 30), 76),
    quota(at(8, 10, 31), 99, WINDOW) // 别的周期的读数不看
  ];
  const from = at(4, 23, 45);
  // 按重建的曲线算（3.0.7）：读数隔了几个小时（应用关着）时，中间的涨幅按时间摊到两边（12-05 18 点到 12-06 12 点涨了 7 点，
  // 午夜以前摊 2.33 点）；整数只说明真实值在 (n − 1, n]，隔得久的跳变取 n − 0.5，所以一共 75.5（最后读到 76）。
  assert.deepEqual(CE.cloudUsageByDay({ samples, from, resetAt: RESET }), {
    '2026-12-05': 34.833,
    '2026-12-06': 9,
    '2026-12-07': 20.805,
    '2026-12-08': 10.862
  });
  // 本机：Opus 每点 14 美元，Fable 2 倍。12-06 本机用的比周额度涨的还多：那天不算云端用量。
  const entries = [
    { ts: at(4, 20), model: 'claude-opus-5-5', cost: 999 }, // 归零以前
    { ts: at(5, 9), model: 'claude-opus-5-5', cost: 140 },
    { ts: at(6, 9), model: 'claude-fable-5-2', cost: 70 },
    { ts: at(7, 9), model: 'claude-opus-5-5', cost: 140 },
    { ts: at(7, 10), model: 'mystery', cost: null },
    { ts: at(8, 9), model: 'claude-fable-5-2', cost: 35 }
  ];
  const expected = { '2026-12-05': 24.833, '2026-12-07': 10.805, '2026-12-08': 5.862 };
  assert.deepEqual(CE.cloudUsageByDay({ samples, from, resetAt: RESET, entries, costOf: (entry) => entry.cost, usdPerPoint: 14, weight: 2 }), expected);
  // 没给 Fable 倍数：按 2。
  assert.deepEqual(CE.cloudUsageByDay({ samples, from, resetAt: RESET, entries, costOf: (entry) => entry.cost, usdPerPoint: 14 }), expected);
  // 一次抽风掉到 0 又弹回去：不当成从 0 涨了 51 点。
  assert.deepEqual(CE.cloudUsageByDay({ samples: [quota(at(4, 12), 50), quota(at(4, 13), 0), quota(at(4, 14), 51)], from: at(4, 11), resetAt: RESET }), {
    '2026-12-04': 1
  });
  assert.deepEqual(CE.cloudUsageByDay({ samples, from: null }), {});
});

test('a mid-week reset: counting restarts from 0 and the missed points go back to their days (3.0.6)', () => {
  // 12-04 23:5x 用了重置卡之前记到 13.83 点，之后的云端用量（约 12.1 点）没超过 13.83，认不出归零就一点不记。
  const calibration = { usdPerPoint: 14, fableWeight: 2, tokensPerPoint: 35e6 };
  const store = CE.normalizeStore({
    version: 3,
    window: WINDOW,
    lastAt: at(4, 23, 40),
    seen: { total: 13.83 },
    weight: 2.011,
    latest: { ...calibration, usdPerPoint: 13.81 },
    days: {
      '2026-12-02': { points: 5.694, usdPerPoint: 14.43 },
      '2026-12-03': { points: 5.944, usdPerPoint: 13.72, fableWeight: 1.863 },
      '2026-12-04': { points: 2.192, usdPerPoint: 13.81, fableWeight: 2.011 }
    }
  });
  const asked = [];
  const shapeFor = (since) => {
    asked.push(since);
    return { '2026-12-01': 5, '2026-12-05': 23, '2026-12-06': 0, '2026-12-07': 10, '2026-12-08': 10 };
  };
  // 没认出归零：12.11 没超过 13.83，不记。
  const before = CE.normalizeStore(JSON.parse(JSON.stringify(store)));
  CE.recordSample(before, { windowStart: WINDOW, points: 12.11, day: '2026-12-08', at: at(8, 10, 30), calibration, shapeFor });
  assert.equal(before.days['2026-12-08'], undefined);

  let result = CE.recordSample(store, { windowStart: WINDOW + 400, segmentStart: at(4, 23, 45), points: 12.11, day: '2026-12-08', at: at(8, 10, 30), calibration, shapeFor });
  assert.deepEqual(result, { changed: true, daysChanged: true });
  assert.deepEqual(asked, [at(4, 23, 45)]);
  // 归零前的三天不动。
  assert.deepEqual(['2026-12-02', '2026-12-03', '2026-12-04'].map((day) => store.days[day].points), [5.694, 5.944, 2.192]);
  // 12.11 点按 23 : 10 : 10 分到 12-05、12-07、12-08；范围外（12-01）和 0 的那天不分。
  assert.equal(store.days['2026-12-05'].points, round3((12.11 * 23) / 43));
  assert.equal(store.days['2026-12-07'].points, round3((12.11 * 10) / 43));
  assert.equal(store.days['2026-12-08'].points, round3((12.11 * 10) / 43));
  assert.equal(store.days['2026-12-06'], undefined);
  assert.equal(store.days['2026-12-01'], undefined);
  assert.deepEqual([store.segment, store.seen.total, store.lastAt], [at(4, 23, 45), 12.11, at(8, 10, 30)]);
  // 补的天用这次的比例，12-04 自己记下的比例不动。
  assert.equal(store.days['2026-12-05'].usdPerPoint, 14);
  assert.equal(store.days['2026-12-04'].usdPerPoint, 13.81);

  // 同一次归零再认一次（时间差几分钟）：不再从 0 记起；同一天里的涨幅记在今天，不用再摊。
  result = CE.recordSample(store, { windowStart: WINDOW, segmentStart: at(4, 23, 50), points: 12.5, day: '2026-12-08', at: at(8, 10, 35), calibration, shapeFor });
  assert.equal(result.daysChanged, true);
  assert.equal(store.days['2026-12-08'].points, round3(round3((12.11 * 10) / 43) + 0.39));
  assert.equal(asked.length, 1);
  // 存档能原样读回。
  const again = CE.normalizeStore(JSON.parse(JSON.stringify(store)));
  assert.deepEqual([again.segment, again.lastAt, again.days], [store.segment, store.lastAt, store.days]);
  // 下一周期：本周期的归零清掉。
  CE.recordSample(store, { windowStart: RESET, segmentStart: RESET, points: 0.2, day: '2026-12-09', at: at(9, 21, 5), calibration, shapeFor });
  assert.equal(store.segment, null);
  assert.equal(store.days['2026-12-09'].points, 0.2);
  assert.equal(asked.length, 1);
});

test('points that piled up while the app was closed are spread from the last reading; lastAt is saved every 15 minutes (3.0.6)', () => {
  const calibration = { usdPerPoint: 14, fableWeight: 2, tokensPerPoint: 35e6 };
  const store = CE.normalizeStore(null);
  CE.recordSample(store, { windowStart: WINDOW, segmentStart: WINDOW, points: 2, day: '2026-12-06', at: at(6, 22), calibration });
  assert.equal(store.lastAt, at(6, 22));
  // 5 分钟后、没涨：不必写存档；20 分钟后：写一次 lastAt。
  assert.equal(CE.recordSample(store, { windowStart: WINDOW, points: 2, day: '2026-12-06', at: at(6, 22, 5), calibration }).changed, false);
  assert.equal(store.lastAt, at(6, 22));
  assert.equal(CE.recordSample(store, { windowStart: WINDOW, points: 2, day: '2026-12-06', at: at(6, 22, 20), calibration }).changed, true);
  assert.equal(store.lastAt, at(6, 22, 20));
  // 关了两天，再读多了 3 点：按这两天的云端用量分。
  const asked = [];
  CE.recordSample(store, {
    windowStart: WINDOW,
    points: 5,
    day: '2026-12-08',
    at: at(8, 9),
    calibration,
    shapeFor: (since) => {
      asked.push(since);
      return { '2026-12-07': 2, '2026-12-08': 1 };
    }
  });
  assert.deepEqual(asked, [at(6, 22, 20)]);
  assert.deepEqual([store.days['2026-12-06'].points, store.days['2026-12-07'].points, store.days['2026-12-08'].points], [2, 2, 1]);
  // 形状里这几天都是 0（或者算不出来）：全记在今天。
  CE.recordSample(store, { windowStart: WINDOW, points: 6, day: '2026-12-10', at: at(10, 9), calibration, shapeFor: () => ({ '2026-12-09': 0 }) });
  assert.equal(store.days['2026-12-10'].points, 1);
  CE.recordSample(store, { windowStart: WINDOW, points: 7, day: '2026-12-11', at: at(11, 9), calibration, shapeFor: () => { throw new Error('boom'); } });
  assert.equal(store.days['2026-12-11'].points, 1);
});

// ---- 3.0.7：采样另存官方的小数（wp）；只有整数时按跳变重建曲线 ----
const exact = (t, week, wp) => ({ ...quota(t, week), wp });
const growth = (samples, from) => CE.cloudUsageByDay({ samples, from, resetAt: RESET });

test('with the official decimals the growth between sparse readings is spread by time (3.0.7)', () => {
  // 12-05：周额度从 9.6 涨到 15.6；12-05 12 点到 12-06 12 点之间涨的 1 点按时间摊到两天（各一半）。
  const samples = [exact(at(5, 0), 10, 9.6), exact(at(5, 12), 16, 15.6), exact(at(6, 12), 17, 16.6)];
  assert.deepEqual(growth(samples, at(5, 0)), { '2026-12-05': 6.5, '2026-12-06': 0.5 });
});

test('rounded readings every 5 minutes: the jumps pin the curve (3.0.7)', () => {
  // 官方整数是向上取整的。周额度 12-05 23:40 起从 20.0 每 5 分钟涨 0.25、到 00:40 是 23.0。
  const samples = [];
  for (let minute = 0; minute <= 60; minute += 5) {
    samples.push(quota(at(5, 23, 40) + minute * 60_000, Math.ceil(20 + 0.05 * minute - 1e-9)));
  }
  samples.push(quota(at(6, 1, 0), 23));
  const cloud = growth(samples, at(5, 23, 30));
  // 跳到 n 的那次读数取 n − 1（00:05 跳到 22，真实 21.25，取 21）；午夜在 23:45 和 00:05 两次跳变之间插，约 20.75（真实 21.0）。
  // 最后一次跳变（00:25）以后又读到 23、没再跳：只知道在 (22, 23] 里，取 22.5（真实 23.0）。
  // 第一次读数 20 前面没有读数，也取中间 19.5（真实 20.0），所以两天合起来 3，和真实的一样。
  near(cloud['2026-12-05'] + cloud['2026-12-06'], 3, 1e-9);
  assert.ok(Math.abs(cloud['2026-12-06'] - 2) <= 0.3, `12-06 ${cloud['2026-12-06']}`);
});

test('switching from rounded to exact readings counts neither a rise nor a drop; a lone reading without decimals is skipped (3.0.7)', () => {
  const samples = [
    quota(at(5, 0), 10),
    quota(at(5, 12), 16),
    // 升级到 3.0.7 以后第一次读数：整数 16 是 15.3 向上取整来的；前一次整数推出的 15.5 压到 15.3，不当成掉了 0.2。
    exact(at(5, 12, 5), 16, 15.3),
    // 夹在小数中间、这次接口没给小数：跳过。
    quota(at(6, 6), 17),
    exact(at(6, 12), 18, 17.3)
  ];
  const cloud = growth(samples, at(5, 0));
  assert.deepEqual(cloud, { '2026-12-05': 6.797, '2026-12-06': 1.003 });
  // 两天加起来正好是第一次读数（10，取 9.5）到最后一次小数 17.3。
  near(cloud['2026-12-05'] + cloud['2026-12-06'], 17.3 - 9.5, 1e-9);
});

test('weekly Code growth within an unchanged rounded cloud share does not book phantom tokens', () => {
  const store = CE.emptyStore();
  const breakdown = { rows: [{ key: 'chat', sharePercent: 10 }, { key: 'claude_code', sharePercent: 90 }] };
  function read(usedPrecise, day) {
    const sample = CE.estimateSample({ breakdown, weekly: { usedPrecise }, local: REAL_LOCAL });
    CE.recordSample(store, { ...sample, windowStart: WINDOW, day, at: Date.parse(day) });
  }
  read(80, '2026-12-10');
  read(81, '2026-12-11');
  assert.equal(store.days['2026-12-11'], undefined);
  breakdown.rows[0].sharePercent = 12;
  breakdown.rows[1].sharePercent = 88;
  read(82, '2026-12-11');
  near(store.days['2026-12-11'].points, 1.84);
});

test('late surface breakdowns use their own date and absolute points', () => {
  const asOf = at(3, 23, 59);
  const usage = {
    surfaceBreakdown: { ...BREAKDOWN, windowStart: WINDOW, asOf },
    secondaryWindow: { usedPercent: 40, resetAt: RESET }
  };
  const history = [{ t: asOf - 1000, week: 12 }, { t: at(4, 1), week: 40 }];
  const delayed = CE.cloudObservation(usage, at(4, 1), history);
  assert.equal(delayed.at, asOf);
  assert.equal(CE.cloudSurfacePoints(delayed.breakdown, delayed.weekly), 6);
  assert.deepEqual(delayed.samples, history.slice(0, 1));
  const onTime = CE.cloudObservation(usage, asOf + 2500, history);
  assert.equal(onTime.samples.at(-1).t, asOf);
  assert.equal(onTime.weekly, usage.secondaryWindow);
});

test('rounded shares totaling 99 or 101 are bounded by both sides of the breakdown', () => {
  const read = (share) => CE.estimateSample({
    weekly: { usedPrecise: 80 }, local: REAL_LOCAL,
    breakdown: { rows: [
      { key: 'claude_code', sharePercent: 80 }, { key: 'chat', sharePercent: share }, { key: 'cowork', sharePercent: 5 }
    ] }
  });
  const under = read(14);
  near(under.minimumPoints, 15.6);
  near(under.maximumPoints, 16);
  near(under.points, 15.8);
  near(read(16).points, 16.2);
  // 只有明确的零，不能凭空造云端用量。
  near(CE.cloudSurfacePoints({ rows: [{ key: 'claude_code', sharePercent: 99 }, { key: 'chat', sharePercent: 0 }] }, WEEK), 0);
});

test('precise absolute points win over the rounded share, even with delayed data', () => {
  const breakdown = { rows: [{ key: 'chat', sharePercent: 12, limitPercent: 9.74 }] };
  near(CE.estimateSample({ breakdown, weekly: REAL_WEEK, local: REAL_LOCAL }).points, 9.74);
  const t = at(3, 12);
  const reading = CE.cloudObservation({
    surfaceBreakdown: { ...REAL_BREAKDOWN, asOf: t, windowStart: WINDOW },
    secondaryWindow: { resetAt: RESET, usedPercent: 96 }
  }, t + 3600_000, [{ t, week: 83, wp: 82.6, weekReset: RESET }]);
  near(CE.cloudSurfacePoints(reading.breakdown, reading.weekly), 10.738);
});

test('a rounded share jump uses measured growth within the official bounds across a restart', () => {
  const store = CE.emptyStore();
  const observe = (target, used, cloud, cost, atTime) => {
    const local = { code: { ...zero(), other: { usd: cost, tokens: cost * 1000 } } };
    const breakdown = { rows: [{ key: 'claude_code', sharePercent: 100 - cloud }, { key: 'chat', sharePercent: cloud }] };
    const sample = CE.estimateSample({ breakdown, weekly: { usedPrecise: used }, local });
    CE.recordSample(target, { ...sample, windowStart: WINDOW, day: '2026-12-03', at: atTime });
    return target.seen.total;
  };
  near(observe(store, 80, 10, 720, at(3, 10)), 8);
  near(observe(store, 80.1, 10, 721, at(3, 10, 5)), 8);
  const resumed = CE.normalizeStore(JSON.parse(JSON.stringify(store)));
  // 本机花了约 0.1 点，周总量涨了 0.6。旧版按 11% × 80.6 记 8.866。
  near(observe(resumed, 80.6, 11, 721, at(3, 10, 10)), 8.5, 0.002);
  const same = resumed.seen.total;
  near(observe(resumed, 80.6, 11, 721, at(3, 10, 15)), same);
  assert.ok(observe(resumed, 86, 12, 721, at(3, 10, 20)) <= 86 * 0.125);
});

test('delayed observations use the closest same-cycle sample within fifteen minutes on either side', () => {
  const asOf=at(3,12);
  const usage={surfaceBreakdown:{ ...BREAKDOWN,windowStart:WINDOW,asOf },secondaryWindow:{resetAt:RESET,usedPercent:60}};
  const rows=[[-14,15],[1,88],[9,17]].map(([n,week])=>({ t:asOf+n*60000, week,wp:week+0.2,weekReset:n===1?RESET+86400000:RESET }));
  assert.equal(CE.cloudObservation(usage,asOf+20*60000,rows).weekly.usedPrecise,17.2);
});

test('unpriced estimates can revert to pending without losing local metrics or retaining a prior model', () => {
  const day='2026-12-14';
  const local={day,tokens:30,costUsd:2,models:[],unpricedTokens:0};
  const store={days:{[day]:{points:2,tokensPerPoint:60}}};
  const [merged]=CE.mergeIntoDays([local],store);
  assert.equal(merged.unpricedTokens,120);
  assert.equal(merged.costUsd,2);
  const [pending]=CE.mergeIntoDays([merged],{days:{[day]:{points:2}}});
  assert.equal(pending.unpricedTokens,0);
  assert.equal(pending.tokens,30);
  assert.equal(pending.coworkEstimate,undefined);
  assert.deepEqual(pending.models,[]);
  assert.equal(CE.estimateForDay({days:{[day]:{points:2,fable:2,usdPerPoint:8,usdPerToken:{fable:1}}}},day).tokens,8);
});

test('switching Claude accounts hides foreign archived Cowork sessions without mutating them', () => {
  const { accountKey } = require('../src/chat-activity');
  const { normalizeStore, serializeStore, scopedCoworkHistory, ingestEntries } = require('../src/daily-store');
  const first = accountKey('a','org');
  const second = accountKey('a','other');
  const data = normalizeStore(null);
  const entries = [first,second,null].map((key,i)=>({ ts:Date.now(), model:'claude-opus-5',
    baseInputTokens:10*(i+1),source:'source-'+i,cowork:Boolean(key),coworkAccount:key }));
  ingestEntries(data.providers.claude,entries,{provider:'claude'});
  const archive = normalizeStore(JSON.parse(serializeStore(data))).providers.claude;
  const total = key => Object.values(scopedCoworkHistory(archive,key,'claude').days)[0].t;
  assert.equal(total(first),40);
  assert.equal(total(second),50);
  assert.equal(total(null),30);
  assert.equal(total(first),40);
  assert.equal(Object.values(archive.days)[0].t,60);
});
