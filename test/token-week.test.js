const test = require('node:test');
const assert = require('node:assert/strict');
const week = require('../src/mobile/token-week.js');

function day(date, models, extra = 0) {
  const tokens = models.reduce((sum, [, value]) => sum + value, 0) + extra;
  return { day: date, tokens, models: models.map(([model, value]) => ({ model, value })) };
}

const DAYS = [
  day('2026-11-15', [['claude-opus-5-5', 300], ['claude-sonnet-5-5', 50]]),
  day('2026-11-16', [['claude-fable-5-2', 500], ['claude-opus-5-5', 200]], 20),
  day('2026-11-17', [['claude-haiku-5-5', 40]]),
  day('2026-11-18', []),
  day('2026-11-19', [['claude-fable-5-2', 900], ['claude-sonnet-5-5', 100]]),
  day('2026-11-20', [['claude-opus-5-5', 400], ['claude-fable-5-2', 60]]),
  day('2026-11-21', [['claude-fable-5-2', 250], ['claude-opus-5-5', 120]])
];

const SHADE = /^(gpt|claude|google|misc)-\d+$/;

function shadeSlots(series) {
  return series.named.map((name) => series.slots.get(name)).filter((slot) => SHADE.test(slot));
}

// 登记表的样子（src/model-colors.js 的 registryBook）：colorKey → { family, shade, main }。
const BOOK = {
  'claude-fable-5-2': { family: 'claude', shade: null, main: true },
  'claude-opus-5-5': { family: 'claude', shade: 0, main: false },
  'claude-sonnet-5-5': { family: 'claude', shade: 1, main: false },
  'claude-haiku-5-5': { family: 'claude', shade: 2, main: false },
  'gemini-4-neon': { family: 'google', shade: null, main: true },
  'gemini-4-carbon': { family: 'google', shade: 0, main: false },
  'gpt-6.2-astra': { family: 'gpt', shade: null, main: true },
  'gpt-6.2-sol': { family: 'gpt', shade: 0, main: false }
};

test('without a book every model gets its own slot and the strongest of each family gets the family color', () => {
  const series = week.weekSeries(DAYS);
  assert.deepEqual(series.named, ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
  // Fable 是 Claude 最强的一档，用 Claude 的代表色；其余按用量依次取 Claude 色系的 0、1、2 号，不再并成「其他」，也不重复。
  assert.equal(series.slots.get('claude-fable-5-2'), 'claude');
  assert.deepEqual(shadeSlots(series), ['claude-0', 'claude-1', 'claude-2']);
  // 只有没记型号的 20 进灰色那一段。
  assert.equal(series.hasOther, true);
});

test('the book decides the slot, so a model keeps its color in every chart and over time', () => {
  // Claude 面板这周只用了 Sonnet 和 Haiku：Fable 不在图里，代表色也留给它，Sonnet 仍是 1 号、Haiku 仍是 2 号。
  const quiet = week.weekSeries([day('2026-11-21', [['claude-sonnet-5-5', 30], ['claude-haiku-5-5', 50]])], BOOK);
  assert.equal(quiet.slots.get('claude-sonnet-5-5'), 'claude-1');
  assert.equal(quiet.slots.get('claude-haiku-5-5'), 'claude-2');
  // Antigravity 里带思考档后缀的 Opus 和 Claude 面板里的 Opus 是同一个颜色。
  const antigravity = week.weekSeries([day('2026-11-29', [
    ['gemini-4-neon', 20],
    ['gemini-4-carbon', 15],
    ['claude-opus-5-5-high', 10]
  ])], BOOK);
  assert.equal(antigravity.slots.get('gemini-4-neon'), 'google');
  assert.equal(antigravity.slots.get('gemini-4-carbon'), 'google-0');
  assert.equal(antigravity.slots.get('claude-opus-5-5-high'), 'claude-0');
  assert.equal(week.weekSeries(DAYS, BOOK).slots.get('claude-opus-5-5'), 'claude-0');
  assert.equal(week.colorKey('claude-opus-5-5-high'), 'claude-opus-5-5');
  assert.equal(week.colorKey('claude-opus-5-5-20261101'), 'claude-opus-5-5');
  // 云端估算（对话 · Cowork）：以前分 Fable / Opus 的两个名字和合起来的是同一项、同一个颜色（3.0.8）。
  assert.equal(week.colorKey('glaudex:cowork-estimate:fable'), 'glaudex:cowork-estimate');
  assert.equal(week.colorKey('glaudex:cowork-estimate:opus'), 'glaudex:cowork-estimate');
  assert.equal(week.colorKey('glaudex:cowork-estimate'), 'glaudex:cowork-estimate');
  assert.equal(week.colorKey('glaudex:folded-models'), 'glaudex:folded-models');
});

test('raw names that share a color key become one legend entry with one color', () => {
  const series = week.weekSeries([day('2026-11-29', [
    ['claude-opus-5-5', 4],
    ['claude-opus-5-5-high', 10],
    ['gemini-4-neon', 6]
  ])], BOOK);
  // 图例里只有一个 Opus（用量多的那个名字当代表），两段用量叠在一起。
  assert.deepEqual(series.named, ['claude-opus-5-5-high', 'gemini-4-neon']);
  assert.equal(series.slots.get('claude-opus-5-5'), 'claude-0');
  assert.equal(series.slots.get('claude-opus-5-5-high'), 'claude-0');
  assert.deepEqual(week.weekSegments(day('2026-11-29', [['claude-opus-5-5', 4], ['claude-opus-5-5-high', 10], ['gemini-4-neon', 6]]), series), [
    { slot: 'claude-0', value: 14 },
    { slot: 'google', value: 6 }
  ]);
});

test('models missing from the book borrow a free shade and never the color of a book model', () => {
  // gpt-6.2-terra 还没登记：GPT 的代表色已经是 Astra 的（哪怕 Astra 不在图里），它只能拿 GPT 色系里没人用的最小号。
  const series = week.weekSeries([day('2026-11-21', [['gpt-6.2-terra', 50], ['gpt-6.2-sol', 20]])], BOOK);
  assert.equal(series.slots.get('gpt-6.2-sol'), 'gpt-0');
  assert.equal(series.slots.get('gpt-6.2-terra'), 'gpt-1');
  // 这一家在登记表里还没有代表色时，图里最强的那个先用代表色。
  const kimi = week.weekSeries([day('2026-11-21', [['unknown-k3', 9], ['unknown-k2', 5]])], BOOK);
  assert.deepEqual(shadeSlots(kimi), ['misc-0', 'misc-1']);
  const fresh = week.weekSeries([day('2026-11-21', [['gemini-4-carbon', 9], ['claude-opus-5-5', 5]])], {});
  assert.equal(fresh.slots.get('gemini-4-carbon'), 'google');
  assert.equal(fresh.slots.get('claude-opus-5-5'), 'claude');
});

test('a broken book entry falls back instead of producing a bad slot', () => {
  const series = week.weekSeries([day('2026-11-21', [['claude-opus-5-5', 10], ['claude-sonnet-5-5', 5]])], {
    'claude-opus-5-5': { family: 'claude', shade: -1 },
    'claude-sonnet-5-5': { family: 'nope', shade: 0 }
  });
  assert.equal(series.slots.get('claude-opus-5-5'), 'claude');
  assert.equal(series.slots.get('claude-sonnet-5-5'), 'claude-0');
  assert.equal(week.bookSlot({ family: 'misc', main: true, shade: 3 }), 'misc-3');
  assert.equal(week.bookSlot({ family: 'gpt', main: true }), 'gpt');
  assert.equal(week.bookSlot(null), null);
  assert.deepEqual(week.parseShadeSlot('claude-12'), { family: 'claude', shade: 12 });
  assert.equal(week.parseShadeSlot('claude'), null);
  assert.equal(week.parseShadeSlot('other'), null);
  assert.equal(week.parseShadeSlot('scoped-five'), null);
});

test('shade colors stay inside their family hue and are distinct from each other and from the family color', () => {
  const hex = /^#[0-9a-f]{6}$/;
  for (const family of ['gpt', 'claude', 'google', 'misc']) {
    for (const dark of [false, true]) {
      const colors = Array.from({ length: 12 }, (_, shade) => week.shadeColor(family, shade, dark));
      assert.ok(colors.every((color) => hex.test(color)), colors.join());
      assert.equal(new Set(colors).size, 12, `${family} ${dark}`);
    }
  }
  // 方案 C 预览里给用户看过的浅色几档。
  assert.equal(week.shadeColor('claude', 0), '#ecad98');
  assert.equal(week.shadeColor('claude', 1), '#a5492a');
  assert.equal(week.shadeColor('gpt', 0), '#9dc0f1');
  assert.equal(week.shadeColor('google', 1), '#287c39');
  // 深色另配一组：Claude 的 1 号不能和代表色 #d9734f 撞成一样。
  assert.notEqual(week.shadeColor('claude', 1, true).slice(0, 3), '#d9');
});

test('unknown model names go to the grey slot instead of getting a color', () => {
  const series = week.weekSeries([day('2026-11-21', [['claude-opus-5-5', 10], ['?', 4]])]);
  assert.deepEqual(series.named, ['claude-opus-5-5']);
  assert.equal(series.hasOther, true);
  assert.deepEqual(week.weekSegments(day('2026-11-21', [['claude-opus-5-5', 10], ['?', 4]]), series), [
    { slot: 'claude', value: 10 },
    { slot: 'other', value: 4 }
  ]);
});

test('ties are broken by name so colors do not flip between renders', () => {
  const series = week.weekSeries([day('2026-11-21', [['b-model', 10], ['a-model', 10]])]);
  assert.deepEqual(series.named, ['a-model', 'b-model']);
  assert.equal(series.slots.get('a-model'), 'misc-0');
  assert.deepEqual(week.weekSeries([day('2026-11-21', [['a-model', 10], ['b-model', 10]])]).slots, series.slots);
});

test('model strength ranks tiers before versions', () => {
  assert.ok(week.modelStrength('claude-fable-5-2') > week.modelStrength('claude-opus-5-5'));
  assert.ok(week.modelStrength('claude-opus-5-5') > week.modelStrength('claude-opus-5'));
  assert.ok(week.modelStrength('gpt-6-astra') > week.modelStrength('gpt-6.2-sol'));
  assert.ok(week.modelStrength('gpt-6.2-astra') > week.modelStrength('gpt-6-astra'));
  assert.ok(week.modelStrength('gemini-4-neon') > week.modelStrength('gemini-4-carbon'));
  assert.ok(week.modelStrength('gemini-4-hydrogen') > week.modelStrength('gemini-3.8-flash'));
  assert.equal(week.modelFamily('gpt-oss-120b'), 'gpt');
  assert.equal(week.modelFamily('unknown-k3'), null);
});

test('segments stack in usage order and put unattributed tokens on top', () => {
  const series = week.weekSeries(DAYS);
  assert.deepEqual(week.weekSegments(DAYS[1], series), [
    { slot: 'claude', value: 500 },
    { slot: series.slots.get('claude-opus-5-5'), value: 200 },
    { slot: 'other', value: 20 }
  ]);
  assert.deepEqual(week.weekSegments(DAYS[2], series), [{ slot: series.slots.get('claude-haiku-5-5'), value: 40 }]);
  assert.deepEqual(week.weekSegments(DAYS[3], series), []);
});

test('heat levels spread active days over five levels by rank', () => {
  // 并列的天取并列里排在最后的那一位（3.0.2）：两个 10 都排第 3。
  assert.deepEqual(week.heatLevels([0, 5, 10, 10, 20, 40, 80, 0, 1000]), [0, 1, 2, 2, 3, 4, 5, 0, 5]);
  // 修复手册第 12 项：最高值并列时都是第 5 档，全部相等时也都是第 5 档。
  assert.deepEqual(week.heatLevels([10, 20, 20]), [1, 5, 5]);
  assert.deepEqual(week.heatLevels([20, 20, 20]), [5, 5, 5]);
  // 只有一天有用量：最深。
  assert.deepEqual(week.heatLevels([0, 3, 0]), [0, 5, 0]);
  // 一两天特别忙时，其余的天不再全挤在最浅一档。
  const levels = week.heatLevels([1000, 900, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.equal(new Set(levels).size, 5);
  assert.deepEqual(week.heatLevels([]), []);
  assert.deepEqual(week.heatLevels([0, null, 'x']), [0, 0, 0]);
});

test('segment sum always equals the day total', () => {
  const series = week.weekSeries(DAYS);
  for (const item of DAYS) {
    const sum = week.weekSegments(item, series).reduce((total, segment) => total + segment.value, 0);
    assert.equal(sum, item.tokens);
  }
});

test('bar heights scale to the busiest day with a 4% floor for small days', () => {
  const heights = week.barHeights([{ total: 1000 }, { total: 500 }, { total: 1 }, { total: 0 }]);
  assert.deepEqual(heights, [100, 50, 4, 0]);
  assert.deepEqual(week.barHeights([{ total: 0 }, { total: 0 }]), [0, 0]);
});

test('model names follow the radar page style', () => {
  assert.equal(week.formatModelName('gpt-6.2-sol'), 'GPT-6.2 Sol');
  assert.equal(week.formatModelName('gpt-6.2'), 'GPT-6.2');
  assert.equal(week.formatModelName('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(week.formatModelName('claude-fable-5-2-20261101'), 'Fable 5.2');
  assert.equal(week.formatModelName('unknown-k3'), 'unknown-k3');
});
