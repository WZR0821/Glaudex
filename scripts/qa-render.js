const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const { exitUsage, freshOutputDir, parseArgs, QaUsageError, resolveOutputFile, writePng } = require('./qa-output');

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

const qaUserData = require('fs').mkdtempSync(path.join(os.tmpdir(), 'cmm-qa-render-'));
app.setPath('userData', qaUserData);
app.on('quit', () => {
  require('fs').rmSync(qaUserData, { recursive: true, force: true });
});

app.whenReady().then(async () => {
  nativeTheme.themeSource = process.env.CMM_QA_APPEARANCE === 'dark' ? 'dark' : 'light';
  let state = JSON.parse(await fs.readFile(path.resolve(statePath), 'utf8'));
  const historyNow = Date.now() - 5 * 60_000;
  for (const samples of [...Object.values(state.usageHistory || {}), ...Object.values(state.usageHistoryWeek || {})]) {
    if (!Array.isArray(samples) || !samples.length) continue;
    const latest = Math.max(...samples.map((sample) => Number(sample?.t) || 0));
    for (const sample of samples) sample.t = historyNow - (latest - Number(sample.t));
  }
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
  let reportedHeight = 584;
  let rendererReadyHeight = null;
  ipcMain.on('panel:content-height', (_event, height) => {
    const next = Math.round(Number(height));
    if (Number.isFinite(next) && next > 0) reportedHeight = next;
  });
  ipcMain.on('panel:renderer-ready', (_event, height) => {
    const next = Math.round(Number(height));
    rendererReadyHeight = Number.isFinite(next) && next > 0 ? next : reportedHeight;
  });

  const window = new BrowserWindow({
    width: 406,
    height: 584,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  const pageErrors = [];
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) pageErrors.push(String(event.message));
  });
  await window.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  const keepMotion = process.env.CMM_QA_MOTION === '1';
  if (!keepMotion) {
    await window.webContents.insertCSS('*, *::before, *::after { animation: none !important; transition: none !important; }');
  }
  await window.webContents.executeJavaScript(`document.querySelector('[data-tab="${['radar', 'reset'].includes(tab) ? tab : 'usage'}"]').click()`);
  await new Promise((resolve) => setTimeout(resolve, 360));

  if (tab === 'radar' && radarView === 'quota') {
    await window.webContents.executeJavaScript(`document.querySelector('[data-go="worth"]')?.click()`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (tab === 'radar' && radarView === 'intelligence' && process.env.CMM_QA_OPEN_MODEL === '1') {
    await window.webContents.executeJavaScript(`document.querySelector('[data-go="model"]')?.click()`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  const wantedRange = process.env.CMM_QA_TREND
    ? 'quota'
    : ['quota', 'week', 'month', 'year', 'recap'].includes(process.env.CMM_QA_TOKEN_RANGE)
      ? process.env.CMM_QA_TOKEN_RANGE
      : '';
  if (wantedRange && tab === 'usage') {
    await window.webContents.executeJavaScript(`document.querySelector('[data-token-range="${wantedRange}"]')?.click()`);
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.CMM_QA_TOKEN_WAIT_MS) || 260));
  }
  if (process.env.CMM_QA_OPEN_QUOTA === '1' && tab === 'usage') {
    await window.webContents.executeJavaScript(`document.querySelector('[data-go="quota"]')?.click()`);
    await new Promise((resolve) => setTimeout(resolve, 220));
  }
  if (process.env.CMM_QA_OPEN_TOKEN === '1' && tab === 'usage') {
    await window.webContents.executeJavaScript(`document.querySelector('#usagePanel .dy')?.click()`);
    await new Promise((resolve) => setTimeout(resolve, 220));
  }

  const toggleClicks = Number(process.env.CMM_QA_TOGGLE_QUOTA) || 0;
  if (toggleClicks > 0 && tab === 'usage') {
    for (let i = 0; i < toggleClicks; i += 1) {
      const clicked = await window.webContents.executeJavaScript(`(() => {
        const button = document.querySelector('[data-quota-toggle]');
        if (!button) return false;
        button.click();
        return true;
      })()`);
      if (!clicked) throw new Error('quota toggle button not found');
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
  }

  window.showInactive();
  window.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 120));
  if (motion === 'opening') {
    window.webContents.send('panel:motion', 'opening');
    await new Promise((resolve) => setTimeout(resolve, 245));
  } else if (motion === 'switch') {
    state = { ...state, provider: targetProvider };
    window.webContents.send('state:update', state);
    await new Promise((resolve) => setTimeout(resolve, 235));
  }

  if (tab === 'reset' && process.env.CMM_QA_CREDITS === '1') {
    const originalCredits = require('../src/manual-credits').normalizeManualCredits(state.manualCredits);
    const run = (script) => window.webContents.executeJavaScript(`(async () => {
      const form = document.getElementById('creditForm');
      const testExpiry = new Date('2099-01-15T16:20').getTime();
      const click = (id) => {
        const match = id === 'edit' ? '[data-expiry="' + testExpiry + '"]' : '';
        const button = document.querySelector('[data-credit="' + id + '"]' + match);
        if (!button) throw new Error('missing ' + id);
        button.click();
      };
      const settled = async () => {
        const end = Date.now() + 4000;
        while (!form.hidden && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
        if (!form.hidden) throw new Error('card did not save');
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
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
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
  }

  // 固定 584px 高度与 panel:renderer-ready 握手断言
  const readyDeadline = Date.now() + 4000;
  while (rendererReadyHeight === null && Date.now() < readyDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  if (rendererReadyHeight === null) {
    throw new Error('panel:renderer-ready signal was never emitted by renderer');
  }
  if (reportedHeight !== 584 || rendererReadyHeight !== 584) {
    throw new Error(`expected fixed panel height 584, got content=${reportedHeight} ready=${rendererReadyHeight}`);
  }

  // 补回隐藏标题检查：可见区块标题不可被隐藏或压成 0 宽高
  const hiddenHeadings = await window.webContents.executeJavaScript(`(() => {
    return [...document.querySelectorAll('.tab-panel.active .sh b, .tab-panel.active .cn h3')]
      .filter((heading) => {
        if (heading.closest('[hidden]')) return false;
        const style = getComputedStyle(heading);
        const bounds = heading.getBoundingClientRect();
        return style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || bounds.width < 1 || bounds.height < 1;
      })
      .map((heading) => heading.textContent.trim());
  })()`);
  if (hiddenHeadings.length) {
    throw new Error(`hidden section headings: ${hiddenHeadings.join(', ')}`);
  }

  // 补回面板滚动溢出检查（未打开明细浮层且非 CMM_QA_ALLOW_SCROLL=1 时，主屏一屏放完不得出现纵向滚动条）
  const hasOverlay = await window.webContents.executeJavaScript(`Boolean(document.querySelector('#sheetOverlay:not([hidden])'))`);
  if (!hasOverlay && tab !== 'reset' && process.env.CMM_QA_ALLOW_SCROLL !== '1') {
    const overflow = await window.webContents.executeJavaScript(`(() => {
      const sheet = document.getElementById('sheet');
      const active = document.querySelector('.tab-panel.active');
      return {
        docScroll: document.documentElement.scrollHeight,
        docClient: document.documentElement.clientHeight,
        sheetScroll: sheet ? sheet.scrollHeight : 0,
        sheetClient: sheet ? sheet.clientHeight : 0,
        activeScroll: active ? active.scrollHeight : 0,
        activeClient: active ? active.clientHeight : 0
      };
    })()`);
    if (overflow.docScroll > overflow.docClient + 1 || (overflow.sheetClient > 0 && overflow.sheetScroll > overflow.sheetClient + 2)) {
      throw new Error(`${tab} panel requires scrolling: ${JSON.stringify(overflow)}`);
    }
  }

  const localCardsOnly = targetProvider === 'qwen' || targetProvider === 'deepseek';
  if (tab === 'usage' && localCardsOnly) {
    const cards = await window.webContents.executeJavaScript("document.querySelectorAll('#meters .q > div').length");
    if (cards !== 2) throw new Error('Expected two local usage cards');
  }

  // 补回额度曲线与 7 天柱状图图例/标签检查
  const activeRange = tab === 'usage'
    ? await window.webContents.executeJavaScript(`document.querySelector('.tabs [data-token-range].on')?.dataset.tokenRange || ''`)
    : '';
  if (tab === 'usage' && activeRange === 'quota' && !localCardsOnly && !hasOverlay) {
    const quotaCheck = await window.webContents.executeJavaScript(`(() => {
      const box = document.querySelector('#usagePanel .ch');
      const svg = box?.querySelector('svg');
      const rect = svg ? svg.getBoundingClientRect() : null;
      const texts = svg ? [...svg.querySelectorAll('text')].map((t) => {
        const r = t.getBoundingClientRect();
        return { text: t.textContent.trim(), left: Math.round(r.left), right: Math.round(r.right) };
      }) : [];
      return {
        hasBox: Boolean(box),
        hasSvg: Boolean(svg),
        width: rect ? Math.round(rect.width) : 0,
        height: rect ? Math.round(rect.height) : 0,
        clipped: texts.filter((t) => t.left < -1 || t.right > innerWidth + 1)
      };
    })()`);
    if (!quotaCheck.hasBox || !quotaCheck.hasSvg || quotaCheck.width < 100 || quotaCheck.height < 60) {
      throw new Error(`quota chart missing or collapsed: ${JSON.stringify(quotaCheck)}`);
    }
    if (quotaCheck.clipped.length) {
      throw new Error(`quota chart axis labels clipped: ${JSON.stringify(quotaCheck.clipped)}`);
    }
  }

  if (tab === 'usage' && activeRange === 'week' && !hasOverlay) {
    const week = await window.webContents.executeJavaScript(`(() => {
      const wk = document.querySelector('#usagePanel .wk');
      if (!wk) return { missing: true };
      const plot = wk.querySelector('svg').getBoundingClientRect();
      const leg = wk.querySelector('.lg').getBoundingClientRect();
      const legNode = wk.querySelector('.lg');
      const labels = [...wk.querySelectorAll('svg text')].map((node) => {
        const r = node.getBoundingClientRect();
        return { text: node.textContent.trim(), left: Math.round(r.left), right: Math.round(r.right) };
      });
      return {
        right: leg.left >= plot.right - 0.5 && leg.top < plot.bottom,
        legOverflow: legNode.scrollHeight > legNode.clientHeight + 2,
        clippedLabels: labels.filter((l) => l.left < -1 || l.right > innerWidth + 1)
      };
    })()`);
    if (!week.missing && (!week.right || week.legOverflow || week.clippedLabels.length)) {
      throw new Error(`7-day chart layout issue: ${JSON.stringify(week)}`);
    }
  }

  // 补回悬停读数验证（CMM_QA_TOKEN_HOVER / CMM_QA_MOUSE）
  const tokenHover = Number(process.env.CMM_QA_TOKEN_HOVER);
  if (tab === 'usage' && (activeRange === 'week' || activeRange === 'month') && process.env.CMM_QA_TOKEN_HOVER !== undefined && Number.isInteger(tokenHover)) {
    const point = await window.webContents.executeJavaScript(`(() => {
      const items = [...document.querySelectorAll('#usagePanel .ch [data-d]')];
      const target = items[${tokenHover}];
      if (!target) return null;
      const r = target.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), day: target.dataset.d };
    })()`);
    if (!point) throw new Error(`CMM_QA_TOKEN_HOVER index ${tokenHover} not found`);
    window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y });
    await new Promise((resolve) => setTimeout(resolve, 140));
  }
  if (process.env.CMM_QA_MOUSE) {
    const point = await window.webContents.executeJavaScript(`(() => {
      const r = document.querySelector(${JSON.stringify(process.env.CMM_QA_MOUSE)})?.getBoundingClientRect();
      return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
    })()`);
    if (!point) throw new Error(`CMM_QA_MOUSE target not found: ${process.env.CMM_QA_MOUSE}`);
    window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y });
    await new Promise((resolve) => setTimeout(resolve, 140));
  }

  // 补回静止动画检查（CMM_QA_MOTION !== '1' 时静置后无正在运行的动画）
  if (!keepMotion) {
    const runningAnims = await window.webContents.executeJavaScript(
      `document.getAnimations().filter((a) => a.playState === 'running').length`
    );
    if (runningAnims > 0) {
      throw new Error(`expected 0 running animations at rest, got ${runningAnims}`);
    }
  }

  if (process.env.CMM_QA_MEASURE === '1') {
    const metrics = await window.webContents.executeJavaScript(`(() => {
      const dy = document.querySelector('.tab-panel.active .dy');
      const foot = document.querySelector('.ftb');
      return {
        innerWidth,
        innerHeight,
        reportedHeight: ${reportedHeight},
        dyTop: dy ? Math.round(dy.getBoundingClientRect().top) : null,
        footTop: foot ? Math.round(foot.getBoundingClientRect().top) : null,
        runningAnims: document.getAnimations().filter((a) => a.playState === 'running').length
      };
    })()`);
    console.log(`QA_MEASURE ${JSON.stringify(metrics)}`);
  }
  if (process.env.CMM_QA_EVAL) {
    const value = await window.webContents.executeJavaScript(`(() => (${process.env.CMM_QA_EVAL}))()`);
    console.log(`QA_EVAL ${JSON.stringify(value)}`);
  }

  await require('./qa-dom')(window.webContents);
  if (pageErrors.length) throw new Error(`renderer console error: ${pageErrors.join(' | ')}`);
  const image = await window.webContents.capturePage();
  writePng(outputPath, image);
  console.log(`rendered ${outputPath} (${targetProvider} / ${tab}, height=${reportedHeight})`);
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
