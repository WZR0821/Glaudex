'use strict';
// electron scripts/qa-interactions.js [输出目录]。只运行渲染器，网络请求由本进程的示例协议应答。
const { app, BrowserWindow, ipcMain, nativeTheme, session } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { freshOutputDir, parseArgs, resolveOutputDir, resolveOutputFile, writePng } = require('./qa-output');
const { createMobilePayload } = require('../src/mobile-server');
const { sizes } = require('./qa-mobile-layout');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glaudex-interactions-'));
const output = resolveOutputDir(parseArgs(__filename).positional[0] || freshOutputDir('glaudex-shots'));
app.setPath('userData', tmp);
app.on('window-all-closed', () => {});
app.on('quit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const demo = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-demo-state.js'), '--today=2026-12-26'], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, maxBuffer: 16 * 1024 * 1024
}));
const now = +new Date(2026, 11, 26, 15);
const hour = 3600000;
demo.enabledProviders = ['codex', 'claude', 'antigravity'];
demo.usage.data.fiveHourUnlimited = demo.tokenActivity.data.fiveHourUnlimited = false;
demo.usage.data.primaryWindow = { resetAt: now + 4 * hour, usedPercent: 0, remainingPercent: 100 };
demo.usage.data.secondaryWindow = { resetAt: now + 60 * hour, usedPercent: 37, remainingPercent: 63 };
demo.usageHistoryWeek.codex = [[-108,0],[-80,2],[-58,5],[-22,7],[-3,7],[-2,17],[-1,27],[0,37]]
  .map(([h, week]) => ({ t: now + h * hour, week }));
let refreshes = 0;
let win;
let phone;
let step;
let shots = 0;
const errors = [];
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const run = (code) => win.webContents.executeJavaScript(code);
const send = (cmd, params) => win.webContents.debugger.sendCommand(cmd, params);
const body = () => phone ? '#tokenCard' : '#tokenActivity';
const wait = async (condition, timeout = 5000) => {
  const deadline = Date.now() + timeout;
  while (!await run(condition)) {
    if (Date.now() > deadline) throw new Error('timeout: ' + condition + ' ' + errors.join(', '));
    await delay(35);
  }
};
async function picture(name) {
  await run('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  const image = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
  assert(!image.isEmpty(), 'blank capture ' + name);
  writePng(resolveOutputFile(path.join(output, name + '.png')), image);
  shots++;
}
async function setup(mobile, width, height, freezeEntry = false) {
  if (win) win.destroy();
  phone = mobile;
  win = new BrowserWindow({
    show: false, frame: false, width, height, useContentSize: true,
    webPreferences: {
      preload: mobile ? undefined : path.join(__dirname, '../src/preload.js'), sandbox: true,
      backgroundThrottling: false, contextIsolation: true, nodeIntegration: false
    }
  });
  const wc = win.webContents;
  await win.loadURL('about:blank');
  wc.on('console-message', e => { if (e.level === 'error') errors.push(e.message.split('\n')[0]); });
  wc.debugger.attach('1.3');
  console.log('attached', width, height);
  await send('Page.enable');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const NativeDate = Date;
    window.Date = class extends NativeDate {
      constructor(...args) { super(...(args.length ? args : [${now}])); }
      static now() { return ${now}; }
    };
    window.freeze = (ms) => {
      const list = document.getAnimations();
      for (const a of list) { a.pause(); a.currentTime = ms; }
      return list.length;
    };
    window.thaw = () => document.getAnimations().forEach(a => a.play());
    window.q = (s) => document.querySelector(s);
    window.frame = () => new Promise(r => requestAnimationFrame(() => r(true)));
    window.addEventListener('DOMContentLoaded', () => {
      if (${freezeEntry}) {
        document.documentElement.style.setProperty('--sat','59px');
        document.documentElement.style.setProperty('--sab','34px');
        const observe = new MutationObserver(() => {
          if (!q('.digit-roll')) return;
          observe.disconnect();
          freeze(0);
        });
        observe.observe(document.body, { childList: true, subtree: true });
      }
    });
  ` });
  if (mobile) await win.loadURL('https://glaudex.invalid/mobile/index.html');
  else await win.loadFile(path.join(__dirname, '../src/index.html'));
  await wait(`!!q('${body()} .ch')`);
  if (!mobile) wc.send('panel:motion', 'opening');
  await delay(90);
  console.log('loaded', await run('[innerWidth,innerHeight,document.hidden,!!q(".digit-roll"), document.getAnimations().length]'));
}
function serve() {
  ipcMain.handle('state:get', () => demo);
  ipcMain.handle('state:refresh', () => demo);
  ipcMain.handle('provider:set', (_e, id) => ({ ...demo, provider: id }));
  session.defaultSession.protocol.handle('https', (request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'glaudex.invalid') return new Response(null, { status: 403 });
    if (url.pathname === '/api/state') return Response.json(createMobilePayload(demo));
    if (url.pathname === '/api/events') return new Response(new ReadableStream({ start(c) {
      c.enqueue(new TextEncoder().encode(': heartbeat\n\n'));
    } }), { headers: { 'Content-Type': 'text/event-stream' } });
    if (url.pathname === '/api/refresh') {
      refreshes++;
      return new Response(null, { status: 204 });
    }
    const file = path.basename(url.pathname);
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }[path.extname(file)];
    if (!type) return new Response(null, { status: 404 });
    return new Response(fs.readFileSync(path.join(__dirname, '../src/mobile', file)), { headers: {
      'Content-Type': type + '; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'"
    } });
  });
}
const click = (selector) => `q('${selector}').click();`;
const tab = (id) => click('[data-token-range="' + id + '"]');
const idle = async (label) => {
  const rest = await run(`document.getAnimations().map(a => [a.effect.target.className, a.playState, a.effect.getTiming().duration, a.animationName || a.transitionProperty || 'waapi', document.querySelector('[data-drag]')?.dataset.drag])`);
  assert.deepEqual(rest, [], label + ' animations: ' + rest);
  assert(!await run("!!q('.range-motion,.slide-copy,.digit-roll,.burn-preview,[data-drag]')"), label + ' leftover nodes');
};
async function canonical(label) {
  await idle(label);
  const same = await run(`(() => {
    const root = q('${body()}');
    const get = () => [root.querySelector('.ch').outerHTML, q('${phone ? '#quotaGrid' : '#meters'}').innerHTML];
    const before = get();
    ${phone ? 'els.quotaGrid._markup = null; render();' : 'renderedMarkup.delete(els.tokenActivity); renderedMarkup.delete(els.meters); sectionSignatures.clear(); render(currentState);'}
    return before.every((v,i) => get()[i] === v);
  })()`);
  assert(same, label + ' DOM differs from direct render');
}
const change = (a, b) => `(() => {
  const u = ${phone ? 'providerSlice().usage' : 'currentState.usage'}.data;
  u.primaryWindow.remainingPercent = ${a}; u.primaryWindow.usedPercent = 100 - ${a};
  u.secondaryWindow.remainingPercent = ${b}; u.secondaryWindow.usedPercent = 100 - ${b};
  ${phone ? 'render()' : 'render(currentState)'};
})();`;
const settle = async () => { await run('thaw()'); await wait('document.getAnimations().length === 0'); };
async function point(sel, fx = .5, fy = .5) {
  return run(`(() => { const r = q('${sel}').getBoundingClientRect(); return [r.x + r.width * ${fx}, r.y + r.height * ${fy}] })()`);
}
async function touch(type, pt) {
  const params = { type: 'touch' + type, touchPoints: pt ? [{ x: pt[0], y: pt[1], id: 1 }] : [] };
  await send('Input.dispatchTouchEvent', params);
  await delay(34);
}
async function pointer(type, pt) {
  if (phone) return touch(type, pt);
  await send('Input.dispatchMouseEvent', {
    type: { Start: 'mousePressed', Move: 'mouseMoved', End: 'mouseReleased' }[type],
    x: pt[0], y: pt[1], button: 'left', buttons: type === 'End' ? 0 : 1, clickCount: 1
  });
  await delay(30);
}
const add = ([x,y], dx, dy = 0) => [x + dx,y + dy];

async function four(language, dir, full) {
  // 上一轮试算拖到右侧，切回周图前先把指针移出图例，避免把悬停状态当成原色。
  if (!phone) await send('Input.dispatchMouseEvent', { type:'mouseMoved', x:10, y:10 });
  const chart = body() + ' .ch';
  const legend = body() + ' .lg li[data-model]';
  const waitCheck = async (label) => {
    if (full) await delay(1030);
    else await settle();
    await canonical(label);
  };
  await run(`${phone ? 'lang' : 'currentState.language'} = '${language}'; ${phone ? 'render()' : 'render(currentState)'}; ${tab('week')}`);
  await settle();
  if (full) {
    step = dir + ' range';
    await picture(dir + '/1-开始');
    assert(await run(tab('month') + 'Promise.resolve().then(() => freeze(105))') > 0, 'no morph');
    assert.equal(await run("q('.range-motion').childElementCount"), 7);
    await picture(dir + '/1-中间');
    await run('thaw()');
    await waitCheck('range');
    await picture(dir + '/1-结束');
    for (const id of ['week', 'year', 'month', 'year', 'week', 'month', 'year', 'week']) {
      const result = await run(tab(id) + `Promise.resolve().then(() => [
        document.querySelectorAll('.range-motion').length,
        document.querySelectorAll('.range-motion > i').length,
        q('.range-motion').getAnimations({subtree:true}).some(a => a.playState === 'running')
      ])`);
      assert.equal(result[0], 1, 'interrupted morph ' + id);
      assert(result[1] >= 7 && result[2], 'date matching / replay ' + id + ' ' + result);
    }
    await settle();
    await canonical('rapid');
  }
  step = dir + ' legend';
  await picture(dir + '/2-开始');
  const base = await run(`[...q('${chart}').querySelectorAll('.ly')].map(n => getComputedStyle(n).fill)`);
  const count = await run(click(legend) + 'freeze(65)');
  assert(count > 0, 'no highlight');
  await picture(dir + '/2-中间');
  await settle();
  const result = await run(`(() => {
    const row = q('${legend}');
    const id = row.dataset.model;
    const marks = [...q('${chart}').querySelectorAll('.ly')];
    const bars = [...q('${chart}').querySelectorAll('.bc')];
    return {
      name: row.getAttribute('aria-label'), pressed: row.getAttribute('aria-pressed'),
      correct: bars.every(b => (b.querySelector('.vt')?.textContent || '') ===
        ([...b.querySelectorAll('.ly')].find(n => n.dataset.model === id)?.dataset.amount || '')),
      fills: marks.map(n => [n.dataset.model === id, getComputedStyle(n).fill, getComputedStyle(n).opacity])
    };
  })()`);
  assert.equal(result.pressed, 'true');
  assert(result.name.includes('%') && result.correct, 'legend labels');
  assert(result.fills.some(([same]) => !same));
  result.fills.forEach(([same, fill, opacity], i) => {
    assert.equal(fill === base[i], same);
    assert.equal(opacity, '1');
    assert(!/rgba|\//.test(fill), fill);
  });
  await picture(dir + '/2-锁定');
  await run(click(legend));
  await waitCheck('legend');
  await picture(dir + '/2-结束');

  await run(tab('quota'));
  await settle();
  if (full) {
    step = dir + ' numbers';
    await picture(dir + '/3-开始');
    const result = await run(change(99,54) + 'freeze(125);[document.querySelectorAll(".digit-roll").length, q(".digit-roll").textContent]');
    assert.deepEqual(result, [3, '99']);
    await picture(dir + '/3-中间');
    await run(change(99,54) + 'thaw()');
    await waitCheck('digits');
    await picture(dir + '/3-结束');
    await run(change(10,45) + change(9,44) + change(100,63));
    await settle();
    await canonical('replaced digits');
  }

  step = dir + ' preview';
  const pt = await point('.burn-handle');
  const dest = add(pt, 36);
  await picture(dir + '/4-开始');
  await pointer('Start', pt);
  await pointer('Move', dest);
  await wait("!!q('.burn-preview')");
  assert.equal(await run("q('.burn-handle').getAttribute('aria-valuenow')"), '3');
  await picture(dir + '/4-中间');
  const out = add(pt, 138);
  await pointer('Move', out);
  assert(await run("!!q('.burn-preview path.bad') && !q('.burn-preview path').getAttribute('d').includes('H')"));
  await picture(dir + '/4-用完');
  await pointer('End', out);
  if (full) {
    await delay(1020);
    assert.equal(await run('document.getAnimations().length'), 0);
    assert(await run("!!q('.burn-preview')"));
    await wait("!!q('.burn-preview')?.getAnimations().length");
    await run('freeze(100)');
    await picture(dir + '/4-恢复中间');
    await settle();
    // 淡出移出 getAnimations() 时，当前帧的 finished 回调可能还没清理预览。
    await run('frame()');
  } else await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await canonical('preview');
  await picture(dir + '/4-结束');
  console.log('passed', dir);
}

async function edgeChecks() {
  step = phone ? 'phone boundaries' : 'panel boundaries';
  const row = body() + ' .lg li[data-model]';
  const key = (selector, key) => `q('${selector}').dispatchEvent(new KeyboardEvent("keydown",{key:"${key}",bubbles:true,cancelable:true}));`;
  const muted = "!!q('.ly.muted')";
  const roll = "!!q('.digit-roll')";
  const usage = phone ? 'providerSlice().usage' : 'currentState.usage';
  const render = phone ? 'render();' : 'render(currentState);';
  const generation = phone ? 'providerSlice().usageGeneration=1;' : 'currentState.usageGeneration={codex:1};';
  const press = click(row);
  await run(tab('week'));
  await settle();
  if (!phone) {
    assert.equal(await run("Math.round(q('#tokenActivity .dy').getBoundingClientRect().top)"), 513);
    const [x,y] = await point(row);
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', x, y });
    assert(await run(muted), 'hover missed');
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', x:10, y:10 });
    assert(!await run(muted), 'hover remained');
    await run(tab('month'));
    await settle();
    const selected = await run("q('.sq .sel').dataset.d");
    await run("q('.sq .sel').focus();" + key('.sq .sel', 'ArrowLeft') + tab('week') + tab('month'));
    await settle();
    assert.equal(await run("q('.sq [tabindex=\"0\"]').dataset.d"), selected, 'stale grid focus');
    await run(tab('week'));
    await settle();
  }
  assert(await run(key(row,'Enter') + muted));
  assert(!await run(key(row,'Escape') + muted));
  assert(await run(press + render + muted), 'lock lost on update');
  assert(!await run(`q('${body()} .bc').dispatchEvent(new MouseEvent('click',{bubbles:true}));` + muted), 'day must unlock');
  await run(`[...document.querySelectorAll('${body()} .bc')].at(-1).dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
  await run(press + tab('month') + tab('week'));
  await settle();
  assert(!await run(muted), 'range must unlock');
  await run(tab('quota'));
  await settle();
  const handle = '.burn-handle';
  if (!phone) {
    const [x,y] = await point(handle);
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', x, y });
    assert(await run("q('#chartTooltip').classList.contains('visible')"), 'hover hint');
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', x:10, y:10 });
  }
  assert.equal(await run(`q('${handle}').focus();` + key(handle,'ArrowRight') + key(handle,'ArrowRight') +
    key(handle,'ArrowLeft') + "q('.burn-handle').getAttribute('aria-valuenow')"), '0.5');
  assert.equal(await run(key(handle,'End') + "q('.burn-handle').getAttribute('aria-valuenow')"), '24');
  assert(!await run(key(handle,'Escape') + "!!q('.burn-preview')"));
  assert(!await run(generation + change(92,59) + roll), 'account switch rolled');
  assert(!await run(usage + '.data.heldAt=Date.now();' + change(77,52) + roll), 'held value rolled');
  assert(!await run("!!q('.burn-handle')"), 'stale trial');
  await run('delete ' + usage + '.data.heldAt;' + change(0,0));
  await settle();
  await canonical('zero');
  if (!phone) {
    win.webContents.send('panel:motion','closing');
    await delay(80);
    assert(!await run(change(61,45) + roll), 'hidden panel rolled');
    win.webContents.send('panel:motion','opening');
    await wait(roll);
    await settle();
    await canonical('reopen');
  }
  await send('Emulation.setEmulatedMedia',{ features:[{name:'prefers-reduced-motion',value:'reduce'}] });
  await delay(80);
  await run(change(100,63) + tab('week') + press + tab('month') + tab('year') + tab('quota') + key(handle,'ArrowRight'));
  assert.equal(await run('document.getAnimations().length'), 0, 'reduced animations');
  await run(key(handle,'Escape'));
  await canonical('reduced');
  await send('HeapProfiler.collectGarbage');
  const pid = win.webContents.getOSProcessId();
  const memory = app.getAppMetrics().find(m => m.pid === pid)?.memory;
  console.log('boundaries passed', await run('innerHeight'), 'isolated renderer KB', memory);
}

async function gestures() {
  nativeTheme.themeSource = 'light';
  step = 'mobile entry';
  await setup(true,430,932,true);
  await wait('!!q(".digit-roll")');
  const meterFits = () => run(`[...q('#quotaGrid').querySelectorAll('.q > div')].every(el => {
    const number = el.querySelector('.n').getBoundingClientRect();
    const unit = el.querySelector('.u').getBoundingClientRect();
    return unit.top >= number.top && unit.bottom <= number.bottom + 1 &&
      el.querySelector('.r').getBoundingClientRect().bottom <= q('.sheet').getBoundingClientRect().top;
  })`);
  assert(await meterFits(), 'wrapped intro percentage');
  await picture('手机/B8-首次进入-开始');
  await run('freeze(130)');
  assert(await meterFits(), 'intro pushed down progress bar');
  await picture('手机/B8-首次进入-中间');
  await settle();
  await run('render()');
  await delay(1040);
  await idle('entry');
  await picture('手机/B8-首次进入-结束');
  await require('./qa-phone-gestures')({
    run,send,point,add,touch,wait,settle,idle,tab,click,picture,delay,refreshes: () => refreshes,at: (s) => { step=s; }
  });
  await run("gestures.cancel(); changeProvider('claude'); selectView('usage'); changeRange('week');");
  for (const [w,h,top,bottom] of sizes) {
    step = 'overview ' + w + '×' + h;
    win.setSize(w,h);
    await delay(200);
    await run(`document.documentElement.style.setProperty('--sat','${top}px');document.documentElement.style.setProperty('--sab','${bottom}px');render()`);
    await settle();
    await picture('手机/A-' + w + 'x' + h);
  }
}

async function main() {
  console.log('QA output', output);
  serve();
  nativeTheme.themeSource = 'light';
  if (process.env.QA_REWORK === '1') {
    await require('./qa-rework')({
      run, send, setup, wait, delay, idle, settle, picture, pointer, touch, point, add, tab,
      at: s => { step = s; },
      resize: (w, h) => win.setSize(w, h),
      theme: mode => { nativeTheme.themeSource = mode; }
    });
    assert.deepEqual(errors, []);
    console.log('PASS rework', shots, output);
    return;
  }
  if (!process.env.QA_TRIAL && !process.env.QA_FOUR_ONLY) await gestures();
  if (!process.env.QA_TOUCH_ONLY) for (const [width, height] of [[406,584],[390,844],[390,746]]) {
    await setup(width !== 406, width, height);
    for (const theme of ['light','dark']) {
      nativeTheme.themeSource = theme;
      await delay(200);
      for (const language of ['zh-CN','en-US','ja-JP']) {
        const dir = width + 'x' + height + '/' + theme + '/' + language;
        await four(language, dir, language === 'zh-CN');
        if (process.env.QA_TRIAL) break;
      }
      if (process.env.QA_TRIAL) break;
    }
    await edgeChecks();
    if (process.env.QA_TRIAL && height === 844) break;
  }
  assert.deepEqual(errors, []);
  console.log('PASS', shots, output);
}

app.whenReady().then(main).then(() => app.quit(), async (err) => {
  console.error('FAIL', step, String(err).slice(0, 500), err.stack?.split('\n').filter(l => l.includes('qa-interactions')).join('\n'));
  if (win && !win.isDestroyed()) {
    console.log('diagnosis', await run(`[document.hidden, document.getAnimations().length, document.querySelector('.ch')?.dataset.chart, document.querySelector('.burn-handle')?.dataset.rate,document.querySelector('.burn-preview')?.textContent]`).catch(() => []));
    const file = resolveOutputFile(path.join(freshOutputDir('glaudex-failure'), 'failure.png'));
    console.log('failure capture', writePng(file, await win.webContents.capturePage()));
  }
  console.error('screens',output, errors);
  app.exit(1);
});
