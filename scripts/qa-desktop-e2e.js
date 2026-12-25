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
  let currentDemo = demo;
  ipcMain.handle('state:get', () => currentDemo);
  ipcMain.handle('state:refresh', () => currentDemo);
  ipcMain.handle('provider:set', (_, id) => { currentDemo.provider = id; return currentDemo; });
  ipcMain.handle('credits:change', (_, request) => {
    currentDemo.manualCredits = changeManualCredits(currentDemo.manualCredits, request);
    return currentDemo.manualCredits;
  });
  ipcMain.on('panel:content-height', () => {});
  ipcMain.on('panel:ready', () => {});

  const w = new BrowserWindow({
    width: 406,
    height: 584,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: {
      preload: path.join(__dirname, '../src/preload.js'),
      backgroundThrottling: false,
      sandbox: true
    }
  });
  const wc = w.webContents;
  wc.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });

  for (const theme of ['light', 'dark']) {
    for (const language of ['zh-CN', 'en-US', 'ja-JP']) {
      nativeTheme.themeSource = theme;
      currentDemo = demo;
      demo.language = language;
      demo.provider = 'codex';
      await w.loadFile(path.join(__dirname, '../src/index.html'));
      await wc.insertCSS('* { transition: none !important; animation: none !important; scroll-behavior: auto !important; }');

      for (const { id, capabilities } of PROVIDERS) {
        const noQuota = ['qwen', 'deepseek'].includes(id);
        const expectedRanges = noQuota ? 4 : 5;
        const run = (code) => wc.executeJavaScript('(async () => { const wait = () => new Promise(r => setTimeout(r, 80)); ' + code + ' })()');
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
          if (buttons.length !== ${expectedRanges} || !buttons[0].offsetWidth) {
            throw new Error('token activity ${id}: expected ${expectedRanges}, got ' + buttons.length);
          }
          for (const button of buttons) {
            button.focus(); button.click();
            const current = document.querySelector('#tokenRange [data-token-range="' + button.dataset.tokenRange + '"]');
            if (!current || current.getAttribute('aria-pressed') !== 'true') throw new Error('range select ${id}');
            const dy = document.querySelector('#usageView .dy');
            if (dy) {
              const dyTop = Math.round(dy.getBoundingClientRect().top);
              if (Math.abs(dyTop - 513) > 1) throw new Error('dyTop drift ${id} ' + button.dataset.tokenRange + ': ' + dyTop);
            }
          }
          if (${noQuota}) {
            if (document.querySelectorAll('#meters .q > div').length !== 2) throw new Error('local cards ${id}');
            if (document.querySelector('#tokenRange [data-token-range="quota"]')) throw new Error('unexpected quota tab ${id}');
          }
          if ('${id}' === 'deepseek' && document.querySelector('#statusLine').innerText.includes('OpenAI')) throw new Error('status name');
        `);
        await health(wc);
        await run(`
          if (${capabilities.resetTab}) {
            document.querySelector('#resetTab').click();
            await wait();
            if (!document.querySelector('#manualCredits').offsetWidth) throw new Error('reset ${id}');
            const add = document.querySelector('[data-credit="add"]');
            add.click();
            if (document.querySelector('#creditForm').hidden) throw new Error('credit form ${id}');
            document.querySelector('[data-credit="cancel"]').click();
          }
          if (${capabilities.radar}) {
            document.querySelector('#radarTab').click();
            await wait();
            const worth = document.querySelector('[data-go="worth"]');
            if (!worth) throw new Error('radar worth link ${id}');
            worth.click();
            await wait();
            if (document.getElementById('sheetOverlay').hidden) throw new Error('radar worth sheet ${id}');
            document.querySelector('[data-close]').click();
          }
          document.querySelector('#usageTab').click();
        `);
        if (errors.length) throw new Error(errors.join('\n'));
      }
      // 第 3 轮：检验桌面 GPT 周额度剩 4%（含最长 23h59m 预测）与用完（0%）均无文字截断/省略号
      const now = Date.now();
      const maxRunOutText = {
        'zh-CN': '23 小时 59 分后用完',
        'en-US': 'Empty in 23h 59m',
        'ja-JP': '23時間59分で終了'
      }[language];
      for (const mode of ['low4', 'empty0']) {
        const lowDemo = JSON.parse(JSON.stringify(demo));
        lowDemo.language = language;
        lowDemo.provider = 'codex';
        lowDemo.usage.data.fiveHourUnlimited = true;
        lowDemo.usage.data.secondaryWindow = mode === 'low4'
          ? { remainingPercent: 4, usedPercent: 96, resetAt: now + 12 * 3_600_000 }
          : { remainingPercent: 0, usedPercent: 100, resetAt: now + 3 * 86_400_000 + 2 * 3_600_000 };
        currentDemo = lowDemo;
        await w.loadFile(path.join(__dirname, '../src/index.html'));
        await wc.insertCSS('* { transition: none !important; animation: none !important; scroll-behavior: auto !important; }');
        const fit = await wc.executeJavaScript(`(async () => {
          const wait = () => new Promise(r => setTimeout(r, 90));
          for (let i = 0; i < 20 && !document.querySelector('#meters .q > div:nth-child(2).crit'); i++) await wait();
          const cards = [...document.querySelectorAll('#meters .q > div')];
          const right = cards[1];
          if (!right || !right.classList.contains('crit')) return { error: 'missing crit week card' };
          const issues = [];
          for (const card of cards) {
            const cr = card.getBoundingClientRect();
            const r = card.querySelector('.r');
            if (r && r.scrollWidth > r.clientWidth + 1) {
              issues.push({ kind: 'footer-clip', text: r.textContent, sw: r.scrollWidth, cw: r.clientWidth });
            }
            const lk = card.querySelector('.l .lk');
            if (lk && lk.getBoundingClientRect().right > cr.right + 1) {
              issues.push({ kind: 'detail-clip', text: lk.textContent });
            }
          }
          if (${JSON.stringify(mode === 'low4')}) {
            const r = right.querySelector('.r');
            if (r) {
              const orig = r.textContent;
              r.textContent = ${JSON.stringify(maxRunOutText)};
              if (r.scrollWidth > r.clientWidth + 1) {
                issues.push({ kind: 'max-time-clip', text: r.textContent, sw: r.scrollWidth, cw: r.clientWidth });
              }
              r.textContent = orig;
            }
          }
          return { footerText: right.querySelector('.r')?.textContent || '', issues };
        })()`);
        if (fit.error || fit.issues?.length) {
          throw new Error(`desktop GPT ${mode} (${theme} ${language}) text fit failed: ${JSON.stringify(fit)}`);
        }
      }
      currentDemo = demo;
      console.log(theme, language, '8 providers + GPT low4/empty0 passed');
    }
  }
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
