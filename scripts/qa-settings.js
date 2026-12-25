const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const path = require('path');
const qrcode = require('qrcode-generator');
const { exitUsage, freshOutputDir, parseArgs, planOutputs, QaUsageError, writePng } = require('./qa-output');

// 用法：npm run qa:settings -- [--output <settings.png>]（旧写法：直接给一个 .png 路径也行）。
// 除了主图（手机页），还在同一目录写 <名字>-top（通用）/ -alerts（提醒）/ -updates（更新和工具）/ -keys（平台密钥）/ -collapsed（首页六组）五张；没给输出时放进新建的临时目录。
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
app.setPath('userData', require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'glaudex-qa-settings-')));

async function openGroup(window, groupId) {
  await window.webContents.executeJavaScript(`new Promise((resolve) => {
    const back = document.getElementById('settingsBack');
    if (back && !back.hidden) back.click();
    if (${JSON.stringify(groupId)}) {
      const btn = document.querySelector('[data-open-group=${JSON.stringify(groupId)}]');
      if (!btn) throw new Error('missing group button: ' + ${JSON.stringify(groupId)});
      btn.click();
    }
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  })`);
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = process.env.CMM_QA_APPEARANCE === 'dark' ? 'dark' : 'light';
  ipcMain.handle('settings:get', () => settings);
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
    titleBarStyle: 'hiddenInset',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#3a3a42' : '#2a2a32',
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

  // 打开手机二级页并校验 Tailscale 路由与二维码
  await openGroup(window, 'phone');
  await new Promise((resolve) => setTimeout(resolve, 140));
  const routes = await window.webContents.executeJavaScript(`({
    cloud: Boolean(document.querySelector('.cloud-sync-section')?.getClientRects().length),
    scopes: [...document.getElementById('mobileListenScope').options].map(o => o.value),
    remote: document.getElementById('mobileLink').value.startsWith('https://mac.example.ts.net/'),
    qr: !document.getElementById('mobileQr').hidden,
    copy: !document.getElementById('copyMobileLink').disabled
  })`);
  const ready = process.env.CMM_QA_ROUTES === '1';
  if (routes.cloud || routes.scopes.join(',') !== 'tailscale,local' || [routes.remote, routes.qr, routes.copy].some((v) => v !== ready)) {
    throw new Error('Tailscale-only route check failed ' + JSON.stringify(routes));
  }

  // 逐页检查全部六个二级页面是否存在横向溢出
  for (const groupId of ['gen', 'panel', 'alert', 'prov', 'phone', 'more']) {
    await openGroup(window, groupId);
    const overflow = await window.webContents.executeJavaScript(`({
      group: ${JSON.stringify(groupId)},
      page: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      rows: [...document.querySelectorAll('[data-group-page=${JSON.stringify(groupId)}] .si')]
        .filter((row) => row.offsetParent && row.scrollWidth > row.clientWidth + 1)
        .map((row) => row.textContent.trim().slice(0, 24)),
      mobile: document.querySelector('.mobile-details')
        ? document.querySelector('.mobile-details').scrollWidth > document.querySelector('.mobile-details').clientWidth + 1
        : false,
      cloud: document.querySelector('.cloud-sync-section')
        ? document.querySelector('.cloud-sync-section').scrollWidth > document.querySelector('.cloud-sync-section').clientWidth + 1
        : false
    })`);
    if (overflow.page || overflow.rows.length || overflow.mobile || overflow.cloud) {
      throw new Error(`settings overflow: ${JSON.stringify(overflow)}`);
    }
  }

  window.showInactive();
  await openGroup(window, 'phone');
  window.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 140));
  await require('./qa-dom')(window.webContents);
  writePng(outputPath, await window.webContents.capturePage());

  const views = [
    ['gen', 'top', null],
    ['alert', 'alerts', null],
    ['more', 'updates', null],
    ['prov', 'keys', '#kimiKeyRow']
  ];
  for (const [groupId, suffix, scrollSelector] of views) {
    await openGroup(window, groupId);
    if (scrollSelector) {
      await window.webContents.executeJavaScript(`new Promise((resolve) => {
        document.querySelector(${JSON.stringify(scrollSelector)})?.scrollIntoView({ block: 'center' });
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      })`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    await require('./qa-dom')(window.webContents);
    writePng(sectionOutput[suffix], await window.webContents.capturePage());
  }

  await checkSettingsWrites(window);
  console.log(`settings screenshots: ${path.dirname(outputPath)}`);
  for (const file of outputs.values()) console.log(`  ${path.basename(file)}`);
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});

// 新设置首页（大版本号 + 六组一屏放完）与二级页导航验收
async function checkGroups(window) {
  const page = (code) => window.webContents.executeJavaScript(code);
  const fail = (message, detail) => { throw new Error(`settings groups: ${message} ${JSON.stringify(detail)}`); };
  await new Promise((resolve) => setTimeout(resolve, 220));
  const state = await page(`(() => {
    const btns = [...document.querySelectorAll('[data-open-group]')];
    const groups = btns.map((b) => b.dataset.openGroup);
    const statusMap = {
      gen: 'generalGroupStatus',
      panel: 'panelGroupStatus',
      alert: 'alertsGroupStatus',
      prov: 'providersGroupStatus',
      phone: 'mobileGroupStatus',
      more: 'moreGroupStatus'
    };
    const status = Object.fromEntries(groups.map((g) => [g, document.getElementById(statusMap[g])?.textContent.trim() || '']));
    const empty = groups.filter((g) => !status[g]);
    const scr = document.querySelector('.settings-scroll');
    return {
      groups,
      empty,
      status,
      versionBig: document.getElementById('appVersionBig')?.textContent.trim() || '',
      backHidden: document.getElementById('settingsBack')?.hidden === true,
      homeVisible: document.getElementById('settingsHome')?.hidden === false,
      height: scr.scrollHeight,
      view: scr.clientHeight
    };
  })()`);
  if (state.groups.join(',') !== 'gen,panel,alert,prov,phone,more') fail('expected 6 top-level groups', state.groups);
  if (!state.homeVisible || !state.backHidden) fail('settings should open on home view', state);
  if (!/^\d+\.\d+/.test(state.versionBig)) fail('missing hero version number', state.versionBig);
  if (state.height > state.view + 1) fail('home page should fit without scrolling', state);
  if (state.empty.length) fail('every group needs a status summary', state.empty);

  window.showInactive();
  window.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 150));
  await require('./qa-dom')(window.webContents);
  writePng(sectionOutput.collapsed, await window.webContents.capturePage());

  // 进入「提醒」二级页再按 Escape 返回首页
  await openGroup(window, 'alert');
  const entered = await page(`({
    group: document.getElementById('settingsApp').dataset.group,
    homeHidden: document.getElementById('settingsHome').hidden,
    pageVisible: !document.querySelector('[data-group-page="alert"]').hidden,
    backVisible: !document.getElementById('settingsBack').hidden
  })`);
  if (entered.group !== 'alert' || !entered.homeHidden || !entered.pageVisible || !entered.backVisible) {
    fail('failed to open subpage', entered);
  }
  await page(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await new Promise((resolve) => setTimeout(resolve, 60));
  const returned = await page(`({
    group: document.getElementById('settingsApp').dataset.group,
    homeVisible: !document.getElementById('settingsHome').hidden
  })`);
  if (returned.group !== '' || !returned.homeVisible) fail('Escape did not return to settings home', returned);
  console.log(`settings groups: home ${state.height}px in a ${state.view}px sheet; version ${state.versionBig}; statuses ${JSON.stringify(state.status)}`);
}

// 修复手册第 08、14 项的验收：并发保存不覆盖、写盘失败回滚并可点击重试、重试不写回旧值、元数据版本行
async function checkSettingsWrites(window) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const page = (code) => window.webContents.executeJavaScript(code);
  const fail = (message, detail) => { throw new Error(`settings writes: ${message} ${JSON.stringify(detail)}`); };

  const meta = await page(`document.getElementById('appMeta').textContent`);
  if (!/^Glaudex · v\d/.test(meta)) fail('version line should come from app metadata', meta);

  const toggle = (id) => page(`(() => { const box = document.getElementById(${JSON.stringify(id)}); box.click(); return box.checked; })()`);
  const checked = (id) => page(`document.getElementById(${JSON.stringify(id)}).checked`);

  await openGroup(window, 'prov');
  if (await page("Boolean(document.querySelector('#qwenKeyRow, #qwenKey'))")) fail('unexpected Qwen key field', {});
  qaSave.delayNext = 170;
  for (const [id, value] of [['monthlyBudget', '65'], ['deepseekDir', '/test/dsh'], ['glmDir', '/test/glm']]) {
    await page(`document.getElementById('${id}').focus()`);
    await window.webContents.insertText(value);
    await page(`document.getElementById('${id}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`);
  }
  await wait(500);
  if (Number(settings.monthlyBudget) !== 65 || settings.harnessDirs?.deepseek !== '/test/dsh'
    || settings.harnessDirs?.glm !== '/test/glm') fail('budget or nested directory save', settings.harnessDirs);

  qaSave.delayNext = 500;
  await openGroup(window, 'gen');
  const loginWanted = await toggle('openAtLogin');
  await wait(60);
  await openGroup(window, 'panel');
  const hotkeyWanted = await toggle('hotkeyEnabled');
  await wait(250);
  if (await checked('openAtLogin') !== loginWanted || await checked('hotkeyEnabled') !== hotkeyWanted) fail('UI jumped back while saving', {});
  await wait(700);
  if (settings.openAtLogin !== loginWanted || settings.hotkeyEnabled !== hotkeyWanted) fail('a delayed save rolled back the other field', { openAtLogin: settings.openAtLogin, hotkeyEnabled: settings.hotkeyEnabled });
  if (await checked('openAtLogin') !== loginWanted || await checked('hotkeyEnabled') !== hotkeyWanted) fail('UI does not show both saved fields', {});

  await openGroup(window, 'prov');
  qaSave.delayNext = 400;
  const claudeWanted = await toggle('claudeEnabled');
  const kimiWanted = await toggle('kimiEnabled');
  await wait(900);
  if (settings.providerSettings.claude.enabled !== claudeWanted || settings.providerSettings.kimi.enabled !== kimiWanted) fail('platform toggles rolled each other back', settings.providerSettings);

  await openGroup(window, 'panel');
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
