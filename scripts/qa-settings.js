const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const path = require('path');
const qrcode = require('qrcode-generator');
const { exitUsage, freshOutputDir, parseArgs, planOutputs, QaUsageError, writePng } = require('./qa-output');

// 用法：npm run qa:settings -- [--output <settings.png>]（旧写法：直接给一个 .png 路径也行）。
// 除了这张，还在同一目录写 <名字>-top / -alerts / -updates / -keys / -collapsed 五张；没给输出时放进新建的临时目录。
// -collapsed 是刚打开时的样子（3.0.3 起分组折叠，默认全部收起、一屏放完）；其余几张先把所有分组展开再截。
// 所有输出在开窗口之前一起核对（见 qa-output.js）：只能是 .png，不能落进源码目录，不覆盖已有的非 PNG 文件。
const USAGE = 'usage: npm run qa:settings -- [--output <settings.png>]';
const SECTION_SUFFIXES = ['top', 'alerts', 'updates', 'keys', 'collapsed'];
let outputs;
try {
  const { options, positional } = parseArgs(__filename, { values: ['output'] });
  if (positional.length > 1 || (positional.length && options.output)) {
    throw new QaUsageError(`expected a single output path, got: ${[options.output, ...positional].filter(Boolean).join(' ')}`);
  }
  const requested = options.output || positional[0];
  const parsed = requested ? path.parse(path.resolve(requested)) : null;
  if (parsed && parsed.ext.toLowerCase() !== '.png') throw new QaUsageError(`output must end in .png: ${requested}`);
  const dir = parsed ? parsed.dir : freshOutputDir('glaudex-settings');
  const name = parsed ? parsed.name : 'settings';
  const ext = parsed ? parsed.ext : '.png';
  outputs = planOutputs(dir, [`${name}${ext}`, ...SECTION_SUFFIXES.map((suffix) => `${name}-${suffix}${ext}`)]);
} catch (error) {
  exitUsage(error, USAGE);
}
const [outputPath, ...sectionPaths] = outputs.values();
const sectionOutput = Object.fromEntries(SECTION_SUFFIXES.map((suffix, index) => [suffix, sectionPaths[index]]));

const qaSave = { queue: Promise.resolve(), delayNext: 0, failNext: false, disk: null };
let settings = {
  language: 'zh-CN',
  openAtLogin: true,
  autoHideWithMenuBar: true,
  autoSwitchProvider: true,
  notificationsEnabled: true,
  hotkeyEnabled: true,
  mobileEnabled: true,
  mobileAccessToken: 'qa-mobile-token-20260723',
  mobileListenScope: 'tailscale',
  cloudSyncAvailable: false,
  cloudSyncEnabled: false,
  mobileRuntime: {
    running: true,
    localBaseUrl: 'http://127.0.0.1:43821',
    remoteBaseUrl: null,
    tailscaleInstalled: false,
    tailscaleState: 'not-installed',
    error: null,
    localAccessUrl: 'http://127.0.0.1:43821/mobile/?token=qa-mobile-token-20260723',
    remoteAccessUrl: null,
    preferredAccessUrl: 'http://127.0.0.1:43821/mobile/?token=qa-mobile-token-20260723'
  },
  provider: 'codex',
  providerSettings: {
    claude: { enabled: true, apiKeyStored: false },
    kimi: { enabled: true, apiKeyStored: true },
    antigravity: { enabled: true },
    deepseek: { enabled: true, apiKeyStored: false },
    minimax: { enabled: true, apiKeyStored: false },
    glm: { enabled: true, apiKeyStored: false },
    qwen: { enabled: true, apiKeyStored: false }
  },
  paceAlertsEnabled: true,
  creditExpiryAlerts: true,
  weeklyResetReminder: true,
  updateCheckEnabled: true,
  priceAutoUpdate: true,
  // CMM_QA_UPDATE=available：模拟 GitHub 上有更新的版本。
  priceTable: { enabled: true, source: 'litellm', asOf: '2026-11-23', models: 135, checkedAt: 1795400000000, error: null },
  update: process.env.CMM_QA_UPDATE === 'available'
    ? { enabled: true, current: require('../package.json').version, status: 'ready', error: null, checkedAt: 1795400000000, latest: { version: '9.9.9', url: 'https://github.com/WZR0821/Glaudex/releases/latest' }, available: true }
    : { enabled: true, current: require('../package.json').version, status: 'ready', error: null, checkedAt: 1795400000000, latest: { version: require('../package.json').version, url: 'https://github.com/WZR0821/Glaudex/releases/latest' }, available: false }
};

if (process.env.CMM_QA_ROUTES === '1') {
  const remote = 'https://mac.example.ts.net';
  const link = remote + '/mobile/?token=' + settings.mobileAccessToken;
  Object.assign(settings.mobileRuntime, {
    remoteBaseUrl: remote, remoteAccessUrl: link, preferredAccessUrl: link,
    tailscaleInstalled: true, tailscaleState: 'ready'
  });
}

app.disableHardwareAcceleration();
// 截图窗口的 localStorage（分组展开状态）放进一次性的目录，不碰装好的 Glaudex 的数据目录。
app.setPath('userData', require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'glaudex-qa-settings-')));

app.whenReady().then(async () => {
  // CMM_QA_APPEARANCE=dark|light：按指定外观截图（默认浅色，和应用默认一致）。
  nativeTheme.themeSource = process.env.CMM_QA_APPEARANCE === 'dark' ? 'dark' : 'light';
  ipcMain.handle('settings:get', () => settings);
  // 和主进程一样：只收这一次改的字段，平台开关按平台 id 合并，排队一笔一笔写（修复手册第 08 项）。
  // qaSave.delayNext / qaSave.failNext 用来模拟「前一笔还没回来」和「写盘失败」。
  ipcMain.handle('settings:update', (_event, patch) => {
    const job = qaSave.queue.then(async () => {
      const delay = qaSave.delayNext;
      qaSave.delayNext = 0;
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (qaSave.failNext) {
        qaSave.failNext = false;
        throw new Error('simulated write failure');
      }
      const providerSettings = { ...settings.providerSettings };
      for (const [id, value] of Object.entries(patch?.providerSettings || {})) {
        providerSettings[id] = { ...providerSettings[id], enabled: Boolean(value?.enabled) };
      }
      settings = { ...settings, ...patch, providerSettings, harnessDirs: { ...settings.harnessDirs, ...patch.harnessDirs } };
      qaSave.disk = JSON.parse(JSON.stringify(settings));
      return settings;
    });
    qaSave.queue = job.catch(() => {});
    return job;
  });
  ipcMain.handle('app:version', () => require('../package.json').version);
  ipcMain.handle('app:name', () => 'Glaudex');
  ipcMain.handle('state:refresh', () => ({}));
  ipcMain.handle('mobile:get-qr', (_event, mode) => {
    const qr = qrcode(0, 'M');
    if (mode !== 'tailscale') throw new Error('Expected a Tailscale QR');
    qr.addData(settings.mobileRuntime.remoteAccessUrl);
    qr.make();
    return qr.createDataURL(5, 4);
  });
  ipcMain.handle('mobile:open', () => true);
  ipcMain.handle('mobile:copy-link', () => true);
  ipcMain.handle('mobile:rotate-token', () => settings);
  ipcMain.handle('mobile:tailscale-status', () => settings);
  ipcMain.handle('mobile:tailscale-configure', () => ({ ok: false }));
  ipcMain.handle('mobile:tailscale-install', () => true);
  ipcMain.handle('provider:set-key', () => ({ ok: true, settings }));
  ipcMain.handle('update:check', () => settings);
  ipcMain.handle('update:open', () => true);
  ipcMain.handle('diagnostics:copy', () => true);

  const window = new BrowserWindow({
    width: 390,
    height: 520,
    show: false,
    frame: true,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  await window.loadFile(path.join(__dirname, '..', 'src', 'settings.html'));
  await checkGroups(window);
  const routes = await window.webContents.executeJavaScript(`({
    cloud: Boolean(document.querySelector('.cloud-sync-section')?.getClientRects().length),
    scopes: [...document.getElementById('mobileListenScope').options].map(o => o.value),
    remote: document.getElementById('mobileLink').value.startsWith('https://mac.example.ts.net/'),
    qr: !document.getElementById('mobileQr').hidden,
    copy: !document.getElementById('copyMobileLink').disabled
  })`);
  const ready = process.env.CMM_QA_ROUTES === '1';
  if (routes.cloud || routes.scopes.join(',') !== 'tailscale,local' || [routes.remote, routes.qr, routes.copy].some(v => v !== ready)) {
    throw new Error('Tailscale-only route check failed ' + JSON.stringify(routes));
  }
  await window.webContents.executeJavaScript(`new Promise((resolve) => {
    document.querySelector('[data-i18n="mobileSection"]').scrollIntoView({ block: 'start' });
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  })`);
  const overflow = await window.webContents.executeJavaScript(`({
    page: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    rows: [...document.querySelectorAll('.setting-row')]
      .filter((row) => row.scrollWidth > row.clientWidth + 1)
      .map((row) => row.getAttribute('for')),
    mobile: document.querySelector('.mobile-details').scrollWidth
      > document.querySelector('.mobile-details').clientWidth + 1,
    cloud: document.querySelector('.cloud-sync-section').scrollWidth
      > document.querySelector('.cloud-sync-section').clientWidth + 1
  })`);
  if (overflow.page || overflow.rows.length || overflow.mobile || overflow.cloud) {
    throw new Error(`settings overflow: ${JSON.stringify(overflow)}`);
  }

  window.showInactive();
  window.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 120));
  await require('./qa-dom')(window.webContents);
  const image = await window.webContents.capturePage();
  writePng(outputPath, image);
  // 顶部（外观、菜单栏样式、提醒）也截一张。
  await window.webContents.executeJavaScript(`new Promise((resolve) => {
    document.querySelector('.settings-scroll')?.scrollTo(0, 0);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  })`);
  await require('./qa-dom')(window.webContents);
  const topImage = await window.webContents.capturePage();
  writePng(sectionOutput.top, topImage);
  for (const [selector, suffix] of [['.alerts-section', 'alerts'], ['.update-section', 'updates'], ['#kimiKeyRow', 'keys']]) {
    await window.webContents.executeJavaScript(`new Promise((resolve) => {
      document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start' });
      document.querySelector('.settings-scroll')?.scrollBy(0, -30);
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    })`);
    await require('./qa-dom')(window.webContents);
    const sectionImage = await window.webContents.capturePage();
    writePng(sectionOutput[suffix], sectionImage);
  }
  await checkSettingsWrites(window);
  console.log(`settings screenshots: ${path.dirname(outputPath)}`);
  for (const file of outputs.values()) console.log(`  ${path.basename(file)}`);
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});

// 3.0.3 一二级折叠的验收：刚打开全部收起、不用滚动，每组标题右边都有状态，截一张收起的样子；
// 展开 / 收起记在 localStorage，重新载入后还是这样；最后把所有分组展开，后面的检查和截图照旧。
async function checkGroups(window) {
  const page = (code) => window.webContents.executeJavaScript(code);
  const fail = (message, detail) => { throw new Error(`settings groups: ${message} ${JSON.stringify(detail)}`); };
  const frame = 'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))';
  await page(`localStorage.removeItem('glaudex.settings.groups'); location.reload();`).catch(() => {});
  await new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const state = await page(`(() => {
    const groups = [...document.querySelectorAll('details[data-group]')];
    return {
      open: groups.filter((group) => group.open).map((group) => group.dataset.group),
      empty: groups.filter((group) => !document.getElementById(group.dataset.group + 'GroupStatus')?.textContent.trim()).map((group) => group.dataset.group),
      status: Object.fromEntries(groups.map((group) => [group.dataset.group, document.getElementById(group.dataset.group + 'GroupStatus')?.textContent])),
      height: document.querySelector('.settings-scroll').scrollHeight,
      view: document.querySelector('.settings-scroll').clientHeight,
      quit: Boolean(document.getElementById('quitApp').offsetParent)
    };
  })()`);
  if (state.open.length) fail('every group should start collapsed', state.open);
  if (state.height > state.view + 1) fail('the collapsed page should fit without scrolling', state);
  if (state.empty.length) fail('every group needs a status line', state.empty);
  if (!state.quit) fail('quit must stay visible without expanding anything', state);
  window.showInactive();
  window.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 150));
  writePng(sectionOutput.collapsed, await window.webContents.capturePage());
  // 展开「提醒」和它的「更多提醒」，重新载入后还是展开的。
  await page(`document.querySelector('[data-group="alerts"] > summary').click(); document.querySelector('[data-group="alertsMore"] > summary').click(); ${frame}`);
  await page('location.reload()').catch(() => {});
  await new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const kept = await page(`[...document.querySelectorAll('details[data-group]')].filter((group) => group.open).map((group) => group.dataset.group).join(',')`);
  if (kept !== 'alerts,alertsMore') fail('open groups were not remembered', kept);
  await page(`document.querySelectorAll('details[data-group]').forEach((group) => { group.open = true; }); ${frame}`);
  console.log(`settings groups: collapsed page ${state.height}px in a ${state.view}px window; statuses ${JSON.stringify(state.status)}`);
}

// 修复手册第 08、14 项的验收：
// - 第一笔保存还没回来时又改了另一项，两项都留下，界面不先跳回去；快速切两个平台也一样；
// - 写盘失败时界面回到已保存的值、状态栏可点重试，点了以后才写上；
// - 版本行的软件名来自应用元数据。
async function checkSettingsWrites(window) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const page = (code) => window.webContents.executeJavaScript(code);
  const fail = (message, detail) => { throw new Error(`settings writes: ${message} ${JSON.stringify(detail)}`); };

  const meta = await page(`document.getElementById('appMeta').textContent`);
  if (!/^Glaudex · v\d/.test(meta)) fail('version line should come from app metadata', meta);

  const toggle = (id) => page(`(() => { const box = document.getElementById(${JSON.stringify(id)}); box.click(); return box.checked; })()`);
  const checked = (id) => page(`document.getElementById(${JSON.stringify(id)}).checked`);

  if (await page("Boolean(document.querySelector('#qwenKeyRow, #qwenKey'))")) fail('unexpected Qwen key field', {});
  qaSave.delayNext = 170;
  for (const [id, value] of [['monthlyBudget','65'], ['deepseekDir','/test/dsh'], ['glmDir','/test/glm']]) {
    await page(`document.getElementById('${id}').focus()`);
    await window.webContents.insertText(value);
    await page(`document.getElementById('${id}').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter'}))`);
  }
  await wait(500);
  if (Number(settings.monthlyBudget) !== 65 || settings.harnessDirs?.deepseek !== '/test/dsh'
    || settings.harnessDirs?.glm !== '/test/glm') fail('budget or nested directory save', settings.harnessDirs);
  qaSave.delayNext = 500;
  const loginWanted = await toggle('openAtLogin');
  await wait(60);
  const hotkeyWanted = await toggle('hotkeyEnabled');
  await wait(250);
  // 第一笔还在路上：两个开关都应该显示刚改的值。
  if (await checked('openAtLogin') !== loginWanted || await checked('hotkeyEnabled') !== hotkeyWanted) fail('UI jumped back while saving', {});
  await wait(700);
  if (settings.openAtLogin !== loginWanted || settings.hotkeyEnabled !== hotkeyWanted) fail('a delayed save rolled back the other field', { openAtLogin: settings.openAtLogin, hotkeyEnabled: settings.hotkeyEnabled });
  if (await checked('openAtLogin') !== loginWanted || await checked('hotkeyEnabled') !== hotkeyWanted) fail('UI does not show both saved fields', {});

  qaSave.delayNext = 400;
  const claudeWanted = await toggle('claudeEnabled');
  const kimiWanted = await toggle('kimiEnabled');
  await wait(900);
  if (settings.providerSettings.claude.enabled !== claudeWanted || settings.providerSettings.kimi.enabled !== kimiWanted) fail('platform toggles rolled each other back', settings.providerSettings);

  const before = settings.autoSwitchProvider;
  qaSave.failNext = true;
  await toggle('autoSwitchProvider');
  await wait(300);
  const failed = await page(`({ cls: document.getElementById('saveState').classList.contains('failed'), text: document.getElementById('saveState').textContent, role: document.getElementById('saveState').getAttribute('role') })`);
  if (!failed.cls || failed.role !== 'button') fail('failure is not shown as retryable', failed);
  if (settings.autoSwitchProvider !== before || qaSave.disk.autoSwitchProvider !== before) fail('a failed save changed the stored value', {});
  if (await checked('autoSwitchProvider') !== before) fail('UI kept the unsaved value after a failure', {});
  await page(`document.getElementById('saveState').click()`);
  await wait(300);
  if (settings.autoSwitchProvider === before || qaSave.disk.autoSwitchProvider === before) fail('retry did not save', {});
  if (await checked('autoSwitchProvider') === before) fail('UI did not show the retried value', {});
  const after = await page(`({ cls: document.getElementById('saveState').classList.contains('failed'), text: document.getElementById('saveState').textContent })`);
  if (after.cls) fail('failure state stayed after a successful retry', after);
  // 3.0.3：失败后又改了同一项并存上，之后另一项失败、重试——不能把第一笔的旧值写回去；中间的失败状态也不能被盖掉。
  const original = settings.autoSwitchProvider;
  qaSave.failNext = true;
  await toggle('autoSwitchProvider');
  await wait(300);
  await toggle('autoSwitchProvider');
  await wait(300);
  if (settings.autoSwitchProvider === original) fail('the second change of the same field did not save', {});
  const stillFailed = await page(`document.getElementById('saveState').classList.contains('failed')`);
  if (stillFailed) fail('failure stayed although the same field was saved since', {});
  qaSave.failNext = true;
  await toggle('hotkeyEnabled');
  await wait(300);
  await page(`document.getElementById('saveState').click()`);
  await wait(300);
  if (settings.autoSwitchProvider === original) fail('retry wrote back an older value', { autoSwitchProvider: settings.autoSwitchProvider });
  console.log(`settings writes: delayed save kept both fields, platform toggles kept, failure retried (${failed.text} → ${after.text}), retry kept later values`);
}
