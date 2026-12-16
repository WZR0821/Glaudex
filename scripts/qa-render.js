const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const { exitUsage, freshOutputDir, parseArgs, QaUsageError, resolveOutputFile, writePng } = require('./qa-output');

// 参数按位置给；截图路径也可以用 --output <file.png> 给（这时第 4 个位置参数留空或用 '' 占位）。
// 没给截图路径时写进新建的临时目录。输出在开窗口之前核对（见 qa-output.js）：只能是 .png，不能落进源码目录，不覆盖已有的非 PNG 文件。
const USAGE = 'usage: npm run qa:render -- <state.json> [provider] [usage|reset|radar] [output.png] [opening|switch] [intelligence|quota] [--output <file.png>]';
let statePath;
let provider;
let tab;
let outputPath;
let motion;
let radarView;
try {
  const { options, positional } = parseArgs(__filename, { values: ['output'] });
  if (positional.length > 6) throw new QaUsageError(`too many arguments: ${positional.slice(6).join(' ')}`);
  [statePath, provider, tab, , motion, radarView] = positional;
  provider = provider || 'codex';
  tab = tab || 'usage';
  motion = motion || '';
  radarView = radarView || 'intelligence';
  if (!statePath) throw new QaUsageError('missing state.json');
  if (options.output && positional[3]) throw new QaUsageError(`output given twice: ${positional[3]} and --output ${options.output}`);
  const requested = options.output || positional[3];
  outputPath = resolveOutputFile(requested || path.join(freshOutputDir('glaudex-render'), 'render.png'));
} catch (error) {
  exitUsage(error, USAGE);
}

// 每次截图用一个全新的临时数据目录：卡片切换状态等存在 localStorage 里，不能带到下一次截图。
const qaUserData = require('fs').mkdtempSync(path.join(os.tmpdir(), 'cmm-qa-render-'));
app.setPath('userData', qaUserData);
app.on('quit', () => {
  require('fs').rmSync(qaUserData, { recursive: true, force: true });
});

app.whenReady().then(async () => {
  // CMM_QA_APPEARANCE=dark|light：按指定外观截图（默认浅色，和应用默认一致）。
  nativeTheme.themeSource = process.env.CMM_QA_APPEARANCE === 'dark' ? 'dark' : 'light';
  let state = JSON.parse(await fs.readFile(path.resolve(statePath), 'utf8'));
  const historyNow = Date.now() - 5 * 60_000;
  for (const samples of [...Object.values(state.usageHistory || {}), ...Object.values(state.usageHistoryWeek || {})]) {
    if (!Array.isArray(samples) || !samples.length) continue;
    const latest = Math.max(...samples.map((sample) => Number(sample?.t) || 0));
    for (const sample of samples) sample.t = historyNow - (latest - Number(sample.t));
  }
  // CMM_QA_TREND=day|week：截图前展开额度曲线并切到对应范围。
  const trendRange = ['day', 'week'].includes(process.env.CMM_QA_TREND) ? process.env.CMM_QA_TREND : '';
  const knownProviders = require('../src/provider-config').PROVIDER_IDS;
  const targetProvider = knownProviders.includes(provider) ? provider : 'codex';
  state.provider = motion === 'switch' && targetProvider !== 'codex' ? 'codex' : targetProvider;

  ipcMain.handle('credits:change', (_event, request) => {
    state.manualCredits = require('../src/manual-credits').changeManualCredits(state.manualCredits, request);
    return state.manualCredits;
  });
  ipcMain.handle('state:get', () => state);
  ipcMain.handle('state:refresh', () => state);
  ipcMain.handle('provider:set', () => state);
  // 和主进程一样按渲染层量出的高度调整窗口，截图才是真实面板尺寸。
  let reportedHeight = 0;
  ipcMain.on('panel:content-height', (_event, height) => {
    const next = Math.round(Number(height));
    if (!Number.isFinite(next) || next <= 0) return;
    reportedHeight = Math.min(840, Math.max(300, next));
    if (window && !window.isDestroyed()) window.setSize(406, reportedHeight);
  });

  const window = new BrowserWindow({
    width: 406,
    height: 744,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // 页面里的报错（比如点切换按钮时引用了不存在的变量）一律打印出来，截完图按失败退出。
  const pageErrors = [];
  window.webContents.on('console-message', (event) => {
    const text = event.message;
    const severity = event.level;
    if (severity === 'error' || severity === 3) pageErrors.push(String(text));
  });
  await window.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  // 截图默认关掉所有动画，结果才稳定；CMM_QA_MOTION=1 保留动画，配合 CMM_QA_TOKEN_WAIT_MS 截动效中途的画面。
  const keepMotion = process.env.CMM_QA_MOTION === '1';
  if (!keepMotion) {
    await window.webContents.insertCSS(`
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
      }
    `);
  }
  await window.webContents.executeJavaScript(`document.querySelector('[data-tab="${['radar', 'reset'].includes(tab) ? tab : 'usage'}"]').click()`);
  if (tab === 'radar' && ['intelligence', 'quota'].includes(radarView)) {
    await window.webContents.executeJavaScript(`document.querySelector('[data-radar-view="${radarView}"]').click()`);
  }
  await window.webContents.executeJavaScript(`new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  })`);
  await new Promise((resolve) => setTimeout(resolve, 420));
  // 首次点击发生在 state:get 返回前时，renderer 还不知道目标 provider；再点一次确保按目标 provider 记住视图。
  if (tab === 'radar' && ['intelligence', 'quota'].includes(radarView)) {
    await window.webContents.executeJavaScript(`document.querySelector('[data-radar-view="${radarView}"]')?.click()`);
    await window.webContents.executeJavaScript(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  }
  // CMM_QA_OPEN_MODEL=1：雷达智力页截图前展开第一张模型卡，用来核对详情里的指标。
  if (tab === 'radar' && radarView === 'intelligence' && process.env.CMM_QA_OPEN_MODEL === '1') {
    await window.webContents.executeJavaScript(`(() => {
      const detail = document.querySelector('#iqGrid details.model-detail');
      if (detail && !detail.open) detail.querySelector('summary').click();
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  // CMM_QA_TOKEN_RANGE=week|month|year|recap：截图前把 Token 活动切到对应范围（按钮点击，和用户操作一样）。
  const tokenRange = ['week', 'month', 'year', 'recap'].includes(process.env.CMM_QA_TOKEN_RANGE) ? process.env.CMM_QA_TOKEN_RANGE : '';
  if (tokenRange && tab === 'usage') {
    if (keepMotion) {
      // 本机记着上次的范围，目标范围可能已经选中；先切到另一边，保证这次点击是一次真的切换、会播入场动效。
      await window.webContents.executeJavaScript(`document.querySelector('[data-token-range="${tokenRange === 'month' ? 'week' : 'month'}"]')?.click()`);
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    await window.webContents.executeJavaScript(`document.querySelector('[data-token-range="${tokenRange}"]')?.click()`);
    // 1.1.1 起切换带入场动效（柱子依次长出来，最长约 0.65 秒），等它播完再截；
    // CMM_QA_TOKEN_WAIT_MS 可以改短，截动效播到一半的样子。
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.CMM_QA_TOKEN_WAIT_MS) || 900));
  }
  // CMM_QA_OPEN_QUOTA=1：截图前点额度标题行上的明细按钮，5 小时卡和一周卡一起展开。
  if (process.env.CMM_QA_OPEN_QUOTA === '1' && tab === 'usage') {
    await window.webContents.executeJavaScript(`document.getElementById('quotaDetailsToggle')?.click()`);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  // CMM_QA_OPEN_TOKEN=1：截图前展开 Token 活动的「统计详情」（单日的按小时分布、1 年某个月、周报的明细，2.0.0）。
  if (process.env.CMM_QA_OPEN_TOKEN === '1' && tab === 'usage') {
    await window.webContents.executeJavaScript(`document.querySelector('.tab-panel.active .token-more > summary')?.click()`);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  if (trendRange && tab === 'usage') {
    await window.webContents.executeJavaScript(`(() => {
      const detail = document.querySelector('details[data-detail="usage-trend"]');
      if (detail && !detail.open) detail.querySelector('summary').click();
      document.querySelector('[data-trend-range="${trendRange}"]')?.click();
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 360));
  }
  // CMM_QA_TOGGLE_QUOTA=N：截图前点 N 次卡片右上角的分组切换按钮（1 等于点一次），验证切换后的展示态。
  const toggleClicks = Number(process.env.CMM_QA_TOGGLE_QUOTA) || 0;
  if (toggleClicks > 0 && tab === 'usage') {
    for (let click = 0; click < toggleClicks; click += 1) {
      const clicked = await window.webContents.executeJavaScript(`(() => {
        const button = document.querySelector('[data-quota-toggle]');
        if (!button) return false;
        button.click();
        return true;
      })()`);
      if (!clicked) throw new Error('quota toggle button not found');
      await new Promise((resolve) => setTimeout(resolve, 260));
    }
  }
  if (reportedHeight) window.setSize(406, reportedHeight);
  await new Promise((resolve) => setTimeout(resolve, 120));
  window.showInactive();
  window.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (motion === 'opening') {
    window.webContents.send('panel:motion', 'opening');
    await new Promise((resolve) => setTimeout(resolve, 245));
  } else if (motion === 'switch') {
    state = { ...state, provider: targetProvider };
    window.webContents.send('state:update', state);
    await new Promise((resolve) => setTimeout(resolve, 235));
  } else {
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  if (tab === 'reset' && process.env.CMM_QA_CREDITS === '1') {
    const originalCredits = require('../src/manual-credits').normalizeManualCredits(state.manualCredits);
    const run = (script) => window.webContents.executeJavaScript(`(async () => {
      const form = document.getElementById('creditForm');
      const testExpiry = new Date('2099-01-15T16:20').getTime();
      const click = (id) => {
        const match = id === 'edit' ? '[data-expiry="' + testExpiry + '"]' : '';
        const button = document.querySelector('[data-credit="' + id + '"]' + match);
        if (!button) throw new Error('missing ' + id + ': ' + document.getElementById('manualCredits').innerText);
        button.click();
      };
      const settled = async () => {
        const end = Date.now() + 4000;
        while (!form.hidden && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 30));
        if (!form.hidden) throw new Error('card did not save: ' + form.elements.count.value + ' / '
          + form.elements.expiry.value + ' / ' + document.getElementById('creditError').textContent);
      };
      ${script}
    })()`);
    await run(`
      click('add');
      click('save');
      if (document.getElementById('creditError').hidden) throw new Error('empty expiry accepted');
      form.elements.count.value = '3';
      form.elements.expiry.value = '2099-01-15T16:20';
    `);
    window.webContents.send('state:update', state);
    await run(`
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (form.elements.count.value !== '3' || form.elements.expiry.value !== '2099-01-15T16:20') throw new Error('refresh lost edit');
      click('save');
      await settled();
      click('edit');
      if (form.elements.expiry.value !== '2099-01-15T16:20') throw new Error('expiry changed');
      form.elements.count.value = '5';
      click('save');
      await settled();
      click('edit');
      if (form.elements.count.value !== '5') throw new Error('edit failed');
      click('remove');
      await settled();
      if (document.querySelector('#creditList [data-expiry="' + testExpiry + '"]')) throw new Error('remove failed');
      click('add');
      form.elements.count.value = '2';
      form.elements.expiry.value = '2099-01-15T16:20';
    `);
    require('node:assert/strict').deepEqual(state.manualCredits, originalCredits);
    await new Promise((resolve) => setTimeout(resolve, 320));
    if (reportedHeight) window.setSize(406, reportedHeight);
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  const hiddenHeadings = await window.webContents.executeJavaScript(`
    [...document.querySelectorAll('.tab-panel.active .section-head h2')]
      .filter((heading) => {
        const section = heading.closest('.section');
        if (section && getComputedStyle(section).display === 'none') return false; // 整块隐藏是有意行为（如附加平台无 Token 区）
        const style = getComputedStyle(heading);
        const bounds = heading.getBoundingClientRect();
        return style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || bounds.width === 0;
      })
      .map((heading) => heading.textContent.trim())
  `);
  if (hiddenHeadings.length) {
    throw new Error(`hidden section headings: ${hiddenHeadings.join(', ')}`);
  }
  if (tab !== 'radar') {
    const overflow = await window.webContents.executeJavaScript(`(() => {
      const active = document.querySelector('.tab-panel.active');
      return { scroll: active.scrollHeight, client: active.clientHeight };
    })()`);
    // CMM_QA_ALLOW_SCROLL=1：展开好几块明细时内容会超过面板上限，只截图、不报错。
    if (overflow.scroll > overflow.client + 1 && process.env.CMM_QA_ALLOW_SCROLL !== '1') {
      throw new Error(`usage panel requires scrolling: ${JSON.stringify(overflow)}`);
    }
  }
  const localCardsOnly = targetProvider === 'qwen' || targetProvider === 'deepseek';
  if (tab === 'usage' && localCardsOnly) {
    const cards = await window.webContents.executeJavaScript("document.querySelectorAll('#meters .local-meter').length");
    if (cards !== 2) throw new Error('Expected two local usage cards');
  }
  if (tab === 'usage' && !localCardsOnly) {
    const trend = await window.webContents.executeJavaScript(`(() => ({
      title: document.getElementById('trendTitle')?.textContent.trim(),
      legend: [...document.querySelectorAll('.trend-legend-item')].map((item) => item.textContent.trim()),
      xLabels: [...document.querySelectorAll('.trend-axis-x')].map((item) => item.textContent.trim()),
      yLabels: [...document.querySelectorAll('.trend-axis-y')].map((item) => item.textContent.trim()),
      yTitle: document.querySelector('.trend-axis-title')?.textContent.trim(),
      hasChart: Boolean(document.querySelector('.trend-card svg')),
      hasEmptyState: Boolean(document.querySelector('.trend-card-empty .trend-empty-state'))
    }))()`);
    if ((!trend.hasChart && !trend.hasEmptyState) || !['额度曲线', 'Quota curve', 'クォータ推移'].includes(trend.title)) {
      throw new Error(`quota curve missing: ${JSON.stringify(trend)}`);
    }
    // 图例：5 小时（GPT 暂无限额时是「∞」占位）、周额度、专项周限额（若有）、匀速参考线（有曲线时）。
    if (trend.legend.length < 2) {
      throw new Error(`quota curve axes/legend incomplete: ${JSON.stringify(trend)}`);
    }
    if (trend.hasChart && (trend.xLabels.length !== 3 || trend.yLabels.join(',') !== '100,50,0' || !['已用 %', 'Used %', '使用率 %'].includes(trend.yTitle))) {
      throw new Error(`quota curve axes incomplete: ${JSON.stringify(trend)}`);
    }
    if (targetProvider === 'codex' && !trend.legend[0]?.includes('∞')) {
      throw new Error(`unlimited 5h placeholder missing: ${JSON.stringify(trend)}`);
    }
  }
  // 3.0.5：Token 活动那一格在每个视图里都只按 30 天格子的高度排（各平台、各视图面板一样高，切换不变高）；
  // 图例放不下时只能收紧或在图例栏里滚动，不能被截掉。
  if (tab === 'usage') {
    const stage = await window.webContents.executeJavaScript(`(() => {
      const stage = document.querySelector('.tab-panel.active .token-range-stage');
      const heat = stage?.querySelector(':scope > .token-heatmap-wrap');
      if (!stage || !heat) return null;
      const legend = stage.querySelector('.token-week:not(.is-line) > .token-week-legend');
      return {
        stage: stage.getBoundingClientRect().height,
        heat: heat.getBoundingClientRect().height,
        legend: legend ? { scroll: legend.scrollHeight, client: legend.clientHeight, fit: legend.className } : null
      };
    })()`);
    if (stage && Math.abs(stage.stage - stage.heat) > 0.5) {
      throw new Error(`token stage is not the 30-day grid height: ${JSON.stringify(stage)}`);
    }
    if (stage?.legend && stage.legend.scroll > stage.legend.client + 1 && !/\bis-scroll\b/.test(stage.legend.fit)) {
      throw new Error(`7-day legend is cut off: ${JSON.stringify(stage)}`);
    }
  }
  // 3.0.4：7 天视图的图例竖排在柱区右边，左边缘和额度曲线的图例对齐；日期不能挤在一起、不能被截断。
  if (tab === 'usage' && tokenRange === 'week') {
    const week = await window.webContents.executeJavaScript(`(() => {
      const chart = document.querySelector('.token-range-stage .token-week:not(.is-line)');
      if (!chart) return { missing: true };
      const legend = chart.querySelector('.token-week-legend').getBoundingClientRect();
      const plot = chart.querySelector('.token-week-plot').getBoundingClientRect();
      const labels = [...chart.querySelectorAll('.token-week-day')].map((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        const rect = range.getBoundingClientRect();
        return { text: label.textContent.trim(), left: rect.left, right: rect.right, clipped: label.scrollWidth > label.clientWidth + 0.5 };
      });
      return {
        right: legend.left >= plot.right - 0.5 && legend.top < plot.bottom,
        legendLeft: Math.round(legend.left),
        trendLegendLeft: document.querySelector('.trend-section[open] .trend-legend') ? Math.round(document.querySelector('.trend-legend').getBoundingClientRect().left) : null,
        crowded: labels.slice(1).filter((label, index) => label.left - labels[index].right < 2).map((label) => label.text),
        clipped: labels.filter((label) => label.clipped).map((label) => label.text)
      };
    })()`);
    if (!week.missing && (!week.right || week.crowded.length || week.clipped.length
      || (week.trendLegendLeft !== null && Math.abs(week.legendLeft - week.trendLegendLeft) > 4))) {
      throw new Error(`7-day legend/labels layout off: ${JSON.stringify(week)}`);
    }
  }
  // CMM_QA_HOVER=0.0–1.0：把指针放到曲线横向的这个位置，截十字线提示。
  const hoverRatio = Number(process.env.CMM_QA_HOVER);
  if (trendRange && Number.isFinite(hoverRatio)) {
    const point = await window.webContents.executeJavaScript(`(() => {
      const rect = document.querySelector('.trend-card svg')?.getBoundingClientRect();
      if (!rect) return null;
      const left = rect.left + rect.width * (34 / 372);
      const right = rect.right - rect.width * (7 / 372);
      return { x: Math.round(left + (right - left) * ${hoverRatio}), y: Math.round(rect.top + rect.height * 0.5) };
    })()`);
    if (point) {
      window.webContents.sendInputEvent({ type: 'mouseEnter', x: point.x, y: point.y });
      window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y });
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  // CMM_QA_TOKEN_HOVER=0–11：7 天柱状图 / 1 年折线下把指针放到第几列上，截悬停提示。
  const tokenHover = Number(process.env.CMM_QA_TOKEN_HOVER);
  if ((tokenRange === 'week' || tokenRange === 'year') && process.env.CMM_QA_TOKEN_HOVER !== undefined && Number.isInteger(tokenHover)) {
    const point = await window.webContents.executeJavaScript(`(() => {
      const col = document.querySelectorAll('.token-week-col')[${tokenHover}];
      const rect = col?.querySelector('.token-week-track')?.getBoundingClientRect();
      return rect ? { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.bottom - 8) } : null;
    })()`);
    if (point) {
      window.webContents.sendInputEvent({ type: 'mouseEnter', x: point.x, y: point.y });
      window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y });
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  // CMM_QA_MOUSE='<CSS 选择器>'：把指针移到第一个匹配元素的中心（例如 .usage-head），核对悬停才显示的控件。
  if (process.env.CMM_QA_MOUSE) {
    const point = await window.webContents.executeJavaScript(`(() => {
      const rect = document.querySelector(${JSON.stringify(process.env.CMM_QA_MOUSE)})?.getBoundingClientRect();
      return rect ? { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) } : null;
    })()`);
    if (!point) throw new Error(`CMM_QA_MOUSE target not found: ${process.env.CMM_QA_MOUSE}`);
    window.webContents.sendInputEvent({ type: 'mouseEnter', x: point.x, y: point.y });
    window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y });
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  window.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 24));
  // CMM_QA_MEASURE=1：截图前打印一行 JSON（窗口与内容高度、是否溢出出滚动条、两张额度卡的宽度），
  // 用来核对「展开明细后宽度会不会变」「GPT / Claude 是否等高」。
  if (process.env.CMM_QA_MEASURE === '1') {
    const measure = await window.webContents.executeJavaScript(`(() => {
      const panel = document.querySelector('.tab-panel.active');
      const round = (value) => Math.round(value * 10) / 10;
      const cards = [...document.querySelectorAll('#meters .quota-card')].map((card) => round(card.getBoundingClientRect().width));
      const tokenCard = document.querySelector('.tab-panel.active .token-card')?.getBoundingClientRect();
      const attribution = document.querySelector('#meters .quota-attribution')?.getBoundingClientRect();
      const range = document.getElementById('tokenRange')?.getBoundingClientRect();
      const head = document.querySelector('.token-head')?.getBoundingClientRect();
      return {
        innerHeight: window.innerHeight,
        panelClient: panel ? panel.clientHeight : null,
        panelScroll: panel ? panel.scrollHeight : null,
        scrollbar: panel ? panel.offsetWidth - panel.clientWidth : null,
        cards,
        tokenCard: tokenCard ? [round(tokenCard.width), round(tokenCard.height)] : null,
        attribution: attribution ? [round(attribution.width), round(attribution.height)] : null,
        tokenRange: range ? [round(range.width), round(range.height)] : null,
        tokenHead: head ? round(head.height) : null,
        bodyWidth: round(document.body.getBoundingClientRect().width)
      };
    })()`);
    console.log(`QA_MEASURE ${JSON.stringify({ provider: targetProvider, reportedHeight, ...measure })}`);
  }
  // CMM_QA_EVAL='<表达式>'：截图前在页面里求一个表达式的值，打印成一行 QA_EVAL <JSON>，排查样式问题用。
  if (process.env.CMM_QA_EVAL) {
    const value = await window.webContents.executeJavaScript(`(() => (${process.env.CMM_QA_EVAL}))()`);
    console.log(`QA_EVAL ${JSON.stringify(value)}`);
  }
  await require('./qa-dom')(window.webContents);
  const image = await window.webContents.capturePage();
  writePng(outputPath, image);
  console.log(`render screenshot: ${outputPath}`);
  if (pageErrors.length) throw new Error(`page errors: ${pageErrors.join(' | ')}`);
  if (motion) {
    await new Promise((resolve) => setTimeout(resolve, 1900));
    const leftovers = await window.webContents.executeJavaScript(`({
      sparks: document.querySelectorAll('.energy-spark, .provider-echo, .status-comet').length,
      running: document.getAnimations().filter((animation) => animation.playState === 'running').length
    })`);
    if (leftovers.sparks || leftovers.running) {
      throw new Error(`motion cleanup failed: ${JSON.stringify(leftovers)}`);
    }
  }
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
