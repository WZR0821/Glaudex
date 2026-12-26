'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { writeFileAtomic } = require('../src/core/storage');
const providers = require('../src/provider-config');

// 只取现有纯函数和枚举，不执行主程序、开机项、快捷键或凭据访问。
function normalizer() {
  const source = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const fn = source.match(/function normalizeSettings\(value\) \{[\s\S]*?\n\}/)[0];
  const presets = source.match(/^const (?:ALERT_THRESHOLD_PRESETS|APPEARANCES|MOBILE_LISTEN_SCOPES) = .*;$/gm);
  return require('node:vm').runInNewContext([ ...presets, fn, 'normalizeSettings' ].join('\n'), {
    ...providers, defaultSettings: {}, CLOUD_SYNC_AVAILABLE: false,
    toFiniteNumber: require('../src/core/utils').toFiniteNumber,
    normalizeWebhookUrl: require('../src/push-webhook').normalizeWebhookUrl,
    normalizeManualCredits: require('../src/manual-credits').normalizeManualCredits
  });
}

const toggles = {
  panel: ['openAtLogin', 'autoHideWithMenuBar', 'autoSwitchProvider', 'hotkeyEnabled'],
  alert: ['notificationsEnabled', 'paceAlertsEnabled', 'creditExpiryAlerts', 'weeklyResetReminder'],
  more: ['updateCheckEnabled', 'priceAutoUpdate'],
  phone: ['mobileEnabled']
};
const selectors = { language: 'panel', appearance: '', alertThresholds: 'alert', mobileListenScope: 'phone' };
const fields = ['webhookUrl', 'monthlyBudget', 'budgetCurrency', 'deepseekDir', 'glmDir'];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

module.exports = async function checkPersistence(win, { start, profile, qaSave, get, set, openGroup, baseline }) {
  const normalize = normalizer();
  const file = path.join(profile, 'qa-settings.json');
  const read = () => normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
  const run = code => win.webContents.executeJavaScript(code);
  const open = id => openGroup(win, id);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  async function saved() {
    await delay(35);
    await qaSave.queue;
    await delay(45);
    assert.equal(await run('inFlightPatches.length || !!failedPatch'), false);
  }
  async function edit(id, value) {
    await run(`(() => {
      const el = document.getElementById('${id}');
      if (!el.getClientRects().length) throw new Error('hidden field ' + el.id);
      el.focus();
      el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    })()`);
    await saved();
  }
  async function reopen() {
    win.destroy();
    const state = read();
    for (const [id, row] of Object.entries(state.providerSettings)) {
      state.providerSettings[id] = { enabled: row.enabled, apiKeyStored: false, detected: { configured: false } };
    }
    set({ ...baseline, ...state, update: { ...baseline.update, available: false }, providerReadings: {}, cloudSyncAvailable: false });
    win = await start();
    win.showInactive();
    await delay(280);
  }
  async function verify(expected) {
    for (const id of Object.values(toggles).flat()) {
      assert.equal(await run(`document.getElementById('${id}').checked`), expected[id], id);
    }
    for (const field of [...Object.keys(selectors), ...fields]) {
      const value = field.endsWith('Dir') ? expected.harnessDirs[field.slice(0, -3)] : expected[field];
      assert.equal(await run(`document.getElementById('${field}').value`), String(value), field);
    }
    for (const id of providers.OPTIONAL_PROVIDER_IDS) {
      assert.equal(await run(`document.getElementById('${id}Enabled').checked`), expected.providerSettings[id].enabled, id);
    }
  }

  // 旧版 extraProviders 格式的手写样例，含非默认值。系统钥匙串完全由本次 IPC 桩替代。
  const old = {
    language: 'ja-JP', appearance: 'system', alertThresholds: '30,10', mobileListenScope: 'local',
    monthlyBudget: 42, budgetCurrency: 'USD', harnessDirs: { deepseek: '/qa/original', glm: '/qa/legacy' },
    webhookUrl: 'https://example.invalid/old', extraProviders: {
      antigravity: { enabled: false }, glm: { enabled: true }, deepseek: { enabled: true }
    }
  };
  Object.values(toggles).flat().forEach((id, i) => { old[id] = i % 2 === 0; });
  await writeFileAtomic(file, JSON.stringify(old));
  await reopen();
  const initial = { ...old, providerSettings: Object.fromEntries(providers.OPTIONAL_PROVIDER_IDS.map(
    id => [id, { enabled: ['claude', 'glm', 'deepseek'].includes(id) }])) };
  await verify(initial);
  qaSave.persist = state => writeFileAtomic(file, JSON.stringify(normalize(state)));
  const expected = structuredClone(initial);
  for (const [field, group] of Object.entries(selectors)) {
    await open(group);
    const value = { language: 'en-US', appearance: 'dark', alertThresholds: '50,20,5', mobileListenScope: 'tailscale' }[field];
    expected[field] = value;
    await click(`[data-seg-for=${field}] button[data-val="${value}"]`);
    await saved();
  }
  await open('alert');
  expected.webhookUrl = 'https://example.invalid/test';
  await edit('webhookUrl', expected.webhookUrl);
  await click('#testWebhook');
  await saved();
  assert.ok(await run("document.getElementById('webhookResult').textContent === T('webhookSent')"));
  await open('prov');
  expected.harnessDirs = { deepseek: '/qa/ds', glm: '/qa/gl' };
  expected.monthlyBudget = 67.5;
  expected.budgetCurrency = 'CNY';
  for (const id of fields.slice(1)) {
    await edit(id, String(id.endsWith('Dir') ? expected.harnessDirs[id.slice(0, -3)] : expected[id]));
  }
  for (const id of providers.OPTIONAL_PROVIDER_IDS) {
    await click('#' + id + 'Enabled');
    expected.providerSettings[id].enabled = !initial.providerSettings[id].enabled;
  }
  await saved();
  for (const [group, ids] of Object.entries(toggles)) {
    await open(group);
    for (const id of ids) {
      await click('#' + id);
      expected[id] = !old[id];
    }
    await saved();
  }
  await reopen();
  await verify(expected);
  console.log('settings legacy file and reopened window: 27 values match');
  qaSave.persist = null;

  // 以下每一种动作仅验证到 IPC 边界，绝不打开实际链接或系统服务。
  await click('#homeMobileEnabled');
  await saved();
  assert.ok(get().mobileEnabled && await run("document.querySelector('#mobileEnabled').checked"));
  await open('phone');
  await run("window.confirm = () => false; true");
  await click('#rotateMobileToken');
  await delay(40);
  assert.ok(!qaSave.actions.includes('mobile:rotate-token'));
  await run("window.confirm = prompt => prompt.includes(T('setRescan')); true");
  for (const id of ['rotateMobileToken', 'openMobile', 'copyMobileLink', 'tailscaleAction']) await click('#' + id);
  await delay(120);
  assert.equal(qaSave.actions.filter(key => key === 'mobile:rotate-token').length, 1);
  await open('more');
  for (const id of ['updateAction', 'refreshData', 'openRadar', 'showApp', 'copyDiagnostics', 'quitApp']) await click('#' + id);
  await delay(120);
  for (const name of ['alerts:test-webhook', 'mobile:open', 'state:refresh', 'app:open-radar', 'app:show-in-folder',
    'app:quit', 'diagnostics:copy', 'update:check']) assert.ok(qaSave.actions.includes(name), 'missing call ' + name);
  await open('');
  await click('#providerDots [data-provider=glm]');
  await saved();
  assert.equal(await run('document.activeElement.id'), 'glmKey');
  await click('#glmImport');
  await saved();
  assert.ok(await run("document.querySelector('#glmKey').closest('.key-entry').hidden"));
  for (const id of ['kimi', 'deepseek', 'glm', 'minimax']) {
    if (!get().providerSettings[id].enabled) await click('#' + id + 'Enabled');
    await saved();
    const replace = `#${id}KeyRow [data-i18n=setReplace]`;
    if (get().providerSettings[id].apiKeyStored) await click(replace);
    await edit(id + 'Key', 'synthetic-input');
    assert.ok(get().providerSettings[id].apiKeyStored);
    assert.ok(await run(`document.querySelector('#${id}Key').closest('.key-entry').hidden`));
    await click(replace);
    assert.ok(await run(`!document.getElementById('${id}Key').value`));
    await click('#' + id + 'KeyClear');
    await saved();
    assert.ok(!get().providerSettings[id].apiKeyStored);
  }
  console.log('settings mock actions, confirmation, hidden keys, import, replacement and clearing passed');
  win.destroy();
};
