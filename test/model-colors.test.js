const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const colors = require('../src/model-colors.js');

const TODAY = new Date(2026, 10, 30, 12);

function usage(model, day, tokens) {
  return { model, day, tokens };
}

test('first sync gives each family color to its strongest model and shades to the rest by recent usage', () => {
  const registry = colors.emptyRegistry();
  const changed = colors.syncRegistry(registry, [
    usage('claude-opus-5-5', '2026-11-29', 900),
    usage('claude-opus-5-5-high', '2026-11-28', 100),
    usage('claude-fable-5-2', '2026-11-30', 500),
    usage('claude-sonnet-5-5', '2026-11-20', 50),
    // 一年前用得很多，但近 30 天没用：排在近期用过的后面。
    usage('claude-haiku-4-5', '2025-12-01', 99_999),
    usage('?', '2026-11-30', 10),
    usage('gpt-6.2-sol', '2026-11-30', 30),
    usage('unknown-k3', '2026-11-30', 5)
  ], { today: TODAY });
  assert.equal(changed, true);
  const book = colors.registryBook(registry);
  assert.deepEqual(book['claude-fable-5-2'], { family: 'claude', shade: null, main: true });
  assert.deepEqual(book['claude-opus-5-5'], { family: 'claude', shade: 0, main: false });
  assert.deepEqual(book['claude-sonnet-5-5'], { family: 'claude', shade: 1, main: false });
  assert.deepEqual(book['claude-haiku-4-5'], { family: 'claude', shade: 2, main: false });
  assert.deepEqual(book['gpt-6.2-sol'], { family: 'gpt', shade: null, main: true });
  assert.deepEqual(book['unknown-k3'], { family: 'misc', shade: 0, main: false });
  assert.equal(book['claude-opus-5-5-high'], undefined, 'raw names fold into their color key');
  assert.equal(book['?'], undefined);
  assert.equal(colors.syncRegistry(registry, [usage('claude-opus-5-5', '2026-11-30', 5)], { today: TODAY }), false);
});

test('shades never move once given, and a stronger newcomer takes over the family color', () => {
  const registry = colors.emptyRegistry();
  colors.syncRegistry(registry, [
    usage('gpt-6.2-sol', '2026-11-30', 30),
    usage('gpt-6.2-terra', '2026-11-30', 10)
  ], { today: TODAY });
  assert.equal(colors.registryBook(registry)['gpt-6.2-terra'].shade, 0);
  // 新来一个更强的 Astra：它接过代表色，Sol 改发下一个空号，Terra 不动。
  colors.syncRegistry(registry, [
    usage('gpt-6.2-astra', '2026-12-01', 1),
    usage('gpt-6.2-luna', '2026-12-01', 500)
  ], { today: new Date(2026, 11, 1) });
  const book = colors.registryBook(registry);
  assert.equal(book['gpt-6.2-astra'].main, true);
  assert.deepEqual(book['gpt-6.2-terra'], { family: 'gpt', shade: 0, main: false });
  assert.deepEqual(book['gpt-6.2-sol'], { family: 'gpt', shade: 1, main: false });
  assert.deepEqual(book['gpt-6.2-luna'], { family: 'gpt', shade: 2, main: false });
  // 一个更弱的新型号不抢代表色。
  colors.syncRegistry(registry, [usage('gpt-oss-120b', '2026-12-01', 900)], { today: new Date(2026, 11, 1) });
  assert.equal(colors.registryBook(registry)['gpt-6.2-astra'].main, true);
  assert.equal(colors.registryBook(registry)['gpt-oss-120b'].shade, 3);
});

test('every model in the book has a slot no other model has', () => {
  const registry = colors.emptyRegistry();
  const names = [
    'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-4-1',
    'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-astra', 'gpt-oss-120b', 'gemini-4-neon', 'gemini-4-carbon',
    'gemini-4-hydrogen', 'gemini-3.8-flash', 'unknown-k3', 'unknown-5'
  ];
  names.forEach((name, index) => colors.syncRegistry(registry, [usage(name, '2026-11-30', 100 - index)], { today: TODAY }));
  const week = require('../src/mobile/token-week.js');
  const slots = Object.values(colors.registryBook(registry)).map((entry) => week.bookSlot(entry));
  assert.equal(slots.length, names.length);
  assert.ok(slots.every(Boolean));
  assert.equal(new Set(slots).size, slots.length);
});

test('a saved registry is read back as is, and broken entries are dropped or repaired', () => {
  const registry = colors.emptyRegistry();
  colors.syncRegistry(registry, [usage('claude-fable-5-2', '2026-11-30', 5), usage('claude-opus-5-5', '2026-11-30', 9)], { today: TODAY });
  const restored = colors.normalizeRegistry(JSON.parse(colors.serializeRegistry(registry)));
  assert.deepEqual(colors.registryBook(restored), colors.registryBook(registry));
  const repaired = colors.normalizeRegistry({
    version: 1,
    mains: { claude: 'claude-fable-5-2', misc: 'unknown-k3' },
    models: {
      'claude-fable-5-2': { family: 'claude', shade: null },
      'claude-opus-5-5': { family: 'claude', shade: 0 },
      'claude-sonnet-5-5': { family: 'claude', shade: 0 },
      'claude-haiku-5-5': { family: 'gpt', shade: 4 },
      'unknown-k3': { family: 'misc', shade: null },
      'Claude-Opus-5-5-High': { family: 'claude', shade: 7 }
    }
  });
  const book = colors.registryBook(repaired);
  assert.equal(book['claude-fable-5-2'].main, true);
  assert.equal(book['claude-opus-5-5'].shade, 0);
  assert.equal(book['claude-sonnet-5-5'], undefined, 'a duplicate shade is dropped and re-registered next time');
  assert.equal(book['claude-haiku-5-5'], undefined, 'wrong family');
  assert.deepEqual(book['unknown-k3'], { family: 'misc', shade: 0, main: false }, 'misc has no family color');
  assert.equal(book['Claude-Opus-5-5-High'], undefined);
  assert.deepEqual(colors.registryBook(colors.normalizeRegistry({ version: 9, models: { a: {} } })), {});
  assert.deepEqual(colors.registryBook(colors.normalizeRegistry(null)), {});
});

test('candidates come from stored day records and live activity days', () => {
  assert.deepEqual(colors.candidatesFromDayRecords({
    '2026-11-29': { m: { 'claude-opus-5-5': { s0: [1, 2, 3, 4, 5], f200: [10, 0, 0, 0, 0] }, '?': { s0: [1, 0, 0, 0, 0] } } }
  }), [
    { model: 'claude-opus-5-5', day: '2026-11-29', tokens: 25 },
    { model: '?', day: '2026-11-29', tokens: 1 }
  ]);
  assert.deepEqual(colors.candidatesFromActivityDays([{ day: '2026-11-30', models: [{ model: 'gpt-6.2-sol', value: 7 }] }]), [
    { model: 'gpt-6.2-sol', day: '2026-11-30', tokens: 7 }
  ]);
});

test('the store loads the file once, writes only when something changed, and starts over from a broken file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-colors-'));
  const filePath = path.join(dir, 'model-colors.json');
  const writes = [];
  const writeFile = async (file, contents) => {
    writes.push(file);
    fs.writeFileSync(file, contents);
  };
  const store = colors.createModelColorStore({ filePath, writeFile });
  const first = store.sync([usage('claude-fable-5-2', '2026-11-30', 5), usage('claude-opus-5-5', '2026-11-30', 9)], { today: TODAY });
  assert.equal(first.changed, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writes.length, 1);
  const again = store.sync([usage('claude-opus-5-5', '2026-11-30', 9)], { today: TODAY });
  assert.equal(again.changed, false);
  assert.equal(again.book, first.book);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writes.length, 1);
  const reopened = colors.createModelColorStore({ filePath, writeFile });
  assert.deepEqual(reopened.book(), first.book);
  // 接连两次登记：第一次写得慢也不会盖掉第二次，文件里是最新的整张表。
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const slowPath = path.join(dir, 'slow.json');
  let calls = 0;
  const slowStore = colors.createModelColorStore({
    filePath: slowPath,
    writeFile: async (file, contents) => {
      calls += 1;
      if (calls === 1) await gate;
      fs.writeFileSync(file, contents);
    }
  });
  slowStore.sync([usage('gpt-6.2-sol', '2026-11-30', 5)], { today: TODAY });
  slowStore.sync([usage('claude-opus-5-5', '2026-11-30', 5)], { today: TODAY });
  release();
  await slowStore.flush();
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(slowPath, 'utf8')).models), ['claude-opus-5-5', 'gpt-6.2-sol']);
  fs.writeFileSync(filePath, '{not json');
  assert.deepEqual(colors.createModelColorStore({ filePath, writeFile }).book(), {});
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the Fable / Opus halves of the cloud estimate hand their colour to the single item (3.0.8)', () => {
  // 本机 3.0.7 的登记表：Cowork · Fable 是 0 号（用户说过「不要改」的那个紫色），Cowork · Opus 是 1 号。
  const upgraded = colors.normalizeRegistry({
    version: 1,
    mains: { claude: 'claude-fable-5-2' },
    models: {
      'claude-fable-5-2': { family: 'claude', shade: null, first: '2026-11-30' },
      'glaudex:cowork-estimate:fable': { family: 'misc', shade: 0, first: '2026-12-03' },
      'glaudex:cowork-estimate:opus': { family: 'misc', shade: 1, first: '2026-12-08' },
      'unknown-k3': { family: 'misc', shade: 2, first: '2026-12-01' }
    }
  });
  const book = colors.registryBook(upgraded);
  assert.deepEqual(book['glaudex:cowork-estimate'], { family: 'misc', shade: 0, main: false });
  assert.equal(book['glaudex:cowork-estimate:fable'], undefined);
  assert.equal(book['glaudex:cowork-estimate:opus'], undefined);
  assert.equal(book['unknown-k3'].shade, 2);
  assert.equal(upgraded.models['glaudex:cowork-estimate'].first, '2026-12-03');
  // 之后登记合起来的那一项：已经有号，不再发新的；写出去再读回来不变。
  assert.equal(colors.syncRegistry(upgraded, [usage('glaudex:cowork-estimate', '2026-12-11', 5), usage('glaudex:cowork-estimate:fable', '2026-12-08', 5)], { today: TODAY }), false);
  assert.deepEqual(colors.registryBook(colors.normalizeRegistry(JSON.parse(colors.serializeRegistry(upgraded)))), book);
  // 已经有合起来的那一项：以它为准。
  const kept = colors.normalizeRegistry({
    version: 1,
    mains: {},
    models: { 'glaudex:cowork-estimate': { family: 'misc', shade: 3 }, 'glaudex:cowork-estimate:fable': { family: 'misc', shade: 0 } }
  });
  assert.deepEqual(colors.registryBook(kept), { 'glaudex:cowork-estimate': { family: 'misc', shade: 3, main: false } });
  // 新装的：第一次登记直接是合起来的名字。
  const fresh = colors.emptyRegistry();
  colors.syncRegistry(fresh, [usage('glaudex:cowork-estimate', '2026-12-11', 5)], { today: TODAY });
  assert.deepEqual(Object.keys(fresh.models), ['glaudex:cowork-estimate']);
});
