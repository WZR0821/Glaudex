const I18N = window.CMM_I18N;
const PROVIDERS = window.CMM_PROVIDERS;

// 首页色块和平台卡共用同一份配置，保存仍通过原有的开关和密钥控件。
const providerCards = new Map();
for (const meta of PROVIDERS.PROVIDERS) {
  const { id, apiKey, optional, label } = meta;
  const dot = document.createElement('button');
  dot.type = 'button';
  dot.dataset.provider = id;
  dot.disabled = !optional;
  dot.setAttribute('aria-label', label);
  dot.innerHTML = `<i></i><span>${meta.tag}</span>`;
  document.getElementById('providerDots').append(dot);

  const card = document.createElement('div');
  card.className = 'provider-card';
  card.dataset.provider = id;
  card.tabIndex = -1;
  for (const el of [dot, card]) {
    el.style.setProperty('--brand', meta.deepLight);
    el.style.setProperty('--night-brand', meta.deepDark);
    el.style.setProperty('--night-dot', meta.textDark);
  }
  const name = `<i class="provider-color"></i><span><strong>${label}</strong><small class="read-state"></small></span>`;
  card.innerHTML = optional
    ? `<label class="si sw-row" for="${id}Enabled">${name}
        <input class="sr-check" type="checkbox" id="${id}Enabled" aria-label="${label}">
        <i class="sw" aria-hidden="true"></i></label>`
    : `<div class="si">${name}<small data-i18n="setAlwaysOn"></small></div>`;
  if (PROVIDERS.HARNESS_IDS.includes(id)) {
    card.insertAdjacentHTML('beforeend', `<small class="harness-detect" hidden id="${id}Detected"></small>`);
    card.querySelector('input').setAttribute('aria-describedby', id + 'Detected');
  }
  if (apiKey) {
    card.insertAdjacentHTML('beforeend', `
      <div class="harness-extra" hidden id="${id}KeyRow">
        <div class="saved-key" hidden>
          <span data-i18n="setKeySaved"></span>
          <button type="button" class="link-btn" data-i18n="setReplace" aria-controls="${id}Key"></button>
          <button type="button" class="link-btn key-clear" hidden data-i18n="apiKeyClear" id="${id}KeyClear"></button>
        </div>
        <div class="key-entry">
          <input class="set-input" type="password" aria-label="${label} API Key" autocomplete="off" data-empty-placeholder="API Key" id="${id}Key">
          ${id === 'glm' ? '<button type="button" class="link-btn" id="glmImport" data-i18n="glmImport"></button>' : ''}
        </div>
        ${id === 'deepseek' ? `<div class="harness-field">
          <label for="monthlyBudget" data-i18n="budgetLabel"></label>
          <div class="ip">
            <input class="set-input" type="number" min="0" step="0.01" id="monthlyBudget" placeholder="0">
            <select id="budgetCurrency"><option>CNY</option><option>USD</option></select>
          </div>
        </div>` : ''}
        ${['deepseek', 'glm'].includes(id) ? `<div class="harness-field">
          <label for="${id}Dir" data-i18n="logPath"></label>
          <input class="set-input" id="${id}Dir" placeholder="/path/to/logs">
        </div>` : ''}
      </div>`);
  } else if (id === 'qwen') {
    // Qwen 没有输入框，但仍能清除旧版留下的密钥。
    card.insertAdjacentHTML('beforeend', '<button type="button" class="link-btn key-clear" hidden data-i18n="apiKeyClear" id="qwenKeyClear"></button>');
  }
  document.getElementById('harnessRows').append(card);
  providerCards.set(id, { card, dot, status: card.querySelector('.read-state') });
}

const GROUP_TITLES = {
  panel: 'setPanelLanguage',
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

const mobileHome = document.getElementById('homeMobileEnabled');
const webhookResult = document.getElementById('webhookResult');
for (const input of document.querySelectorAll('.sr-check')) input.setAttribute('role', 'switch');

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
const easing = 'cubic-bezier(.2,.8,.2,1)';
const heading = document.getElementById('settingsHeading');
const health = document.getElementById('settingsHealth');
let finishNavigation;
let returnFocus;
let firstIssue;

function groupName(id) {
  return els.home.querySelector(`[data-name="${id}"]`);
}

function updateHeaderTitle() {
  const key = activeGroup ? GROUP_TITLES[activeGroup] : 'title';
  els.title.textContent = T(key, { name: appName });
  els.back.setAttribute('aria-label', T('uiBack'));
  heading.querySelector('svg')?.remove();
  if (activeGroup) heading.prepend(groupName(activeGroup).querySelector('svg').cloneNode(true));
}

// 只复制标题。返回期间原页面在原位置淡出，不复制输入框或二维码。
function animateNavigation(from, to, page, leaving) {
  const end = to.getBoundingClientRect();
  const label = to.cloneNode(true);
  label.removeAttribute('id');
  label.querySelector('b').removeAttribute('id');
  label.classList.add('moving-label');
  label.setAttribute('aria-hidden', 'true');
  label.style.left = end.left + 'px';
  label.style.top = end.top + 'px';
  els.app.append(label);
  to.style.visibility = 'hidden';
  const timing = { duration: 220, easing };
  const move = label.animate([
    { transform: `translate(${from.left - end.left}px, ${from.top - end.top}px)`, color: leaving ? 'white' : 'var(--ink)' },
    { transform: 'none', color: leaving ? 'var(--ink)' : 'white' }
  ], timing);
  const frames = [
    { transform: 'translateX(24px)', opacity: 0 },
    { transform: 'none', opacity: 1 }
  ];
  const slide = page.animate(leaving ? frames.reverse() : frames, timing);
  // 先让旧页文字退去，再显出首页内容，避免两套文字同时叠在色块和白页上。
  const reveal = leaving ? [els.home, document.getElementById('settingsVersionHero')].map(node =>
    node.animate([{ opacity: 0 }, { opacity: 0, offset: .45, easing }, { opacity: 1 }], timing.duration)
  ) : [];
  function finish() {
    if (finishNavigation !== finish) return;
    finishNavigation = null;
    slide.cancel();
    move.cancel();
    reveal.forEach(animation => animation.cancel());
    label.remove();
    to.style.removeProperty('visibility');
    if (leaving) {
      page.hidden = true;
      page.inert = false;
      page.classList.remove('departing');
      page.style.removeProperty('top');
      page.style.removeProperty('clip-path');
    }
  }
  finishNavigation = finish;
  slide.finished.then(finish, finish);
}

function setActiveGroup(groupId, trigger) {
  const next = groupId === 'gen' ? 'panel' : Object.hasOwn(GROUP_TITLES, groupId) ? groupId : '';
  if (next === activeGroup) return;
  const moving = els.app.querySelector('.moving-label')?.getBoundingClientRect();
  finishNavigation?.();
  const leaving = !next;
  const id = next || activeGroup;
  const page = els.groupPages.find(p => p.dataset.groupPage === id);
  const row = groupName(id);
  const motion = !reduceMotion.matches && !document.hidden && (!next || !activeGroup);
  const from = (leaving && moving) || (leaving ? heading : row).getBoundingClientRect();
  if (motion && leaving) {
    page.style.top = page.getBoundingClientRect().top + 'px';
    page.style.clipPath = `inset(${els.scroll.scrollTop}px 0 0)`;
    page.inert = true;
    page.classList.add('departing');
  }
  if (next) returnFocus = trigger || row.closest('button');
  activeGroup = next;
  els.app.dataset.group = next;
  els.home.hidden = Boolean(next);
  els.back.hidden = !next;
  for (const panel of els.groupPages) {
    panel.hidden = panel.dataset.groupPage !== next && !panel.classList.contains('departing');
  }
  updateHeaderTitle();
  els.scroll.scrollTop = 0;
  if (motion) animateNavigation(from, leaving ? row : heading, page, leaving);
  const focus = next ? els.back : returnFocus?.disabled ? row.closest('button') : returnFocus;
  focus?.focus({ preventScroll: true });
}

reduceMotion.addEventListener('change', () => {
  if (reduceMotion.matches) {
    finishNavigation?.();
    document.getAnimations().forEach(animation => animation.cancel());
  }
});
for (const btn of els.groupButtons) {
  btn.addEventListener('click', () => setActiveGroup(btn.dataset.openGroup, btn));
}
els.back.addEventListener('click', () => setActiveGroup(''));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && activeGroup && !event.isComposing) {
    event.preventDefault();
    setActiveGroup('');
  }
});

// ---- 分段控件与隐藏 <select> 双向同步 ----
function syncSegmentedControls() {
  for (const seg of els.segmented) {
    const select = document.getElementById(seg.dataset.segFor);
    if (!select) continue;
    seg.style.setProperty('--index', select.selectedIndex);
    seg.style.setProperty('--count', select.options.length);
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
mobileHome.addEventListener('change', () => {
  if (els.mobileEnabled.checked !== mobileHome.checked) els.mobileEnabled.click();
});
els.mobileEnabled.addEventListener('change', () => updateSetting({ mobileEnabled: els.mobileEnabled.checked }));
els.cloudSyncEnabled.addEventListener('change', handleCloudSyncToggle);
els.cloudSyncServerUrl.addEventListener('change', handleCloudSyncServerChange);

for (const id of PROVIDERS.OPTIONAL_PROVIDER_IDS) {
  const controls = providerEls[id];
  controls.enabled?.addEventListener('change', () => updateProvider(id, { enabled: controls.enabled.checked }));
  // 密钥单独走钥匙串：输入框不回显已存的密钥，留空表示不改，清除用旁边的按钮。
  controls.key?.addEventListener('change', () => {
    const value = controls.key.value.trim();
    if (value) {
      controls.key.value = '';
      saveProviderKey(id, value);
    }
  });
  controls.keyClear?.addEventListener('click', () => saveProviderKey(id, ''));
}

document.getElementById('glmImport')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await window.codexMeter.importGlmKey();
    if (result.settings) receiveSettings(result.settings);
    if (result.ok) showKeyEntry('glm', false);
    if (!failedPatch) els.saveState.textContent = result.ok ? T('synced') : result.error;
  } catch {
    if (!failedPatch) els.saveState.textContent = T('errKeychainWrite');
  } finally {
    button.disabled = false;
  }
});

async function saveProviderKey(id, value) {
  if (!failedPatch) els.saveState.textContent = T('saving');
  const result = await window.codexMeter.setProviderKey(id, value).catch(() => null);
  if (result?.settings) receiveSettings(result.settings);
  const controls = providerEls[id];
  if (controls.key && result?.ok) showKeyEntry(id, false);
  if (failedPatch) return setSaveFailed(true);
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

  // 只有检查成功且确认没有新版时才写「已是最新版」。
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
  if (!els.app.hasAttribute('data-ready')) {
    requestAnimationFrame(() => requestAnimationFrame(() => { els.app.dataset.ready = ''; }));
  }
}
window.codexMeter.onSettings(receiveSettings);
window.codexMeter.onState(({ providerReadings }) => {
  if (!providerReadings || !currentSettings) return;
  currentSettings.providerReadings = providerReadings;
  if (savedSettings) savedSettings.providerReadings = providerReadings;
  renderHealth(currentSettings);
});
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

// 本地配置可能已经提供了密钥。只有明确缺少时才报错，读取成功也不能误标。
function needsProviderKey(config, status) {
  if (!config || config.apiKeyStored || status === 'ok') return false;
  return status === 'missing-key' || (config.apiKeyStored === false && config.detected?.configured === false);
}

function providerStatus(meta, settings) {
  const config = settings.providerSettings?.[meta.id];
  const reading = settings.providerReadings?.[meta.id];
  const enabled = !meta.optional || Boolean(config?.enabled);
  if (!enabled) return { enabled, text: T('setDisabled') };
  const status = reading?.status;
  if (meta.apiKey && needsProviderKey(config, status)) {
    return { enabled, text: T('setMissingKey'), issue: 'key' };
  }
  if (status === 'signed-out') return { enabled, text: T('setSignedOut'), issue: 'login' };
  if (status === 'error') return { enabled, text: T('setNoData'), issue: 'read' };
  if ((status === 'ok' || status === 'refreshing') && Number.isFinite(reading.fetchedAt)) {
    const date = new Date(reading.fetchedAt);
    const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
    return { enabled, text: T('setReading', { time }) };
  }
  return { enabled, text: T(status === 'loading' ? 'uiLoadingShort' : 'grpOn') };
}

function renderHealth(settings) {
  if (!settings) return;
  const issues = [];
  if (failedPatch) issues.push({ control: els.saveState });
  for (const meta of PROVIDERS.PROVIDERS) {
    const { card, dot, status } = providerCards.get(meta.id);
    const { enabled, text, issue } = providerStatus(meta, settings);
    if (issue) issues.push({ group: 'prov', provider: meta.id });
    if (status.textContent !== text) status.textContent = text;
    card.classList.toggle('problem', Boolean(issue));
    dot.classList.toggle('problem', Boolean(issue));
    dot.setAttribute('aria-pressed', String(enabled));
    const detail = meta.optional ? text : [T('setAlwaysOn'), text].join(' · ');
    dot.setAttribute('aria-description', detail);
    dot.title = meta.label + ' · ' + detail;
  }
  const mobileFailed = settings.mobileEnabled && (settings.mobileRuntime?.running === false || settings.mobileRuntime?.error);
  if (mobileFailed) issues.push({ group: 'phone', control: els.mobileEnabled });
  if (settings.update?.available) issues.push({ group: 'more', control: els.updateAction });
  firstIssue = issues[0];
  health.disabled = !firstIssue;
  health.querySelector('b').textContent = T(issues.length === 0 ? 'setHealthy'
    : issues.length === 1 ? 'setOneIssue' : 'setIssues', { n: issues.length });
}

function showProvider(id, trigger) {
  setActiveGroup('prov', trigger);
  const { card } = providerCards.get(id);
  const input = providerEls[id]?.key;
  card.scrollIntoView({ block: 'nearest' });
  (input && !input.closest('[hidden]') ? input : card).focus({ preventScroll: true });
}

health.addEventListener('click', () => {
  if (!firstIssue) return;
  const { provider, group, control } = firstIssue;
  if (provider) return showProvider(provider, health);
  if (group) setActiveGroup(group, health);
  control.focus();
});

function showKeyEntry(id, edit) {
  const { card } = providerCards.get(id);
  const { key, keyClear } = providerEls[id];
  if (!key) return;
  const saved = key.dataset.stored === 'true';
  card.querySelector('.saved-key').hidden = !saved;
  card.querySelector('.key-entry').hidden = saved && !edit;
  card.querySelector('[data-i18n=setReplace]').setAttribute('aria-expanded', String(edit));
  keyClear.hidden = !saved;
}

for (const id of PROVIDERS.OPTIONAL_PROVIDER_IDS) {
  const { card, dot } = providerCards.get(id);
  const controls = providerEls[id];
  dot.addEventListener('click', (event) => {
    const config = currentSettings?.providerSettings?.[id];
    const status = currentSettings?.providerReadings?.[id]?.status;
    const missing = controls.key && needsProviderKey(config, status);
    const enabling = !controls.enabled.checked;
    if (enabling || !missing) {
      const box = dot.getBoundingClientRect();
      dot.style.setProperty('--x', event.detail ? event.clientX - box.left + 'px' : '50%');
      dot.style.setProperty('--y', event.detail ? event.clientY - box.top + 'px' : '50%');
      controls.enabled.click();
    }
    if (missing) showProvider(id, dot);
  });
  card.querySelector('[data-i18n=setReplace]')?.addEventListener('click', () => {
    showKeyEntry(id, true);
    controls.key.focus();
  });
  controls.key?.addEventListener('blur', () => {
    if (!controls.key.value.trim()) showKeyEntry(id, false);
  });
}

// 从左到右为 100% → 0%。保留三个标记节点，切换预设时沿刻度移动。
const scales = document.querySelectorAll('.quota-scale');
for (const scale of scales) {
  scale.innerHTML = '<span>100%</span><i><b></b><b></b><b></b></i><span>0%</span>';
}
function renderReminder(settings) {
  const marks = els.alertThresholds.value.split(',').map(Number);
  for (const scale of scales) {
    scale.classList.toggle('muted', !els.notificationsEnabled.checked);
    scale.querySelectorAll('b').forEach((point, i) => {
      point.style.left = (100 - (marks[i] ?? marks.at(-1))) + '%';
      point.style.opacity = i < marks.length ? '1' : '0';
    });
  }
  const remaining = marks[0];
  // 示例统一使用 GPT 的 5 小时窗口，不假设当前平台有官方额度。
  const sample = { name: PROVIDERS.PROVIDER_BY_ID.codex.label, window: T('windowName5h'), remaining };
  if (!remaining) {
    sample.time = new Intl.DateTimeFormat(settings.language, { hour: '2-digit', minute: '2-digit' })
      .format(new Date(2026, 0, 1, 14, 20));
  }
  document.getElementById('sampleTitle').textContent = T(remaining ? 'notifyLowTitle' : 'notifyExhaustedTitle', sample);
  document.getElementById('sampleBody').textContent = T(remaining ? 'notifyLowBody' : 'notifyExhaustedBody', sample);
  document.querySelector('.notification').setAttribute('aria-label', T('setPreview'));
}

// 首页各区摘要
function renderGroupStatus(settings) {
  const sep = ' · ';
  const list = (items) => items.join(T('grpListSep'));
  setGroupStatus('general', optionText(els.language));
  setGroupStatus('panel', els.hotkeyEnabled.checked ? '⌥⌘U' : T('grpOff'));

  const webhook = String(settings.webhookUrl || '').trim();
  const terms = els.alertThresholds.value === '0' ? T('grpExhaustedOnly') : optionText(els.alertThresholds);
  setGroupStatus('alerts', els.notificationsEnabled.checked
    ? [terms, webhook ? T('grpPush') : ''].filter(Boolean).join(sep)
    : T('grpOff'));

  const names = Object.fromEntries(PROVIDERS.PROVIDERS.map((p) => [p.id, p.switchLabel]));
  const enabled = (ids) => ids.filter((id) => providerEls[id]?.enabled?.checked).map((id) => names[id] || id);
  setGroupStatus('providers', list(['GPT', ...enabled(PROVIDERS.OPTIONAL_PROVIDER_IDS)]));

  const unavailable = settings.mobileRuntime?.running === false || settings.mobileRuntime?.error;
  setGroupStatus('mobile', els.mobileEnabled.checked
    ? [T(unavailable ? 'mobileStopped' : 'grpOn'), optionText(els.mobileListenScope)].join(sep) : T('grpOff'));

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

function render(settings, { pending = false } = {}) {
  currentSettings = settings;
  const meta = PROVIDERS.PROVIDER_BY_ID[settings.provider] || PROVIDERS.PROVIDER_BY_ID.codex;
  els.app.dataset.p = meta.id;
  els.app.style.setProperty('--day', meta.deepLight);
  els.app.style.setProperty('--night', meta.deepDark);
  els.app.style.setProperty('--night-text', meta.textDark);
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
  mobileHome.checked = els.mobileEnabled.checked = Boolean(settings.mobileEnabled);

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
    if (controls.keyRow) {
      controls.keyRow.hidden = !controls.enabled.checked;
      showKeyEntry(id, controls.enabled.checked && document.activeElement === controls.key);
    }
  }

  syncSegmentedControls();
  applyLanguage(els.language.value);
  if (pending) return;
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
  // 与原生开关同步显示待保存的值。失败时仍由已保存的快照回滚。
  if (patch.providerSettings || 'mobileEnabled' in patch || 'alertThresholds' in patch || 'notificationsEnabled' in patch) {
    render(withPendingChanges(savedSettings || currentSettings), { pending: true });
  }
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
  renderHealth(currentSettings);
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

els.webhookUrl.addEventListener('input', () => { webhookResult.hidden = true; });
async function testWebhook() {
  const url = els.webhookUrl.value.trim();
  webhookResult.hidden = false;
  webhookResult.textContent = T('webhookInvalid');
  if (url) {
    els.testWebhook.disabled = true;
    webhookResult.textContent = T('refreshing');
    try {
      if (url !== (currentSettings?.webhookUrl || '') && !await updateSetting({ webhookUrl: url })) {
        webhookResult.textContent = T('settingsSaveFailed');
      } else {
        const result = await window.codexMeter.testWebhook(url);
        webhookResult.textContent = result?.ok ? T('webhookSent') : (result?.error || T('webhookFailed'));
      }
    } catch (error) {
      webhookResult.textContent = error?.message || T('webhookFailed');
    } finally {
      els.testWebhook.disabled = false;
    }
  }
  webhookResult.scrollIntoView({ block: 'nearest' });
}

async function refreshData() {
  if (!failedPatch) els.saveState.textContent = T('refreshing');
  await window.codexMeter.refresh();
  if (!failedPatch) els.saveState.textContent = T('refreshed');
  restoreSaveState(1200);
}

async function runAction(statusKey, action) {
  await action();
  if (!failedPatch) els.saveState.textContent = T(statusKey);
  restoreSaveState(1200);
}

async function rotateMobileToken() {
  if (!window.confirm(T('setConfirmKey') + '\n' + T('setRescan'))) return;
  if (!failedPatch) els.saveState.textContent = T('saving');
  currentSettings = await window.codexMeter.rotateMobileToken();
  receiveSettings(currentSettings);
  if (!failedPatch) els.saveState.textContent = T('mobileKeyRotated');
  restoreSaveState(1400);
}

async function handleTailscaleAction() {
  const runtime = currentSettings?.mobileRuntime || {};
  if (!failedPatch) els.saveState.textContent = T('refreshing');
  els.tailscaleAction.disabled = true;
  try {
    if (!runtime.tailscaleInstalled) {
      await window.codexMeter.installTailscale();
      if (!failedPatch) els.saveState.textContent = T('opened');
      return;
    }
    if (runtime.tailscaleState === 'not-configured') {
      const result = await window.codexMeter.configureTailscale();
      currentSettings = result?.settings || await window.codexMeter.refreshTailscaleStatus();
    } else {
      currentSettings = await window.codexMeter.refreshTailscaleStatus();
    }
    receiveSettings(currentSettings);
    if (!failedPatch) els.saveState.textContent = els.tailscaleState.textContent;
  } catch {
    if (!failedPatch) els.saveState.textContent = T('tailscaleError');
  } finally {
    els.tailscaleAction.disabled = false;
  }
}

async function renderMobile(settings) {
  const token = ++mobileRenderToken;
  const enabled = Boolean(settings.mobileEnabled);
  const runtime = settings.mobileRuntime || {};
  document.getElementById('mobileListenScopeRow').hidden = !enabled;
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
  els.mobileQr.parentElement.hidden = !remoteReady;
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

  els.tailscaleTitle.textContent = ready ? 'Tailscale'
    : state === 'not-configured' ? T('tailscaleConfigure') : T('tailscaleCheck');
  els.tailscaleHint.textContent = ready ? T('tailscaleCheck') : T('tailscaleConfigureHint');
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
  mobileHome.setAttribute('aria-label', T('mobileEnabled'));
  els.mobileQr.alt = T('setQrLabel');
  els.mobileQrPlaceholder.textContent = T('uiLoadingShort');
  els.mobileLink.setAttribute('aria-label', T('mobileAddress'));
  els.webhookUrl.setAttribute('aria-label', T('webhookUrl'));
  document.getElementById('budgetCurrency').setAttribute('aria-label', T('budgetLabel'));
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
    const { card } = providerCards.get(id);
    card.querySelector('label').title = [T(id + 'Hint'), detection?.textContent].filter(Boolean).join(' · ');
    const key = providerEls[id]?.key;
    if (key) key.placeholder = key.dataset.stored === 'true' ? T('apiKeyStoredPlaceholder') : key.dataset.emptyPlaceholder || '';
  }
  if (currentSettings) {
    renderUpdates(currentSettings);
    renderGroupStatus(currentSettings);
    renderHealth(currentSettings);
    renderReminder(currentSettings);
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
