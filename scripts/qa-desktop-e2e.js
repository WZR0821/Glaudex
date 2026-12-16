'use strict';
const { app, BrowserWindow, nativeTheme, ipcMain } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const health = require('./qa-dom');
const { PROVIDERS } = require('../src/provider-config');
const { changeManualCredits } = require('../src/manual-credits');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'glaudex-desktop-'));
app.setPath('userData', temp);
app.on('quit', () => fs.rmSync(temp, { recursive: true, force: true }));
const demo = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-demo-state.js')], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, maxBuffer: 16 * 1024 * 1024
}));

app.whenReady().then(async () => {
  const errors = [];
  ipcMain.handle('state:get', () => demo);
  ipcMain.handle('state:refresh', () => demo);
  ipcMain.handle('provider:set', (_, id) => { demo.provider = id; return demo; });
  ipcMain.handle('credits:change', (_, request) => {
    demo.manualCredits = changeManualCredits(demo.manualCredits, request);
    return demo.manualCredits;
  });
  const w = new BrowserWindow({ width: 406, height: 840, show: false, frame: false, webPreferences: {
    preload: path.join(__dirname, '../src/preload.js'), backgroundThrottling: false, sandbox: true
  } });
  const wc = w.webContents;
  wc.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
  for (const theme of ['light', 'dark']) for (const language of ['zh-CN', 'en-US', 'ja-JP']) {
    nativeTheme.themeSource = theme;
    demo.language = language;
    demo.provider = 'codex';
    await w.loadFile(path.join(__dirname, '../src/index.html'));
    await wc.insertCSS('* { transition: none !important; animation: none !important; scroll-behavior: auto !important; }');
    for (const { id, capabilities } of PROVIDERS) {
      const run = code => wc.executeJavaScript('(async () => { const wait = () => new Promise(r => setTimeout(r, 100)); ' + code + ' })()');
      await run(`
        await wait();
        document.querySelector('#providerSwitch [data-provider="${id}"]').click();
        await wait();
        for (let pass = 0; pass < 20 && document.querySelector('#providerSwitch button.active')?.disabled; pass++) await wait();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (document.querySelector('.panel').dataset.provider !== '${id}') throw new Error('switch ${id}');
        const strip = document.getElementById('providerSwitch');
        const box = strip.getBoundingClientRect();
        for (let pass = 0; pass < 12; pass++) {
          const selected = strip.querySelector('.active').getBoundingClientRect();
          if (selected.left >= box.left - 1 && selected.right <= box.right + 1) break;
          if (pass === 11) throw new Error('selected provider clipped');
          await wait();
        }
        const buttons = [...document.querySelectorAll('#tokenRange [data-token-range]')];
        if (buttons.length !== 4 || !buttons[0].offsetWidth) throw new Error('token activity ${id}');
        for (const button of buttons) {
          button.focus(); button.click();
          if (document.activeElement !== button || button.getAttribute('aria-pressed') !== 'true') throw new Error('range focus ${id}');
        }
        if (['qwen', 'deepseek'].includes('${id}') && (document.querySelectorAll('.local-meter').length !== 2 ||
          !document.querySelector('.trend-section').hidden)) throw new Error(JSON.stringify({ cards: document.querySelectorAll('.local-meter').length, hidden: document.querySelector('.trend-section').hidden, selected: document.querySelector('#providerSwitch .active').textContent }) + ' local cards ${id}');
        if ('${id}' === 'deepseek' && document.querySelector('#statusLine').innerText.includes('OpenAI')) throw new Error('status name');
      `);
      await health(wc);
      await run(`
        document.querySelector('#resetTab').click();
        await wait();
        if (!document.querySelector('#manualCredits').offsetWidth) throw new Error('reset ${id}');
        const add = document.querySelector('[data-credit="add"]');
        add.click();
        if (document.querySelector('#creditForm').hidden) throw new Error('credit form ${id}');
        document.querySelector('[data-credit="cancel"]').click();
        if (${capabilities.radar}) {
          document.querySelector('#radarTab').click();
          document.querySelector('[data-radar-view="quota"]').click();
        }
        document.querySelector('#usageTab').click();
      `);
      if (errors.length) throw new Error(errors.join('\n'));
    }
    console.log(theme, language, '8 providers passed');
  }
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
