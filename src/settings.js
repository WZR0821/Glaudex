const I18N = window.CMM_I18N;
const PROVIDERS = window.CMM_PROVIDERS;

// 生成 5 家附加平台（Kimi / DeepSeek / GLM / Qwen / MiniMax）配置行
for (const id of PROVIDERS.HARNESS_IDS) {
  const meta = PROVIDERS.PROVIDER_BY_ID[id];
  const row = document.createElement('div');
  row.className = 'harness-item';
  row.innerHTML =
    '<label class="si sw-row" for="' + id + 'Enabled"><span><strong>' + meta.label +
    '</strong><small data-i18n="' + meta.hintKey + '"></small><small class="harness-detect" id="' + id +
    'Detected"></small></span><input class="sr-check" type="checkbox" id="' + id +
    'Enabled"><i class="sw" aria-hidden="true"></i></label>' +
    '<div class="harness-extra" hidden id="' + id + 'KeyRow">' +
      '<div class="harness-field">' +
        '<label for="' + id + 'Key" data-i18n="apiKey"></label>' +
        '<div class="ip">' +
          '<input class="set-input" type="password" aria-label="' + meta.label + ' API Key" autocomplete="off" data-empty-placeholder="API Key" id="' + id + 'Key">' +
          '<button type="button" class="set-btn-sm key-clear" hidden data-i18n="apiKeyClear" id="' + id + 'KeyClear"></button>' +
        '</div>' +
      '</div>' +
      (id === 'glm' ? '<button type="button" class="link-btn" id="glmImport" data-i18n="glmImport"></button>' : '') +
      (id === 'deepseek' ? (
        '<div class="harness-field">' +
          '<label for="monthlyBudget" data-i18n="budgetLabel"></label>' +
          '<div class="ip">' +
            '<input class="set-input" type="number" min="0" step="0.01" id="monthlyBudget" placeholder="0">' +
            '<select id="budgetCurrency"><option>CNY</option><option>USD</option></select>' +
          '</div>' +
        '</div>'
      ) : '') +
      (['deepseek', 'glm'].includes(id) ? (
        '<div class="harness-field">' +
          '<label for="' + id + 'Dir" data-i18n="logPath"></label>' +
          '<input class="set-input" id="' + id + 'Dir" placeholder="/path/to/logs">' +
        '</div>'
      ) : '') +
    '</div>';
  if (!meta.apiKey) {
    const clear = row.querySelector('.key-clear');
    row.querySelector('#' + id + 'KeyRow').replaceWith(clear);
  }
  document.getElementById('harnessRows').append(row);
}

const GROUP_TITLES = {
  gen: 'grpGeneral',
  panel: 'uiSetGroupPanel',
  alert: 'uiSetGroupAlert',
  prov: 'uiSetGroupProv',
  phone: 'uiSetGroupPhone',
  more: 'uiSetGroupMore'
};

const els = {
  app: document.getElementById('settingsApp'),
  back: document.getElementById('settingsBack'),
  title: document.getElementById('settingsTitle'),
  home: document.getElementById('settingsHome'),
  versionBig: document.getElementById('appVersionBig'),
  versionState: document.getElementById('appVersionState'),
  language: document.getElementById('language'),
  openAtLogin: document.getElementById('openAtLogin'),
  autoHideWithMenuBar: document.getElementById('autoHideWithMenuBar'),
  autoSwitchProvider: document.getElementById('autoSwitchProvider'),
  notificationsEnabled: document.getElementById('notificationsEnabled'),
  alertThresholds: document.getElementById('alertThresholds'),
  paceAlertsEnabled: document.getElementById('paceAlertsEnabled'),
  creditExpiryAlerts: document.getElementById('creditExpiryAlerts'),
  weeklyResetReminder: document.getElementById('weeklyResetReminder'),
  updateCheckEnabled: document.getElementById('updateCheckEnabled'),
  updateStatus: document.getElementById('updateStatus'),
  updateAction: document.getElementById('updateAction'),
  updateActionLabel: document.getElementById('updateActionLabel'),
  priceAutoUpdate: document.getElementById('priceAutoUpdate'),
  priceStatus: document.getElementById('priceStatus'),
  copyDiagnostics: document.getElementById('copyDiagnostics'),
  webhookUrl: document.getElementById('webhookUrl'),
  webhookHint: document.getElementById('webhookHint'),
  testWebhook: document.getElementById('testWebhook'),
  appearance: document.getElementById('appearance'),
  mobileListenScope: document.getElementById('mobileListenScope'),
  hotkeyEnabled: document.getElementById('hotkeyEnabled'),
  mobileEnabled: document.getElementById('mobileEnabled'),
  mobileDetails: document.getElementById('mobileDetails'),
  mobileQr: document.getElementById('mobileQr'),
  mobileQrPlaceholder: document.getElementById('mobileQrPlaceholder'),
  mobileStatus: document.getElementById('mobileStatus'),
  mobileStatusHint: document.getElementById('mobileStatusHint'),
  mobileLink: document.getElementById('mobileLink'),
  openMobile: document.getElementById('openMobile'),
  copyMobileLink: document.getElementById('copyMobileLink'),
  rotateMobileToken: document.getElementById('rotateMobileToken'),
  tailscaleAction: document.getElementById('tailscaleAction'),
  tailscaleTitle: document.getElementById('tailscaleTitle'),
  tailscaleHint: document.getElementById('tailscaleHint'),
  tailscaleState: document.getElementById('tailscaleState'),
  cloudSyncEnabled: document.getElementById('cloudSyncEnabled'),
  cloudSyncServerUrl: document.getElementById('cloudSyncServerUrl'),
  cloudSyncDetails: document.getElementById('cloudSyncDetails'),
  cloudSyncQr: document.getElementById('cloudSyncQr'),
  cloudSyncQrPlaceholder: document.getElementById('cloudSyncQrPlaceholder'),
  cloudSyncStatus: document.getElementById('cloudSyncStatus'),
  cloudSyncStatusHint: document.getElementById('cloudSyncStatusHint'),
  openCloudSync: document.getElementById('openCloudSync'),
  copyCloudSyncLink: document.getElementById('copyCloudSyncLink'),
  copyCloudSyncRecovery: document.getElementById('copyCloudSyncRecovery'),
  pushCloudSync: document.getElementById('pushCloudSync'),
  resetCloudSync: document.getElementById('resetCloudSync'),
  saveState: document.getElementById('saveState'),
  appMeta: document.getElementById('appMeta'),
  refreshData: document.getElementById('refreshData'),
  openRadar: document.getElementById('openRadar'),
  showApp: document.getElementById('showApp'),
  quitApp: document.getElementById('quitApp'),
  scroll: document.querySelector('.settings-scroll'),
  groupPages: [...document.querySelectorAll('[data-group-page]')],
  groupButtons: [...document.querySelectorAll('[data-open-group]')],
  segmented: [...document.querySelectorAll('[data-seg-for]')],
  i18n: [...document.querySelectorAll('[data-i18n]')]
};

const providerEls = Object.fromEntries(PROVIDERS.OPTIONAL_PROVIDER_IDS.map((id) => [id, {
  enabled: document.getElementById(`${id}Enabled`),
  key: document.getElementById(`${id}Key`),
  keyClear: document.getElementById(`${id}KeyClear`),
  keyRow: document.getElementById(`${id}KeyRow`)
}]));

let currentSettings = null;
// 第 08 项：最后一次从主进程拿到的已保存状态、还在路上的改动、没存上的改动。
let savedSettings = null;
let inFlightPatches = [];
let failedPatch = null;
let appVersion = '';
let appName = 'Glaudex';
let activeGroup = '';
let scrollEdgeLock = null;
let mobileRenderToken = 0;
let cloudSyncRenderToken = 0;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function T(key, params) {
  return I18N.t(els.language.value, key, params);
}

// ---- 首页 ↔ 二级页面导航 ----
function setActiveGroup(groupId) {
  const next = GROUP_TITLES[groupId] ? groupId : '';
  activeGroup = next;
  els.app.dataset.group = next;
  els.home.hidden = Boolean(next);
  els.back.hidden = !next;
  for (const page of els.groupPages) {
    page.hidden = page.dataset.groupPage !== next;
  }
  updateHeaderTitle();
  if (els.scroll) els.scroll.scrollTop = 0;
}

function updateHeaderTitle() {
  const key = activeGroup ? GROUP_TITLES[activeGroup] : 'title';
  els.title.textContent = T(key, { name: appName });
  els.back.setAttribute('aria-label', T('uiBack'));
}

for (const btn of els.groupButtons) {
  btn.addEventListener('click', () => setActiveGroup(btn.dataset.openGroup));
}
els.back.addEventListener('click', () => setActiveGroup(''));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && activeGroup) {
    event.preventDefault();
    setActiveGroup('');
  }
});

// ---- 分段控件与隐藏 <select> 双向同步 ----
function syncSegmentedControls() {
  for (const seg of els.segmented) {
    const select = document.getElementById(seg.dataset.segFor);
    if (!select) continue;
    for (const btn of seg.querySelectorAll('button[data-val]')) {
      const on = btn.dataset.val === select.value;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
}

for (const seg of els.segmented) {
  seg.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-val]');
    if (!btn || !seg.contains(btn)) return;
    const select = document.getElementById(seg.dataset.segFor);
    if (!select || select.value === btn.dataset.val) return;
    select.value = btn.dataset.val;
    syncSegmentedControls();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

// ---- 控件监听 ----
els.language.addEventListener('change', () => updateSetting({ language: els.language.value }));
els.openAtLogin.addEventListener('change', () => updateSetting({ openAtLogin: els.openAtLogin.checked }));
els.autoHideWithMenuBar.addEventListener('change', () => updateSetting({ autoHideWithMenuBar: els.autoHideWithMenuBar.checked }));
els.autoSwitchProvider.addEventListener('change', () => updateSetting({ autoSwitchProvider: els.autoSwitchProvider.checked }));
els.notificationsEnabled.addEventListener('change', () => updateSetting({ notificationsEnabled: els.notificationsEnabled.checked }));
els.alertThresholds.addEventListener('change', () => updateSetting({ alertThresholds: els.alertThresholds.value }));
els.paceAlertsEnabled.addEventListener('change', () => updateSetting({ paceAlertsEnabled: els.paceAlertsEnabled.checked }));
els.creditExpiryAlerts.addEventListener('change', () => updateSetting({ creditExpiryAlerts: els.creditExpiryAlerts.checked }));
els.weeklyResetReminder.addEventListener('change', () => updateSetting({ weeklyResetReminder: els.weeklyResetReminder.checked }));
els.updateCheckEnabled.addEventListener('change', () => updateSetting({ updateCheckEnabled: els.updateCheckEnabled.checked }));
els.priceAutoUpdate.addEventListener('change', () => updateSetting({ priceAutoUpdate: els.priceAutoUpdate.checked }));
els.updateAction.addEventListener('click', handleUpdateAction);
els.copyDiagnostics.addEventListener('click', () => runAction('diagnosticsCopied', () => window.codexMeter.copyDiagnostics()));
for (const input of [els.webhookUrl, ...document.querySelectorAll('#monthlyBudget, #deepseekDir, #glmDir'), ...Object.values(providerEls).map((row) => row.key)]) {
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) input.blur();
  });
}
els.webhookUrl.addEventListener('change', () => updateSetting({ webhookUrl: els.webhookUrl.value.trim() }));
els.testWebhook.addEventListener('click', testWebhook);
els.appearance.addEventListener('change', () => updateSetting({ appearance: els.appearance.value }));
els.mobileListenScope.addEventListener('change', () => updateSetting({ mobileListenScope: els.mobileListenScope.value }));
els.hotkeyEnabled.addEventListener('change', () => updateSetting({ hotkeyEnabled: els.hotkeyEnabled.checked }));
els.mobileEnabled.addEventListener('change', () => updateSetting({ mobileEnabled: els.mobileEnabled.checked }));
els.cloudSyncEnabled.addEventListener('change', handleCloudSyncToggle);
els.cloudSyncServerUrl.addEventListener('change', handleCloudSyncServerChange);

for (const id of PROVIDERS.OPTIONAL_PROVIDER_IDS) {
  const controls = providerEls[id];
  controls.enabled?.addEventListener('change', () => updateProvider(id, { enabled: controls.enabled.checked }));
  // 密钥单独走钥匙串：输入框不回显已存的密钥，留空表示不改，清除用旁边的按钮。
  controls.key?.addEventListener('change', () => {
    const value = controls.key.value.trim();
    if (value) saveProviderKey(id, value);
  });
  controls.keyClear?.addEventListener('click', () => saveProviderKey(id, ''));
}

document.getElementById('glmImport')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await window.codexMeter.importGlmKey();
    if (result.settings) receiveSettings(result.settings);
    if (!failedPatch) els.saveState.textContent = result.ok ? T('synced') : result.error;
  } catch {
    if (!failedPatch) els.saveState.textContent = T('errKeychainWrite');
  } finally {
    button.disabled = false;
  }
});

async function saveProviderKey(id, value) {
  els.saveState.textContent = T('saving');
  const result = await window.codexMeter.setProviderKey(id, value);
  if (result?.settings) receiveSettings(result.settings);
  const controls = providerEls[id];
  if (controls.key && result?.ok) controls.key.value = '';
  els.saveState.textContent = result?.ok ? T('synced') : (result?.error || T('errKeychainWrite'));
}

async function handleUpdateAction() {
  if (currentSettings?.update?.available) {
    await window.codexMeter.openUpdate();
    return;
  }
  els.updateAction.disabled = true;
  try {
    receiveSettings(await window.codexMeter.checkUpdate());
  } catch (error) {
    els.updateStatus.textContent = T('updateFailed', { error: error.message });
  } finally {
    els.updateAction.disabled = currentSettings?.update?.status === 'checking';
  }
}

function renderUpdates(settings) {
  const update = settings.update || {};
  let status;
  if (update.status === 'checking') status = T('updateChecking');
  else if (update.available) status = T('updateAvailable', { version: update.latest.version, current: update.current });
  else if (update.status === 'error' && update.error) status = T('updateFailed', { error: update.error });
  else if (update.latest) status = T('updateCurrent', { version: update.current });
  else status = T('updateUnknown', { version: update.current || appVersion });
  els.updateStatus.textContent = status;
  if (els.updateActionLabel) {
    els.updateActionLabel.textContent = update.available ? T('updateOpen') : T('updateCheckNow');
  }
  els.updateAction.disabled = update.status === 'checking';

  // 顶部大版本号行：只有检查成功且确认没有新版时才写「已是最新版」；
  // 关了检查、检查失败或尚未检查过时只显示大版本号，避免误导用户。
  const ver = update.current || appVersion || '';
  const checkedUpToDate = update.status === 'ready' && !update.available && Boolean(update.latest?.version);
  if (els.versionBig) els.versionBig.textContent = ver || '--';
  if (els.versionState) {
    if (update.available && update.latest?.version) {
      els.versionState.textContent = T('uiSetVersionUpdate', { version: update.latest.version });
    } else if (checkedUpToDate) {
      els.versionState.textContent = T('uiSetVersionLatest');
    } else {
      els.versionState.textContent = '';
    }
  }

  const prices = settings.priceTable || {};
  let priceText = prices.source === 'litellm'
    ? T('priceSourceLitellm', { date: prices.asOf, count: prices.models })
    : T('priceSourceBuiltin', { date: prices.asOf || '--' });
  if (prices.enabled && prices.error) priceText += ` · ${T('priceSourceError', { error: prices.error })}`;
  els.priceStatus.textContent = priceText;
}

function updateProvider(id, patch) {
  return updateSetting({ providerSettings: { [id]: patch } });
}

els.refreshData.addEventListener('click', refreshData);
els.openRadar.addEventListener('click', () => runAction('opened', () => window.codexMeter.openRadar()));
els.showApp.addEventListener('click', () => runAction('opened', () => window.codexMeter.showAppInFolder()));
els.quitApp.addEventListener('click', () => window.codexMeter.quitApp());
els.openMobile.addEventListener('click', () => runAction('opened', () => window.codexMeter.openMobile()));
els.copyMobileLink.addEventListener('click', () => runAction('mobileCopied', () => window.codexMeter.copyMobileLink('tailscale')));
els.rotateMobileToken.addEventListener('click', rotateMobileToken);
els.tailscaleAction.addEventListener('click', handleTailscaleAction);
els.openCloudSync.addEventListener('click', () => runCloudSyncAction('opened', () => window.codexMeter.openCloudSync()));
els.copyCloudSyncLink.addEventListener('click', () => runCloudSyncAction('cloudSyncCopied', () => window.codexMeter.copyCloudSyncLink()));
els.copyCloudSyncRecovery.addEventListener('click', () => runCloudSyncAction('cloudSyncCopied', () => window.codexMeter.copyCloudSyncRecovery()));
els.pushCloudSync.addEventListener('click', () => runCloudSyncAction('synced', async () => {
  currentSettings = await window.codexMeter.pushCloudSync();
  receiveSettings(currentSettings);
}));
els.resetCloudSync.addEventListener('click', resetCloudSyncPairing);
els.scroll?.addEventListener('wheel', handleSettingsWheel, { passive: true });

// 主进程推来的总是已保存的状态；还在路上的改动叠在上面再画。
function receiveSettings(snapshot) {
  savedSettings = snapshot;
  render(withPendingChanges(snapshot));
}
window.codexMeter.onSettings(receiveSettings);
window.codexMeter.getSettings().then(receiveSettings);

// 版本行的软件名取自应用元数据（第 14 项），不在文案里写死。
Promise.all([
  window.codexMeter.getVersion(),
  window.codexMeter.getAppName?.() ?? Promise.resolve('')
]).then(([version, name]) => {
  appVersion = version || '';
  appName = name || appName;
  applyLanguage(els.language.value);
});

function setGroupStatus(id, text) {
  const node = document.getElementById(`${id}GroupStatus`);
  if (!node) return;
  node.textContent = text || '';
  node.title = text || '';
}

function optionText(select) {
  return select.selectedOptions?.[0]?.textContent?.trim() || '';
}

function countOf(boxes) {
  return T('grpCountOf', { n: boxes.filter((box) => box.checked).length, total: boxes.length });
}

// 首页六组下方的一行小字摘要
function renderGroupStatus(settings) {
  const sep = ' · ';
  const list = (items) => items.join(T('grpListSep'));
  setGroupStatus('general', [optionText(els.language), optionText(els.appearance), els.openAtLogin.checked ? T('grpLogin') : '']
    .filter(Boolean).join(sep));

  const panelSummary = els.hotkeyEnabled.checked
    ? T('uiHotkeyOnStatus')
    : countOf([els.autoHideWithMenuBar, els.autoSwitchProvider, els.hotkeyEnabled]);
  setGroupStatus('panel', panelSummary);

  const webhook = String(settings.webhookUrl || '').trim();
  const terms = els.alertThresholds.value === '0' ? T('grpExhaustedOnly') : optionText(els.alertThresholds);
  setGroupStatus('alerts', els.notificationsEnabled.checked
    ? [terms, webhook ? T('grpPush') : ''].filter(Boolean).join(sep)
    : T('grpOff'));

  const names = Object.fromEntries(PROVIDERS.PROVIDERS.map((p) => [p.id, p.switchLabel]));
  const enabled = (ids) => ids.filter((id) => providerEls[id]?.enabled?.checked).map((id) => names[id] || id);
  setGroupStatus('providers', list(['GPT', ...enabled(PROVIDERS.OPTIONAL_PROVIDER_IDS)]));

  setGroupStatus('mobile', els.mobileEnabled.checked ? [T('grpOn'), optionText(els.mobileListenScope)].join(sep) : T('grpOff'));

  const update = settings.update || {};
  const ver = update.current || appVersion;
  const checkedUpToDate = update.status === 'ready' && !update.available && Boolean(update.latest?.version);
  const moreStatus = update.available && update.latest?.version
    ? T('grpUpdateAvailable', { version: update.latest.version })
    : checkedUpToDate && ver
      ? `${ver} · ${T('uiSetVersionLatest')}`
      : (ver || T('grpToolsStatus'));
  setGroupStatus('more', moreStatus);
}

function render(settings) {
  currentSettings = settings;
  els.language.value = I18N.normalizeLanguage(settings.language);
  els.openAtLogin.checked = Boolean(settings.openAtLogin);
  els.autoHideWithMenuBar.checked = Boolean(settings.autoHideWithMenuBar);
  els.autoSwitchProvider.checked = Boolean(settings.autoSwitchProvider);
  els.notificationsEnabled.checked = Boolean(settings.notificationsEnabled);
  els.alertThresholds.value = settings.alertThresholds || '20,5';
  els.paceAlertsEnabled.checked = settings.paceAlertsEnabled !== false;
  els.creditExpiryAlerts.checked = settings.creditExpiryAlerts !== false;
  els.weeklyResetReminder.checked = settings.weeklyResetReminder !== false;
  els.updateCheckEnabled.checked = settings.updateCheckEnabled !== false;
  els.priceAutoUpdate.checked = settings.priceAutoUpdate !== false;
  if (document.activeElement !== els.webhookUrl) els.webhookUrl.value = settings.webhookUrl || '';
  els.appearance.value = settings.appearance || 'light';
  els.mobileListenScope.value = settings.mobileListenScope === 'local' ? 'local' : 'tailscale';
  els.hotkeyEnabled.checked = Boolean(settings.hotkeyEnabled);
  els.mobileEnabled.checked = Boolean(settings.mobileEnabled);

  const cloud = document.querySelector('.cloud-sync-section');
  if (cloud) cloud.hidden = cloud.inert = !settings.cloudSyncAvailable;
  els.cloudSyncEnabled.checked = Boolean(settings.cloudSyncAvailable && settings.cloudSyncEnabled);
  if (document.activeElement !== els.cloudSyncServerUrl) {
    els.cloudSyncServerUrl.value = settings.cloudSyncServerUrl || '';
  }

  const providerSettings = settings.providerSettings || {};
  for (const field of ['monthlyBudget', 'budgetCurrency', 'deepseekDir', 'glmDir']) {
    const input = document.getElementById(field);
    if (!input) continue;
    const id = field.replace(/Dir$/, '');
    if (input !== document.activeElement) {
      input.value = field.endsWith('Dir')
        ? settings.harnessDirs?.[id] || ''
        : settings[field] || (field === 'budgetCurrency' ? 'CNY' : '');
    }
    input.onchange = () => updateSetting(field.endsWith('Dir')
      ? { harnessDirs: { [id]: input.value.trim() } }
      : { [field]: input.value });
  }
  for (const id of PROVIDERS.OPTIONAL_PROVIDER_IDS) {
    const controls = providerEls[id];
    if (!controls.enabled) continue;
    controls.enabled.checked = Boolean(providerSettings[id]?.enabled);
    const stored = Boolean(providerSettings[id]?.apiKeyStored);
    if (controls.key) {
      if (document.activeElement !== controls.key) controls.key.value = '';
      controls.key.dataset.stored = stored ? 'true' : 'false';
    }
    if (controls.keyClear) controls.keyClear.hidden = !stored;
    if (id === 'glm') {
      const imp = document.getElementById('glmImport');
      if (imp) imp.hidden = stored;
    }
    if (controls.keyRow) controls.keyRow.hidden = !controls.enabled.checked;
  }

  syncSegmentedControls();
  applyLanguage(els.language.value);
  renderMobile(settings);
  if (settings.cloudSyncAvailable) renderCloudSync(settings);
}

async function handleCloudSyncToggle() {
  const enabled = els.cloudSyncEnabled.checked;
  if (enabled && !els.cloudSyncServerUrl.value.trim()) {
    els.cloudSyncEnabled.checked = false;
    els.saveState.textContent = T('cloudSyncUnconfigured');
    return;
  }
  els.saveState.textContent = T('saving');
  try {
    currentSettings = await window.codexMeter.configureCloudSync({
      enabled,
      serverUrl: els.cloudSyncServerUrl.value.trim()
    });
    receiveSettings(currentSettings);
    els.saveState.textContent = T('synced');
  } catch (error) {
    els.cloudSyncEnabled.checked = Boolean(currentSettings?.cloudSyncEnabled);
    els.saveState.textContent = error.message || T('cloudSyncError');
  }
}

async function handleCloudSyncServerChange() {
  const serverUrl = els.cloudSyncServerUrl.value.trim();
  if (!currentSettings?.cloudSyncEnabled) {
    await updateSetting({ cloudSyncServerUrl: serverUrl });
    return;
  }
  els.saveState.textContent = T('saving');
  try {
    currentSettings = await window.codexMeter.configureCloudSync({ enabled: true, serverUrl });
    receiveSettings(currentSettings);
    els.saveState.textContent = T('synced');
  } catch (error) {
    els.saveState.textContent = error.message || T('cloudSyncError');
  }
}

async function runCloudSyncAction(statusKey, action) {
  els.saveState.textContent = T('refreshing');
  try {
    await action();
    els.saveState.textContent = T(statusKey);
  } catch (error) {
    els.saveState.textContent = error.message || T('cloudSyncError');
  }
  restoreSaveState(1600);
}

async function resetCloudSyncPairing() {
  if (!window.confirm(T('cloudSyncResetConfirm'))) return;
  await runCloudSyncAction('synced', async () => {
    currentSettings = await window.codexMeter.resetCloudSync();
    receiveSettings(currentSettings);
  });
}

// 修复手册第 08 项：只把这一次改的字段发给主进程（平台开关按平台 id 发），主进程排队合并、原子写盘后才回已保存的状态。
function mergePatch(base, patch) {
  const next = { ...(base || {}), ...patch };
  if (patch?.harnessDirs) next.harnessDirs = { ...base?.harnessDirs, ...patch.harnessDirs };
  if (base?.providerSettings || patch?.providerSettings) {
    next.providerSettings = { ...(base?.providerSettings || {}) };
    for (const [id, value] of Object.entries(patch?.providerSettings || {})) {
      next.providerSettings[id] = { ...(next.providerSettings[id] || {}), ...value };
    }
  }
  return next;
}

function withPendingChanges(snapshot) {
  return inFlightPatches.reduce((view, job) => mergePatch(view, job.patch), snapshot);
}

function withoutSaved(pending, saved) {
  if (!pending) return null;
  const next = { ...pending };
  for (const key of Object.keys(saved || {})) {
    if (key !== 'providerSettings' && key !== 'harnessDirs') delete next[key];
  }
  if (pending.harnessDirs && saved?.harnessDirs) {
    next.harnessDirs = { ...pending.harnessDirs };
    for (const id of Object.keys(saved.harnessDirs)) delete next.harnessDirs[id];
    if (!Object.keys(next.harnessDirs).length) delete next.harnessDirs;
  }
  if (pending.providerSettings && saved?.providerSettings) {
    const providers = {};
    for (const [id, value] of Object.entries(pending.providerSettings)) {
      const rest = { ...value };
      for (const field of Object.keys(saved.providerSettings[id] || {})) delete rest[field];
      if (Object.keys(rest).length) providers[id] = rest;
    }
    if (Object.keys(providers).length) next.providerSettings = providers;
    else delete next.providerSettings;
  }
  return Object.keys(next).length ? next : null;
}

async function updateSetting(patch) {
  const job = { patch };
  inFlightPatches.push(job);
  if (!failedPatch) setSaveFailed(false);
  if (!failedPatch) els.saveState.textContent = T('saving');
  try {
    const snapshot = await window.codexMeter.updateSettings(patch);
    inFlightPatches = inFlightPatches.filter((item) => item !== job);
    failedPatch = withoutSaved(failedPatch, patch);
    savedSettings = snapshot;
    render(withPendingChanges(snapshot));
    setSaveFailed(Boolean(failedPatch));
    if (!inFlightPatches.length && !failedPatch) els.saveState.textContent = T('synced');
    return true;
  } catch {
    inFlightPatches = inFlightPatches.filter((item) => item !== job);
    failedPatch = mergePatch(failedPatch, patch);
    const base = savedSettings || currentSettings;
    if (base) render(withPendingChanges(base));
    setSaveFailed(true);
    return false;
  }
}

function setSaveFailed(failed) {
  els.saveState.classList.toggle('failed', failed);
  if (failed) {
    els.saveState.textContent = T('settingsSaveFailed');
    els.saveState.setAttribute('role', 'button');
    els.saveState.tabIndex = 0;
  } else {
    els.saveState.removeAttribute('role');
    els.saveState.removeAttribute('tabindex');
  }
}

function retryFailedSave() {
  if (!failedPatch || !els.saveState.classList.contains('failed')) return;
  const patch = failedPatch;
  failedPatch = null;
  updateSetting(patch);
}
els.saveState.addEventListener('click', retryFailedSave);
els.saveState.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  retryFailedSave();
});

async function testWebhook() {
  const url = els.webhookUrl.value.trim();
  if (!url) {
    els.saveState.textContent = T('webhookInvalid');
    return;
  }
  els.testWebhook.disabled = true;
  els.saveState.textContent = T('refreshing');
  try {
    if (url !== (currentSettings?.webhookUrl || '') && !await updateSetting({ webhookUrl: url })) return;
    const result = await window.codexMeter.testWebhook(url);
    els.saveState.textContent = result?.ok ? T('webhookSent') : (result?.error || T('webhookFailed'));
  } catch (error) {
    els.saveState.textContent = error?.message || T('webhookFailed');
  } finally {
    els.testWebhook.disabled = false;
    restoreSaveState(2400);
  }
}

async function refreshData() {
  els.saveState.textContent = T('refreshing');
  await window.codexMeter.refresh();
  els.saveState.textContent = T('refreshed');
  restoreSaveState(1200);
}

async function runAction(statusKey, action) {
  await action();
  els.saveState.textContent = T(statusKey);
  restoreSaveState(1200);
}

async function rotateMobileToken() {
  els.saveState.textContent = T('saving');
  currentSettings = await window.codexMeter.rotateMobileToken();
  receiveSettings(currentSettings);
  els.saveState.textContent = T('mobileKeyRotated');
  restoreSaveState(1400);
}

async function handleTailscaleAction() {
  const runtime = currentSettings?.mobileRuntime || {};
  els.saveState.textContent = T('refreshing');
  els.tailscaleAction.disabled = true;
  try {
    if (!runtime.tailscaleInstalled) {
      await window.codexMeter.installTailscale();
      els.saveState.textContent = T('opened');
      return;
    }
    if (runtime.tailscaleState === 'not-configured') {
      const result = await window.codexMeter.configureTailscale();
      currentSettings = result?.settings || await window.codexMeter.refreshTailscaleStatus();
    } else {
      currentSettings = await window.codexMeter.refreshTailscaleStatus();
    }
    receiveSettings(currentSettings);
    els.saveState.textContent = els.tailscaleState.textContent;
  } catch {
    els.saveState.textContent = T('tailscaleError');
  } finally {
    els.tailscaleAction.disabled = false;
  }
}

async function renderMobile(settings) {
  const token = ++mobileRenderToken;
  const enabled = Boolean(settings.mobileEnabled);
  const runtime = settings.mobileRuntime || {};
  els.mobileDetails.hidden = !enabled;
  if (!enabled) return;

  const address = runtime.remoteAccessUrl || runtime.localAccessUrl;
  const remoteReady = Boolean(runtime.remoteAccessUrl);
  const onlyLocal = settings.mobileListenScope === 'local';
  els.mobileStatus.textContent = runtime.error
    ? T('mobileError')
    : runtime.running
      ? T(remoteReady ? 'mobileRemoteReady' : 'mobileLocalReady')
      : T('mobileStopped');
  els.mobileStatusHint.textContent = runtime.error || T(remoteReady ? 'mobileRemoteHint'
    : onlyLocal ? 'mobilePreviewOnly' : 'tailscaleUnreachable');
  const changed = els.mobileLink.value !== (address || '');
  els.mobileLink.value = address || '';
  els.openMobile.disabled = !address;
  els.copyMobileLink.disabled = !remoteReady;
  els.tailscaleAction.hidden = onlyLocal;
  applyTailscaleState(runtime);

  if (changed) {
    els.mobileQr.removeAttribute('src');
    els.mobileQr.hidden = true;
    els.mobileQrPlaceholder.hidden = false;
  }
  const dataUrl = remoteReady ? await window.codexMeter.getMobileQr('tailscale') : null;
  if (token !== mobileRenderToken) return;
  if (dataUrl) {
    els.mobileQr.src = dataUrl;
    els.mobileQr.hidden = false;
    els.mobileQrPlaceholder.hidden = true;
  } else {
    els.mobileQr.removeAttribute('src');
    els.mobileQr.hidden = true;
    els.mobileQrPlaceholder.hidden = false;
  }
}

async function renderCloudSync(settings) {
  const token = ++cloudSyncRenderToken;
  const enabled = Boolean(settings.cloudSyncEnabled);
  const runtime = settings.cloudSyncRuntime || {};
  els.cloudSyncDetails.hidden = !enabled;
  if (!enabled) return;

  const statusKeys = {
    syncing: 'cloudSyncSyncing',
    ready: 'cloudSyncReady',
    error: 'cloudSyncError',
    disabled: 'cloudSyncDisabled'
  };
  els.cloudSyncStatus.textContent = T(statusKeys[runtime.status] || 'cloudSyncNever');
  els.cloudSyncStatusHint.textContent = runtime.error
    || (runtime.lastSyncedAt
      ? T('cloudSyncLast', { time: formatSettingsDateTime(runtime.lastSyncedAt) })
      : T('cloudSyncNever'));
  const configured = Boolean(runtime.configured);
  for (const button of [els.openCloudSync, els.copyCloudSyncLink, els.copyCloudSyncRecovery, els.pushCloudSync, els.resetCloudSync]) {
    button.disabled = !configured || runtime.status === 'syncing';
  }

  const dataUrl = await window.codexMeter.getCloudSyncQr();
  if (token !== cloudSyncRenderToken) return;
  if (dataUrl) {
    els.cloudSyncQr.src = dataUrl;
    els.cloudSyncQr.hidden = false;
    els.cloudSyncQrPlaceholder.hidden = true;
  } else {
    els.cloudSyncQr.removeAttribute('src');
    els.cloudSyncQr.hidden = true;
    els.cloudSyncQrPlaceholder.hidden = false;
  }
}

function formatSettingsDateTime(value) {
  const date = new Date(Number(value));
  if (Number.isNaN(date.getTime())) return '--';
  return new Intl.DateTimeFormat(els.language.value, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

function applyTailscaleState(runtime) {
  const state = runtime.tailscaleState || 'not-installed';
  const ready = state === 'ready';
  els.tailscaleAction.classList.toggle('ready', ready);
  if (!runtime.tailscaleInstalled) {
    els.tailscaleTitle.textContent = T('tailscaleInstall');
    els.tailscaleHint.textContent = T('tailscaleInstallHint');
    els.tailscaleState.textContent = T('tailscaleNotInstalled');
    return;
  }

  els.tailscaleTitle.textContent = ready ? T('mobileRemoteReady')
    : state === 'not-configured' ? T('tailscaleConfigure') : T('tailscaleCheck');
  els.tailscaleHint.textContent = ready ? T('mobileRemoteHint') : T('tailscaleConfigureHint');
  const labels = {
    ready: 'tailscaleReady',
    disconnected: 'tailscaleDisconnected',
    busy: 'tailscaleBusy',
    unreachable: 'tailscaleUnreachable',
    'needs-consent': 'tailscaleConsent',
    'not-configured': 'tailscaleNotConfigured',
    error: 'tailscaleError'
  };
  els.tailscaleState.textContent = T(labels[state] || 'tailscaleNotConfigured');
}

function applyLanguage(language) {
  const lang = I18N.normalizeLanguage(language);
  document.title = T('settingsTitle', { name: appName });
  document.documentElement.lang = lang;
  els.app.dataset.lang = lang === 'en-US' ? 'en' : lang === 'ja-JP' ? 'ja' : 'zh';
  els.i18n.forEach((node) => {
    node.textContent = T(node.dataset.i18n, { name: appName });
  });
  updateHeaderTitle();
  if (els.appMeta) {
    const subtitle = T('subtitle', { name: appName });
    els.appMeta.textContent = appVersion ? `${subtitle} · v${appVersion}` : subtitle;
  }
  for (const id of PROVIDERS.OPTIONAL_PROVIDER_IDS) {
    const detection = document.getElementById(id + 'Detected');
    const config = currentSettings?.providerSettings?.[id];
    if (detection) {
      const status = config?.apiKeyStored ? 'keyConfigured' : config?.detected?.configured ? 'localDetected' : 'localOnly';
      detection.textContent = T(status) + ' · ' + (config?.detected?.logs || T('noNativeLogs'));
      detection.classList.toggle('found', status !== 'localOnly' || Boolean(config?.detected?.logs));
    }
    const key = providerEls[id]?.key;
    if (key) key.placeholder = key.dataset.stored === 'true' ? T('apiKeyStoredPlaceholder') : key.dataset.emptyPlaceholder || '';
  }
  if (currentSettings) {
    renderUpdates(currentSettings);
    renderGroupStatus(currentSettings);
  }
  if (els.saveState.classList.contains('failed')) els.saveState.textContent = T('settingsSaveFailed');
  else els.saveState.textContent = inFlightPatches.length ? T('saving') : T('synced');
}

function handleSettingsWheel(event) {
  if (!els.scroll || els.scroll.scrollHeight <= els.scroll.clientHeight + 2) return;
  const atBottom = els.scroll.scrollTop + els.scroll.clientHeight >= els.scroll.scrollHeight - 2;
  const atTop = els.scroll.scrollTop <= 0;

  if (scrollEdgeLock === 'bottom' && (!atBottom || event.deltaY < 0)) scrollEdgeLock = null;
  if (scrollEdgeLock === 'top' && (!atTop || event.deltaY > 0)) scrollEdgeLock = null;

  if (event.deltaY > 0 && atBottom) triggerScrollEdge('bottom');
  if (event.deltaY < 0 && atTop) triggerScrollEdge('top');
}

function triggerScrollEdge(edge) {
  if (!els.scroll || scrollEdgeLock === edge) return;
  scrollEdgeLock = edge;
  if (reduceMotion.matches) return;
  const offset = edge === 'top' ? 2 : -2;
  els.scroll.animate([
    { transform: 'translateY(0)' },
    { transform: `translateY(${offset}px)`, offset: 0.42 },
    { transform: 'translateY(0)' }
  ], { duration: 260, easing: 'ease-out' });
}

let restoreTimer;
function restoreSaveState(delay) {
  const message = els.saveState.textContent;
  clearTimeout(restoreTimer);
  restoreTimer = setTimeout(() => {
    if (!inFlightPatches.length && !els.saveState.classList.contains('failed') && els.saveState.textContent === message) {
      els.saveState.textContent = T('synced');
    }
  }, delay);
}
