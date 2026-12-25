const I18N = window.CMM_I18N;
const PROVIDERS = window.CMM_PROVIDERS;

for (const id of PROVIDERS.HARNESS_IDS) {
  const meta = PROVIDERS.PROVIDER_BY_ID[id];
  const row = document.createElement('div');
  row.innerHTML = '<label class="setting-row switch-row"><span><strong>' + meta.label +
    '</strong><small data-i18n="' + meta.hintKey + '"></small><small class="detection" id="' + id +
    'Detected"></small></span><input type="checkbox" id="' + id + 'Enabled"><span class="switch"></span></label>' +
    '<div hidden id="' + id + 'KeyRow"><div class="setting-row key-row"><span><strong data-i18n="apiKey"></strong>' +
    '<small data-i18n="apiKeyHint"></small></span><span class="key-field"><input class="key-input" type="password" ' +
    'aria-label="' + meta.label + ' API Key" autocomplete="off" data-empty-placeholder="API Key" id="' + id +
    'Key"><button class="key-clear" hidden data-i18n="apiKeyClear" id="' + id + 'KeyClear"></button></span></div>' +
    (id === 'glm' ? '<button type="button" class="link-button" id="glmImport" data-i18n="glmImport"></button>' : '') +
    (id === 'deepseek' ? '<label class="setting-row"><strong data-i18n="budgetLabel"></strong><span class="key-field">' +
    '<input class="key-input" type="number" min="0" step="0.01" id="monthlyBudget" placeholder="0">' +
    '<select id="budgetCurrency"><option>CNY</option><option>USD</option></select></span></label>' : '') +
    (['deepseek', 'glm'].includes(id) ? '<label class="setting-row"><strong data-i18n="logPath"></strong>' +
    '<input class="key-input" id="' + id + 'Dir" placeholder="/path/to/logs"></label>' : '') + '</div>';
  if (!meta.apiKey) {
    const clear = row.querySelector('.key-clear');
    row.querySelector('#' + id + 'KeyRow').replaceWith(clear);
  }
  document.getElementById('harnessRows').append(row);
}

const els = {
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
  groups: [...document.querySelectorAll('details[data-group]')],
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
let scrollEdgeLock = null;
let mobileRenderToken = 0;
let cloudSyncRenderToken = 0;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function T(key, params) {
  return I18N.t(els.language.value, key, params);
}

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
for (const input of [els.webhookUrl, ...document.querySelectorAll('#monthlyBudget, #deepseekDir, #glmDir'), ...Object.values(providerEls).map(row => row.key)]) {
  input?.addEventListener('keydown', event => {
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

document.getElementById('glmImport').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await window.codexMeter.importGlmKey();
    if (result.settings) receiveSettings(result.settings);
    if (!failedPatch) els.saveState.textContent = result.ok ? T('synced') : result.error;
  } catch {
    if (!failedPatch) els.saveState.textContent = T('errKeychainWrite');
  } finally { button.disabled = false; }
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
  els.updateAction.textContent = update.available ? T('updateOpen') : T('updateCheckNow');
  els.updateAction.disabled = update.status === 'checking';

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
els.scroll.addEventListener('wheel', handleSettingsWheel, { passive: true });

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

// ---- 一二级折叠（3.0.3）：默认全部收起、一屏放完；展开了哪些组记在本机（localStorage），下次打开设置还是这样。 ----
const GROUP_STATE_KEY = 'glaudex.settings.groups';

function restoreGroups() {
  let saved = null;
  try {
    saved = JSON.parse(window.localStorage.getItem(GROUP_STATE_KEY) || 'null');
  } catch {
    saved = null;
  }
  for (const group of els.groups) {
    const id = group.dataset.group;
    if (saved && typeof saved[id] === 'boolean') group.open = saved[id];
    group.addEventListener('toggle', saveGroups);
  }
}

function saveGroups() {
  const state = Object.fromEntries(els.groups.map((group) => [group.dataset.group, group.open]));
  try {
    window.localStorage.setItem(GROUP_STATE_KEY, JSON.stringify(state));
  } catch {
    // 存不了就算了，下次按默认展开。
  }
}
restoreGroups();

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

// 每组标题右边那一行：收起时一眼看到这一组现在是什么状态（展开后由样式藏起来）。
function renderGroupStatus(settings) {
  const sep = ' · ';
  const list = (items) => items.join(T('grpListSep'));
  setGroupStatus('general', [optionText(els.language), optionText(els.appearance), els.openAtLogin.checked ? T('grpLogin') : '']
    .filter(Boolean).join(sep));
  setGroupStatus('panel', countOf([els.autoHideWithMenuBar, els.autoSwitchProvider, els.hotkeyEnabled]));

  const webhook = String(settings.webhookUrl || '').trim();
  const terms = els.alertThresholds.value === '0' ? T('grpExhaustedOnly') : optionText(els.alertThresholds);
  setGroupStatus('alerts', els.notificationsEnabled.checked
    ? [T('grpOn'), terms, webhook ? T('grpPush') : ''].filter(Boolean).join(sep)
    : T('grpOff'));
  setGroupStatus('alertsMore', countOf([els.paceAlertsEnabled, els.creditExpiryAlerts, els.weeklyResetReminder]));
  let host = '';
  try {
    host = webhook ? new URL(webhook).hostname : '';
  } catch {
    host = webhook;
  }
  setGroupStatus('webhook', host || T('grpNotSet'));

  const names = Object.fromEntries(PROVIDERS.PROVIDERS.map(p => [p.id, p.switchLabel]));
  const enabled = (ids) => ids.filter((id) => providerEls[id]?.enabled?.checked).map((id) => names[id] || id);
  setGroupStatus('providers', list(['GPT', ...enabled(PROVIDERS.OPTIONAL_PROVIDER_IDS)]));
  const more = enabled(PROVIDERS.OPTIONAL_PROVIDER_IDS.filter((id) => id !== 'claude' && id !== 'antigravity'));
  setGroupStatus('moreProviders', more.length ? list(more) : T('grpOff'));

  setGroupStatus('mobile', els.mobileEnabled.checked ? [T('grpOn'), optionText(els.mobileListenScope)].join(sep) : T('grpOff'));
  setGroupStatus('cloud', els.cloudSyncEnabled.checked ? T('grpOn') : T('grpOff'));
  const update = settings.update || {};
  setGroupStatus('updates', update.available && update.latest?.version
    ? T('grpUpdateAvailable', { version: update.latest.version })
    : (update.current || appVersion ? `v${update.current || appVersion}` : ''));
  setGroupStatus('tools', T('grpToolsStatus'));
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
  cloud.hidden = cloud.inert = !settings.cloudSyncAvailable;
  els.cloudSyncEnabled.checked = Boolean(settings.cloudSyncAvailable && settings.cloudSyncEnabled);
  if (document.activeElement !== els.cloudSyncServerUrl) {
    els.cloudSyncServerUrl.value = settings.cloudSyncServerUrl || '';
  }
  const providerSettings = settings.providerSettings || {};
  for (const field of ['monthlyBudget', 'budgetCurrency', 'deepseekDir', 'glmDir']) {
    const input = document.getElementById(field);
    const id = field.replace(/Dir$/, '');
    if (input !== document.activeElement) input.value = field.endsWith('Dir')
      ? settings.harnessDirs?.[id] || '' : settings[field] || (field === 'budgetCurrency' ? 'CNY' : '');
    input.onchange = () => updateSetting(field.endsWith('Dir')
      ? { harnessDirs: { [id]: input.value.trim() } } : { [field]: input.value });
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
    if (id === 'glm') document.getElementById('glmImport').hidden = stored;
    if (controls.keyRow) controls.keyRow.hidden = !controls.enabled.checked;
  }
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
// 前一笔还没回来时又改了别的：用回来的已保存状态重画时，把还在路上的改动叠上去，界面上不会先跳回去。
// 写盘失败：界面回到已保存的值，状态栏写「保存失败 · 点此重试」，点一下把没存上的改动再发一次。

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

// 没存上的改动里去掉这一次已经存好的字段：之后再重试，不会把用户后来改过的值写回旧的（3.0.3 修）。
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
  // 前面还有没存上的改动时，失败状态（可点重试）留着，不然那一笔就再也没机会重试了。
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
  // 重新生成二维码期间不能留着上一个网络的旧码。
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
  document.title = T('settingsTitle', { name: appName });
  document.documentElement.lang = I18N.normalizeLanguage(language);
  els.i18n.forEach((node) => {
    node.textContent = T(node.dataset.i18n, { name: appName });
  });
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
  // 重画时别把「保存失败 · 点此重试」或「正在保存」盖成「已同步」（主进程随时会推来新状态，例如手机联动的运行状态）。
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
