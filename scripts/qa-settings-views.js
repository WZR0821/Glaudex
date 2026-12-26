'use strict';

// 六页 × 明暗 × 三语。--gallery 时另存三家平台色及专项状态截图。
const assert = require('node:assert/strict');
const { writePng } = require('./qa-output');
const checkDom = require('./qa-dom');
const { PROVIDER_BY_ID } = require('../src/provider-config');
const { t } = require('../src/i18n');
const locales = ['zh-CN', 'en-US', 'ja-JP'];
const themes = ['light', 'dark'];
const brands = ['codex', 'claude', 'antigravity'];
const pages = ['home', 'panel', 'alert', 'prov', 'phone', 'more'];
const extras = ['issues', 'keys', 'phone-off', '30-10', '50-20-5', 'zero', 'muted', 'save-failed', 'retry'];
const names = locales.flatMap(lang => themes.flatMap(theme =>
  [...brands.flatMap(id => pages.map(page => id + '-' + page)), ...extras]
    .map(name => [lang, theme, name].join('-') + '.png')));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// 在渲染进程里量每页，包括屏幕外、滚动可达的卡片。不把输入内容写入日志。
function measure() {
  const bad = [];
  const q = s => document.querySelector(s);
  const scr = q('.settings-scroll');
  const group = q('#settingsApp').dataset.group || 'home';
  if (innerWidth !== 406 || innerHeight !== 584) bad.push('size');
  if (q('.cloud-sync-section').getClientRects().length) bad.push('cloud');
  if (q('.moving-label,.departing')) bad.push('transition residue');
  const all = [...document.querySelectorAll('[id]')].map(el => el.id);
  if (new Set(all).size !== all.length) bad.push('duplicate ids');
  if (scr.scrollWidth > scr.clientWidth + 1) bad.push('sheet width');
  if (['home', 'panel'].includes(group) && scr.scrollHeight > scr.clientHeight + 1) bad.push('one screen');
  if (q('#settingsHeading').getBoundingClientRect().left < 78) bad.push('window controls');
  for (const node of document.querySelectorAll(
    'button, input:not(.sr-check), select:not(.sr-select), label, [role=button], .si, .home-row, .pv, .mobile-details, .harness-field, #saveState')) {
    if (!node.getClientRects().length) continue;
    const name = node.id || node.dataset.val || node.className;
    const r = node.getBoundingClientRect();
    if (r.height < 27.99) bad.push('hit area ' + name);
    if (r.left < -1 || r.right > innerWidth + 1 ||
        (!node.matches('input') && node.scrollWidth > node.clientWidth + 1)) bad.push('width ' + name);
    if (node.id === 'saveState' && node.scrollHeight > node.clientHeight + 1) bad.push('save height');
  }
  for (const input of document.querySelectorAll('input[type=checkbox]')) {
    if (input.getClientRects().length && (!input.labels?.length || !input.getAttribute('aria-label') && !input.labels[0].innerText.trim())) {
      bad.push('switch label ' + input.id);
    }
  }
  if (group === 'home') {
    const dots = q('#providerDots').querySelectorAll('button[aria-pressed][aria-label]');
    if (dots.length !== 8 || q('.previews .on')?.dataset.val !== q('#appearance').value) bad.push('home controls');
    const minis = [...q('.previews').querySelectorAll('.mini')].map(el => el.getBoundingClientRect());
    const border = getComputedStyle(q('.previews'), '::before');
    const x = q('.previews').getBoundingClientRect().left + new DOMMatrix(border.transform).m41;
    const selected = minis[q('#appearance').selectedIndex];
    if (minis.some(r => r.top !== selected.top) || Math.abs(x + 4 - selected.left) > 1 ||
        Math.abs(parseFloat(border.width) - selected.width - 8) > 1) bad.push('appearance outline');
  }
  if (group === 'panel' && q('.shortcut').querySelectorAll('kbd').length !== 3) bad.push('keycaps');
  if (group === 'alert') {
    const preset = q('#alertThresholds').value.split(',').map(Number);
    const marks = [...q('.alerts-section').querySelectorAll('.quota-scale b')].filter(el => getComputedStyle(el).opacity === '1');
    if (marks.length !== preset.length || marks.some((m, i) => parseFloat(m.style.left) !== 100 - preset[i])) bad.push('ticks');
  }
  if (group === 'phone') {
    const qr = q('#mobileQr').getBoundingClientRect();
    if (qr.height && (qr.height !== 148 || qr.width !== 148 || Math.abs(qr.left + 74 - innerWidth / 2) > 1)) bad.push('qr');
    if (!q('#mobileEnabled').checked && (q('#mobileDetails').offsetHeight || q('#mobileListenScopeRow').offsetHeight)) bad.push('mobile off');
  }
  return { group, bad, overflow: scr.scrollHeight - scr.clientHeight };
}

async function check(win, context) {
  const { nativeTheme, get, set, gallery, baseline, openGroup, qaSave } = context;
  const wc = win.webContents;
  const run = code => wc.executeJavaScript(code);
  const open = group => openGroup(win, group === 'home' ? '' : group);
  const push = async next => {
    set(next);
    wc.send('settings:update', next);
    await run('new Promise(r => requestAnimationFrame(() => r(true)))');
  };
  const change = patch => push({ ...get(), ...patch });
  let checked = 0;
  const overflow = {};
  async function settle() {
    await run(`(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      await Promise.allSettled(document.getAnimations().map(a => a.finished));
      await new Promise(resolve => requestAnimationFrame(resolve));
    })()`);
  }
  async function idle() {
    await delay(1030);
    assert.equal(await run('document.getAnimations().length'), 0);
    assert.equal(await run('!!document.querySelector(".moving-label,.departing")'), false);
  }
  // 动画结束后合成器可能还在显示上一帧。只交付连续两次重绘都相同的画面。
  async function stableFrame(name) {
    let previous;
    for (let i = 0; i < 12; i++) {
      wc.invalidate();
      await delay(50);
      const image = await wc.capturePage();
      const pixels = image.toBitmap();
      if (previous?.equals(pixels)) return image;
      previous = pixels;
    }
    throw new Error('settings capture did not settle: ' + name);
  }
  async function capture(name, group) {
    await settle();
    await checkDom(wc);
    const result = await run('(' + measure.toString() + ')()');
    assert.equal(result.group, group, name);
    assert.deepEqual(result.bad, [], name + ' ' + result.bad.join(', '));
    overflow[group] = Math.max(overflow[group] || 0, result.overflow);
    if (gallery) writePng(gallery.get(name + '.png'), await stableFrame(name));
    checked++;
  }
  const remote = {
    ...baseline.mobileRuntime, running: true, tailscaleInstalled: true, tailscaleState: 'ready',
    remoteBaseUrl: 'https://mac.example.ts.net', remoteAccessUrl: 'https://mac.example.ts.net/mobile/'
  };
  function normal(language, appearance, provider) {
    const state = structuredClone(baseline);
    for (const [id, row] of Object.entries(state.providerSettings)) row.enabled = ['claude', 'antigravity'].includes(id);
    state.providerReadings.claude = { status: 'ok', fetchedAt: +new Date(2026, 11, 26, 14, 19) };
    state.update = { ...state.update, available: false, latest: { version: state.update.current } };
    return { ...state, language, appearance, provider, mobileRuntime: remote };
  }

  for (const lang of locales) {
    for (const theme of themes) {
      nativeTheme.themeSource = theme;
      const prefix = [lang, theme].join('-') + '-';
      for (const id of gallery ? brands : [brands[locales.indexOf(lang)]]) {
        await push(normal(lang, theme, id));
        for (const group of pages) {
          await open(group);
          await capture(prefix + id + '-' + group, group);
          if (group === 'home') {
            const expected = PROVIDER_BY_ID[id][theme === 'dark' ? 'deepDark' : 'deepLight'];
            const actual = await run(`(() => {
              const el = document.createElement('i');
              el.style.backgroundColor = '${expected}';
              document.body.append(el);
              const ok = getComputedStyle(el).backgroundColor === getComputedStyle(document.querySelector('.hero')).backgroundColor;
              el.remove();
              return ok && document.getElementById('settingsHealth').disabled;
            })()`);
            assert.ok(actual, 'provider color and clean state ' + id);
          }
        }
      }
      await open('home');
      const issue = normal(lang, theme, 'claude');
      issue.providerReadings.claude = { status: 'signed-out' };
      issue.providerSettings.kimi.enabled = true;
      issue.providerSettings.glm.enabled = true;
      await push(issue);
      await capture(prefix + 'issues', 'home');
      assert.equal(await run("document.querySelectorAll('#providerDots .problem').length"), 2);
      await run("document.querySelector('#settingsHealth').click()");
      await capture(prefix + 'keys', 'prov');
      assert.equal(await run("document.activeElement.dataset.provider"), 'claude');
      await change({ mobileEnabled: false });
      await open('phone');
      await capture(prefix + 'phone-off', 'phone');
      await open('alert');
      for (const preset of ['30,10', '50,20,5', '0']) {
        await run(`document.querySelector('[data-seg-for=alertThresholds] [data-val="${preset}"]').click()`);
        await capture(prefix + (preset === '0' ? 'zero' : preset.replaceAll(',', '-')), 'alert');
        assert.equal(get().alertThresholds, preset);
        const expected = t(lang, preset === '0' ? 'notifyExhaustedTitle' : 'notifyLowTitle',
          { name: 'GPT', window: t(lang, 'windowName5h') });
        assert.equal(await run("document.querySelector('#sampleTitle').textContent"), expected);
      }
      await run("document.querySelector('#notificationsEnabled').click()");
      await capture(prefix + 'muted', 'alert');
      assert.ok(await run("getComputedStyle(document.querySelector('.alert-options')).opacity < 1"));
      await open('more');
      qaSave.failNext = true;
      await run("document.querySelector('#priceAutoUpdate').click()");
      await capture(prefix + 'save-failed', 'more');
      assert.ok(await run("document.querySelector('#saveState').classList.contains('failed')"));
      await open('home');
      await capture(prefix + 'retry', 'home');
      await run("document.querySelector('#settingsHealth').click()");
      assert.equal(await run("document.activeElement.id"), 'saveState');
      await run("document.querySelector('#saveState').click()");
      await settle();
    }
  }
  console.log('settings view checks', checked, 'max vertical scroll', overflow);
  if (gallery) assert.equal(checked, names.length);
  const clean = normal('zh-CN', 'light', 'codex');
  await push(clean);
  nativeTheme.themeSource = 'light';
  await open('home');
  await settle();
  // 数据更新不打断当前页面。缺字段不能当异常，已关闭的平台也不能算。
  wc.send('state:update', { providerReadings: { codex: { status: 'error' }, glm: { status: 'signed-out' } } });
  await run("document.getElementById('settingsHealth').click()");
  assert.equal(await run('document.activeElement.dataset.provider'), 'codex');
  await open('home');
  await change({ providerReadings: {}, mobileRuntime: {}, update: {} });
  assert.ok(await run("document.getElementById('settingsHealth').disabled"));
  await change({ mobileRuntime: { running: false }, update: { ...clean.update, available: true } });
  await run("document.getElementById('settingsHealth').click()");
  assert.equal(await run('document.activeElement.id'), 'mobileEnabled');
  await open('home');
  await change({ mobileRuntime: remote });
  await run("document.getElementById('settingsHealth').click()");
  assert.equal(await run('document.activeElement.id'), 'updateAction');
  await run("document.getElementById('updateAction').click()");
  await open('home');
  assert.ok(qaSave.actions.includes('update:open'));
  await push(clean);
  await settle();
  await checkMotion(wc, { run, change, idle, settle, get });
}

module.exports = { names, check };

async function checkMotion(wc, { run, change, idle, settle, get }) {
  wc.debugger.attach('1.3');
  const media = value => wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }]
  });
  const press = key => wc.debugger.sendCommand('Input.dispatchKeyEvent', {
    type: 'keyDown', key, code: key, windowsVirtualKeyCode: key === 'Tab' ? 9 : key === 'Escape' ? 27 : 32
  });
  const durations = after => run(`(() => {
    ${after}
    return document.getAnimations().map(a => a.effect.getTiming().duration);
  })()`);
  try {
    await media('no-preference');
    const into = await durations("document.querySelector('[data-open-group=alert]').click();");
    assert.ok(into.filter(n => n === 220).length >= 2, 'title and page ' + into);
    await press('Escape');
    const returning = await run(`['settingsHome', 'settingsVersionHero'].every(id =>
      document.getElementById(id).getAnimations().some(a => a.effect.getTiming().duration === 220 &&
        a.effect.getKeyframes().some(frame => frame.offset === .45 && Number(frame.opacity) === 0)))`);
    assert.ok(returning, 'returning home should wait for outgoing text to fade');
    await idle();
    assert.equal(await run("document.activeElement.dataset.openGroup"), 'alert');
    await run("document.querySelector('[data-open-group=panel]').click()");
    await press('Tab');
    assert.equal(await run("document.activeElement.dataset.val"), 'zh-CN');
    await press('Escape');
    await idle();
    assert.equal(await run("document.activeElement.dataset.openGroup"), 'panel');
    const dotted = await durations("document.querySelector('#providerDots [data-provider=qwen]').click();");
    assert.ok(dotted.includes(200), 'provider fill ' + dotted);
    await idle();
    assert.equal(get().providerSettings.qwen.enabled, true);
    const outline = await durations("document.querySelector('.previews [data-val=system]').click();");
    assert.ok(outline.includes(180), 'moving appearance outline ' + outline);
    await settle();
    await change({ provider: 'claude' });
    assert.ok((await durations('')).includes(240), 'platform color');
    await idle();
    await run("document.querySelector('[data-open-group=alert]').click()");
    await settle();
    const ticks = await durations(`document.querySelector('[data-seg-for=alertThresholds] [data-val="30,10"]').click();`);
    assert.ok(ticks.filter(n => n === 180).length >= 3, 'markers and selection ' + ticks);
    await idle();
    const switched = await durations("document.getElementById('notificationsEnabled').click();");
    assert.ok(switched.includes(180), 'switch ' + switched);
    await idle();
    await media('reduce');
    await run(`document.querySelector('#settingsBack').click();
      document.querySelector('.previews [data-val=light]').click();
      document.querySelector('#providerDots [data-provider=qwen]').click();
      document.querySelector('[data-open-group=alert]').click();
      document.querySelector('#notificationsEnabled').click();
      document.querySelector('[data-seg-for=alertThresholds] [data-val="0"]').click();`);
    await change({ provider: 'codex' });
    assert.deepEqual(await durations(''), [], 'reduced motion');
    await idle();
  } finally {
    await media('');
    wc.debugger.detach();
  }
  console.log('settings transitions, interruption, keyboard focus, reduced motion and 1s idle passed');
}
