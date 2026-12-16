const { app, BrowserWindow, nativeTheme } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const { createMobileServer } = require('../src/mobile-server');
const { exitUsage, freshOutputDir, parseArgs, planOutputs, QaUsageError, writePng } = require('./qa-output');

// 手机页交互 QA：
//   npm run qa:mobile -- [--quick] [state.json] [输出目录]        （输出目录也可以用 --output-dir <dir> 给）
// state.json 默认 test/fixtures/qa-state.json；要三个主平台都有数据就先 node scripts/make-demo-state.js > state.json。
// 没给输出目录时用新建的临时目录；截图名在开窗口之前全部核对一遍（见 qa-output.js），不写进源码目录。
// --quick：只跑平台 × 视图的导航检查和小屏一屏检查（CI 用），不跑后面的整套截图。
// 失败时打印出错的步骤、选择器和页面控制台里的报错，并在输出目录留一张 mobile-failure-qa.png。
// CMM_QA_INJECT='<JS>'：页面就绪后先在页面里执行这段代码，用来做故障注入（比如删掉某个按钮，看检查会不会报出来）。
const USAGE = 'usage: npm run qa:mobile -- [--quick] [state.json] [output-dir] [--output-dir <dir>]';

const { PROVIDERS, ACTIVITY_PROVIDER_IDS: MAIN_PLATFORMS } = require('../src/provider-config');
const PLATFORM_TABS = Object.fromEntries(PROVIDERS.map(({ id, capabilities }) => [id,
  ['usage', ...(capabilities.resetTab ? ['reset'] : []), ...(capabilities.radar ? ['radar'] : [])]
]));
const VIEW_SECTIONS = { usage: '#usageView', reset: '#resetView', radar: '#radarView' };
// 每个视图切过去以后至少要画出来的东西（额度卡、重置卡或“暂未开放”之类的空状态、雷达当前子页）。
const VIEW_CONTENT = { usage: '#quotaGrid > *', reset: '#resetCards > *', radar: '#radarView .radar-subview.active > *' };
// 雷达里的子页：只有「智力」和「额度」（重置 3.0.0 起拆成了顶层视图）。
const RADAR_SUBTABS = ['intelligence', 'quota'];

const NAV_CAPTURES = [
  ...Object.entries(PLATFORM_TABS).flatMap(([id, tabs]) => (tabs.length ? tabs : ['usage']).map((view) => `${id}-${view}`)),
  'codex-radar-model-open',
  'codex-radar-quota', 'tip-week', 'tip-month', 'tip-year',
  ...MAIN_PLATFORMS.map((id) => `${id}-narrow`)
];
const FULL_CAPTURES = [
  'usage-week', 'usage-week-detail', 'claude-usage-readout', 'claude-week-detail',
  'claude-usage-compact', 'claude-usage-narrow', 'claude-usage-week-narrow', 'claude-usage-week-compact', 'claude-usage-week-wide',
  'usage-compact', 'usage-narrow', 'usage-week-narrow', 'usage-week-compact', 'usage-week-wide',
  ...['usage', 'claude-usage'].flatMap((prefix) => ['', '-compact', '-narrow']
    .flatMap((suffix) => ['year', 'recap'].map((range) => `${prefix}-${range}${suffix}`))),
  'usage-year-detail', 'usage-recap-detail', 'usage-hours-detail', 'claude-usage-hours-detail',
  'usage-quota-open', 'radar-narrow'
];

let statePath;
let quick;
let outputs;
let outputDir;
try {
  const { options, positional } = parseArgs(__filename, { values: ['output-dir', 'output'], flags: ['quick'] });
  if (positional.length > 2) throw new QaUsageError(`too many arguments: ${positional.slice(2).join(' ')}`);
  if (options.output && options['output-dir']) throw new QaUsageError('give either --output or --output-dir, not both');
  const optionDir = options['output-dir'] || options.output;
  if (optionDir && positional[1]) throw new QaUsageError(`output directory given twice: ${positional[1]} and ${optionDir}`);
  const requestedDir = optionDir || positional[1];
  if (requestedDir && path.extname(requestedDir).toLowerCase() === '.png') {
    throw new QaUsageError(`qa-mobile writes several screenshots; expected an output directory, got ${requestedDir}`);
  }
  statePath = path.resolve(positional[0] || path.join(__dirname, '..', 'test', 'fixtures', 'qa-state.json'));
  quick = Boolean(options.quick);
  const names = [...NAV_CAPTURES, ...FULL_CAPTURES, 'failure'].map((name) => `mobile-${name}-qa.png`);
  outputs = planOutputs(requestedDir || freshOutputDir('glaudex-mobile'), names);
  outputDir = path.dirname(outputs.values().next().value);
} catch (error) {
  exitUsage(error, USAGE);
}
const token = 'qa-mobile-token';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class QaStepError extends Error {
  constructor(step, selector, message) {
    super(message);
    this.step = step;
    this.selector = selector;
  }
}

let window = null;
let server = null;
let current = { step: 'start', selector: null };
// 页面控制台的报错，连同报错时正在跑的步骤一起记下；下一次截图前检查，出错就按那个步骤报失败。
const consoleErrors = [];
let reportedErrors = 0;
const written = [];

function at(step, selector = null) {
  current = { step, selector };
}

// 在页面里求一个表达式的值。页面里同步抛出的错误，executeJavaScript 只会说 “Script failed to execute”，
// 所以包一层 try/catch，把原始错误带回来。
async function evaluate(expression) {
  const result = await window.webContents.executeJavaScript(`(async () => {
    try {
      return { ok: true, value: await (${expression}) };
    } catch (error) {
      return { ok: false, error: String(error && error.stack || error) };
    }
  })()`);
  if (!result.ok) throw new QaStepError(current.step, current.selector, `page script failed: ${result.error}`);
  return result.value;
}

const VISIBLE_FN = `(node) => Boolean(node && !node.closest('[hidden]') && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')`;

// 只点真正看得见的控件；找不到或看不见就按步骤名和选择器报错。
async function click(step, selector, { wait = 0 } = {}) {
  at(step, selector);
  const found = await evaluate(`(() => {
    const visible = ${VISIBLE_FN};
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return 'missing';
    if (!visible(node)) return 'hidden';
    node.click();
    return 'clicked';
  })()`);
  if (found !== 'clicked') throw new QaStepError(step, selector, `control is ${found === 'missing' ? 'missing' : 'not visible'}`);
  if (wait) await delay(wait);
}

// 等页面里的条件成立（轮询，最多 timeout 毫秒）；超时就报 what。
async function waitFor(step, selector, condition, what, timeout = 3000) {
  at(step, selector);
  const ok = await evaluate(`new Promise((resolve) => {
    const deadline = Date.now() + ${timeout};
    const tick = () => {
      let value = false;
      try { value = Boolean(${condition}); } catch {}
      if (value || Date.now() > deadline) return resolve(value);
      setTimeout(tick, 25);
    };
    tick();
  })`);
  if (!ok) throw new QaStepError(step, selector, `timed out waiting for ${what}`);
}

function assertNoConsoleErrors() {
  if (consoleErrors.length <= reportedErrors) return;
  const first = consoleErrors[reportedErrors];
  reportedErrors = consoleErrors.length;
  throw new QaStepError(first.step, first.selector, `renderer logged an error: ${first.text}`);
}

async function capture(name, { singleScreen = false } = {}) {
  assertNoConsoleErrors();
  at(`capture ${name}`);
  const file = outputs.get(`mobile-${name}-qa.png`);
  if (!file) throw new QaStepError(current.step, null, `capture name not declared: ${name}`);
  const overflow = await evaluate(`({
    page: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    nodes: [...document.querySelectorAll('body *')].filter((node) => {
      if (node.matches('#providerSwitch.scrollable > .provider-button') && getComputedStyle(node.parentElement).overflowX === 'auto') return false;
      const rect = node.getBoundingClientRect();
      return rect.right > document.documentElement.clientWidth + 1 || rect.left < -1;
    }).map((node) => node.className || node.tagName).slice(0, 12)
  })`);
  if (overflow.page || overflow.nodes.length) {
    throw new QaStepError(current.step, 'body *', `mobile overflow: ${JSON.stringify(overflow)}`);
  }
  if (singleScreen) {
    // 小屏上额度曲线放不下时收进「额度曲线」按钮（#paceToggle）：按钮要看得见、点开能展开、再点能收起；
    // 收起的状态下整页仍要一屏放完。
    at(`capture ${name}: quota curve disclosure`, '#paceToggle');
    const disclosure = await evaluate(`(() => {
      const visible = ${VISIBLE_FN};
      const toggle = document.getElementById('paceToggle');
      const card = document.getElementById('paceCard');
      if (!card || card.dataset.ready !== '1' || !card.hidden) return { collapsed: false };
      if (!visible(toggle)) return { collapsed: true, error: 'quota curve is collapsed but #paceToggle is not visible' };
      toggle.click();
      const opened = !card.hidden && toggle.getAttribute('aria-expanded') === 'true';
      toggle.click();
      const closed = card.hidden && toggle.getAttribute('aria-expanded') === 'false';
      if (!opened || !closed) return { collapsed: true, error: 'quota curve disclosure did not toggle: ' + JSON.stringify({ opened, closed }) };
      return { collapsed: true };
    })()`);
    if (disclosure.error) throw new QaStepError(current.step, current.selector, disclosure.error);
    at(`capture ${name}: single screen`, '#usageView');
    const vertical = await evaluate(`(() => {
      const visible = ${VISIBLE_FN};
      const view = document.getElementById('usageView');
      const token = document.getElementById('tokenCard');
      const pace = document.getElementById('paceCard');
      const toggle = document.getElementById('paceToggle');
      // 页面最下面的一块：展开的曲线卡，或者收起时的「额度曲线」按钮，或者 Token 卡。
      const last = pace && !pace.hidden ? pace : visible(toggle) ? toggle : token;
      const bounds = last.getBoundingClientRect();
      // 曲线卡被收起时，记下放进来会多出多少（便于调版式）。
      let missing = 0;
      if (pace && pace.hidden && pace.dataset.ready) {
        pace.hidden = false;
        missing = Math.max(0, document.documentElement.scrollHeight - innerHeight);
        pace.hidden = true;
      }
      return {
        missing,
        viewport: innerHeight,
        pageScroll: document.documentElement.scrollHeight > innerHeight + 1,
        viewOverflow: view.scrollHeight > view.clientHeight + 1,
        paceCard: pace ? (pace.hidden ? 'hidden' : 'shown') : 'missing',
        paceToggle: toggle ? (visible(toggle) ? 'shown' : 'hidden') : 'missing',
        bottom: Math.round(bounds.bottom),
        clipped: bounds.bottom > innerHeight + 1
      };
    })()`);
    if (vertical.clipped || vertical.pageScroll || vertical.viewOverflow) {
      throw new QaStepError(current.step, current.selector, `mobile usage requires vertical scroll: ${JSON.stringify(vertical)}`);
    }
    console.log(`${name}: ${JSON.stringify(vertical)}`);
  }
  at(`capture ${name}: write`, null);
  await require('./qa-dom')(window.webContents);
  const image = await window.webContents.capturePage();
  written.push(writePng(file, image));
}

// 3.0.4：7 天图例在 414 宽及以上竖排在柱区右边，更窄时照旧在上面；两种排法下日期都不能挤在一起、不能被截断。
async function checkWeekLayout(name, { legendRight }) {
  at(`${name}: 7-day legend and day labels`, '.week-chart');
  const layout = await evaluate(`(() => {
    const chart = document.querySelector('.token-stage .week-chart:not(.is-line)');
    if (!chart) return { error: 'no 7-day chart' };
    const legend = chart.querySelector('.week-legend').getBoundingClientRect();
    const plot = chart.querySelector('.week-plot').getBoundingClientRect();
    const labels = [...chart.querySelectorAll('.week-day')].map((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const rect = range.getBoundingClientRect();
      return { text: label.textContent.trim(), left: rect.left, right: rect.right, clipped: label.scrollWidth > label.clientWidth + 0.5 };
    });
    const crowded = labels.slice(1).filter((label, index) => label.left - labels[index].right < 2).map((label, index) => labels[index].text + '|' + label.text);
    // 3.0.5：这一格只按 30 天格子的高度排；图例放不下只能收紧或滚动，不能被截掉
    const stage = document.querySelector('.token-stage');
    const heat = stage.querySelector(':scope > .heatmap');
    const legendNode = chart.querySelector('.week-legend');
    return {
      stageOff: Math.round((stage.getBoundingClientRect().height - heat.getBoundingClientRect().height) * 10) / 10,
      legendCut: legendNode.scrollHeight > legendNode.clientHeight + 1 && !legendNode.classList.contains('is-scroll'),
      right: legend.left >= plot.right - 0.5 && legend.top < plot.bottom,
      top: legend.bottom <= plot.top + 0.5,
      crowded,
      clipped: labels.filter((label) => label.clipped).map((label) => label.text)
    };
  })()`);
  console.log(`${name}: ${JSON.stringify(layout)}`);
  if (layout.error) throw new QaStepError(current.step, '.week-chart', layout.error);
  if (legendRight ? !layout.right : !layout.top) {
    throw new QaStepError(current.step, '.week-legend', `legend should be ${legendRight ? 'right of' : 'above'} the bars: ${JSON.stringify(layout)}`);
  }
  if (Math.abs(layout.stageOff) > 0.5 || layout.legendCut) {
    throw new QaStepError(current.step, '.token-stage', `token stage not the 30-day grid height, or legend cut off: ${JSON.stringify(layout)}`);
  }
  if (layout.crowded.length || layout.clipped.length) {
    throw new QaStepError(current.step, '.week-day', `day labels crowded or clipped: ${JSON.stringify(layout)}`);
  }
}

async function selectPlatform(id, step = `${id}: select platform`) {
  const selector = `#providerSwitch [data-provider="${id}"]`;
  await click(step, selector);
  await waitFor(step, selector, `document.body.dataset.provider === ${JSON.stringify(id)}`, `platform ${id} to become active`);
  await delay(300);
}

async function selectView(step, view) {
  const selector = `.view-switch [data-view="${view}"]`;
  await click(step, selector);
  await waitView(step, view);
}

async function waitView(step, view) {
  const section = VIEW_SECTIONS[view];
  await waitFor(step, section, `document.body.dataset.view === ${JSON.stringify(view)}
    && document.querySelector(${JSON.stringify(section)}).classList.contains('active')
    && (${VISIBLE_FN})(document.querySelector(${JSON.stringify(section)}))`, `the ${view} view to show`);
  await delay(300);
}

async function visibleSet(step, selector, attribute) {
  at(step, selector);
  return evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
    .filter(${VISIBLE_FN})
    .map((node) => node.dataset[${JSON.stringify(attribute)}])`);
}

function compareSet(step, selector, label, expected, actual) {
  const missing = expected.filter((item) => !actual.includes(item));
  const unexpected = actual.filter((item) => !expected.includes(item));
  if (!missing.length && !unexpected.length) return;
  const parts = [];
  if (missing.length) parts.push(`expected ${label} not visible: ${missing.join(', ')}`);
  if (unexpected.length) parts.push(`${label} should not be visible: ${unexpected.join(', ')}`);
  throw new QaStepError(step, selector, `${parts.join('; ')} (visible: ${actual.join(', ') || 'none'})`);
}

// 平台 × 视图：每个平台只点它该有的视图按钮，并确认不该有的按钮（Claude、Google 的雷达）看不见。
async function checkPlatform(id) {
  const tabs = PLATFORM_TABS[id];
  await selectPlatform(id);
  const tabStep = `${id}: view tabs`;
  compareSet(tabStep, '.view-switch [data-view]', 'view tab', tabs, await visibleSet(tabStep, '.view-switch [data-view]', 'view'));
  for (const view of tabs.length ? tabs : ['usage']) {
    const step = `${id} › ${view}`;
    if (tabs.length) await selectView(step, view);
    else await waitView(step, view);
    await waitFor(step, VIEW_CONTENT[view], `(${VISIBLE_FN})(document.querySelector(${JSON.stringify(VIEW_CONTENT[view])}))`, `the ${view} view to render content`);
    await capture(`${id}-${view}`, { singleScreen: view === 'usage' && MAIN_PLATFORMS.includes(id) });
    if (view === 'radar') await checkRadar(id);
  }
  if (tabs.includes('usage')) await selectView(`${id}: back to usage`, 'usage');
}

async function checkRadar(id) {
  const step = `${id} › radar: sub tabs`;
  compareSet(step, '#radarSubtabs [data-radar-view]', 'radar sub tab', RADAR_SUBTABS,
    await visibleSet(step, '#radarSubtabs [data-radar-view]', 'radarView'));
  await waitFor(`${id} › radar › intelligence`, '#radarView .radar-subview[data-radar-view="intelligence"]',
    `document.querySelector('#radarView .radar-subview[data-radar-view="intelligence"]').classList.contains('active')`, 'the intelligence sub view');
  // 展开第一张模型卡截一张，核对详情里的指标；截完收起，免得影响后面的截图。
  at(`${id} › radar: open first model`, '#iqList details.model-detail');
  const openedModel = await evaluate(`(() => {
    const detail = document.querySelector('#iqList details.model-detail');
    if (!detail) return false;
    detail.querySelector('summary').click();
    detail.scrollIntoView({ block: 'start' });
    return true;
  })()`);
  if (openedModel) {
    await delay(300);
    await capture(`${id}-radar-model-open`);
    await evaluate(`(() => {
      const detail = document.querySelector('#iqList details.model-detail');
      if (detail?.open) detail.querySelector('summary').click();
      window.scrollTo(0, 0);
    })()`);
    await delay(200);
  }
  for (const sub of RADAR_SUBTABS.filter((name) => name !== 'intelligence')) {
    const subStep = `${id} › radar › ${sub}`;
    const selector = `#radarSubtabs [data-radar-view="${sub}"]`;
    await click(subStep, selector);
    await waitFor(subStep, selector, `document.body.dataset.radarView === ${JSON.stringify(sub)}
      && document.querySelector('#radarView .radar-subview[data-radar-view="${sub}"]').classList.contains('active')`, `the ${sub} sub view`);
    await delay(300);
    await capture(`${id}-radar-${sub}`);
  }
  await click(`${id} › radar: back to intelligence`, '#radarSubtabs [data-radar-view="intelligence"]', { wait: 200 });
}

function enabledPlatforms(state) {
  return Object.keys(PLATFORM_TABS).filter((id) => state.enabledProviders?.includes(id));
}

async function navigationCheck(state) {
  const enabled = enabledPlatforms(state);
  const step = 'platform switch';
  compareSet(step, '#providerSwitch [data-provider]', 'platform', enabled, await visibleSet(step, '#providerSwitch [data-provider]', 'provider'));
  for (const id of enabled) await checkPlatform(id);
  // 小屏（320×568）：三个主平台的用量页都要一屏放完，放不下的额度曲线收进按钮里。
  window.setSize(320, 568);
  await delay(450);
  for (const id of MAIN_PLATFORMS.filter((name) => enabled.includes(name))) {
    await selectPlatform(id, `${id}: select platform (320×568)`);
    await capture(`${id}-narrow`, { singleScreen: true });
  }
  if (enabled.includes('codex')) {
    await selectPlatform('codex');
    for (const [range, selector] of [['week', '.week-col.active'], ['month', '.heat-cell.active'], ['year', '.line-col.active']]) {
      await click(`tip-${range}: range`, `[data-token-range="${range}"]`, { wait: 480 });
      const opened = await evaluate(`(() => {
        const target = document.querySelector('${selector}'.replace('.active', ':not(.active):not(.is-uncovered)'))
          || document.querySelector('${selector}');
        const dot = target.querySelector('.line-dot');
        const box = (dot?.getClientRects().length ? dot : target).getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        if (!hit || !target.contains(hit)) return false;
        hit.click();
        // 布局测量中可能延迟送达 resize 事件，视口没变时点选应保留。
        window.dispatchEvent(new Event('resize'));
        return true;
      })()`);
      if (!opened) throw new QaStepError(current.step, selector, 'chart mark is not tappable');
      await delay(350);
      const visible = await evaluate(`(() => {
        const tip = document.getElementById('tokenTip');
        const box = tip.getBoundingClientRect();
        const cell = document.querySelector('[aria-describedby="tokenTip"]');
        if (!cell || !tip.querySelector('.cache-hit-rate') || tip.hidden) return false;
        const anchor = (cell.querySelector('.line-dot') || cell).getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight && box.width > 0
          && (anchor.top >= box.bottom || anchor.bottom <= box.top);
      })()`);
      if (!visible) throw new QaStepError(current.step, selector, 'missing, clipped or overlapping tooltip');
      await capture(`tip-${range}`);
      await click(`tip-${range}: close`, selector);
      if (!await evaluate('document.getElementById("tokenTip").hidden')) {
        throw new QaStepError(current.step, selector, 'second tap did not dismiss tooltip');
      }
      await require('./qa-chart-touch').checkChartDrag(window, range, selector);
    }
    await click('restore month range', '[data-token-range="month"]', { wait: 300 });
  }
  console.log(`navigation: ${enabled.map((id) => `${id}[${(PLATFORM_TABS[id].length ? PLATFORM_TABS[id] : ['usage']).join('/')}]`).join(' ')}`);
}

// 3.0.0 之前就有的整套截图：Token 活动的各个范围、明细、三种尺寸。
async function fullFlow() {
  window.setSize(390, 844);
  await delay(450);
  await selectPlatform('codex', 'codex: select platform (390×844)');
  // 1.1.0：Token 活动切到 7 天直方图，也要一屏放完；点一根柱子看详情跟着换，再切回 30 天。
  // 1.1.1 起切换带入场动效（柱子依次长出来，最长约 0.65 秒），等它播完再截
  await click('usage-week: 7-day range', '[data-token-range="week"]', { wait: 900 });
  await capture('usage-week', { singleScreen: true });
  at('usage-week-detail: open a day', '.week-col');
  await evaluate(`(() => {
    const cols = document.querySelectorAll('.week-col');
    cols[cols.length - 3]?.click();
    document.body.click();
    const more = document.querySelector('.token-more');
    if (more) more.open = true;
  })()`);
  await delay(300);
  await capture('usage-week-detail');
  // 详情的展开状态是在 toggle 事件里记下的（异步），先收起、等它记完再切回 30 天，否则切换后会按「展开」恢复。
  await evaluate(`(() => {
    const more = document.querySelector('.token-more');
    if (more) more.open = false;
  })()`);
  await delay(150);
  await click('usage: back to 30-day range', '[data-token-range="month"]');
  await evaluate('window.scrollTo(0, 0)');
  await delay(600);
  await selectPlatform('claude', 'claude: select platform (390×844)');
  // 曲线卡的读数：在曲线 60% 处按下，第一行换成那个时刻的已用百分比。
  at('claude-usage-readout: press the curve', '#paceCard .mini-plot');
  const readout = await evaluate(`(() => {
    const plot = document.querySelector('#paceCard:not([hidden]) .mini-plot');
    if (!plot) return null;
    const rect = plot.getBoundingClientRect();
    plot.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: rect.left + rect.width * 0.6, clientY: rect.top + rect.height / 2 }));
    return document.querySelector('#paceCard .pace-line').textContent;
  })()`);
  if (readout !== null) {
    console.log(`readout: ${readout}`);
    await capture('claude-usage-readout');
  }
  // 并进「一周」卡的 Fable：手机上没有悬停提示，它的重置时间在这张卡的明细里。
  // 1.1.1：两张卡的明细由标题行上的一个按钮一起展开，按用户操作点这个按钮。
  at('claude-week-detail: open quota details', '#quotaDetailsToggle');
  const scopedReset = await evaluate(`(() => {
    const toggle = document.getElementById('quotaDetailsToggle');
    if (!toggle || toggle.hidden) return null;
    toggle.click();
    const cards = [...document.querySelectorAll('details.quota-activity')];
    return JSON.stringify({
      expanded: toggle.getAttribute('aria-expanded'),
      open: cards.map((node) => node.open),
      rows: cards.map((node) => [...node.querySelectorAll('.quota-activity-row span')].map((span) => span.textContent).join(' | '))
    });
  })()`);
  console.log(`claude-week-detail: ${scopedReset}`);
  await delay(250);
  await capture('claude-week-detail');
  await click('claude-week-detail: close quota details', '#quotaDetailsToggle', { wait: 150 });
  // Claude 的「一周」卡带着 Fable，两个平台都测，确认并进去以后卡片没有变高。
  window.setSize(375, 667);
  await delay(450);
  await capture('claude-usage-compact', { singleScreen: true });
  window.setSize(320, 568);
  await delay(450);
  await capture('claude-usage-narrow', { singleScreen: true });
  // 7 天直方图比 30 天格子高，Claude 又带着 Fable，是最容易超出一屏的组合。
  await click('claude-usage-week-narrow: 7-day range', '[data-token-range="week"]', { wait: 300 });
  await checkWeekLayout('claude-usage-week-narrow', { legendRight: false });
  await capture('claude-usage-week-narrow', { singleScreen: true });
  window.setSize(375, 667);
  await delay(450);
  await checkWeekLayout('claude-usage-week-compact', { legendRight: false });
  await capture('claude-usage-week-compact', { singleScreen: true });
  // 430×932（大屏 iPhone）：图例在右边，柱区也比 390 宽时高 20px。
  window.setSize(430, 932);
  await delay(450);
  await checkWeekLayout('claude-usage-week-wide', { legendRight: true });
  await capture('claude-usage-week-wide', { singleScreen: true });
  await click('claude: back to 30-day range', '[data-token-range="month"]', { wait: 300 });
  await selectPlatform('codex', 'codex: select platform (375×667)');
  window.setSize(375, 667);
  await delay(450);
  await capture('usage-compact', { singleScreen: true });
  window.setSize(320, 568);
  await delay(450);
  await capture('usage-narrow', { singleScreen: true });
  await click('usage-week-narrow: 7-day range', '[data-token-range="week"]', { wait: 300 });
  await checkWeekLayout('usage-week-narrow', { legendRight: false });
  await capture('usage-week-narrow', { singleScreen: true });
  window.setSize(375, 667);
  await delay(450);
  await checkWeekLayout('usage-week-compact', { legendRight: false });
  await capture('usage-week-compact', { singleScreen: true });
  window.setSize(430, 932);
  await delay(450);
  await checkWeekLayout('usage-week-wide', { legendRight: true });
  await capture('usage-week-wide', { singleScreen: true });
  await click('usage: back to 30-day range', '[data-token-range="month"]', { wait: 300 });
  // 2.0.0：1 年折线和上周的周报两个视图，两个平台、三种尺寸都要一屏放完。
  for (const [providerKey, prefix] of [['codex', 'usage'], ['claude', 'claude-usage']]) {
    await click(`${providerKey}: select platform`, `#providerSwitch [data-provider="${providerKey}"]`);
    for (const [width, height, suffix] of [[390, 844, ''], [375, 667, '-compact'], [320, 568, '-narrow']]) {
      window.setSize(width, height);
      await delay(450);
      for (const range of ['year', 'recap']) {
        await click(`${prefix}-${range}${suffix}: ${range} range`, `[data-token-range="${range}"]`, { wait: 900 });
        await capture(`${prefix}-${range}${suffix}`, { singleScreen: true });
      }
    }
  }
  // 1 年视图点倒数第三个月、展开详情：看那个月的模型构成；周报展开详情看项目拆分；再展开额度明细，看额度去向。
  window.setSize(390, 844);
  await selectPlatform('codex', 'codex: select platform (detail views)');
  await click('usage-year-detail: year range', '[data-token-range="year"]', { wait: 900 });
  at('usage-year-detail: open a month', '.week-col');
  const bucketDetail = await evaluate(`(() => {
    const cols = document.querySelectorAll('.week-col');
    cols[cols.length - 3]?.click();
    document.body.click();
    const more = document.querySelector('.token-more');
    if (more) more.open = true;
    return {
      cols: cols.length,
      selected: document.querySelector('.week-col.active')?.dataset.bucket || null,
      summary: document.querySelector('#tokenCard .token-summary')?.textContent.replace(/\\s+/g, ' ').trim() || null
    };
  })()`);
  console.log(`usage-year-detail: ${JSON.stringify(bucketDetail)}`);
  await delay(300);
  await capture('usage-year-detail');
  await click('usage-recap-detail: recap range', '[data-token-range="recap"]', { wait: 900 });
  at('usage-recap-detail: open details', '.token-more');
  const recapDetail = await evaluate(`(() => {
    const more = document.querySelector('.token-more');
    if (more) more.open = true;
    return {
      rows: document.querySelectorAll('.recap-rows > div').length,
      summary: document.querySelector('#selectedDayLabel')?.textContent || null,
      projects: document.querySelectorAll('.project-breakdown li').length
    };
  })()`);
  console.log(`usage-recap-detail: ${JSON.stringify(recapDetail)}`);
  await delay(300);
  await capture('usage-recap-detail');
  // 30 天视图展开某一天的详情：按小时分布和 5 小时窗口（GPT 不限，写「不限」）
  await click('usage-hours-detail: 30-day range', '[data-token-range="month"]', { wait: 600 });
  at('usage-hours-detail: open details', '.token-more');
  const hoursDetail = await evaluate(`(() => {
    const more = document.querySelector('.token-more');
    if (more) more.open = true;
    return {
      bars: document.querySelectorAll('.hours-bar').length,
      windows: document.querySelector('.hours-windows')?.textContent || null
    };
  })()`);
  console.log(`usage-hours-detail: ${JSON.stringify(hoursDetail)}`);
  await delay(300);
  await capture('usage-hours-detail');
  // Claude 选今天：有 5 小时窗口，看细轨和那一行字；看完切回 GPT
  await selectPlatform('claude', 'claude: select platform (hours detail)');
  at('claude-usage-hours-detail: open today', '.heat-cell');
  const claudeHours = await evaluate(`(() => {
    const cells = document.querySelectorAll('.heat-cell');
    cells[cells.length - 1]?.click();
    document.body.click();
    const more = document.querySelector('.token-more');
    if (more) more.open = true;
    const strip = document.querySelector('.hours-strip');
    strip?.scrollIntoView({ block: 'end' });
    return {
      bars: document.querySelectorAll('.hours-bar').length,
      marks: document.querySelectorAll('.hours-window').length,
      head: document.querySelector('.hours-head')?.textContent || null,
      windows: document.querySelector('.hours-windows')?.textContent || null,
      height: strip ? Math.round(strip.getBoundingClientRect().height) : null
    };
  })()`);
  console.log(`claude-usage-hours-detail: ${JSON.stringify(claudeHours)}`);
  await delay(300);
  await capture('claude-usage-hours-detail');
  await evaluate(`(() => {
    const more = document.querySelector('.token-more');
    if (more) more.open = false;
    window.scrollTo(0, 0);
  })()`);
  await selectPlatform('codex', 'codex: select platform (quota details)');
  await evaluate(`(() => {
    const more = document.querySelector('.token-more');
    if (more) more.open = false;
  })()`);
  await delay(150);
  await evaluate('window.scrollTo(0, 0)');
  await click('usage-quota-open: open quota details', '#quotaDetailsToggle');
  const attribution = await evaluate(`(() => {
    const block = document.querySelector('.quota-attribution');
    return block ? {
      open: block.open,
      rows: [...block.querySelectorAll('.attribution-row')].map((row) => row.textContent.replace(/\\s+/g, ' ').trim())
    } : null;
  })()`);
  console.log(`usage-quota-open: ${JSON.stringify(attribution)}`);
  await delay(300);
  await capture('usage-quota-open');
  await click('usage-quota-open: close quota details', '#quotaDetailsToggle');
  await click('usage: back to 30-day range', '[data-token-range="month"]');
  await evaluate('window.scrollTo(0, 0)');
  await delay(600);
  window.setSize(320, 568);
  await delay(450);
  await selectView('radar-narrow: radar view', 'radar');
  await capture('radar-narrow');
}

async function main() {
  // CMM_QA_APPEARANCE=dark|light：按指定外观截图（手机页跟随系统，这里用它模拟手机的深色）。
  nativeTheme.themeSource = process.env.CMM_QA_APPEARANCE === 'dark' ? 'dark' : 'light';
  at('read state', statePath);
  const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
  // --quick 是 CI 的导航检查，三个主平台都要查到（Claude、Google 没有雷达也要实际确认）。
  const missingMain = MAIN_PLATFORMS.filter((id) => !enabledPlatforms(state).includes(id));
  if (quick && missingMain.length) {
    throw new QaStepError('read state', statePath, `--quick needs all main platforms in the state (missing: ${missingMain.join(', ')}); generate one with node scripts/make-demo-state.js`);
  }
  if (state.radar?.data?.modelIq?.items?.[0]) {
    state.radar.data.modelIq.items[0].modelLabel = 'GPT-5.6-Sol-Codex Extended';
  }
  // Claude 的专项周限额（Fable）：1.1.0 起并进「一周」卡，截图要能看到它，单屏检查也要带上它。
  const claudeUsage = state.claudeUsage?.data;
  if (claudeUsage && !claudeUsage.extraWindows?.length) {
    claudeUsage.planType = claudeUsage.planType || 'Max 5x';
    claudeUsage.extraWindows = [{
      name: 'Fable',
      remainingPercent: 87,
      usedPercent: 13,
      resetAt: Date.now() + 6 * 86_400_000 + 23 * 3_600_000 + 40 * 60_000
    }];
  }
  at('start mobile server');
  server = createMobileServer({
    assetsDir: path.join(__dirname, '..', 'src', 'mobile'),
    getAccessToken: () => token,
    getState: () => state,
    onRefresh: () => {},
    host: '127.0.0.1',
    port: 0
  });
  const address = await server.start();
  window = new BrowserWindow({
    width: 390,
    height: 844,
    frame: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') consoleErrors.push({ ...current, text: `${event.message} (${event.sourceId || '?'}:${event.lineNumber ?? '?'})` });
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    consoleErrors.push({ ...current, text: `renderer process gone: ${details.reason}` });
  });

  at('load mobile page');
  await window.loadURL(`http://127.0.0.1:${address.port}/mobile/?token=${token}`);
  at('wait for mobile page ready', 'body.ready');
  const ready = await evaluate(`new Promise((resolve) => {
    const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
    if (document.body.classList.contains('ready')) return done();
    const timer = setTimeout(() => resolve(false), 15000);
    new MutationObserver((records, observer) => {
      if (!document.body.classList.contains('ready')) return;
      observer.disconnect();
      clearTimeout(timer);
      done();
    }).observe(document.body, { attributes: true });
  })`);
  if (!ready) {
    const label = await evaluate(`document.getElementById('connectionLabel')?.textContent || ''`).catch(() => '');
    throw new QaStepError(current.step, current.selector, `mobile page never became ready (connection label: ${label || 'n/a'})`);
  }
  await delay(760);
  if (process.env.CMM_QA_INJECT) {
    at('CMM_QA_INJECT');
    console.log(`injecting: ${process.env.CMM_QA_INJECT}`);
    await evaluate(`(() => { ${process.env.CMM_QA_INJECT}; })()`);
    await delay(100);
  }

  await navigationCheck(state);
  if (!quick) await fullFlow();
  await delay(100);
  assertNoConsoleErrors();
  console.log(`mobile QA passed${quick ? ' (quick)' : ''}: ${written.length} screenshots in ${outputDir}`);
}

async function shutdown() {
  if (window && !window.isDestroyed()) window.destroy();
  if (server) await server.stop().catch(() => {});
}

app.whenReady().then(main).then(async () => {
  await shutdown();
  app.quit();
}).catch(async (error) => {
  const step = error instanceof QaStepError ? error.step : current.step;
  const selector = error instanceof QaStepError ? error.selector : current.selector;
  console.error(`mobile QA FAILED at step: ${step}`);
  console.error(`  selector: ${selector || '-'}`);
  console.error(`  error: ${error instanceof QaStepError ? error.message : (error && error.stack) || error}`);
  console.error(`  renderer console errors: ${consoleErrors.length ? '' : 'none'}`);
  for (const entry of consoleErrors) console.error(`    [${entry.step}] ${entry.text}`);
  if (window && !window.isDestroyed()) {
    try {
      const failure = writePng(outputs.get('mobile-failure-qa.png'), await window.webContents.capturePage());
      console.error(`  failure screenshot: ${failure}`);
    } catch (captureError) {
      console.error(`  failure screenshot not written: ${captureError.message}`);
    }
  }
  console.error(`  screenshots so far: ${written.length} in ${outputDir}`);
  await shutdown();
  app.exit(1);
});
