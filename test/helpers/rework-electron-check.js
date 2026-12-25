'use strict';

// 由 test/rework-regressions.test.js 在真实 Electron 环境启动：
// 用真实 src/preload.js 与真实 createMobileServer 验证面板就绪握手、桌面端与手机端各项返工修复、以及设置页更新状态。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { createMobileServer } = require('../../src/mobile-server');

const ROOT = path.join(__dirname, '..', '..');
const VERSION = require('../../package.json').version;
const qaUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'cmm-rework-test-'));
app.setPath('userData', qaUserData);
app.on('window-all-closed', () => {});
app.on('quit', () => {
  fs.rmSync(qaUserData, { recursive: true, force: true });
});

// CI 机器慢得多，等界面刷新的时间放宽。
const SLOW = process.env.CI ? 4 : 1;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SLOW));

function isoOffset(daysAgo) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildRichTestState() {
  const now = Date.now();
  const future5h = now + 2 * 3600_000;
  const futureWeek = now + 4 * 86_400_000;
  const day2Ago = isoOffset(2);
  const day1Ago = isoOffset(1);
  const day0 = isoOffset(0);
  const day5Ago = isoOffset(5);
  const day10Ago = isoOffset(10);

  const histWeek = [];
  for (let i = 0; i < 12; i += 1) {
    histWeek.push({
      t: now - (12 - i) * 6 * 3600_000,
      five: 15 + i * 3,
      week: 20 + i * 4
    });
  }

  return {
    language: 'zh-CN',
    provider: 'codex',
    enabledProviders: ['codex', 'claude', 'antigravity', 'deepseek'],
    providerSettings: {
      claude: { enabled: true },
      antigravity: { enabled: true },
      deepseek: { enabled: true },
      qwen: { enabled: false },
      minimax: { enabled: false },
      kimi: { enabled: false },
      glm: { enabled: false },
      openrouter: { enabled: false }
    },
    priceTableDate: '2026-12-20',
    settings: {
      language: 'zh-CN',
      appearance: 'light',
      checkUpdates: false,
      providerSettings: {
        claude: { enabled: true },
        antigravity: { enabled: true },
        deepseek: { enabled: true }
      }
    },
    manualCredits: {
      codex: [{ count: 1, expiresAt: now + 5 * 86_400_000 }]
    },
    update: { status: 'idle', available: false, latest: null },
    usage: {
      status: 'ready',
      fetchedAt: now,
      data: {
        planType: 'Pro',
        primaryWindow: { remainingPercent: 8, usedPercent: 92, resetAt: now + 90 * 60_000 },
        secondaryWindow: { remainingPercent: 8, usedPercent: 92, resetAt: now + 2 * 86_400_000 },
        extraWindows: [],
        resetCredits: {
          availableCount: 2,
          credits: [
            { status: 'available', title: '完全重置', kind: 'full', resetsLeft: 1, resetsTotal: 1, expiresAt: now + 6 * 86_400_000 },
            { status: 'pending', title: '待激活卡', kind: 'week', resetsLeft: 1, resetsTotal: 1, expiresAt: now + 8 * 86_400_000 },
            { status: 'paused', title: '暂停卡', kind: 'full', resetsLeft: 2, resetsTotal: 2, expiresAt: now + 10 * 86_400_000 },
            { status: 'unavailable', title: '不可用卡', kind: 'full', resetsLeft: 3, resetsTotal: 3, expiresAt: now + 11 * 86_400_000 },
            { status: 'available', title: '已耗尽卡', kind: 'full', resetsLeft: 0, resetsTotal: 1, expiresAt: now + 12 * 86_400_000 },
            { status: 'expired', title: '过期卡', kind: 'full', resetsLeft: 1, resetsTotal: 1, expiresAt: now - 86_400_000 }
          ]
        }
      }
    },
    tokenActivity: {
      status: 'ready',
      fetchedAt: now,
      data: {
        coverageStart: isoOffset(40),
        fiveHourWindows: [
          { startAt: now - 24 * 3600_000, endAt: now - 19 * 3600_000, peak: 65 },
          { startAt: now - 12 * 3600_000, endAt: now - 7 * 3600_000, peak: 82 }
        ],
        days: [
          { day: day10Ago, tokens: 12_000_000, ioTokens: 2_000_000, inputTokens: 10_000_000, cachedInputTokens: 8_000_000, sessions: 3, costUsd: 4.5, models: [{ model: 'gpt-5.3-codex', value: 12_000_000 }] },
          { day: day5Ago, tokens: 18_000_000, ioTokens: 3_000_000, inputTokens: 15_000_000, cachedInputTokens: 12_000_000, sessions: 4, costUsd: 6.2, models: [{ model: 'gpt-5.3-codex', value: 18_000_000 }] },
          { day: day2Ago, tokens: 24_000_000, ioTokens: 4_000_000, inputTokens: 20_000_000, cachedInputTokens: 16_000_000, sessions: 5, costUsd: 8.1, models: [{ model: 'gpt-5.3-codex', value: 16_000_000 }, { model: 'gpt-5.4', value: 8_000_000 }] },
          {
            day: day1Ago,
            tokens: 30_000_000,
            ioTokens: 5_000_000,
            inputTokens: 25_000_000,
            cachedInputTokens: 20_000_000,
            sessions: 6,
            costUsd: 9.8,
            models: [{ model: 'gpt-5.3-codex', value: 20_000_000 }, { model: 'gpt-5.4', value: 10_000_000 }],
            hours: Array.from({ length: 24 }, (_, h) => (h === 14 ? 12_000_000 : h === 15 ? 18_000_000 : 0)),
            projects: [{ name: 'glaudex', tokens: 25_000_000, costUsd: 8.0 }, { name: '', other: 2, tokens: 5_000_000, costUsd: 1.8 }]
          }
          // 故意不放 day0（今天无记录）以及缺 day3Ago/day4Ago，检验第 2 条日历补空
        ],
        windows: {
          fiveHour: { tokens: 15_000_000, ioTokens: 2_500_000, inputTokens: 12_000_000, cachedInputTokens: 9_600_000 },
          week: { tokens: 72_000_000, ioTokens: 12_000_000, inputTokens: 60_000_000, cachedInputTokens: 48_000_000 }
        },
        weeklyReport: {
          start: isoOffset(13),
          end: isoOffset(7),
          tokens: 50_000_000,
          previousTokens: 40_000_000,
          activeDays: 5,
          sessions: 12,
          costUsd: 18.4,
          inputTokens: 40_000_000,
          cachedInputTokens: 32_000_000,
          models: [
            { model: 'gpt-5.3-codex', tokens: 22_000_000 },
            { model: 'gpt-5.4', tokens: 19_000_000 }
          ],
          projects: [
            { name: 'glaudex', tokens: 35_000_000, costUsd: 13.0 },
            { name: '', other: 3, tokens: 15_000_000, costUsd: 5.4 }
          ]
        }
      }
    },
    radar: {
      status: 'error',
      error: 'Radar upstream parse error: Unexpected token < in JSON at position 0',
      data: {
        sourceUrl: 'https://codexradar.com/',
        modelIq: {
          scoreMode: 'standard_150',
          updatedAt: new Date(now - 3600_000).toISOString(),
          items: [
            {
              modelLabel: 'GPT-5.4',
              reasoningEffort: 'high',
              score: 141.6,
              avgCostUsd: 0.42,
              avgWallSeconds: 210,
              taskScores: [
                { key: 'combined', points: 54.099999999999994, max: 60 },
                { key: 'pompeii', points: 42.3, max: 45 },
                { key: 'pelican', points: 22.5, max: 22.5 },
                { key: 'candy', points: 22.700000000000003, max: 22.5 }
              ]
            }
          ]
        }
      }
    },
    codexStatus: {
      status: 'ready',
      fetchedAt: now,
      data: {
        level: 'major',
        fetchedAt: now,
        home: 'https://status.openai.com',
        components: [{ name: 'API', level: 'major' }],
        incidents: [{ name: 'Elevated API error rates', impact: 'major', updatedAt: now }]
      }
    },
    claudeUsage: {
      status: 'ready',
      fetchedAt: now,
      data: {
        planType: 'Max',
        primaryWindow: { remainingPercent: 60, usedPercent: 40, resetAt: future5h },
        secondaryWindow: { remainingPercent: 48, usedPercent: 52, resetAt: futureWeek },
        extraWindows: [
          { name: 'seven_day_fable', group: 'Fable', label: 'Fable', fold: 'week', remainingPercent: 98, usedPercent: 2, resetAt: futureWeek + 3600_000 }
        ],
        surfaceBreakdown: {
          asOf: now,
          windowStart: now - 3 * 86_400_000,
          rows: [
            { key: 'claude_code', label: 'Claude Code', sharePercent: 64, limitPercent: 32 },
            { key: 'chat', label: 'Chat', sharePercent: 36, limitPercent: 18 }
          ]
        }
      }
    },
    claudeActivity: {
      status: 'error',
      error: '读不到 ~/.claude/projects',
      data: null
    },
    claudeStatus: { status: 'ready', data: { level: 'none', home: 'https://status.claude.com', components: [], incidents: [] } },
    antigravityUsage: {
      status: 'ready',
      fetchedAt: now,
      data: {
        primaryWindow: { group: 'GPT/Claude', label: 'GPT/Claude', remainingPercent: 76, usedPercent: 24, resetAt: future5h },
        secondaryWindow: { group: 'Antigravity', label: 'Antigravity', remainingPercent: 80, usedPercent: 20, resetAt: futureWeek },
        extraWindows: [
          { name: 'ag_five', group: 'Antigravity', label: 'Antigravity', fold: 'five', remainingPercent: 90, usedPercent: 10, resetAt: future5h + 1800_000 }
        ]
      }
    },
    antigravityActivity: {
      status: 'ready',
      data: {
        days: [{ day: day0, tokens: 5_000_000, inputTokens: 4_000_000, cachedInputTokens: 3_000_000, models: [{ model: 'gemini-3-pro', value: 5_000_000 }] }]
      }
    },
    antigravityStatus: { status: 'ready', data: { level: 'none', components: [], incidents: [] } },
    deepseekUsage: {
      status: 'ready',
      fetchedAt: now,
      data: {
        localOnly: true,
        balance: { currency: 'CNY', total: 42.5, granted: 12.5, toppedUp: 30.0 }
      }
    },
    deepseekActivity: {
      status: 'ready',
      data: {
        days: [{ day: day0, tokens: 2_000_000, inputTokens: 1_500_000, cachedInputTokens: 1_000_000, models: [{ model: 'deepseek-r1', value: 2_000_000 }] }]
      }
    },
    usageHistory: { codex: histWeek, claude: histWeek, antigravity: histWeek },
    usageHistoryWeek: { codex: histWeek, claude: histWeek, antigravity: histWeek }
  };
}

function buildLoadingState() {
  return {
    language: 'zh-CN',
    provider: 'codex',
    enabledProviders: ['codex', 'claude', 'antigravity'],
    manualCredits: {},
    usage: { status: 'loading', data: null },
    tokenActivity: { status: 'loading', data: null },
    radar: { status: 'loading', data: null },
    codexStatus: { status: 'idle', data: null },
    usageHistory: {},
    usageHistoryWeek: {}
  };
}

async function runDesktopReadyTest(stateObj, label) {
  let activeState = stateObj;
  let readyHeight = null;
  const readyPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: panel:renderer-ready timed out (>5s)`)), 5000);
    const handler = (_ev, h) => {
      clearTimeout(timer);
      readyHeight = Number(h);
      resolve(readyHeight);
    };
    ipcMain.once('panel:renderer-ready', handler);
  });

  ipcMain.removeHandler('state:get');
  ipcMain.removeHandler('state:refresh');
  ipcMain.removeHandler('provider:set');
  ipcMain.handle('state:get', () => activeState);
  ipcMain.handle('state:refresh', () => activeState);
  ipcMain.handle('provider:set', (_e, next) => {
    activeState = { ...activeState, provider: next };
    return activeState;
  });

  const win = new BrowserWindow({
    width: 406,
    height: 584,
    useContentSize: true,
    show: false,
    frame: false,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  const errors = [];
  win.webContents.on('console-message', (ev) => {
    if (ev.level === 'error' || ev.level === 3) {
      errors.push(`${ev.message} (${ev.sourceId}:${ev.lineNumber})`);
      console.error('[renderer-console]', ev.message, `${ev.sourceId}:${ev.lineNumber}`);
    }
  });

  await win.loadFile(path.join(ROOT, 'src', 'index.html'));
  const h = await readyPromise;
  assert.equal(h, 584, `${label}: expected panel:renderer-ready height 584, got ${h}`);
  return { win, errors, setState: (s) => { activeState = s; win.webContents.send('state:update', s); } };
}

async function testDesktopAll() {
  // 1) 持续 loading 态也能在 5 秒内超时发出 panel:renderer-ready，且显示读取中、无重试按钮、不写「还没有用量记录」
  const loadingCase = await runDesktopReadyTest(buildLoadingState(), 'loading-state');
  const loadingDom = await loadingCase.win.webContents.executeJavaScript(`({
    meters: document.getElementById('meters')?.innerText || '',
    hasRetry: Boolean(document.querySelector('#meters button')),
    usageText: document.getElementById('usagePanel')?.innerText || ''
  })`);
  assert.match(loadingDom.meters, /正在读取/, `loading meters should say 正在读取: ${loadingDom.meters}`);
  assert.equal(loadingDom.hasRetry, false, 'loading meters should not show retry button');
  assert.doesNotMatch(loadingDom.usageText, /还没有用量记录/, 'loading usage must not say 还没有用量记录');
  assert.equal(loadingCase.errors.length, 0, `loading errors: ${loadingCase.errors}`);
  loadingCase.win.destroy();

  // 2) 正常丰富数据：验证第 1、4、5、6、13、14、16、19、20 条桌面端
  const richState = buildRichTestState();
  const rich = await runDesktopReadyTest(richState, 'rich-state');
  await delay(120);

  // 第 19 条：中文节奏预测无多余空格
  const heroText = await rich.win.webContents.executeJavaScript(`document.getElementById('meters')?.innerText || ''`);
  assert.doesNotMatch(heroText, /照这样\s+.+\s+后用完/, `unexpected space in Chinese pace text: ${heroText}`);

  // 第 4 条：悬停 7 天里的前一天再点底行，打开的是所悬停那天
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-token-range="week"]')?.click()`);
  await delay(120);
  const hoverCheck = await rich.win.webContents.executeJavaScript(`(() => {
    const bars = [...document.querySelectorAll('#usagePanel [data-d]')];
    const target = bars[bars.length - 3]; // 2 天前
    const expectedDay = target.dataset.d;
    target.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    const dyDay = document.querySelector('#usagePanel .dy')?.dataset.day;
    document.querySelector('#usagePanel .dy')?.click();
    const title = document.querySelector('#sheetOverlay .oh b')?.textContent || '';
    document.querySelector('#sheetOverlay [data-close]')?.click();
    return { expectedDay, dyDay, title };
  })()`);
  assert.equal(hoverCheck.dyDay, hoverCheck.expectedDay, `footer data-day mismatch: ${JSON.stringify(hoverCheck)}`);
  const mdPart = `${Number(hoverCheck.expectedDay.slice(5, 7))}/${Number(hoverCheck.expectedDay.slice(8, 10))}`;
  assert.ok(hoverCheck.title.includes(mdPart), `opened day overlay should be ${mdPart}, got ${hoverCheck.title}`);

  // 第 14 条：30 天格子按回车后焦点仍留在按钮上，方向键继续生效
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-token-range="month"]')?.click()`);
  await delay(120);
  const kbCheck = await rich.win.webContents.executeJavaScript(`(() => {
    const btns = [...document.querySelectorAll('#usagePanel .sq button[data-d]')];
    const target = btns[btns.length - 5];
    target.focus();
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const afterEnter = document.activeElement?.dataset?.d || null;
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const afterArrow = document.activeElement?.dataset?.d || null;
    return { targetDay: target.dataset.d, afterEnter, afterArrow };
  })()`);
  assert.equal(kbCheck.afterEnter, kbCheck.targetDay, `focus lost after Enter: ${JSON.stringify(kbCheck)}`);
  assert.notEqual(kbCheck.afterArrow, kbCheck.targetDay, `ArrowLeft did not move after Enter: ${JSON.stringify(kbCheck)}`);

  // 第 16 条（桌面）：6 张官方卡中仅 2 张可用 + 1 张手动 = 3 张，paused/unavailable/0/expired 仍列出且带 .exp
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-tab="reset"]')?.click()`);
  await delay(120);
  const resetDom = await rich.win.webContents.executeJavaScript(`({
    hero: document.getElementById('resetHero')?.innerText || '',
    totalTickets: document.querySelectorAll('#creditList .tk1').length,
    expTickets: document.querySelectorAll('#creditList .tk1.exp').length,
    listText: document.getElementById('creditList')?.innerText || ''
  })`);
  assert.match(resetDom.hero, /\b3\s*张/, `desktop usable reset cards should be 3, got: ${resetDom.hero}`);
  assert.equal(resetDom.totalTickets, 7, `expected all 7 tickets rendered (6 official + 1 manual), got ${resetDom.totalTickets}`);
  assert.equal(resetDom.expTickets, 4, `expected 4 non-usable tickets dimmed (.exp), got ${resetDom.expTickets}`);
  assert.match(resetDom.listText, /已暂停/, 'paused card should show status label');

  // 第 5 & 20 条：雷达错误提示不露英文原报错；四题得分不出现 54.099999999999994 长小数
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-tab="radar"]')?.click()`);
  await delay(120);
  const radarDom = await rich.win.webContents.executeJavaScript(`(() => {
    const notice = document.getElementById('radarNotice')?.innerText || '';
    document.querySelector('[data-go="model"]')?.click();
    const sheet = document.getElementById('sheetOverlay')?.innerText || '';
    document.querySelector('#sheetOverlay [data-close]')?.click();
    return { notice, sheet };
  })()`);
  assert.doesNotMatch(radarDom.notice, /Unexpected token|parse error/i, `raw English error leaked to radar notice: ${radarDom.notice}`);
  assert.match(radarDom.notice, /雷达/, `expected localized radar error notice, got: ${radarDom.notice}`);
  assert.doesNotMatch(radarDom.sheet, /54\.099|22\.7000/, `long float leaked in 4-task scores: ${radarDom.sheet}`);
  assert.match(radarDom.sheet, /54\.1/, `expected rounded score 54.1: ${radarDom.sheet}`);

  // 第 9 条（桌面）：不到 1 小时写「46 分钟后重置」，重置页大字写「46分」，不出现「0 小时」或「0时」
  const under1hState = JSON.parse(JSON.stringify(richState));
  under1hState.usage.data.primaryWindow = { remainingPercent: 82, usedPercent: 18, resetAt: Date.now() + 46 * 60_000 };
  rich.setState(under1hState);
  await delay(120);
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-tab="usage"]')?.click()`);
  await delay(100);
  const desk46Usage = await rich.win.webContents.executeJavaScript(`document.getElementById('meters')?.innerText || ''`);
  assert.doesNotMatch(desk46Usage, /(?:^|[^\d])0\s*(?:小时|时)/, `desktop under-1h must not show 0 hours: ${desk46Usage}`);
  assert.match(desk46Usage, /4[56]\s*分钟后重置/, `desktop under-1h should say 46 分钟后重置: ${desk46Usage}`);
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-tab="reset"]')?.click()`);
  await delay(100);
  const desk46Reset = await rich.win.webContents.executeJavaScript(`document.getElementById('resetHero')?.innerText || ''`);
  assert.doesNotMatch(desk46Reset, /(?:^|[^\d])0\s*时/, `desktop reset hero under-1h must not show 0时: ${desk46Reset}`);
  assert.match(desk46Reset, /4[56]\s*分/, `desktop reset hero under-1h should show 46分: ${desk46Reset}`);

  // 第 3 条（桌面）：周用量太少时打开额度明细，绝不能显示程序代号 attrEarly
  const lowAttrState = JSON.parse(JSON.stringify(richState));
  lowAttrState.provider = 'antigravity';
  lowAttrState.antigravityUsage.data.secondaryWindow = { group: 'Antigravity', label: 'Antigravity', remainingPercent: 99.6, usedPercent: 0.4, resetAt: Date.now() + 5 * 86_400_000 };
  lowAttrState.antigravityActivity.data.windows = {
    fiveHour: { tokens: 5_000_000, ioTokens: 500_000, inputTokens: 4_000_000, cachedInputTokens: 3_000_000 },
    week: {
      tokens: 5_000_000,
      ioTokens: 500_000,
      inputTokens: 4_000_000,
      cachedInputTokens: 3_000_000,
      attribution: { pricedCostUsd: 0.5, pricedTokens: 5_000_000, projects: [{ name: 'demo', costUsd: 0.5, tokens: 5_000_000 }] }
    }
  };
  rich.setState(lowAttrState);
  await delay(120);
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-tab="usage"]')?.click(); document.querySelector('[data-go="quota"]')?.click()`);
  await delay(120);
  const lowAttrDesk = await rich.win.webContents.executeJavaScript(`(() => {
    const text = document.getElementById('sheetOverlay')?.innerText || '';
    document.querySelector('#sheetOverlay [data-close]')?.click();
    return text;
  })()`);
  assert.doesNotMatch(lowAttrDesk, /attrEarly|attrTooLittle|attrUnpriced/, `raw i18n key leaked in desktop quota detail: ${lowAttrDesk}`);
  assert.match(lowAttrDesk, /本周用量还太少，暂不估算/, `expected localized attrTooLittle note in desktop quota detail: ${lowAttrDesk}`);

  // 第 6 条（桌面）：切到 Claude（activity error）确认显示真实错误而不是「还没有用量记录」
  rich.setState({ ...richState, provider: 'claude' });
  await delay(120);
  await rich.win.webContents.executeJavaScript(`document.querySelector('[data-tab="usage"]')?.click(); document.querySelector('[data-token-range="week"]')?.click()`);
  await delay(120);
  const claudeUsage = await rich.win.webContents.executeJavaScript(`document.getElementById('usagePanel')?.innerText || ''`);
  assert.match(claudeUsage, /~\/\.claude\/projects/, `activity error reason missing: ${claudeUsage}`);
  assert.doesNotMatch(claudeUsage, /还没有用量记录/, `activity error must not say 还没有用量记录: ${claudeUsage}`);

  assert.equal(rich.errors.length, 0, `desktop errors: ${rich.errors}`);
  rich.win.destroy();
}

async function testMobileAll() {
  const token = 'rework-mobile-token';
  const richState = buildRichTestState();
  const server = createMobileServer({
    assetsDir: path.join(ROOT, 'src', 'mobile'),
    getAccessToken: () => token,
    getState: () => richState,
    onRefresh: () => {},
    host: '127.0.0.1',
    port: 0
  });
  const address = await server.start();
  const win = new BrowserWindow({
    width: 390,
    height: 844,
    useContentSize: true,
    show: false,
    frame: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  const errors = [];
  win.webContents.on('console-message', (ev) => {
    if (ev.level === 'error' || ev.level === 3) {
      errors.push(`${ev.message} (${ev.sourceId}:${ev.lineNumber})`);
      console.error('[renderer-console]', ev.message, `${ev.sourceId}:${ev.lineNumber}`);
    }
  });

  try {
    await win.loadURL(`http://127.0.0.1:${address.port}/mobile/?token=${token}`);
    await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 8000;
      const tick = () => {
        if (document.body.classList.contains('ready')) return resolve(true);
        if (Date.now() > deadline) return reject(new Error('mobile never became ready'));
        setTimeout(tick, 30);
      };
      tick();
    })`);
    await delay(220);

    // 1) Codex 用量页：第 3 条官方故障条 + 状态页外链、5h 小条、第 9 条周额度 <=10% 变红 + 第 19 条无空格
    const codexUsage = await win.webContents.executeJavaScript(`(() => {
      const hero = document.getElementById('quotaGrid');
      const cols = [...hero.querySelectorAll('.q > div')];
      const banner = document.getElementById('usageBanner');
      document.querySelector('[data-token-range="quota"]')?.click();
      return {
        fiveCrit: cols[0]?.classList.contains('crit'),
        weekCrit: cols[1]?.classList.contains('crit'),
        heroText: hero.innerText,
        bannerText: banner?.innerText || '',
        bannerLink: banner?.querySelector('a')?.href || ''
      };
    })()`);
    assert.equal(codexUsage.fiveCrit, true, '5h <=10% must be crit');
    assert.equal(codexUsage.weekCrit, true, 'weekly <=10% must be crit (issue #9)');
    assert.doesNotMatch(codexUsage.heroText, /照这样\s+.+\s+后用完/, `Chinese pace text has extra space: ${codexUsage.heroText}`);
    assert.match(codexUsage.bannerText, /Elevated API error rates/, `serviceStatus incident missing (issue #3): ${codexUsage.bannerText}`);
    assert.equal(codexUsage.bannerLink, 'https://status.openai.com/', 'serviceStatus home link missing');
    await delay(120);

    // 5 小时窗口小条（peak）
    const fiveBarCount = await win.webContents.executeJavaScript(`document.querySelectorAll('#tokenCard [data-chart="quota"] svg rect').length`);
    assert.ok(fiveBarCount >= 1, `expected 5h window bars from peak field (issue #3), got ${fiveBarCount}`);

    // 2) 第 2 条：手机日历补空（今天无记录、中间缺天）
    await win.webContents.executeJavaScript(`document.querySelector('[data-token-range="week"]')?.click()`);
    await delay(120);
    const calCheck = await win.webContents.executeJavaScript(`(() => {
      const todayIso = window.CMM_CARDS.isoDate(new Date());
      const bars = [...document.querySelectorAll('#tokenCard [data-chart="week"] [data-d]')];
      const lastBarDay = bars[bars.length - 1]?.dataset?.d;
      const stText = document.querySelector('#tokenCard .st')?.innerText || '';
      const weekView = window.CMM_CARDS.buildView('week', null);
      document.querySelector('[data-token-range="month"]')?.click();
      const cells = [...document.querySelectorAll('#tokenCard [data-chart="month"] [data-d]')];
      const monthFacts = document.querySelector('#tokenCard .ft')?.innerText || '';
      return { todayIso, barCount: bars.length, lastBarDay, stText, cellCount: cells.length, monthFacts };
    })()`);
    assert.equal(calCheck.barCount, 7, 'week tab must have 7 calendar bars');
    assert.equal(calCheck.lastBarDay, calCheck.todayIso, `rightmost bar must be today (${calCheck.todayIso}), not yesterday (${calCheck.lastBarDay})`);
    assert.match(calCheck.stText, /今天\s*0/, `today with no usage must show 0, got: ${calCheck.stText}`);
    assert.equal(calCheck.cellCount, 30, 'month tab must have 30 calendar cells');
    assert.match(calCheck.monthFacts, /4\s*天/, `expected 4 active days in last 30 days, got: ${calCheck.monthFacts}`);

    // 3) 第 12 条：周报明细多色型号、整周分母（44%）、空项目名显示「其余」
    await win.webContents.executeJavaScript(`document.querySelector('[data-token-range="recap"]')?.click()`);
    await delay(100);
    await win.webContents.executeJavaScript(`document.querySelector('#usageView .dy')?.click()`);
    await delay(120);
    const recapDetail = await win.webContents.executeJavaScript(`(() => {
      const colors = [...document.querySelectorAll('#sheetOverlay .sbr i')].map((el) => el.style.background || el.style.backgroundColor);
      const text = document.getElementById('sheetOverlay')?.innerText || '';
      document.querySelector('#sheetOverlay [data-close]')?.click();
      return { colors, text };
    })()`);
    assert.ok(recapDetail.colors.length >= 2 && recapDetail.colors[0] !== recapDetail.colors[1], `recap models must use distinct colors (issue #12): ${JSON.stringify(recapDetail.colors)}`);
    assert.ok(!recapDetail.colors.some((c) => c.includes('var(--a)')), `recap models must not hardcode var(--a): ${JSON.stringify(recapDetail.colors)}`);
    assert.match(recapDetail.text, /44%/, `expected 22M/50M = 44% in mobile recap detail: ${recapDetail.text}`);
    assert.match(recapDetail.text, /其余/, `empty project name must render as 其余: ${recapDetail.text}`);

    // 4) 第 3 + 16 + 22 条：Codex 重置页官方重置卡（从 usage.data.resetCredits 读取，仅可用卡计入总数=3，时间线使用 <time>/<em> 不折行）
    await win.webContents.executeJavaScript(`document.querySelector('.view-switch [data-view="reset"]')?.click()`);
    await delay(150);
    const mobileReset = await win.webContents.executeJavaScript(`({
      hero: document.getElementById('resetHero')?.innerText || '',
      tickets: document.querySelectorAll('#resetCards .tk1').length,
      expTickets: document.querySelectorAll('#resetCards .tk1.exp').length,
      listText: document.getElementById('resetCards')?.innerText || '',
      tlUsesTime: Boolean(document.querySelector('#resetCards .tl li > time')),
      tlUsesEm: Boolean(document.querySelector('#resetCards .tl li > em'))
    })`);
    assert.match(mobileReset.hero, /\b3\s*张/, `mobile usable reset cards should be 3, got: ${mobileReset.hero}`);
    assert.equal(mobileReset.tickets, 7, `expected 7 tickets (6 official + 1 manual), got ${mobileReset.tickets}`);
    assert.equal(mobileReset.expTickets, 4, `expected 4 dimmed non-usable tickets, got ${mobileReset.expTickets}`);
    assert.match(mobileReset.listText, /已暂停/, 'mobile paused card must show status');
    assert.equal(mobileReset.tlUsesTime, true, 'mobile timeline must use <time> element (issue #22)');
    assert.equal(mobileReset.tlUsesEm, true, 'mobile timeline must use <em> element (issue #22)');

    // 5) Claude：第 3 条 Fable 标签 & 入口拆分、第 11 条 Fable 不借主周曲线、第 6 条活动报错显示原因
    await win.webContents.executeJavaScript(`document.querySelector('.view-switch [data-view="usage"]')?.click(); document.querySelector('#providerSwitch [data-provider="claude"]')?.click()`);
    await delay(180);
    const claudeRes = await win.webContents.executeJavaScript(`(() => {
      // 切到 Fable 额外分组
      document.querySelector('[data-quota-toggle]')?.click();
      const chipText = document.querySelector('[data-quota-toggle]')?.innerText || '';
      document.querySelector('[data-token-range="quota"]')?.click();
      const quotaText = document.getElementById('tokenCard')?.innerText || '';
      const curvePaths = document.querySelectorAll('#tokenCard [data-chart="quota"] svg path[stroke-width="2.2"], #tokenCard [data-chart="quota"] svg path[stroke-width="2"]').length;
      // 打开额度明细检查 surfaceBreakdown.rows
      document.querySelector('[data-go="quota"]')?.click();
      const quotaDetailText = document.getElementById('sheetOverlay')?.innerText || '';
      document.querySelector('#sheetOverlay [data-close]')?.click();
      // 切到 7 天标签检查 activity 报错原因
      document.querySelector('[data-token-range="week"]')?.click();
      const weekErrText = document.getElementById('tokenCard')?.innerText || '';
      // 切到重置页看 Fable 时间线名
      document.querySelector('.view-switch [data-view="reset"]')?.click();
      const resetText = document.getElementById('resetCards')?.innerText || '';
      return { chipText, quotaText, curvePaths, quotaDetailText, weekErrText, resetText };
    })()`);
    assert.match(claudeRes.chipText, /Fable/, `expected Fable chip (issue #3), got: ${claudeRes.chipText}`);
    assert.match(claudeRes.quotaText, /样本不足|正在记录|积累中/, `Fable must not borrow main week curve (issue #11): ${claudeRes.quotaText}`);
    assert.equal(claudeRes.curvePaths, 0, `Fable must not render borrowed curve path when no Fable samples exist`);
    assert.match(claudeRes.quotaDetailText, /Claude Code/, `surfaceBreakdown rows missing Claude Code (issue #3): ${claudeRes.quotaDetailText}`);
    assert.match(claudeRes.quotaDetailText, /对话 · Cowork/, `surfaceBreakdown rows missing Cowork (issue #3): ${claudeRes.quotaDetailText}`);
    assert.match(claudeRes.weekErrText, /~\/\.claude\/projects/, `mobile activity error reason missing (issue #6): ${claudeRes.weekErrText}`);
    assert.match(claudeRes.resetText, /周额度 · Fable/, `reset timeline missing Fable label (issue #3): ${claudeRes.resetText}`);

    // 6) Google (Antigravity)：第 3 条 5h GPT/Claude 标签 + extra fold:'five' 归入 5h
    await win.webContents.executeJavaScript(`document.querySelector('.view-switch [data-view="usage"]')?.click(); document.querySelector('#providerSwitch [data-provider="antigravity"]')?.click()`);
    await delay(150);
    const agOpts = await win.webContents.executeJavaScript(`(() => {
      const h = window.__CMM_MOBILE_HELPERS__;
      // 同时验证只有主 5h 时的 GPT/Claude 小标签与 extra fold:'five' 归属
      const fiveOpts = h.buildQuotaOptions({ data: {
        primaryWindow: { group: 'GPT/Claude', remainingPercent: 76 },
        extraWindows: [{ name: 'ag_five', group: 'Antigravity', fold: 'five', remainingPercent: 90 }]
      } }, 'antigravity', 'five');
      return {
        fiveLabels: fiveOpts.map((o) => o.label),
        heroText: document.getElementById('quotaGrid')?.innerText || ''
      };
    })()`);
    assert.deepEqual(agOpts.fiveLabels, ['GPT/Claude', 'Antigravity'], `fold:'five' must map into 5h options: ${JSON.stringify(agOpts.fiveLabels)}`);

    // 7) DeepSeek：第 3 条 balance.total / toppedUp / granted + 第 5 条无前 30 天不写升降
    await win.webContents.executeJavaScript(`document.querySelector('#providerSwitch [data-provider="deepseek"]')?.click()`);
    await delay(150);
    const dsRes = await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-token-range="month"]')?.click();
      return {
        hero: document.getElementById('quotaGrid')?.innerText || '',
        st: document.querySelector('#tokenCard .st')?.innerText || ''
      };
    })()`);
    assert.match(dsRes.hero, /¥42\.50/, `DeepSeek balance.total missing (issue #3): ${dsRes.hero}`);
    assert.match(dsRes.hero, /30\.00/, `DeepSeek balance.toppedUp missing: ${dsRes.hero}`);
    assert.doesNotMatch(dsRes.st, /[↑↓]/, `provider without prior 30d history must not show month delta: ${dsRes.st}`);

    // 8) 第 2 轮回归（手机）：#3 attrTooLittle、#4 额度归因点数与入口拆分一致、#5 近 30 天升降、#7 单月真实天数、#9 46 分钟大字不写 0 时
    const r2State = JSON.parse(JSON.stringify(richState));
    const nowR2 = Date.now();
    // Codex: 46 分钟重置 + 前 30 天历史供 30 天环比 + 跨月历史供单月天数检查
    r2State.usage.data.primaryWindow = { remainingPercent: 82, usedPercent: 18, resetAt: nowR2 + 46 * 60_000 };
    r2State.tokenActivity.data.coverageStart = isoOffset(70);
    r2State.tokenActivity.data.history = {
      status: 'ready',
      coverageStart: isoOffset(70),
      days: [
        { day: isoOffset(45), tokens: 40_000_000, ioTokens: 5_000_000, inputTokens: 30_000_000, cachedInputTokens: 24_000_000, models: [{ model: 'gpt-5.3-codex', value: 40_000_000 }] }
      ]
    };
    // Claude: 周已用 56%，surfaceBreakdown: Claude Code 40% + Chat 16%，本地 1 个项目 api-server -> 归因应为 api-server 40%、对话 · Cowork 16%（绝非 71% / 29%）
    r2State.claudeUsage.data.secondaryWindow = { remainingPercent: 44, usedPercent: 56, resetAt: nowR2 + 4 * 86_400_000 };
    r2State.claudeUsage.data.surfaceBreakdown = {
      asOf: nowR2,
      windowStart: nowR2 - 3 * 86_400_000,
      rows: [
        { key: 'claude_code', label: 'Claude Code', sharePercent: 71, limitPercent: 40 },
        { key: 'chat', label: 'Chat', sharePercent: 29, limitPercent: 16 }
      ]
    };
    r2State.claudeActivity = {
      status: 'ready',
      fetchedAt: nowR2,
      data: {
        days: [{ day: isoOffset(0), tokens: 20_000_000, inputTokens: 16_000_000, cachedInputTokens: 12_000_000, models: [{ model: 'claude-opus-4', value: 20_000_000 }] }],
        windows: {
          fiveHour: { tokens: 10_000_000, ioTokens: 1_000_000, inputTokens: 8_000_000, cachedInputTokens: 6_000_000 },
          week: {
            tokens: 100_000_000,
            ioTokens: 10_000_000,
            inputTokens: 80_000_000,
            cachedInputTokens: 64_000_000,
            attribution: {
              pricedCostUsd: 200,
              pricedTokens: 100_000_000,
              projects: [{ name: 'api-server', costUsd: 200, tokens: 100_000_000 }]
            }
          }
        }
      }
    };
    // Google: 周已用 0.4%（太少，触发 attrTooLittle）
    r2State.antigravityUsage.data.secondaryWindow = { group: 'Antigravity', label: 'Antigravity', remainingPercent: 99.6, usedPercent: 0.4, resetAt: nowR2 + 5 * 86_400_000 };
    r2State.antigravityActivity.data.windows = {
      fiveHour: { tokens: 5_000_000, ioTokens: 500_000, inputTokens: 4_000_000, cachedInputTokens: 3_000_000 },
      week: {
        tokens: 5_000_000,
        ioTokens: 500_000,
        inputTokens: 4_000_000,
        cachedInputTokens: 3_000_000,
        attribution: { pricedCostUsd: 0.5, pricedTokens: 5_000_000, projects: [{ name: 'demo', costUsd: 0.5, tokens: 5_000_000 }] }
      }
    };
    server.broadcast(r2State);
    await delay(200);

    // #5 近 30 天升降 & #7 当月真实天数 & #9 手机重置页 46 分钟大字
    await win.webContents.executeJavaScript(`document.querySelector('.view-switch [data-view="usage"]')?.click(); document.querySelector('#providerSwitch [data-provider="codex"]')?.click()`);
    await delay(150);
    const r2Codex = await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-token-range="month"]')?.click();
      const monthSt = document.querySelector('#tokenCard .st')?.innerText || '';
      document.querySelector('[data-token-range="year"]')?.click();
      document.querySelector('#usageView .dy')?.click();
      const monthDetail = document.getElementById('sheetOverlay')?.innerText || '';
      document.querySelector('#sheetOverlay [data-close]')?.click();
      document.querySelector('.view-switch [data-view="reset"]')?.click();
      const resetHero = document.getElementById('resetHero')?.innerText || '';
      return { monthSt, monthDetail, resetHero, todayDate: new Date().getDate() };
    })()`);
    assert.match(r2Codex.monthSt, /近 30 天\s+[↑↓]\d+%/, `mobile 30-day delta missing (round2 #5): ${r2Codex.monthSt}`);
    assert.match(r2Codex.monthDetail, new RegExp(`/${r2Codex.todayDate}\\s*天`), `mobile current month detail must use actual day count /${r2Codex.todayDate} (round2 #7): ${r2Codex.monthDetail}`);
    assert.doesNotMatch(r2Codex.resetHero, /(?:^|[^\d])0\s*时/, `mobile reset hero under-1h must not show 0时 (round2 #9): ${r2Codex.resetHero}`);
    assert.match(r2Codex.resetHero, /4[56]\s*分/, `mobile reset hero under-1h should show 46分 (round2 #9): ${r2Codex.resetHero}`);

    // #4 手机 Claude 额度明细点数与入口拆分一致（显示 16% 而非 29%）
    await win.webContents.executeJavaScript(`document.querySelector('.view-switch [data-view="usage"]')?.click(); document.querySelector('#providerSwitch [data-provider="claude"]')?.click()`);
    await delay(150);
    const r2Claude = await win.webContents.executeJavaScript(`(() => {
      // 切回主周分组（之前切去了 Fable）
      const chip = document.querySelector('[data-quota-toggle]');
      if (chip && /Fable/i.test(chip.innerText)) chip.click();
      document.querySelector('[data-go="quota"]')?.click();
      const text = document.getElementById('sheetOverlay')?.innerText || '';
      const pcts = [...document.querySelectorAll('#sheetOverlay .rw2 small')].map((el) => el.textContent.trim());
      document.querySelector('#sheetOverlay [data-close]')?.click();
      return { text, pcts };
    })()`);
    assert.ok(!r2Claude.pcts.includes('29%') && !r2Claude.pcts.includes('71%'), `mobile attribution must show points (40%/16%), not share of usedPercent (71%/29%) (round2 #4): ${JSON.stringify(r2Claude.pcts)}`);
    assert.ok(r2Claude.pcts.filter((p) => p === '16%').length >= 2, `Cowork should show 16% in both attribution and surface breakdown (round2 #4): ${JSON.stringify(r2Claude.pcts)}`);

    // #3 手机 Google 额度明细在用量过少时显示 attrTooLittle，绝不空白或吐代号
    await win.webContents.executeJavaScript(`document.querySelector('#providerSwitch [data-provider="antigravity"]')?.click()`);
    await delay(150);
    const r2Ag = await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-go="quota"]')?.click();
      const text = document.getElementById('sheetOverlay')?.innerText || '';
      document.querySelector('#sheetOverlay [data-close]')?.click();
      return text;
    })()`);
    assert.doesNotMatch(r2Ag, /attrEarly|attrTooLittle|attrUnpriced/, `mobile quota detail leaked raw key: ${r2Ag}`);
    assert.match(r2Ag, /本周用量还太少，暂不估算/, `mobile quota detail missing attrTooLittle note (round2 #3): ${r2Ag}`);

    assert.equal(errors.length, 0, `mobile console errors: ${errors}`);
  } finally {
    win.destroy();
    await server.stop();
  }
}

async function testSettingsUpdateCopy() {
  let settingsObj = {
    language: 'zh-CN',
    provider: 'codex',
    providerSettings: { claude: { enabled: true }, antigravity: { enabled: true } },
    updateCheckEnabled: false,
    update: { enabled: false, current: VERSION, status: 'idle', error: null, latest: null, available: false }
  };
  ipcMain.removeHandler('settings:get');
  ipcMain.removeHandler('app:version');
  ipcMain.removeHandler('app:name');
  ipcMain.handle('settings:get', () => settingsObj);
  ipcMain.handle('app:version', () => VERSION);
  ipcMain.handle('app:name', () => 'Glaudex');

  const win = new BrowserWindow({
    width: 640,
    height: 700,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  await win.loadFile(path.join(ROOT, 'src', 'settings.html'));
  await delay(250);

  // 1) 未检查 / 关闭更新检查（status: 'idle'）绝不能显示「已是最新版」
  const idleText = await win.webContents.executeJavaScript(`document.body.innerText`);
  assert.doesNotMatch(idleText, /已是最新版|Up to date|最新バージョン/, `idle update must not say 已是最新版: ${idleText}`);

  // 2) 检查失败（status: 'error'）也不能显示「已是最新版」
  settingsObj = {
    ...settingsObj,
    updateCheckEnabled: true,
    update: { enabled: true, current: VERSION, status: 'error', available: false, error: 'network error', latest: null }
  };
  win.webContents.send('settings:update', settingsObj);
  await delay(150);
  const errText = await win.webContents.executeJavaScript(`document.body.innerText`);
  assert.doesNotMatch(errText, /已是最新版|Up to date|最新バージョン/, `error update must not say 已是最新版: ${errText}`);

  // 3) 仅检查成功且无新版（status: 'ready', latest.version 存在）才显示「已是最新版」
  settingsObj = {
    ...settingsObj,
    updateCheckEnabled: true,
    update: { enabled: true, current: VERSION, status: 'ready', available: false, error: null, latest: { version: VERSION } }
  };
  win.webContents.send('settings:update', settingsObj);
  await delay(150);
  const readyText = await win.webContents.executeJavaScript(`document.body.innerText`);
  assert.match(readyText, /已是最新版/, `ready non-available update should show 已是最新版: ${readyText}`);

  win.destroy();
}

app.whenReady().then(async () => {
  console.log('STEP: desktop');
  await testDesktopAll();
  console.log('STEP: mobile');
  await testMobileAll();
  console.log('STEP: settings');
  await testSettingsUpdateCopy();
  console.log('ALL_REWORK_ELECTRON_CHECKS_PASSED');
  app.quit();
}).catch((err) => {
  console.error('CHECK FAILED:', err);
  app.exit(1);
});
