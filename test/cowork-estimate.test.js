const test = require('node:test');
const assert = require('node:assert/strict');
const CE = require('../src/cowork-estimate.js');

// 3.0.2 起：在云端跑的 Cowork 不在本机留日志，按官方「各入口占周额度」折算后并进 Token 活动。
// 3.0.3 起：按 Fable / Opus 分开换算（Fable 每美元扣的额度约是 Opus 的 1.9 倍，每个 token 的费用也高得多）。
const round3 = (value) => Math.round(value * 1000) / 1000;
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≉ ${expected}`);

const BREAKDOWN = {
  rows: [
    { key: 'claude_code', sharePercent: 56, limitPercent: 7 },
    { key: 'chat', sharePercent: 0, limitPercent: 0 },
    { key: 'cowork', sharePercent: 44, limitPercent: 6 }
  ]
};
const WEEK = { usedPercent: 12, usedPrecise: 12.1 };

// 本机 2026-12-03 10:09 的真实读数（周额度 25.0%，Fable 限额 28.6%、占周额度 50%）和本机日志的汇总。
const REAL_BREAKDOWN = {
  rows: [
    { key: 'claude_code', sharePercent: 53 },
    { key: 'chat', sharePercent: 0 },
    { key: 'cowork', sharePercent: 46 },
    { key: 'claude_duet', sharePercent: 1 },
    { key: 'other', sharePercent: 0 }
  ]
};
const REAL_WEEK = { usedPercent: 25, usedPrecise: 25, resetAt: 1_797_000_000_000 };
const REAL_FABLE = { usedPercent: 29, usedPrecise: 28.6, allowancePercent: 50, resetAt: 1_797_000_000_000 };
const REAL_LOCAL = {
  code: { fable: { usd: 18.86, tokens: 14.1e6 }, other: { usd: 149.14, tokens: 394.8e6 } },
  coworkLocal: { fable: { usd: 0, tokens: 0 }, other: { usd: 0, tokens: 0 } },
  mix: { fable: { usd: 1273.48, tokens: 1079.2e6 }, other: { usd: 2746.1, tokens: 6146.2e6 } }
};

test('points use share × precise weekly percent, falling back to the rounded figure', () => {
  near(CE.surfacePoints(BREAKDOWN, WEEK, 'cowork'), 5.324);
  near(CE.surfacePoints(BREAKDOWN, WEEK, 'claude_code'), 6.776);
  assert.equal(CE.surfacePoints({ rows: [{ key: 'cowork', limitPercent: 6 }] }, WEEK, 'cowork'), 6);
  assert.equal(CE.surfacePoints(BREAKDOWN, WEEK, 'missing'), null);
  assert.equal(CE.surfacePoints(null, WEEK, 'cowork'), null);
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
  assert.deepEqual(summary.code, { fable: { usd: 0, tokens: 0 }, other: { usd: 2, tokens: 1000 } });
  assert.deepEqual(summary.coworkLocal, { fable: { usd: 0.5, tokens: 10 }, other: { usd: 0, tokens: 0 } });
  // 近 30 天的组成：本周以前的 Fable 也算，太早的（ts 5）和没定价的不算。
  assert.deepEqual(summary.mix, { fable: { usd: 1.5, tokens: 110 }, other: { usd: 2, tokens: 1000 } });
  assert.equal(CE.modelClass('claude-fable-5-2'), 'fable');
  assert.equal(CE.modelClass('claude-opus-5-5'), 'other');
});

test('real reading: cloud is all Fable, so both per-point rates and the Fable weight come out', () => {
  const sample = CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK, fable: REAL_FABLE, local: REAL_LOCAL });
  near(sample.points, 11.5);
  near(sample.fablePoints, 11.5);
  // Opus 每点 13.94 美元（12-02 晚另一次读数解出来的也是 13.95），Fable 约 1.88 倍。
  near(sample.calibration.usdPerPoint, 13.94, 0.01);
  near(sample.learnedWeight, 1.885, 0.002);
  near(sample.calibration.fableWeight, sample.learnedWeight);
  near(sample.calibration.usdPerToken.fable, 1273.48 / 1079.2e6, 1e-12);
  near(sample.calibration.usdPerToken.other, 2746.1 / 6146.2e6, 1e-12);
});

test('an early reading without local Fable keeps the cloud all-Fable but cannot learn the weight', () => {
  const sample = CE.estimateSample({
    breakdown: BREAKDOWN,
    weekly: { ...WEEK, resetAt: 1 },
    fable: { usedPrecise: 10.7, allowancePercent: 50, resetAt: 1 },
    local: { ...REAL_LOCAL, code: { fable: { usd: 0, tokens: 0 }, other: { usd: 94.15, tokens: 250e6 } } },
    fableWeight: 1.9
  });
  near(sample.points, 5.324);
  near(sample.fablePoints, 5.324);
  assert.equal(sample.learnedWeight, null);
  // 用以前学到的倍数；Claude Code 全是 Opus，每点的费用不受它影响。
  near(sample.calibration.usdPerPoint, 94.15 / 6.776, 1e-9);
  assert.equal(sample.calibration.fableWeight, 1.9);
});

test('when part of the cloud usage is Opus, the Fable share comes from the Fable limit and the known weight', () => {
  // 周 20%：Claude Code 50%（10 点，全是本机 Opus，100 美元）、Cowork 50%（10 点）；Fable 限额 8% × 50% = 4 点。
  // 3.0.5 起 Opus 只算超出误差的部分：误差 = 1% × 20 + 0.05（本机没有 Fable）= 0.25 点，Cowork 的 Fable 算 4.25 点。
  const sample = CE.estimateSample({
    breakdown: { rows: [{ key: 'claude_code', sharePercent: 50 }, { key: 'cowork', sharePercent: 50 }] },
    weekly: { usedPrecise: 20 },
    fable: { usedPrecise: 8, allowancePercent: 50 },
    local: { code: { fable: { usd: 0, tokens: 0 }, other: { usd: 100, tokens: 1e6 } }, mix: REAL_LOCAL.mix },
    fableWeight: 2
  });
  near(sample.points, 10);
  near(sample.fablePoints, 4.25);
  assert.equal(sample.learnedWeight, null);
  near(sample.calibration.usdPerPoint, 10);
});

test('without a usable Fable limit the split stays unknown; local Cowork logs are taken off the cloud points', () => {
  const local = {
    code: { fable: { usd: 0, tokens: 0 }, other: { usd: 100, tokens: 1e6 } },
    coworkLocal: { fable: { usd: 0, tokens: 0 }, other: { usd: 20, tokens: 2e5 } },
    mix: REAL_LOCAL.mix
  };
  const weekly = { usedPrecise: 20, resetAt: 10 * 86_400_000 };
  const breakdown = { rows: [{ key: 'claude_code', sharePercent: 50 }, { key: 'cowork', sharePercent: 50 }] };
  // 没有占周额度的比例。
  let sample = CE.estimateSample({ breakdown, weekly, fable: { usedPrecise: 8 }, local });
  assert.equal(sample.fablePoints, null);
  // 本机 Cowork 20 美元 = 2 点，云端剩 8 点。
  near(sample.points, 8);
  // Fable 限额是另一个周期的：不拿来分。
  sample = CE.estimateSample({ breakdown, weekly, fable: { usedPrecise: 8, allowancePercent: 50, resetAt: 3 * 86_400_000 }, local });
  assert.equal(sample.fablePoints, null);
  // 没有 Cowork 那一行：读数不够。
  assert.equal(CE.estimateSample({ breakdown: { rows: [] }, weekly, local }), null);
  // Claude Code 点数太少：比例不稳，本机 Cowork 也就折不成点数、扣不掉，这次不记（3.0.5）。
  const early = { breakdown: { rows: [{ key: 'claude_code', sharePercent: 1 }, { key: 'cowork', sharePercent: 99 }] }, weekly: { usedPrecise: 20 } };
  assert.equal(CE.estimateSample({ ...early, local }), null);
  // 本机没有 Cowork 时没什么要扣的：照记点数，只是没有比例。
  sample = CE.estimateSample({ ...early, local: { ...local, coworkLocal: undefined } });
  near(sample.points, 19.8);
  assert.equal(sample.calibration, null);
});

test('nothing is recorded before the local logs are read (3.0.5)', () => {
  // 启动后第一次读额度通常比扫日志早：这时本机 Cowork 扣不掉、本机 Fable 也扣不掉，记下来就偏大而且改不回来。
  assert.equal(CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK, fable: REAL_FABLE, local: null }), null);
  assert.equal(CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK, fable: REAL_FABLE }), null);
});

test('rounded surface percentages do not turn an all-Fable cloud into a sliver of Opus (3.0.5)', () => {
  // 本机 12-03 下午那次：云端其实全是 Fable，但 Claude Code 的份额是取整的，按旧的 0.05 点容差算成 98.1% Fable。
  // 周 42%：Claude Code 份额 50%（21 点，取整误差最多 ±0.21）、Cowork 48%、对话 2%，云端合计 21 点；
  // 本机 Claude Code 每点 12 美元、Fable 2 倍，本机 Fable 21 美元 = 3.5 点；Fable 限额 48.6% × 50% = 24.3 点，
  // 云端 Fable 20.8 点，比云端合计少 0.2 点——在取整误差（0.005 × 42 + 0.05 = 0.26 点）以内，算全是 Fable。
  const local = {
    code: { fable: { usd: 21, tokens: 1e6 }, other: { usd: 210, tokens: 1e8 } },
    coworkLocal: { fable: { usd: 0, tokens: 0 }, other: { usd: 0, tokens: 0 } },
    mix: REAL_LOCAL.mix
  };
  const sample = CE.estimateSample({
    breakdown: { rows: [{ key: 'claude_code', sharePercent: 50 }, { key: 'cowork', sharePercent: 48 }, { key: 'chat', sharePercent: 2 }] },
    weekly: { usedPrecise: 42 },
    fable: { usedPrecise: 48.6, allowancePercent: 50 },
    local,
    fableWeight: 2
  });
  near(sample.points, 20.16);
  near(sample.fablePoints, sample.points);
});

test('cloud Fable goes to Cowork first, other cloud surfaces take what is left (3.0.5)', () => {
  // 本机 12-03 14:4x 的真实读数：周 44.1%，Claude Code 73%、Cowork 26%、claude_duet 1%；Fable 限额 33.7% × 50% = 16.85 点。
  // 本机 Claude Code：Fable 35.77 美元、其他 374.79 美元，Fable 倍数 2.105 → 每美元 0.0715 点，本机 Fable 5.39 点；
  // 云端 Fable 11.46 点，Cowork 11.47 点：Cowork 全是 Fable，claude_duet 的 0.44 点不是。
  // 以前按 Cowork 在云端里的占比（26 / 27）摊，算成 96% Fable，图例里多出一小段「Cowork · Opus」。
  const local = {
    code: { fable: { usd: 35.774, tokens: 27e6 }, other: { usd: 374.794, tokens: 1156.6e6 } },
    coworkLocal: { fable: { usd: 0, tokens: 0 }, other: { usd: 0, tokens: 0 } },
    mix: REAL_LOCAL.mix
  };
  let sample = CE.estimateSample({
    breakdown: { rows: [{ key: 'claude_code', sharePercent: 73 }, { key: 'chat', sharePercent: 0 }, { key: 'cowork', sharePercent: 26 }, { key: 'claude_duet', sharePercent: 1 }] },
    weekly: { usedPrecise: 44.1 },
    fable: { usedPrecise: 33.7, allowancePercent: 50 },
    local,
    fableWeight: 2.105
  });
  near(sample.points, 11.466);
  near(sample.fablePoints, sample.points);
  // 云端 Fable 不够 Cowork 用：不够的部分才算 Opus。周 30%：Claude Code 10 点（本机 Opus 100 美元）、Cowork 10 点、对话 10 点；
  // 云端 Fable 4 点全给 Cowork → Cowork 4 点 Fable（加上误差 1% × 30 + 0.05 = 0.35 点），其余算 Opus（以前按占比摊只给 Cowork 2 点）。
  sample = CE.estimateSample({
    breakdown: { rows: [{ key: 'claude_code', sharePercent: 33.333333 }, { key: 'cowork', sharePercent: 33.333333 }, { key: 'chat', sharePercent: 33.333334 }] },
    weekly: { usedPrecise: 30 },
    fable: { usedPrecise: 8, allowancePercent: 50 },
    local: { code: { fable: { usd: 0, tokens: 0 }, other: { usd: 100, tokens: 1e6 } }, mix: REAL_LOCAL.mix },
    fableWeight: 2
  });
  near(sample.points, 10, 1e-4);
  near(sample.fablePoints, 4.35, 1e-4);
});

test('increases are booked on the day they are seen; the week is split by its latest Fable share and fixed when it ends (3.0.5)', () => {
  const store = CE.normalizeStore(null);
  const calibration = { usdPerPoint: 14, fableWeight: 2, usdPerToken: { fable: 1e-6, other: 4e-7 } };
  let result = CE.recordSample(store, { windowStart: 1000, points: 4, fablePoints: 4, day: '2026-12-02', calibration });
  assert.deepEqual(result, { changed: true, daysChanged: true });
  // 读数抖动（取整）往下掉：不记。
  result = CE.recordSample(store, { windowStart: 1000, points: 3.9, fablePoints: 3.9, day: '2026-12-02', calibration });
  assert.equal(result.daysChanged, false);
  // 第二天又涨 2 点；这次读数的 Fable 占比是 5 / 6：整周（两天）都按 5 / 6 分，不只是这 2 点。
  CE.recordSample(store, { windowStart: 1000, points: 6, fablePoints: 5, day: '2026-12-03', calibration });
  assert.deepEqual([store.days['2026-12-02'].points, store.days['2026-12-03'].points], [4, 2]);
  const parts = (day) => CE.estimateForDay(store, day).parts.map((part) => [part.key, part.points]);
  assert.deepEqual(parts('2026-12-03'), [[CE.COWORK_FABLE_KEY, 1.667], [CE.COWORK_OPUS_KEY, 0.333]]);
  // Fable 每点 14 ÷ 2 = 7 美元、每个 token 1e-6 美元；Opus 每点 14 美元、每个 token 4e-7 美元。
  near(CE.estimateForDay(store, '2026-12-03').costUsd, (2 * 5) / 6 * 7 + (2 / 6) * 14, 1e-9);
  // 下一次读数回到全是 Fable（上一次是取整、倍数抖出来的）：整周跟着改回来，以前那 1 点 Opus 会一直留着。
  result = CE.recordSample(store, { windowStart: 1000, points: 6.1, fablePoints: 6.1, day: '2026-12-03', calibration });
  assert.equal(result.daysChanged, true);
  assert.deepEqual(parts('2026-12-02'), [[CE.COWORK_FABLE_KEY, 4]]);
  assert.deepEqual(parts('2026-12-03'), [[CE.COWORK_FABLE_KEY, 2.1]]);
  const day2 = CE.estimateForDay(store, '2026-12-02');
  near(day2.costUsd, 28);
  assert.equal(day2.tokens, 28_000_000);
  // 这一周最后一次读数：Fable 占一半。
  CE.recordSample(store, { windowStart: 1000, points: 6.1, fablePoints: 3.05, day: '2026-12-08', calibration });
  // 新的一周：上一周按它最后的占比（一半）定下来，之后的读数不再改它；新一周从 0 算起。
  result = CE.recordSample(store, { windowStart: 1000 + 7 * 86_400_000, points: 0.5, fablePoints: 0.5, day: '2026-12-09', calibration });
  assert.equal(result.daysChanged, true);
  assert.deepEqual([store.days['2026-12-02'].fable, store.days['2026-12-02'].unsplit], [2, 0]);
  assert.deepEqual(parts('2026-12-02'), [[CE.COWORK_FABLE_KEY, 2], [CE.COWORK_OPUS_KEY, 2]]);
  assert.deepEqual(parts('2026-12-09'), [[CE.COWORK_FABLE_KEY, 0.5]]);
  // 存档能原样读回。
  const again = CE.normalizeStore(JSON.parse(JSON.stringify(store)));
  assert.deepEqual(again.days, store.days);
  assert.deepEqual(again.seen, store.seen);
  assert.equal(again.weekSplit, true);
  assert.equal(again.window, 1000 + 7 * 86_400_000);
});

test('a 3.0.3/3.0.4 store: this week\'s days booked by model go back to the weekly split (3.0.5)', () => {
  // 本机 12-03 傍晚的真实存档：装 3.0.5 后第一次读数抖到 95.7% Fable，那次涨的 0.008 点按旧的按天记法记成了 Opus。
  const window = 1796212800545; // 2026-12-02 21:00 JST
  const raw = {
    version: 2,
    window,
    seen: { total: 11.57, fable: 11.562 },
    weight: 1.991,
    latest: { usdPerPoint: 13.76, fableWeight: 1.991, tokensPerPoint: 36796820, usdPerToken: { fable: 1.18e-6, other: 4.29e-7 }, fableShare: 1 },
    days: {
      '2026-11-30': { points: 1, fable: 0.5, unsplit: 0, usdPerPoint: 13.76 },
      '2026-12-02': { points: 5.694, fable: 0, unsplit: 5.694, usdPerPoint: 14.43 },
      '2026-12-03': { points: 5.876, fable: 0, unsplit: 5.868, usdPerPoint: 13.76 }
    }
  };
  const store = CE.normalizeStore(raw);
  assert.equal(store.weekSplit, false);
  assert.deepEqual(CE.estimateForDay(store, '2026-12-03').parts.map((part) => part.key), [CE.COWORK_FABLE_KEY, CE.COWORK_OPUS_KEY]);
  const calibration = { usdPerPoint: 13.76, fableWeight: 1.991, usdPerToken: { fable: 1.18e-6, other: 4.29e-7 } };
  const result = CE.recordSample(store, { windowStart: window + 300, points: 11.57, fablePoints: 11.57, day: '2026-12-03', calibration });
  assert.deepEqual(result, { changed: true, daysChanged: true });
  assert.equal(store.weekSplit, true);
  assert.deepEqual(CE.estimateForDay(store, '2026-12-03').parts.map((part) => part.key), [CE.COWORK_FABLE_KEY]);
  assert.deepEqual([store.days['2026-12-03'].fable, store.days['2026-12-03'].unsplit], [0, 5.876]);
  // 上一周（周期开始那天以前）定下来的不动。
  assert.deepEqual([store.days['2026-11-30'].fable, store.days['2026-11-30'].unsplit], [0.5, 0]);
  // 只改一次。
  assert.equal(CE.recordSample(store, { windowStart: window, points: 11.57, fablePoints: 11.57, day: '2026-12-03', calibration }).changed, false);
});

test('a 3.0.2 store is read as unsplit points and split by the next Fable reading', () => {
  // 本机真实的 3.0.2 存档（12-02 那一项是手动从 12-03 挪回来的）。
  const store = CE.normalizeStore({
    version: 1,
    window: 1796212799592,
    points: 11.562,
    ratio: { tokensPerPoint: 31385695.59, usdPerPoint: 12.77 },
    days: {
      '2026-12-02': { points: 5.694, tokensPerPoint: 38509220.97, usdPerPoint: 14.43 },
      '2026-12-03': { points: 5.868, tokensPerPoint: 31385695.59, usdPerPoint: 12.77 }
    }
  });
  assert.equal(store.version, 2);
  assert.equal(store.seen.total, 11.562);
  assert.equal(store.seen.fable, null);
  // 还不知道型号：单列「型号未定」，token 按 3.0.2 的比例。
  assert.deepEqual(CE.estimateForDay(store, '2026-12-02').parts.map((part) => [part.key, part.tokens]), [[CE.COWORK_MODEL_KEY, Math.round(5.694 * 38509220.97)]]);
  const sample = CE.estimateSample({ breakdown: REAL_BREAKDOWN, weekly: REAL_WEEK, fable: REAL_FABLE, local: REAL_LOCAL });
  const result = CE.recordSample(store, {
    windowStart: 1796212800549,
    points: sample.points,
    fablePoints: sample.fablePoints,
    day: '2026-12-03',
    calibration: sample.calibration,
    learnedWeight: sample.learnedWeight
  });
  // 读数 11.5 没超过已记的 11.562：不加点，但型号和比例更新了，两天都要重画。
  assert.deepEqual(result, { changed: true, daysChanged: true });
  assert.equal(store.days['2026-12-02'].points, 5.694);
  near(store.weight, 1.885, 0.002);
  const day2 = CE.estimateForDay(store, '2026-12-02');
  assert.deepEqual(day2.parts.map((part) => part.key), [CE.COWORK_FABLE_KEY]);
  // 12-02 那天记下的 Opus 每点 14.43 美元，Fable 按学到的倍数折。
  near(day2.costUsd, (5.694 * 14.43) / store.weight, 1e-6);
  near(day2.tokens, (5.694 * 14.43) / store.weight / (1273.48 / 1079.2e6), 1);
  // 今天这一项跟着用最新的比例。
  near(CE.estimateForDay(store, '2026-12-03').costUsd, (5.868 * sample.calibration.usdPerPoint) / store.weight, 1e-6);
  // 之后再涨：记作型号未定，整周按最新的 Fable 占比（12 / 12.562）分（3.0.5）。
  CE.recordSample(store, { windowStart: 1796212800549, points: 12.562, fablePoints: 12.0, day: '2026-12-03', calibration: sample.calibration });
  assert.deepEqual([store.days['2026-12-03'].fable, store.days['2026-12-03'].unsplit, store.days['2026-12-03'].points], [0, 6.868, 6.868]);
  near(CE.estimateForDay(store, '2026-12-03').parts[0].points, round3(6.868 * 12 / 12.562), 1e-9);
});

test('without any calibration the points are kept and tokens show up once a ratio exists', () => {
  const store = CE.normalizeStore(null);
  CE.recordSample(store, { windowStart: 1, points: 2, fablePoints: 2, day: '2026-12-02', calibration: null });
  assert.equal(CE.estimateForDay(store, '2026-12-02').tokens, 0);
  assert.deepEqual(CE.mergeIntoDays([], store), []);
  const result = CE.recordSample(store, { windowStart: 1, points: 2, fablePoints: 2, day: '2026-12-02', calibration: { usdPerPoint: 10, usdPerToken: { fable: 1e-6 } } });
  assert.equal(result.daysChanged, true);
  // 倍数还没学到：按 1 倍。
  assert.equal(CE.estimateForDay(store, '2026-12-02').tokens, 20_000_000);
  // 比例只差一点点：不必重画。
  assert.equal(CE.recordSample(store, { windowStart: 1, points: 2, fablePoints: 2, day: '2026-12-02', calibration: { usdPerPoint: 10.2, usdPerToken: { fable: 1e-6 } } }).daysChanged, false);
  // 昨天那一项不跟着今天的比例变。
  CE.recordSample(store, { windowStart: 1, points: 3, fablePoints: 3, day: '2026-12-03', calibration: { usdPerPoint: 50, usdPerToken: { fable: 1e-6 } } });
  assert.equal(CE.estimateForDay(store, '2026-12-02').tokens, 20_000_000);
  assert.equal(CE.estimateForDay(store, '2026-12-03').tokens, 50_000_000);
});

test('merging adds one segment per model and the totals, creates Cowork-only days, and never doubles', () => {
  const store = CE.normalizeStore({
    version: 2,
    window: 1,
    seen: { total: 3, fable: 2 },
    latest: { usdPerPoint: 2, fableWeight: 2, usdPerToken: { fable: 1e-3, other: 1e-3 }, fableShare: 1 },
    days: {
      '2026-12-01': { points: 1, fable: 1, unsplit: 0, usdPerPoint: 2, fableWeight: 2, usdPerToken: { fable: 1e-3, other: 1e-3 } },
      '2026-12-02': { points: 2, fable: 1, unsplit: 0, usdPerPoint: 2, fableWeight: 2, usdPerToken: { fable: 1e-3, other: 1e-3 } }
    }
  });
  const days = [{ day: '2026-12-02', value: 500, tokens: 1000, costUsd: 1, models: [{ model: 'claude-opus-5-5', value: 1000, costUsd: 1 }] }];
  const merged = CE.mergeIntoDays(days, store, { fromDay: '2026-11-03' });
  assert.deepEqual(merged.map((day) => day.day), ['2026-12-01', '2026-12-02']);
  const today = merged[1];
  // Fable 1 点 = 1 美元 = 1000 token；Opus 1 点 = 2 美元 = 2000 token。
  assert.equal(today.tokens, 4000);
  assert.equal(today.costUsd, 4);
  assert.equal(today.value, 2000);
  assert.deepEqual(today.models.map((model) => [model.model, model.value]), [
    [CE.COWORK_OPUS_KEY, 2000],
    ['claude-opus-5-5', 1000],
    [CE.COWORK_FABLE_KEY, 1000]
  ]);
  assert.equal(merged[0].tokens, 1000);
  assert.equal(merged[0].threads, 0);
  // 再并一次（比如同一份数据重算）结果不变。
  assert.deepEqual(CE.mergeIntoDays(merged, store, { fromDay: '2026-11-03' }), merged);
  // 范围外的天不动。
  assert.deepEqual(CE.mergeIntoDays(days, store, { fromDay: '2026-12-02', toDay: '2026-12-02' }), days);
  assert.ok(CE.isCoworkKey(CE.COWORK_FABLE_KEY) && CE.isCoworkKey(CE.COWORK_MODEL_KEY) && !CE.isCoworkKey('claude-opus-5-5'));
});

test('a window start that jitters by fractions of a second is still the same week', () => {
  const store = CE.normalizeStore(null);
  const calibration = { usdPerPoint: 1, usdPerToken: { fable: 1e-6 } };
  CE.recordSample(store, { windowStart: 1796212800998, points: 5.67, fablePoints: 5.67, day: '2026-12-02', calibration });
  CE.recordSample(store, { windowStart: 1796212800763, points: 5.754, fablePoints: 5.754, day: '2026-12-02', calibration });
  assert.equal(store.days['2026-12-02'].points, 5.754);
  // 真的换了一周（差 7 天）才从 0 算起；学到的倍数跨周保留。
  store.weight = 1.9;
  CE.recordSample(store, { windowStart: 1796212800763 + 7 * 86_400_000, points: 1, fablePoints: 1, day: '2026-12-09', calibration });
  assert.equal(store.days['2026-12-09'].points, 1);
  assert.equal(store.weight, 1.9);
});

// ---- 3.0.6：周中用了重置卡（周额度同一个周期里归零）、补记摊回各天 ----
// 时间都按本地时区造，和 localDay 一致。
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const WINDOW = at(2, 21);
const RESET = WINDOW + 7 * 86_400_000;
const quota = (t, week, weekReset = RESET) => ({ t, week, weekReset });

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
  const store = CE.normalizeStore({ version: 2, window: WINDOW + 300, segment: at(4, 23, 45), days: {} });
  // 采样历史丢了：存档还记着这一周期的归零。
  assert.equal(CE.segmentStartOf(store, { windowStart: WINDOW, restartAt: null }), at(4, 23, 45));
  // 又用了一张：取晚的。
  assert.equal(CE.segmentStartOf(store, { windowStart: WINDOW, restartAt: at(6, 10) }), at(6, 10));
  assert.equal(CE.segmentStartOf(CE.normalizeStore(null), { windowStart: WINDOW }), WINDOW);
  // 下一周期：上一周期的归零不算。
  assert.equal(CE.segmentStartOf(store, { windowStart: RESET }), RESET);
  assert.equal(CE.segmentStartOf(store, { windowStart: null }), null);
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
  assert.deepEqual(CE.cloudUsageByDay({ samples, from, resetAt: RESET }), {
    '2026-12-05': 33,
    '2026-12-06': 8,
    '2026-12-07': 20,
    '2026-12-08': 15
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
  assert.deepEqual(CE.cloudUsageByDay({ samples, from, resetAt: RESET, entries, costOf: (entry) => entry.cost, usdPerPoint: 14, weight: 2 }), {
    '2026-12-05': 23,
    '2026-12-07': 10,
    '2026-12-08': 10
  });
  // 一次抽风掉到 0 又弹回去：不当成从 0 涨了 51 点。
  assert.deepEqual(CE.cloudUsageByDay({ samples: [quota(at(4, 12), 50), quota(at(4, 13), 0), quota(at(4, 14), 51)], from: at(4, 11), resetAt: RESET }), {
    '2026-12-04': 1
  });
});

test('a mid-week reset: earlier points are fixed, counting restarts from 0 and the missed points go back to their days (3.0.6)', () => {
  // 本机 12-08 上午的存档：12-04 23:5x 用了重置卡之前记到 13.83 点，之后的 Cowork（约 12.1 点）因为没超过 13.83 一点没记。
  const calibration = { usdPerPoint: 14, fableWeight: 2, usdPerToken: { fable: 1.18e-6, other: 4e-7 } };
  const store = CE.normalizeStore({
    version: 2,
    window: WINDOW,
    weekSplit: true,
    seen: { total: 13.83, fable: 13.83 },
    weight: 2.011,
    latest: { ...calibration, usdPerPoint: 13.81, fableWeight: 2.011, fableShare: 1 },
    days: {
      '2026-12-02': { points: 5.694, fable: 0, unsplit: 5.694, usdPerPoint: 14.43 },
      '2026-12-03': { points: 5.944, fable: 0, unsplit: 5.944, usdPerPoint: 13.72, fableWeight: 1.863 },
      '2026-12-04': { points: 2.192, fable: 0, unsplit: 2.192, usdPerPoint: 13.81, fableWeight: 2.011 }
    }
  });
  const asked = [];
  const shapeFor = (since) => {
    asked.push(since);
    return { '2026-12-01': 5, '2026-12-05': 23, '2026-12-06': 0, '2026-12-07': 10, '2026-12-08': 10 };
  };
  // 没认出归零（3.0.5 的情形）：12.11 没超过 13.83，不记。
  const before = CE.normalizeStore(JSON.parse(JSON.stringify(store)));
  CE.recordSample(before, { windowStart: WINDOW, points: 12.11, fablePoints: 12.11, day: '2026-12-08', at: at(8, 10, 30), calibration, shapeFor });
  assert.equal(before.days['2026-12-08'], undefined);

  let result = CE.recordSample(store, {
    windowStart: WINDOW + 400,
    segmentStart: at(4, 23, 45),
    points: 12.11,
    fablePoints: 12.11,
    day: '2026-12-08',
    at: at(8, 10, 30),
    calibration,
    shapeFor
  });
  assert.deepEqual(result, { changed: true, daysChanged: true });
  assert.deepEqual(asked, [at(4, 23, 45)]);
  // 归零前的三天按那时的占比（全是 Fable）定下来，以后不再跟着改。
  assert.deepEqual(['2026-12-02', '2026-12-03', '2026-12-04'].map((day) => [store.days[day].fable, store.days[day].unsplit]), [[5.694, 0], [5.944, 0], [2.192, 0]]);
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
  assert.deepEqual(CE.estimateForDay(store, '2026-12-05').parts.map((part) => part.key), [CE.COWORK_FABLE_KEY]);
  assert.deepEqual(CE.estimateForDay(store, '2026-12-03').parts.map((part) => part.key), [CE.COWORK_FABLE_KEY]);

  // 同一次归零再认一次（时间差几分钟）：不再从 0 记起；同一天里的涨幅记在今天，不用再摊。
  result = CE.recordSample(store, { windowStart: WINDOW, segmentStart: at(4, 23, 50), points: 12.5, fablePoints: 12.5, day: '2026-12-08', at: at(8, 10, 35), calibration, shapeFor });
  assert.equal(result.daysChanged, true);
  assert.equal(store.days['2026-12-08'].points, round3(round3((12.11 * 10) / 43) + 0.39));
  assert.equal(asked.length, 1);
  // 存档能原样读回。
  const again = CE.normalizeStore(JSON.parse(JSON.stringify(store)));
  assert.deepEqual([again.segment, again.lastAt, again.days], [store.segment, store.lastAt, store.days]);
  // 下一周期：本周期的归零清掉。
  CE.recordSample(store, { windowStart: RESET, segmentStart: RESET, points: 0.2, fablePoints: 0.2, day: '2026-12-09', at: at(9, 21, 5), calibration, shapeFor });
  assert.equal(store.segment, null);
  assert.equal(store.days['2026-12-09'].points, 0.2);
  assert.equal(asked.length, 1);
});

test('points that piled up while the app was closed are spread from the last reading; lastAt is saved every 15 minutes (3.0.6)', () => {
  const calibration = { usdPerPoint: 14, fableWeight: 2, usdPerToken: { fable: 1e-6, other: 4e-7 } };
  const store = CE.normalizeStore(null);
  CE.recordSample(store, { windowStart: WINDOW, segmentStart: WINDOW, points: 2, fablePoints: 2, day: '2026-12-06', at: at(6, 22), calibration });
  assert.equal(store.lastAt, at(6, 22));
  // 5 分钟后、没涨：不必写存档；20 分钟后：写一次 lastAt。
  assert.equal(CE.recordSample(store, { windowStart: WINDOW, points: 2, fablePoints: 2, day: '2026-12-06', at: at(6, 22, 5), calibration }).changed, false);
  assert.equal(store.lastAt, at(6, 22));
  assert.equal(CE.recordSample(store, { windowStart: WINDOW, points: 2, fablePoints: 2, day: '2026-12-06', at: at(6, 22, 20), calibration }).changed, true);
  assert.equal(store.lastAt, at(6, 22, 20));
  // 关了两天，再读多了 3 点：按这两天的云端用量分。
  const asked = [];
  CE.recordSample(store, {
    windowStart: WINDOW,
    points: 5,
    fablePoints: 5,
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
  CE.recordSample(store, { windowStart: WINDOW, points: 6, fablePoints: 6, day: '2026-12-10', at: at(10, 9), calibration, shapeFor: () => ({ '2026-12-09': 0 }) });
  assert.equal(store.days['2026-12-10'].points, 1);
  CE.recordSample(store, { windowStart: WINDOW, points: 7, fablePoints: 7, day: '2026-12-11', at: at(11, 9), calibration, shapeFor: () => { throw new Error('boom'); } });
  assert.equal(store.days['2026-12-11'].points, 1);
});

test('cloud by day also tells how much of it went through the Fable limit (3.0.6)', () => {
  const fableAt = (t, week, fable) => ({ ...quota(t, week), ex: { Fable: fable } });
  const samples = [
    fableAt(at(4, 23, 45), 100, 46),
    fableAt(at(4, 23, 58), 0, 0),
    fableAt(at(5, 1), 1, 0),
    fableAt(at(7, 2), 1, 0),
    fableAt(at(7, 11), 6, 1), // 一次大任务：周额度涨 5 点，Fable 限额只涨 1%（0.5 点）
    quota(at(7, 12), 6), // 有的读数没有 Fable 那一项
    fableAt(at(8, 9), 6, 1),
    fableAt(at(8, 10, 30), 17, 22) // 零碎的：周额度涨 11 点，Fable 限额涨 21%（10.5 点）
  ];
  const entries = [{ ts: at(7, 10), model: 'claude-opus-5-5', cost: 14 }, { ts: at(8, 10), model: 'claude-fable-5-2', cost: 7 }];
  const cloud = CE.cloudByDay({
    samples, from: at(4, 23, 45), resetAt: RESET, fableKey: 'Fable', allowance: 50,
    entries, costOf: (entry) => entry.cost, usdPerPoint: 14, weight: 2
  });
  assert.deepEqual(cloud, {
    '2026-12-05': { all: 1, fable: 0, noise: 1.5 },
    '2026-12-07': { all: 4, fable: 0.5, noise: 1.55 },
    '2026-12-08': { all: 10, fable: 9.5, noise: 1.55 }
  });
  // 没有 Fable 限额的曲线：fable 不知道。
  assert.equal(CE.cloudByDay({ samples, from: at(4, 23, 45), resetAt: RESET })['2026-12-07'].fable, null);
  assert.deepEqual(CE.cloudUsageByDay({ samples, from: at(4, 23, 45), resetAt: RESET }), { '2026-12-05': 1, '2026-12-07': 5, '2026-12-08': 11 });
});

test('models are split by day: the week\'s Opus goes to the days whose usage skipped the Fable limit (3.0.6)', () => {
  // 本机 12-08 11 点的真实情形：归零以来 Cowork 14.97 点，这一周 Fable 占 84.9%（Opus 约 2.26 点）；
  // 按天看 12-07 云端 5.13 点里只有 0.29 点扣了 Fable 限额，12-08 的 11.22 点里 10.44 点扣了，12-05、12-06 都在误差以内。
  const calibration = { usdPerPoint: 13.33, fableWeight: 2.011, usdPerToken: { fable: 1.18e-6, other: 3.93e-7 } };
  const store = CE.normalizeStore({
    version: 2,
    window: WINDOW,
    segment: at(4, 23, 45),
    weekSplit: true,
    seen: { total: 14.97, fable: 12.71 },
    latest: { ...calibration, fableShare: 0.849 },
    days: {
      '2026-12-04': { points: 2.192, fable: 2.192, unsplit: 0, ...calibration },
      '2026-12-05': { points: 0.632, fable: 0, unsplit: 0.632, ...calibration },
      '2026-12-06': { points: 0.132, fable: 0, unsplit: 0.132, ...calibration },
      '2026-12-07': { points: 4.435, fable: 0, unsplit: 4.435, ...calibration },
      '2026-12-08': { points: 9.773, fable: 0, unsplit: 9.773, ...calibration }
    }
  });
  const cloud = {
    '2026-12-05': { all: 0.74, fable: 0.39, noise: 3.15 },
    '2026-12-06': { all: 0.15, fable: 0.31, noise: 1.53 },
    '2026-12-07': { all: 5.13, fable: 0.29, noise: 2.16 },
    // 11 点以后又读到的：周额度多涨了一点，Fable 限额没跟上，差 1.55 点，仍在误差（1.58）以内。
    '2026-12-08': { all: 12, fable: 10.44, noise: 1.58 }
  };
  const keys = (day) => CE.estimateForDay(store, day).parts.map((part) => part.key);
  // 按周分（3.0.5 的做法）：每天都切 15% 的 Opus。
  assert.deepEqual(keys('2026-12-08'), [CE.COWORK_FABLE_KEY, CE.COWORK_OPUS_KEY]);
  assert.equal(CE.splitDays(store, cloud), true);
  // 按天分：Opus 全在 12-07，其余几天只有 Fable；Opus 总数不变。
  assert.deepEqual(keys('2026-12-05'), [CE.COWORK_FABLE_KEY]);
  assert.deepEqual(keys('2026-12-06'), [CE.COWORK_FABLE_KEY]);
  assert.deepEqual(keys('2026-12-08'), [CE.COWORK_FABLE_KEY]);
  assert.deepEqual(keys('2026-12-07'), [CE.COWORK_FABLE_KEY, CE.COWORK_OPUS_KEY]);
  const opusOf = (day) => CE.estimateForDay(store, day).parts.find((part) => part.key === CE.COWORK_OPUS_KEY)?.points || 0;
  const unsplitTotal = 0.632 + 0.132 + 4.435 + 9.773;
  near(['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'].reduce((sum, day) => sum + opusOf(day), 0), (1 - 0.849) * unsplitTotal, 0.002);
  // 已经定下来的天（12-04 归零以前）不动。
  assert.equal(store.days['2026-12-04'].share, undefined);
  // 同样的输入再算一次：没变。
  assert.equal(CE.splitDays(store, cloud), false);
  // 存档能原样读回。
  assert.deepEqual(CE.normalizeStore(JSON.parse(JSON.stringify(store))).days, store.days);

  // Opus 比有迹象的那天放得下的还多：放满那天，剩下的按其余各天平摊。
  store.latest.fableShare = 0.5;
  CE.splitDays(store, cloud);
  assert.equal(store.days['2026-12-07'].share, 0);
  near(['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'].reduce((sum, day) => sum + opusOf(day), 0), 0.5 * unsplitTotal, 0.002);
  near(store.days['2026-12-05'].share, store.days['2026-12-08'].share, 1e-3);
  // 看不出哪天用了 Opus（没有 Fable 限额的曲线）：每天都按这一周的占比，和按周分一样。
  store.latest.fableShare = 0.849;
  CE.splitDays(store, { '2026-12-07': { all: 5.13, fable: null, noise: 2.16 } });
  for (const day of ['2026-12-05', '2026-12-07', '2026-12-08']) near(store.days[day].share, 0.849, 1e-4);
  // 全是 Fable：每天都是 1。
  store.latest.fableShare = 1;
  CE.splitDays(store, cloud);
  assert.deepEqual(['2026-12-05', '2026-12-07', '2026-12-08'].map((day) => store.days[day].share), [1, 1, 1]);
  // 型号还不知道：不分。
  assert.equal(CE.splitDays(CE.normalizeStore({ version: 2, window: WINDOW, days: { '2026-12-05': { points: 1, unsplit: 1 } } }), cloud), false);
});

test('a week split by day is fixed with each day\'s own share when the week ends (3.0.6)', () => {
  const calibration = { usdPerPoint: 14, fableWeight: 2, usdPerToken: { fable: 1e-6, other: 4e-7 } };
  const store = CE.normalizeStore({
    version: 2,
    window: WINDOW,
    weekSplit: true,
    seen: { total: 6, fable: 5 },
    latest: { ...calibration, fableShare: 5 / 6 },
    days: {
      '2026-12-07': { points: 2, fable: 0, unsplit: 2, share: 0.5, ...calibration },
      '2026-12-08': { points: 4, fable: 0, unsplit: 4, share: 1, ...calibration }
    }
  });
  CE.recordSample(store, { windowStart: RESET, points: 0.2, fablePoints: 0.2, day: '2026-12-09', at: at(9, 21, 5), calibration });
  assert.deepEqual([store.days['2026-12-07'].fable, store.days['2026-12-07'].unsplit, store.days['2026-12-07'].share], [1, 0, undefined]);
  assert.deepEqual([store.days['2026-12-08'].fable, store.days['2026-12-08'].unsplit], [4, 0]);
});

test('upgrading from 3.0.5 after a mid-week reset: what the old code booked after the reset is not counted twice (3.0.6)', () => {
  // 本机 12-08 上午 3.0.5 的存档：归零后 Cowork 涨过了归零前的最高值 13.83，旧版把多出来的 0.192 点记在 12-08。
  const calibration = { usdPerPoint: 13.8, fableWeight: 2, usdPerToken: { fable: 1.18e-6, other: 4e-7 } };
  const store = CE.normalizeStore({
    version: 2,
    window: WINDOW,
    weekSplit: true,
    seen: { total: 14.022, fable: 13.81 },
    latest: { ...calibration, fableShare: 1 },
    days: {
      '2026-12-02': { points: 5.694, fable: 0, unsplit: 5.694, ...calibration },
      '2026-12-04': { points: 2.192, fable: 0, unsplit: 2.192, ...calibration },
      '2026-12-08': { points: 0.192, fable: 0, unsplit: 0.192, usdPerPoint: 33.7 }
    }
  });
  CE.recordSample(store, {
    windowStart: WINDOW,
    segmentStart: at(4, 23, 45),
    points: 14.04,
    fablePoints: 14.04,
    day: '2026-12-08',
    at: at(8, 10, 45),
    calibration,
    shapeFor: () => ({ '2026-12-07': 1, '2026-12-08': 1 })
  });
  // 归零前的定下来（12-04 那天在归零那天，不动）；12-08 旧记的 0.192 去掉，归零后的 14.04 点重记。
  assert.deepEqual([store.days['2026-12-02'].fable, store.days['2026-12-04'].fable], [5.694, 2.192]);
  assert.equal(store.days['2026-12-07'].points + store.days['2026-12-08'].points, 14.04);
  assert.equal(store.days['2026-12-08'].points, 7.02);
  // 旧的歪比例也跟着去掉了。
  assert.equal(store.days['2026-12-08'].usdPerPoint, 13.8);
});
