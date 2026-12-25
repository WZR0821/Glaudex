'use strict';

const { app, BrowserWindow, nativeTheme } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const { createMobileServer } = require('../src/mobile-server');
const { exitUsage, freshOutputDir, parseArgs, planOutputs, QaUsageError, writePng } = require('./qa-output');

// 手机页交互 QA（新界面）：
//   npm run qa:mobile -- [--quick] [state.json] [输出目录]
// 覆盖 5 种手机尺寸（390×844 / 390×746 / 375×667 / 320×568 / 430×932）、浅深色、五标签、图例永在右侧、明细浮层与离线提示条。
const USAGE = 'usage: npm run qa:mobile -- [--quick] [state.json] [output-dir] [--output-dir <dir>]';

const { PROVIDERS, ACTIVITY_PROVIDER_IDS: MAIN_PLATFORMS } = require('../src/provider-config');
const PLATFORM_TABS = Object.fromEntries(PROVIDERS.map(({ id, capabilities }) => [id,
  ['usage', ...(capabilities.resetTab ? ['reset'] : []), ...(capabilities.radar ? ['radar'] : [])]
]));
const VIEW_SECTIONS = { usage: '#usageView', reset: '#resetView', radar: '#radarView' };
const VIEW_CONTENT = { usage: '#quotaGrid > *', reset: '#resetCards > *', radar: '#radarHero > *' };

const NAV_CAPTURES = [
  ...Object.entries(PLATFORM_TABS).flatMap(([id, tabs]) => (tabs.length ? tabs : ['usage']).map((view) => `${id}-${view}`)),
  'codex-radar-models', 'codex-radar-model-open', 'codex-radar-worth',
  'short-390x746', ...MAIN_PLATFORMS.map((id) => `${id}-narrow`)
];
const FULL_CAPTURES = [
  'usage-quota', 'usage-week', 'usage-month', 'usage-year', 'usage-recap',
  'usage-day-detail', 'usage-month-detail', 'usage-quota-detail', 'usage-recap-detail', 'claude-quota-detail',
  'claude-usage-390x844', 'claude-usage-390x746', 'claude-usage-375x667', 'claude-usage-320x568', 'claude-usage-430x932',
  'usage-375x667', 'usage-320x568', 'usage-430x932',
  'iphone14-safe-usage', 'iphone14-safe-radar',
  'iphone15-safe-usage', 'iphone15-safe-radar',
  'promax-safe-usage', 'promax-safe-radar',
  'iphone13mini-safe-usage', 'iphone13mini-safe-radar',
  'iphone14-safari-radar', 'iphonese-radar',
  'android-360x800-usage', 'android-360x800-radar',
  'android-412x915-radar', 'radar-390x746',
  'low-quota-claude-4pct', 'low-quota-claude-0pct', 'low-quota-gpt-4pct', 'low-quota-gpt-0pct', 'low-quota-google-both5pct',
  'mini-offline-30d', 'ja-375-claude-low4', 'radar-390-medium-en', 'month-ring-430',
  'radar-narrow', 'offline-banner'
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
const consoleErrors = [];
let reportedErrors = 0;
const written = [];

function at(step, selector = null) {
  current = { step, selector };
}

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

async function capture(name, { singleScreen = false, checkDyTop = null, checkRadarBottom = false, checkChartHeight = null, checkNoCompact = false } = {}) {
  assertNoConsoleErrors();
  at(`capture ${name}`);
  const file = outputs.get(`mobile-${name}-qa.png`);
  if (!file) throw new QaStepError(current.step, null, `capture name not declared: ${name}`);

  const overflow = await evaluate(`({
    page: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    nodes: [...document.querySelectorAll('.ui *')].filter((node) => {
      if (node.closest('#providerSwitch.many') || node.closest('.sr-only') || node.closest('[hidden]')) return false;
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      return rect.right > document.documentElement.clientWidth + 2 || rect.left < -2;
    }).map((node) => (node.className && typeof node.className === 'string' ? node.className : node.tagName)).slice(0, 10)
  })`);
  if (overflow.page || overflow.nodes.length) {
    throw new QaStepError(current.step, '.ui *', `mobile overflow: ${JSON.stringify(overflow)}`);
  }

  // 等待一次性进场动效（最长 320ms）播完进入真正静止态后，校验静止动画数为 0
  await waitFor(`capture ${name}: animations settle`, 'document.getAnimations()',
    `document.getAnimations().filter((a) => a.playState === 'running' && !a.effect?.target?.closest?.('#refreshButton.spinning')).length === 0`,
    'animations to settle', 600).catch(() => {});
  const runningAnims = await evaluate(`document.getAnimations().filter((a) => a.playState === 'running' && !a.effect?.target?.closest?.('#refreshButton.spinning')).length`);
  if (runningAnims > 0) {
    throw new QaStepError(current.step, 'document.getAnimations()', `expected 0 running animations at rest, got ${runningAnims}`);
  }

  if (singleScreen || checkRadarBottom) {
    const dySelector = checkRadarBottom ? '#radarBody .dy' : '#usageView .dy';
    const vertical = await evaluate(`(() => {
      const dy = document.querySelector(${JSON.stringify(dySelector)});
      const nav = document.querySelector('.nav');
      const ch = document.querySelector('#tokenCard .ch');
      return {
        viewportW: innerWidth,
        viewportH: innerHeight,
        pageScroll: document.documentElement.scrollHeight > innerHeight + 1,
        dyTop: dy ? Math.round(dy.getBoundingClientRect().top) : null,
        dyBottom: dy ? Math.round(dy.getBoundingClientRect().bottom) : null,
        navTop: nav ? Math.round(nav.getBoundingClientRect().top) : null,
        chartH: ch ? Math.round(ch.getBoundingClientRect().height) : null,
        hasCompact: ch ? ch.classList.contains('compact') : false
      };
    })()`);
    if (vertical.pageScroll) {
      throw new QaStepError(current.step, dySelector, `mobile page requires vertical scroll: ${JSON.stringify(vertical)}`);
    }
    if (vertical.dyBottom != null && vertical.navTop != null) {
      if (vertical.dyBottom > vertical.navTop + 1) {
        throw new QaStepError(current.step, dySelector, `bottom row occluded by nav (dyBottom=${vertical.dyBottom} > navTop=${vertical.navTop}): ${JSON.stringify(vertical)}`);
      }
      if (vertical.navTop - vertical.dyBottom > 2) {
        throw new QaStepError(current.step, dySelector, `bottom row floating above nav (dyBottom=${vertical.dyBottom} < navTop=${vertical.navTop}): ${JSON.stringify(vertical)}`);
      }
    }
    if (checkDyTop != null && vertical.dyTop != null && Math.abs(vertical.dyTop - checkDyTop) > 2) {
      throw new QaStepError(current.step, dySelector, `dyTop expected ${checkDyTop}, got ${vertical.dyTop} (${JSON.stringify(vertical)})`);
    }
    if (checkChartHeight != null && vertical.chartH != null && Math.abs(vertical.chartH - checkChartHeight) > 1) {
      throw new QaStepError(current.step, '#tokenCard .ch', `chart height expected ${checkChartHeight}, got ${vertical.chartH} (${JSON.stringify(vertical)})`);
    }
    if (checkNoCompact && vertical.hasCompact) {
      throw new QaStepError(current.step, '#tokenCard .ch', `unexpected .compact class on roomy viewport (${JSON.stringify(vertical)})`);
    }
    console.log(`${name}: ${JSON.stringify(vertical)}`);
  }

  if (checkRadarBottom) {
    const radarHero = await evaluate(`(() => {
      const sheet = document.querySelector('.sheet')?.getBoundingClientRect();
      const nameB = document.querySelector('#radarHero .rn b')?.getBoundingClientRect();
      const chip = document.querySelector('#radarHero .rn .chip')?.getBoundingClientRect();
      const num = document.querySelector('#radarHero .rd .n')?.getBoundingClientRect();
      const ktTexts = [...document.querySelectorAll('#radarHero .kt text')].map((t) => {
        const r = t.getBoundingClientRect();
        return { text: t.textContent.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      });
      return {
        chipWrapped: Boolean(nameB && chip && Math.abs(chip.top - nameB.top) >= 8),
        numRight: num ? Math.round(num.right) : null,
        minKtLeft: ktTexts.length ? Math.round(Math.min(...ktTexts.map((t) => t.left))) : null,
        maxKtBottom: ktTexts.length ? Math.round(Math.max(...ktTexts.map((t) => t.bottom))) : null,
        sheetTop: sheet ? Math.round(sheet.top) : null
      };
    })()`);
    if (radarHero.chipWrapped) {
      throw new QaStepError(current.step, '#radarHero .rn .chip', `radar effort chip wrapped onto second line: ${JSON.stringify(radarHero)}`);
    }
    if (radarHero.numRight != null && radarHero.minKtLeft != null && radarHero.numRight > radarHero.minKtLeft + 1) {
      throw new QaStepError(current.step, '#radarHero .kt', `score /150 overlaps kite label: ${JSON.stringify(radarHero)}`);
    }
    if (radarHero.maxKtBottom != null && radarHero.sheetTop != null && radarHero.maxKtBottom > radarHero.sheetTop + 1) {
      throw new QaStepError(current.step, '#radarHero .kt', `kite bottom label covered by white sheet: ${JSON.stringify(radarHero)}`);
    }
  }

  at(`capture ${name}: write`, null);
  await require('./qa-dom')(window.webContents);
  const image = await window.webContents.capturePage();
  written.push(writePng(file, image));
}

async function setSafeArea(top, bottom) {
  await evaluate(`(() => {
    const s = document.documentElement.style;
    if (${top} === null) { s.removeProperty('--sat'); s.removeProperty('--sab'); }
    else { s.setProperty('--sat', '${top}px'); s.setProperty('--sab', '${bottom}px'); }
    window.dispatchEvent(new Event('resize'));
  })()`);
  await delay(220);
}

// 规划 8.4 节：手机版 7 天图例永远竖排在柱子右边（不再按宽度上下换位）
async function checkWeekLayout(name) {
  at(`${name}: 7-day legend right of bars`, '.wk');
  const layout = await evaluate(`(() => {
    const wk = document.querySelector('#tokenCard .wk');
    if (!wk) return { error: 'no 7-day chart (.wk)' };
    const plot = wk.querySelector('svg').getBoundingClientRect();
    const leg = wk.querySelector('.lg').getBoundingClientRect();
    return {
      right: leg.left >= plot.right - 0.5 && leg.top < plot.bottom,
      plotRight: Math.round(plot.right),
      legLeft: Math.round(leg.left),
      legRight: Math.round(leg.right),
      viewportW: innerWidth
    };
  })()`);
  console.log(`${name}: ${JSON.stringify(layout)}`);
  if (layout.error) throw new QaStepError(current.step, '.wk', layout.error);
  if (!layout.right || layout.legRight > layout.viewportW + 1) {
    throw new QaStepError(current.step, '.wk .lg', `7-day legend must stay right of bars without overflow: ${JSON.stringify(layout)}`);
  }
}

async function selectPlatform(id, step = `${id}: select platform`) {
  const selector = `#providerSwitch [data-provider="${id}"]`;
  await click(step, selector);
  await waitFor(step, selector, `document.body.dataset.provider === ${JSON.stringify(id)}`, `platform ${id} to become active`);
  await delay(180);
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
  await delay(180);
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
  throw new QaStepError(step, selector, `mismatch ${label}: missing=[${missing}] unexpected=[${unexpected}]`);
}

function enabledPlatforms(state) {
  return Object.keys(PLATFORM_TABS).filter((id) => state.enabledProviders?.includes(id));
}

async function checkPlatform(id) {
  const tabs = PLATFORM_TABS[id];
  await selectPlatform(id);
  compareSet(`${id}: view tabs`, '.view-switch [data-view]', 'view tab', tabs, await visibleSet(`${id}: view tabs`, '.view-switch [data-view]', 'view'));
  for (const view of tabs.length ? tabs : ['usage']) {
    const step = `${id} › ${view}`;
    if (tabs.length) await selectView(step, view);
    else await waitView(step, view);
    await waitFor(step, VIEW_CONTENT[view], `(${VISIBLE_FN})(document.querySelector(${JSON.stringify(VIEW_CONTENT[view])}))`, `the ${view} view content`);
    await capture(`${id}-${view}`, {
      singleScreen: view === 'usage' && MAIN_PLATFORMS.includes(id),
      checkDyTop: (view === 'usage' && MAIN_PLATFORMS.includes(id)) || view === 'radar' ? 713 : null,
      checkRadarBottom: view === 'radar'
    });
    if (view === 'radar') await checkRadar(id);
  }
  if (tabs.includes('usage')) await selectView(`${id}: back to usage`, 'usage');
}

async function checkRadar(id) {
  for (const [go, cap] of [['models', `${id}-radar-models`], ['model', `${id}-radar-model-open`], ['worth', `${id}-radar-worth`]]) {
    const hasBtn = await evaluate(`Boolean(document.querySelector('[data-go="${go}"]'))`);
    if (!hasBtn) continue;
    await click(`${id} › radar › ${go}`, `[data-go="${go}"]`, { wait: 180 });
    await waitFor(`${id} › radar › ${go}`, '#sheetOverlay', `!document.getElementById('sheetOverlay').hidden`, `${go} overlay`);
    await capture(cap);
    await click(`${id} › radar › close ${go}`, '#sheetOverlay [data-close]', { wait: 100 });
  }
}

async function setViewport(w, h) {
  window.setSize(w, h);
  await delay(260);
}

async function navigationCheck(state) {
  const enabled = enabledPlatforms(state);
  compareSet('platform switch', '#providerSwitch [data-provider]', 'platform', enabled, await visibleSet('platform switch', '#providerSwitch [data-provider]', 'provider'));
  for (const id of enabled) await checkPlatform(id);

  // 矮屏 390×746 校验 .dy 顶边 643px
  await setViewport(390, 746);
  await selectPlatform('codex', 'codex (390×746)');
  await click('short-390x746: week', '[data-token-range="week"]', { wait: 180 });
  await capture('short-390x746', { singleScreen: true, checkDyTop: 643 });

  // 极窄矮屏 320×568：三个主平台均不可横向溢出、一屏放完
  await setViewport(320, 568);
  for (const id of MAIN_PLATFORMS.filter((name) => enabled.includes(name))) {
    await selectPlatform(id, `${id} (320×568)`);
    await capture(`${id}-narrow`, { singleScreen: true });
  }
  console.log(`navigation: ${enabled.map((id) => `${id}[${PLATFORM_TABS[id].join('/')}]`).join(' ')}`);
}

async function fullFlow(baseState) {
  await setViewport(390, 844);
  await selectPlatform('codex', 'codex (390×844)');

  // 5 标签全部切换校验 dyTop === 713 + 补回图元点击切换检查（7 天柱子 / 30 天格子 / 1 年月份）
  for (const r of ['quota', 'week', 'month', 'year', 'recap']) {
    await click(`usage-${r}`, `[data-token-range="${r}"]`, { wait: 200 });
    if (r === 'week') {
      await checkWeekLayout('usage-week-390');
      const tapWeek = await evaluate(`(() => {
        const bars = [...document.querySelectorAll('#tokenCard [data-chart="week"] [data-d]')];
        if (bars.length < 3) return { skipped: true };
        const before = document.querySelector('#tokenCard .dy b')?.textContent || '';
        bars[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const after = document.querySelector('#tokenCard .dy b')?.textContent || '';
        const freshBars = [...document.querySelectorAll('#tokenCard [data-chart="week"] [data-d]')];
        freshBars[freshBars.length - 1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const restored = document.querySelector('#tokenCard .dy b')?.textContent || '';
        return { before, after, restored, changed: before !== after, restoredOk: restored === before };
      })()`);
      if (!tapWeek.skipped && (!tapWeek.changed || !tapWeek.restoredOk)) {
        throw new QaStepError('usage-week: tap bar', '#tokenCard [data-d]', `tapping 7-day bar failed: ${JSON.stringify(tapWeek)}`);
      }
      await delay(120);
    }
    if (r === 'month') {
      const tapMonth = await evaluate(`(() => {
        const cells = [...document.querySelectorAll('#tokenCard [data-chart="month"] [data-d]')];
        if (cells.length < 5) return { skipped: true };
        const before = document.querySelector('#tokenCard .dy b')?.textContent || '';
        cells[0].click();
        const after = document.querySelector('#tokenCard .dy b')?.textContent || '';
        const freshCells = [...document.querySelectorAll('#tokenCard [data-chart="month"] [data-d]')];
        freshCells[freshCells.length - 1]?.click();
        const restored = document.querySelector('#tokenCard .dy b')?.textContent || '';
        return { before, after, restored, changed: before !== after, restoredOk: restored === before };
      })()`);
      if (!tapMonth.skipped && (!tapMonth.changed || !tapMonth.restoredOk)) {
        throw new QaStepError('usage-month: tap cell', '#tokenCard [data-d]', `tapping 30-day cell failed: ${JSON.stringify(tapMonth)}`);
      }
      await delay(120);
    }
    if (r === 'year') {
      const tapYear = await evaluate(`(() => {
        const months = [...document.querySelectorAll('#tokenCard [data-chart="year"] [data-m]')];
        if (months.length < 2) return { skipped: true };
        const before = document.querySelector('#tokenCard .dy b')?.textContent || '';
        months[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const after = document.querySelector('#tokenCard .dy b')?.textContent || '';
        const freshMonths = [...document.querySelectorAll('#tokenCard [data-chart="year"] [data-m]')];
        freshMonths[freshMonths.length - 1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const restored = document.querySelector('#tokenCard .dy b')?.textContent || '';
        const svgRect = document.querySelector('#tokenCard [data-chart="year"] svg')?.getBoundingClientRect();
        const overRight = [...document.querySelectorAll('#tokenCard [data-chart="year"] svg text')].filter((t) => {
          const rect = t.getBoundingClientRect();
          return svgRect && rect.right > svgRect.right + 0.5;
        }).map((t) => ({ text: t.textContent.trim(), over: +(t.getBoundingClientRect().right - svgRect.right).toFixed(1) }));
        return { before, after, restored, changed: before !== after, restoredOk: restored === before, overRight };
      })()`);
      if (!tapYear.skipped && (!tapYear.changed || !tapYear.restoredOk)) {
        throw new QaStepError('usage-year: tap month', '#tokenCard [data-m]', `tapping year bar failed: ${JSON.stringify(tapYear)}`);
      }
      if (tapYear.overRight?.length) {
        throw new QaStepError('usage-year: 12-month right edge', '#tokenCard [data-chart="year"] svg text', `year axis label overflows right edge: ${JSON.stringify(tapYear.overRight)}`);
      }
      await delay(120);
    }
    await capture(`usage-${r}`, { singleScreen: true, checkDyTop: 713, checkChartHeight: 238, checkNoCompact: true });
  }

  // 4 个用量明细浮层（单日 / 单月 / 额度 / 周报）+ 第 13 条自动刷新保留滚动位置检查
  await click('day-detail: week', '[data-token-range="week"]', { wait: 160 });
  await click('day-detail: open', '#usageView .dy', { wait: 180 });
  const scrollKeep = await evaluate(`(() => {
    const scr = document.querySelector('#sheetOverlay .scr');
    if (!scr || scr.scrollHeight <= scr.clientHeight + 20) return { skipped: true };
    scr.scrollTop = 90;
    const before = scr.scrollTop;
    window.dispatchEvent(new Event('resize'));
    return { before };
  })()`);
  await delay(200);
  if (!scrollKeep.skipped) {
    const afterScroll = await evaluate(`document.querySelector('#sheetOverlay .scr')?.scrollTop || 0`);
    if (afterScroll < scrollKeep.before - 4) {
      throw new QaStepError('day-detail: keep scroll', '#sheetOverlay .scr', `overlay scroll jumped on refresh: before=${scrollKeep.before} after=${afterScroll}`);
    }
    await evaluate(`const s = document.querySelector('#sheetOverlay .scr'); if (s) s.scrollTop = 0;`);
  }
  await capture('usage-day-detail');
  await click('day-detail: close', '#sheetOverlay [data-close]', { wait: 100 });

  await click('month-detail: year', '[data-token-range="year"]', { wait: 160 });
  await click('month-detail: open', '#usageView .dy', { wait: 180 });
  await capture('usage-month-detail');
  await click('month-detail: close', '#sheetOverlay [data-close]', { wait: 100 });

  await click('quota-detail: open', '[data-go="quota"]', { wait: 180 });
  const hasFoot = await evaluate(`document.querySelector('#sheetOverlay').innerText.includes('Glaudex')`);
  if (!hasFoot) throw new QaStepError('quota-detail', '#sheetOverlay', 'missing mobile read-only footer in quota detail');
  await capture('usage-quota-detail');
  await click('quota-detail: close', '#sheetOverlay [data-close]', { wait: 100 });

  await click('recap-detail: recap', '[data-token-range="recap"]', { wait: 160 });
  await click('recap-detail: open', '#usageView .dy', { wait: 180 });
  await capture('usage-recap-detail');
  await click('recap-detail: close', '#sheetOverlay [data-close]', { wait: 100 });

  // Claude 额度明细复验（验证第 4 条点数占比与入口拆分一致）+ 5 种尺寸全覆盖
  await selectPlatform('claude', 'claude (5 sizes)');
  await click('claude-quota-detail: open', '[data-go="quota"]', { wait: 180 });
  await capture('claude-quota-detail');
  await click('claude-quota-detail: close', '#sheetOverlay [data-close]', { wait: 100 });
  await click('claude: week', '[data-token-range="week"]', { wait: 180 });
  for (const [w, h, dyExp] of [[390, 844, 713], [390, 746, 643], [375, 667, null], [320, 568, null], [430, 932, null]]) {
    await setViewport(w, h);
    await checkWeekLayout(`claude-${w}x${h}`);
    await capture(`claude-usage-${w}x${h}`, { singleScreen: true, checkDyTop: dyExp });
  }

  // Codex 375×667 / 320×568 / 430×932
  await selectPlatform('codex', 'codex (other sizes)');
  for (const [w, h] of [[375, 667], [320, 568], [430, 932]]) {
    await setViewport(w, h);
    await checkWeekLayout(`codex-${w}x${h}`);
    await capture(`usage-${w}x${h}`, { singleScreen: true });
  }

  // 补齐 390×746 雷达底行顶边 643 校验
  await setViewport(390, 746);
  await selectPlatform('codex', 'radar-390x746: codex');
  await selectView('radar-390x746', 'radar');
  await capture('radar-390x746', { checkRadarBottom: true, checkDyTop: 643 });

  // 带四题风筝图与安全区的全机型实测（iPhone 14 / iPhone 15 / Pro Max 59/34 / iPhone 13 mini / SE / Safari 390×664 / 安卓 360×800 / 412×915）
  const baseWithKite = JSON.parse(JSON.stringify(baseState));
  if (baseWithKite.radar?.data?.modelIq?.items?.[0]) {
    baseWithKite.radar.data.modelIq.updatedAt = new Date().toISOString();
    baseWithKite.radar.data.modelIq.items[0].modelLabel = 'GPT-6.2 Astra';
    baseWithKite.radar.data.modelIq.items[0].reasoningEffort = 'max';
    baseWithKite.radar.data.modelIq.items[0].score = 149;
    baseWithKite.radar.data.modelIq.items[0].taskScores = [
      { key: 'combined', points: 60, max: 60 },
      { key: 'pompeii', points: 45, max: 45 },
      { key: 'pelican', points: 21.8, max: 22.5 },
      { key: 'candy', points: 22.5, max: 22.5 }
    ];
  }
  pushState(baseWithKite);
  await delay(180);

  await selectPlatform('codex', 'safe-area: codex');
  const safeDevices = [
    ['iphone14-safe', 390, 844, 47, 34, false],
    ['iphone15-safe', 393, 852, 59, 34, false],
    ['promax-safe', 430, 932, 59, 34, true],
    ['iphone13mini-safe', 375, 812, 50, 34, false],
    ['android-360x800', 360, 800, 0, 0, false]
  ];
  for (const [label, w, h, sat, sab, expectFullChart] of safeDevices) {
    await setViewport(w, h);
    await setSafeArea(sat, sab);
    await selectView(`${label}: usage`, 'usage');
    for (const r of ['quota', 'week', 'month', 'year', 'recap']) {
      await click(`${label}: ${r}`, `[data-token-range="${r}"]`, { wait: 180 });
      const check = await evaluate(`(() => {
        const dy = document.querySelector('#usageView .dy');
        const nav = document.querySelector('.nav');
        const ch = document.querySelector('#tokenCard .ch');
        return {
          dyBottom: dy ? Math.round(dy.getBoundingClientRect().bottom) : null,
          navTop: nav ? Math.round(nav.getBoundingClientRect().top) : null,
          chartH: ch ? Math.round(ch.getBoundingClientRect().height) : null,
          hasCompact: ch ? ch.classList.contains('compact') : false
        };
      })()`);
      if (check.dyBottom != null && check.navTop != null) {
        if (check.dyBottom > check.navTop + 1 || check.navTop - check.dyBottom > 2) {
          throw new QaStepError(`${label} (${r})`, '#usageView .dy', `bottom row not flush with nav in ${w}x${h} (${sat}/${sab}): ${JSON.stringify(check)}`);
        }
      }
      if (expectFullChart && (check.chartH !== 238 || check.hasCompact)) {
        throw new QaStepError(`${label} (${r})`, '#tokenCard .ch', `expected chartH=238 without .compact on ${w}x${h}: ${JSON.stringify(check)}`);
      }
      if (r === 'week') {
        await capture(`${label}-usage`, { singleScreen: true, checkChartHeight: expectFullChart ? 238 : null, checkNoCompact: expectFullChart });
      }
    }
    await selectView(`${label}: radar`, 'radar');
    await capture(`${label}-radar`, { checkRadarBottom: true });
  }
  await setSafeArea(null, null);

  // 小屏/Safari/大屏安卓雷达风筝图与贴底全检（iPhone 14 Safari 390×664 / SE 375×667 / 安卓 412×915）
  for (const [label, w, h, expectedDyTop] of [
    ['iphone14-safari-radar', 390, 664, null],
    ['iphonese-radar', 375, 667, 572],
    ['android-412x915-radar', 412, 915, 784]
  ]) {
    await setViewport(w, h);
    await selectView(label, 'radar');
    await capture(label, { checkRadarBottom: true, checkDyTop: expectedDyTop });
  }

  // 第 1 条：周额度 ≤10% 白底卡防溢出 16+ 组合全检（430/390 × 中/英/日 × Claude 4% / Claude 0% / GPT 4% / Google 双 5%）
  await checkLowQuotaCards(baseState);
  // 第 3 轮全量自动检查：430/393/390/375/360 × 三语 额度文字零省略/零切字、雷达型号名零省略、30 天选中圈完整、13 mini 断线 30 天统计不压底行
  await checkRound3TextAndLayout(baseState);
  pushState(baseState);
  await delay(180);

  // 窄屏雷达页
  await selectPlatform('codex', 'radar-narrow: codex');
  await setViewport(320, 568);
  await selectView('radar-narrow', 'radar');
  await capture('radar-narrow', { checkRadarBottom: true });

  // 模拟连不上 Mac（触发 window offline 事件），确认提示条与重试按钮出现且无溢出
  await setViewport(390, 844);
  await selectView('offline-banner: usage', 'usage');
  await evaluate(`window.dispatchEvent(new Event('offline'))`);
  await delay(180);
  const offlineCheck = await evaluate(`({
    banner: document.querySelector('#usageBanner .nb.bad')?.innerText || '',
    hasRetry: Boolean(document.querySelector('#usageBanner [data-retry-conn]'))
  })`);
  if (!offlineCheck.banner || !offlineCheck.hasRetry) {
    throw new QaStepError('offline-banner', '#usageBanner', `missing offline banner or retry: ${JSON.stringify(offlineCheck)}`);
  }
  await capture('offline-banner', { singleScreen: true, checkDyTop: 713 });
}

async function checkLowQuotaCards(baseState) {
  const now = Date.now();
  const makeLowState = (langCode, scenario) => {
    const s = JSON.parse(JSON.stringify(baseState));
    s.language = langCode;
    if (scenario === 'claude-4') {
      s.claudeUsage.data.primaryWindow = { remainingPercent: 82, usedPercent: 18, resetAt: now + 44 * 60_000 };
      s.claudeUsage.data.secondaryWindow = { remainingPercent: 4, usedPercent: 96, resetAt: now + 3 * 86_400_000 };
    } else if (scenario === 'claude-0') {
      s.claudeUsage.data.primaryWindow = { remainingPercent: 82, usedPercent: 18, resetAt: now + 44 * 60_000 };
      s.claudeUsage.data.secondaryWindow = { remainingPercent: 0, usedPercent: 100, resetAt: now + 3 * 86_400_000 };
    } else if (scenario === 'gpt-4') {
      s.usage.data.fiveHourUnlimited = true;
      s.usage.data.secondaryWindow = { remainingPercent: 4, usedPercent: 96, resetAt: now + 3 * 86_400_000 };
    } else if (scenario === 'google-both5') {
      s.antigravityUsage.data.primaryWindow = { group: 'GPT/Claude', label: 'GPT/Claude', remainingPercent: 5, usedPercent: 95, resetAt: now + 40 * 60_000 };
      s.antigravityUsage.data.secondaryWindow = { group: 'Antigravity', label: 'Antigravity', remainingPercent: 5, usedPercent: 95, resetAt: now + 3 * 86_400_000 };
    }
    return s;
  };
  const scenarios = [
    ['claude-4', 'claude', 'low-quota-claude-4pct'],
    ['claude-0', 'claude', 'low-quota-claude-0pct'],
    ['gpt-4', 'codex', 'low-quota-gpt-4pct'],
    ['google-both5', 'antigravity', 'low-quota-google-both5pct']
  ];
  const combos = [
    [430, 932, 'zh-CN'],
    [390, 844, 'zh-CN'],
    [390, 844, 'en-US'],
    [430, 932, 'ja-JP'],
    [390, 844, 'ja-JP']
  ];
  await selectView('low-quota: usage', 'usage');
  for (const [w, h, langCode] of combos) {
    await setViewport(w, h);
    for (const [sc, prov, capName] of scenarios) {
      pushState(makeLowState(langCode, sc));
      await delay(140);
      await selectPlatform(prov, `low-quota ${sc} ${w} ${langCode}`);
      const m = await evaluate(`(() => {
        const cards = [...document.querySelectorAll('#quotaGrid .q > div')];
        const left = cards[0]?.getBoundingClientRect();
        const right = cards[1]?.getBoundingClientRect();
        const leftTitle = cards[0]?.querySelector('.l > span:first-child')?.getBoundingClientRect();
        const detail = cards[1]?.querySelector('.l .lk')?.getBoundingClientRect();
        return {
          w: innerWidth,
          scrollOverflow: document.documentElement.scrollWidth > innerWidth + 1,
          rightEdge: right ? Math.round(right.right) : null,
          rightCrit: cards[1]?.classList.contains('crit') || false,
          detailRight: detail ? Math.round(detail.right) : null,
          detailVisible: Boolean(detail && detail.width > 12 && right && detail.right <= right.right + 1),
          leftTitleH: leftTitle ? Math.round(leftTitle.height) : null,
          cardsOverlap: Boolean(left && right && left.right > right.left + 0.5),
          ratio: left && right ? +(left.width / Math.max(1, right.width)).toFixed(2) : null
        };
      })()`);
      if (m.scrollOverflow || !m.rightCrit || m.rightEdge == null || m.rightEdge > w - 8 || !m.detailVisible || m.cardsOverlap) {
        throw new QaStepError(`low-quota ${sc} ${w} ${langCode}`, '#quotaGrid .q', `low-quota card overflow, overlap or details clipped: ${JSON.stringify(m)}`);
      }
      if (m.leftTitleH != null && m.leftTitleH > 26) {
        throw new QaStepError(`low-quota ${sc} ${w} ${langCode}`, '#quotaGrid .q .l', `left card title wrapped to 2 lines: ${JSON.stringify(m)}`);
      }
      if (w === 430 && langCode === 'zh-CN') {
        await capture(capName, { singleScreen: true });
      }
    }
  }
  console.log(`low-quota cards passed: ${combos.length * scenarios.length} combinations (390/430 × zh/en/ja × 4 scenarios)`);
}

async function checkRound3TextAndLayout(baseState) {
  const now = Date.now();
  const makeState = (langCode, mode) => {
    const s = JSON.parse(JSON.stringify(baseState));
    s.language = langCode;
    // 确保雷达带有 GPT-6.2 Astra + medium（最长档名）及四道题，检测 390/393/375/360 型号名不省略
    if (s.radar?.data?.modelIq?.items?.[0]) {
      s.radar.data.modelIq.updatedAt = new Date().toISOString();
      s.radar.data.modelIq.items[0].modelLabel = 'GPT-6.2 Astra';
      s.radar.data.modelIq.items[0].reasoningEffort = 'medium';
      s.radar.data.modelIq.items[0].score = 149;
      s.radar.data.modelIq.items[0].taskScores = [
        { key: 'combined', points: 60, max: 60 },
        { key: 'pompeii', points: 45, max: 45 },
        { key: 'pelican', points: 21.8, max: 22.5 },
        { key: 'candy', points: 22.5, max: 22.5 }
      ];
    }
    if (mode === 'low4') {
      // GPT 剩余 4%，重置在 12 小时后（pace 算出约 6 小时 30 分用完）
      s.usage.data.fiveHourUnlimited = true;
      s.usage.data.secondaryWindow = { remainingPercent: 4, usedPercent: 96, resetAt: now + 12 * 3_600_000 };
      s.claudeUsage.data.primaryWindow = { remainingPercent: 82, usedPercent: 18, resetAt: now + 44 * 60_000 };
      s.claudeUsage.data.secondaryWindow = { remainingPercent: 4, usedPercent: 96, resetAt: now + 3 * 86_400_000 };
      s.antigravityUsage.data.primaryWindow = { group: 'GPT/Claude', label: 'GPT/Claude', remainingPercent: 5, usedPercent: 95, resetAt: now + 40 * 60_000 };
      s.antigravityUsage.data.secondaryWindow = { group: 'Antigravity', label: 'Antigravity', remainingPercent: 5, usedPercent: 95, resetAt: now + 3 * 86_400_000 };
    } else if (mode === 'empty0') {
      s.usage.data.fiveHourUnlimited = true;
      s.usage.data.secondaryWindow = { remainingPercent: 0, usedPercent: 100, resetAt: now + 3 * 86_400_000 + 2 * 3_600_000 };
      s.claudeUsage.data.secondaryWindow = { remainingPercent: 0, usedPercent: 100, resetAt: now + 3 * 86_400_000 };
    } else {
      // 平常态：保证周重置在 3 天后（有明确日期和星期）
      s.usage.data.fiveHourUnlimited = true;
      s.usage.data.secondaryWindow = { remainingPercent: 63, usedPercent: 37, resetAt: now + 3 * 86_400_000 + 2 * 3_600_000 };
    }
    return s;
  };

  const MAX_RUNOUT_BY_LANG = {
    'zh-CN': '23 小时 59 分后用完',
    'en-US': 'Empty in 23h 59m',
    'ja-JP': '23時間59分で終了'
  };

  // 1) 430 / 393 / 390 / 375 / 360 × 三语 ×（平常、剩 4%、用完）：额度两格零省略/零切字 + 375/360 日文三家「詳細 ›」不出格
  const textSizes = [[430, 932], [393, 852], [390, 844], [375, 812], [360, 800]];
  const langs = ['zh-CN', 'en-US', 'ja-JP'];
  await selectView('round3-text: usage', 'usage');
  let checkedQuotaCombos = 0;

  for (const [w, h] of textSizes) {
    await setViewport(w, h);
    for (const langCode of langs) {
      for (const mode of ['normal', 'low4', 'empty0']) {
        pushState(makeState(langCode, mode));
        await delay(120);
        // GPT 全场景必查；375/360 日文额外全查三家（第 4 条「詳細 ›」）
        const providersToCheck = (langCode === 'ja-JP' && w <= 375 && mode !== 'empty0')
          ? ['codex', 'claude', 'antigravity']
          : ['codex'];
        for (const prov of providersToCheck) {
          await selectPlatform(prov, `r3-text ${w} ${langCode} ${mode} ${prov}`);
          const check = await evaluate(`(() => {
            const cards = [...document.querySelectorAll('#quotaGrid .q > div')];
            const issues = [];
            cards.forEach((card, idx) => {
              const cr = card.getBoundingClientRect();
              const title = card.querySelector('.l > span:first-child');
              if (title && title.getBoundingClientRect().height > 26) {
                issues.push({ idx, kind: 'title-wrap', text: title.textContent, h: Math.round(title.getBoundingClientRect().height) });
              }
              const lk = card.querySelector('.l .lk');
              if (lk) {
                const lr = lk.getBoundingClientRect();
                if (lr.right > cr.right + 1 || lr.right > innerWidth - 4 || lk.scrollWidth > lk.clientWidth + 1) {
                  issues.push({ idx, kind: 'detail-clip', text: lk.textContent, lrRight: Math.round(lr.right), cardRight: Math.round(cr.right) });
                }
              }
              const r = card.querySelector('.r');
              const rt = card.querySelector('.r .rt');
              const txt = card.querySelector('.n.txt');
              for (const el of [r, rt, txt].filter(Boolean)) {
                if (el.scrollWidth > el.clientWidth + 1) {
                  issues.push({ idx, kind: 'text-clip', cls: el.className, text: el.textContent, sw: el.scrollWidth, cw: el.clientWidth });
                }
              }
              if (card.classList.contains('crit') && cr.right > innerWidth - 8) {
                issues.push({ idx, kind: 'crit-right', right: Math.round(cr.right), w: innerWidth });
              }
            });
            // 当 GPT 剩 4% 时，再额外用「23 小时 59 分」这种最长预测串直接验证右格放得下
            let maxTimeClip = null;
            if (${JSON.stringify(prov === 'codex' && mode === 'low4')}) {
              const rt = cards[1]?.querySelector('.r .rt');
              if (rt) {
                const orig = rt.textContent;
                rt.textContent = ${JSON.stringify(MAX_RUNOUT_BY_LANG[langCode])};
                const sw = rt.scrollWidth;
                const cw = rt.clientWidth;
                if (sw > cw + 1) maxTimeClip = { text: rt.textContent, sw, cw };
                rt.textContent = orig;
              }
            }
            return { issues, maxTimeClip };
          })()`);
          if (check.issues.length || check.maxTimeClip) {
            throw new QaStepError(
              `r3-text ${w} ${langCode} ${mode} ${prov}`,
              '#quotaGrid .q',
              `quota text clipped or overflowed: ${JSON.stringify(check)}`
            );
          }
          checkedQuotaCombos += 1;
          if (w === 430 && langCode === 'zh-CN' && prov === 'codex' && mode === 'empty0') {
            await capture('low-quota-gpt-0pct', { singleScreen: true });
          }
          if (w === 375 && langCode === 'ja-JP' && prov === 'claude' && mode === 'low4') {
            await capture('ja-375-claude-low4', { singleScreen: true });
          }
        }
      }
    }
  }

  // 2) 430 / 393 / 390 / 375 / 360 × 三语：雷达型号名（GPT-6.2 Astra + medium）零省略 + 风筝图不重叠/不出界
  let checkedRadarCombos = 0;
  for (const [w, h] of textSizes) {
    await setViewport(w, h);
    for (const langCode of langs) {
      pushState(makeState(langCode, 'normal'));
      await delay(120);
      await selectPlatform('codex', `r3-radar ${w} ${langCode}`);
      await selectView(`r3-radar ${w} ${langCode}`, 'radar');
      const rCheck = await evaluate(`(() => {
        const nameB = document.querySelector('#radarHero .rn b');
        const chip = document.querySelector('#radarHero .rn .chip');
        const num = document.querySelector('#radarHero .rd .n')?.getBoundingClientRect();
        const sheet = document.querySelector('.sheet')?.getBoundingClientRect();
        const svg = document.querySelector('#radarHero .kt');
        const svgRect = svg?.getBoundingClientRect();
        const texts = [...document.querySelectorAll('#radarHero .kt text')].map((t) => {
          const r = t.getBoundingClientRect();
          return { text: t.textContent.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        });
        const textOverlap = [];
        for (let i = 0; i < texts.length; i += 1) {
          for (let j = i + 1; j < texts.length; j += 1) {
            const a = texts[i];
            const b = texts[j];
            if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
              textOverlap.push([a.text, b.text]);
            }
          }
        }
        return {
          nameText: nameB?.textContent || '',
          nameSw: nameB?.scrollWidth || 0,
          nameCw: nameB?.clientWidth || 0,
          chipSw: chip?.scrollWidth || 0,
          chipCw: chip?.clientWidth || 0,
          chipWrapped: Boolean(nameB && chip && Math.abs(chip.getBoundingClientRect().top - nameB.getBoundingClientRect().top) >= 8),
          numRight: num ? Math.round(num.right) : null,
          minKtLeft: texts.length ? Math.round(Math.min(...texts.map((t) => t.left))) : null,
          maxKtBottom: texts.length ? Math.round(Math.max(...texts.map((t) => t.bottom))) : null,
          sheetTop: sheet ? Math.round(sheet.top) : null,
          ktOutRight: svgRect ? texts.filter((t) => t.right > innerWidth + 1).map((t) => t.text) : [],
          textOverlap
        };
      })()`);
      if (
        rCheck.nameSw > rCheck.nameCw + 1
        || rCheck.chipSw > rCheck.chipCw + 1
        || rCheck.chipWrapped
        || (rCheck.numRight != null && rCheck.minKtLeft != null && rCheck.numRight > rCheck.minKtLeft + 1)
        || (rCheck.maxKtBottom != null && rCheck.sheetTop != null && rCheck.maxKtBottom > rCheck.sheetTop + 1)
        || rCheck.ktOutRight.length
        || rCheck.textOverlap.length
      ) {
        throw new QaStepError(`r3-radar ${w} ${langCode}`, '#radarHero .rn', `radar name clipped or kite overlapped: ${JSON.stringify(rCheck)}`);
      }
      checkedRadarCombos += 1;
      if (w === 390 && langCode === 'en-US') {
        await capture('radar-390-medium-en', { checkRadarBottom: true });
      }
    }
  }

  // 3) 第 2 条：430 / 390 / 375 手机 30 天选中最右一列和最左一列，外圈 3.5px 完整不被裁切、图区左右对齐上下文字、无横向滚动
  pushState(makeState('zh-CN', 'normal'));
  await delay(120);
  await selectView('r3-month-ring: usage', 'usage');
  await selectPlatform('claude', 'r3-month-ring: claude');
  await click('r3-month-ring: 30d', '[data-token-range="month"]', { wait: 180 });
  for (const [w, h] of [[430, 932], [390, 844], [375, 812]]) {
    await setViewport(w, h);
    await delay(140);
    const ringCheck = await evaluate(`(() => {
      const panel = document.querySelector('#usageView');
      const sq = document.querySelector('#tokenCard .sq');
      const cells = [...document.querySelectorAll('#tokenCard .sq button[data-d]')];
      if (!panel || !sq || cells.length < 30) return { error: 'missing 30d grid' };
      const clip = panel.getBoundingClientRect();
      const sqRect = sq.getBoundingClientRect();
      const stRect = document.querySelector('#tokenCard .st')?.getBoundingClientRect();
      // 检查最右一列（今天，cells[29]）与最左一列（cells[0]）
      cells[29].click();
      const rightSel = document.querySelector('#tokenCard .sq button.sel')?.getBoundingClientRect();
      const freshAfterRight = [...document.querySelectorAll('#tokenCard .sq button[data-d]')];
      freshAfterRight[0]?.click();
      const leftSel = document.querySelector('#tokenCard .sq button.sel')?.getBoundingClientRect();
      // 恢复选中今天
      const fresh = [...document.querySelectorAll('#tokenCard .sq button[data-d]')];
      fresh[fresh.length - 1]?.click();
      return {
        w: innerWidth,
        hScroll: document.documentElement.scrollWidth > innerWidth,
        clipLeft: +clip.left.toFixed(1),
        clipRight: +clip.right.toFixed(1),
        sqLeft: +sqRect.left.toFixed(1),
        sqRight: +sqRect.right.toFixed(1),
        stRight: stRect ? +stRect.right.toFixed(1) : null,
        rightRingFits: Boolean(rightSel && rightSel.right + 3.5 <= clip.right + 0.2),
        leftRingFits: Boolean(leftSel && leftSel.left - 3.5 >= clip.left - 0.2)
      };
    })()`);
    if (
      ringCheck.error
      || ringCheck.hScroll
      || !ringCheck.rightRingFits
      || !ringCheck.leftRingFits
      || Math.abs(ringCheck.sqRight - (w - 20)) > 1
    ) {
      throw new QaStepError(`r3-month-ring ${w}`, '#tokenCard .sq button.sel', `30-day selection ring clipped or misaligned: ${JSON.stringify(ringCheck)}`);
    }
    if (w === 430) {
      await capture('month-ring-430', { singleScreen: true });
    }
  }

  // 4) 第 3 条：iPhone 13 mini（375×812, 安全区 50/34）带「连不上 Mac」提示条，三家平台 30 天统计不压底行（间隔 >= 4px）
  await setViewport(375, 812);
  await setSafeArea(50, 34);
  await evaluate(`window.dispatchEvent(new Event('offline'))`);
  await delay(180);
  for (const prov of ['claude', 'codex', 'antigravity']) {
    await selectPlatform(prov, `r3-mini-offline ${prov}`);
    await click(`r3-mini-offline ${prov}: 30d`, '[data-token-range="month"]', { wait: 180 });
    const miniCheck = await evaluate(`(() => {
      const banner = document.querySelector('#usageBanner .nb');
      const ft = document.querySelector('#tokenCard .ft');
      const dy = document.querySelector('#usageView .dy');
      const nav = document.querySelector('.nav');
      const ftRect = ft?.getBoundingClientRect();
      const dyRect = dy?.getBoundingClientRect();
      const navRect = nav?.getBoundingClientRect();
      return {
        hasBanner: Boolean(banner && banner.getBoundingClientRect().height > 10),
        ftCount: ft ? ft.querySelectorAll('dd').length : 0,
        ftBottom: ftRect ? +ftRect.bottom.toFixed(1) : null,
        dyTop: dyRect ? +dyRect.top.toFixed(1) : null,
        gap: ftRect && dyRect ? +(dyRect.top - ftRect.bottom).toFixed(1) : null,
        dyBottom: dyRect ? Math.round(dyRect.bottom) : null,
        navTop: navRect ? Math.round(navRect.top) : null
      };
    })()`);
    if (
      !miniCheck.hasBanner
      || miniCheck.ftCount < 3
      || miniCheck.gap == null
      || miniCheck.gap < 4
      || miniCheck.dyBottom > miniCheck.navTop + 1
      || miniCheck.navTop - miniCheck.dyBottom > 2
    ) {
      throw new QaStepError(`r3-mini-offline ${prov}`, '#tokenCard .ft', `30-day facts pressed into bottom row on iPhone 13 mini offline: ${JSON.stringify(miniCheck)}`);
    }
    if (prov === 'claude') {
      await capture('mini-offline-30d', { singleScreen: true });
    }
  }
  await evaluate(`window.dispatchEvent(new Event('online'))`);
  await setSafeArea(null, null);
  await delay(400);
  console.log(`round3 checks passed: quotaText=${checkedQuotaCombos} combos, radarName=${checkedRadarCombos} combos, 30dRing=3 sizes, miniOffline30d=3 providers`);
}

let liveState = null;
function pushState(nextState) {
  liveState = nextState;
  if (server) server.broadcast(liveState);
}

async function main() {
  nativeTheme.themeSource = process.env.CMM_QA_APPEARANCE === 'dark' ? 'dark' : 'light';
  at('read state', statePath);
  const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
  liveState = state;
  const missingMain = MAIN_PLATFORMS.filter((id) => !enabledPlatforms(state).includes(id));
  if (quick && missingMain.length) {
    throw new QaStepError('read state', statePath, `--quick needs all main platforms in state (missing: ${missingMain.join(', ')})`);
  }

  at('start mobile server');
  server = createMobileServer({
    assetsDir: path.join(__dirname, '..', 'src', 'mobile'),
    getAccessToken: () => token,
    getState: () => liveState,
    onRefresh: () => {},
    host: '127.0.0.1',
    port: 0
  });
  const address = await server.start();
  window = new BrowserWindow({
    width: 390,
    height: 844,
    useContentSize: true,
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
  if (!ready) throw new QaStepError(current.step, current.selector, 'mobile page never became ready');
  await delay(400);

  if (process.env.CMM_QA_INJECT) {
    await evaluate(`(() => { ${process.env.CMM_QA_INJECT}; })()`);
    await delay(100);
  }

  await navigationCheck(state);
  if (!quick) await fullFlow(state);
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
    } catch { /* ignore */ }
  }
  await shutdown();
  app.exit(1);
});
