'use strict';

// QA_REWORK=1 electron scripts/qa-interactions.js [输出目录]
// 复用隔离的渲染器、固定时钟和三平台样本。用真实浏览器输入驱动键盘、鼠标和多次触摸。
const assert = require('node:assert/strict');
const providers = ['codex', 'claude', 'antigravity'];
const languages = ['zh-CN', 'en-US', 'ja-JP'];

async function checkFocus({ at, setup, send, run, add, point, pointer, tab, settle, wait, idle, picture, theme, delay }) {
  at('desktop slider');
  await setup(false, 406, 584);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await run(tab('quota'));
  const key = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code:key, windowsVirtualKeyCode:code });
  };
  const focus = () => run(`(() => {
    const hit = q('.burn-handle'), ring = q('.burn-focus'), dot = q('.ch .pt');
    return [getComputedStyle(hit).outlineStyle, getComputedStyle(ring).stroke !== 'none',
      hit.matches(':focus-visible'), dot.cx.baseVal.value === ring.cx.baseVal.value && dot.cy.baseVal.value === ring.cy.baseVal.value];
  })()`);
  for (const mode of ['light', 'dark']) {
    theme(mode);
    await delay(240);
    await settle();
    const pt = await point('.burn-handle');
    const dest = add(pt, 36);
    await pointer('Start', pt);
    await pointer('Move', dest);
    await wait("!!q('.burn-preview')");
    assert.deepEqual(await focus(), ['none', false, false, true]);
    await picture('02-圆点/' + mode + '-鼠标拖动');
    await pointer('End', dest);
    await wait("!q('.burn-preview')");
    assert.deepEqual(await focus(), ['none', false, false, true]);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 10 });
    await key('Tab', 9);
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9, modifiers:8 });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9, modifiers:8 });
    assert.deepEqual(await focus(), ['none', true, true, true]);
    await key('ArrowRight', 39);
    assert.equal(await run("q('.burn-handle').getAttribute('aria-valuenow')"), '0.5');
    await picture('02-圆点/' + mode + '-键盘右移');
    await key('Escape', 27);
    await idle('trial');
    assert.equal(await run("Math.round(q('#tokenActivity .dy').getBoundingClientRect().top)"), 513);
  }
  console.log('slider pointer and keyboard passed');
}

async function checkSwipes({ at, run, send, point, add, delay, settle, idle, picture }) {
  const state = () => run('[provider,activeView,tokenRange]');
  const touch = (type, pt) => send('Input.dispatchTouchEvent', {
    type: 'touch' + type, touchPoints: pt ? [{ x: pt[0], y: pt[1], id: 1 }] : []
  });
  async function burst(p, dx, sequence, index) {
    const start = performance.now();
    const seen = [];
    for (let i = 0; i < sequence.length; i++) {
      await delay(Math.max(0, start + 110 * i - performance.now()));
      await touch('Start', p);
      await delay(16);
      await touch('Move', add(p, dx));
      await touch('End');
      if (i) seen.push((await state())[index]);
    }
    await delay(1050);
    seen.push((await state())[index]);
    assert.deepEqual(seen, sequence);
    await idle('110ms swipe');
    console.log('rapid swipes', seen.join(' → '));
  }
  for (const [name, selector, index, dx, sequence] of [
    ['标签', '#tokenCard .st', 2, -184, ['quota','week','month','year','recap','recap','recap']],
    ['平台', '#quotaGrid .q', 0, -184, ['codex','claude','antigravity']],
    ['底栏', '#viewSwitch', 1, 104, ['usage','reset','radar']]
  ]) {
    at(name + ' rapid');
    await run("gestures.cancel(); provider='codex'; selectView('usage'); changeRange('quota');");
    await settle();
    const start = await point(selector, dx > 0 ? .24 : .74);
    const back = await point(selector, dx > 0 ? .74 : .24);
    await picture('04-连滑/' + name + '-开始');
    await burst(start, dx, sequence.slice(1), index);
    await picture('04-连滑/' + name + '-连滑后');
    await burst(back, -dx, [...new Set(sequence)].reverse().slice(1), index);
    // 反向指头从正在落定的位置接手，不能先提交原方向。
    await touch('Start', start);
    await touch('Move', add(start, dx));
    await touch('End');
    await delay(45);
    await touch('Start', back);
    await touch('Move', add(back, -dx * 1.5));
    assert.equal((await state())[index], sequence[0]);
    await touch('End');
    await delay(330);
    assert.equal((await state())[index], sequence[0]);
    await idle('reverse takeover');
  }
}

async function checkNumbers({ run, settle, at, picture, viewport }) {
  at('mobile totals');
  await viewport(390, 844, 47, 34);
  // 放大同一天的示例用量，保持型号比例。
  await run(`window.original = structuredClone(currentState);
    window.setAmount = n => {
      const data = providerSlice().activity.data;
      const day = data.days.find(d => d.day === '2026-12-26');
      const ratio = n * 1e8 / day.tokens;
      for (const m of day.models) m.value = Math.round(m.value * ratio);
      day.tokens = n * 1e8;
    }; true;`);
  for (const [n, expected, en] of [[99.5,'99.5','9.95'],[100,'100','10'],[110,'110','11'],[200,'200','20'],
    [319.8,'320','31.98'],[321,'321','32.1'],[1000,'1000','100']]) {
    for (const locale of languages) {
      const amount = await run(`applyState({ ...currentState, language:'${locale}' }); provider='codex'; setAmount(${n}); changeRange('week');
        q('#tokenCard .st strong').textContent.replaceAll(' ', '')`);
      assert.equal(amount, locale === 'en-US' ? en + 'B' : expected + (locale === 'ja-JP' ? '億' : '亿'));
      if (locale === 'zh-CN' || n === 319.8 || n === 1000) {
        await settle();
        await picture('01-数字/' + locale + '-' + n);
      }
    }
  }
  await run("applyState(structuredClone(original));render();");
  console.log('21 rendered totals passed');
}

async function checkCosts({ run, viewport, settle, at, picture }) {
  let cases = 0, decimals = 0, hidden = 0, shrunk = 0;
  for (const width of [320, 360, 390, 393, 430]) {
    at('costs ' + width);
    await viewport(width, width === 320 ? 568 : 800);
    for (const id of providers) for (const locale of languages) {
      await run(`(() => {
        provider='${id}'; applyState({ ...currentState, language:'${locale}' });
        const data = providerSlice().activity.data;
        const today = data.days.find(d => d.day === '2026-12-26');
        Object.assign(today, { threads: 38, costUsd: 1185 });
        Object.assign(data.weeklyReport, { sessions: 380, costUsd: 1185 });
      })()`);
      for (const page of ['quota', 'month', 'recap', 'week']) {
        const row = await run(`changeRange('${page}'); (() => {
          const row = q('#tokenCard .dy');
          const m = row.querySelector('.metrics');
          const price = m.querySelector('.cost');
          const sessions = m.querySelector('.sessions');
          return {
            price: price.textContent, shown: !price.hidden, sessions: !sessions.hidden,
            width: row.querySelector('.mx')?.offsetWidth,
            fits: m.scrollWidth <= m.clientWidth && row.scrollWidth <= row.clientWidth &&
              (price.hidden || price.getBoundingClientRect().right <= m.getBoundingClientRect().right)
          };
        })()`);
        const detail = [width, id, locale, page, JSON.stringify(row)].join(' ');
        assert.equal(row.price, '≈$1,185', detail);
        assert.ok(row.fits && (row.shown || !row.sessions), detail);
        if (page !== 'recap') assert.ok(row.shown, detail);
        if (!row.sessions && row.shown && id === 'codex' && width === 320 && page === 'recap') {
          await settle();
          await picture(`03-费用/320-${locale}-${page}-隐藏会话`);
        }
        if (!row.sessions) hidden++;
        if (row.width && row.width < 92 && row.sessions) shrunk++;
        cases++;
      }
      if ([360, 390, 393].includes(width)) {
        await settle();
        await picture(`03-费用/${width}-${locale}-${id}`);
        const fits = await run(`(() => {
          providerSlice().activity.data.days.find(d => d.day === '2026-12-26').costUsd = 5.28;
          render();
          const price = q('#tokenCard .cost');
          return !price.hidden && price.textContent === '≈$5.28' &&
            price.getBoundingClientRect().right <= price.parentElement.getBoundingClientRect().right;
        })()`);
        assert(fits, 'decimal cost clipped ' + [width, id, locale]);
        decimals++;
        if (width === 360 && locale === 'zh-CN') await picture(`03-费用/360-${id}-小数金额`);
      }
    }
  }
  assert(shrunk && hidden, 'must exercise both bar shrinking and session removal');
  await viewport(320, 568);
  const hideSessions = await run(`(() => {
    Object.assign(providerSlice().activity.data.days.find(d => d.day === '2026-12-26'), { threads: 12345678, costUsd: 1185 });
    render();
    return q('#tokenCard .sessions').hidden && !q('#tokenCard .cost').hidden;
  })()`);
  assert(hideSessions, 'hide sessions before price');
  await picture('03-费用/320-日摘要隐藏会话');
  const hiddenWhole = await run(`(() => {
    providerSlice().activity.data.days.find(d => d.day === '2026-12-26').costUsd = 1e20;
    render();
    return q('#tokenCard .cost').hidden && q('#tokenCard .sessions').hidden;
  })()`);
  assert(hiddenWhole, 'an oversized amount must disappear as a whole');
  await settle();
  await picture('03-费用/320-超长金额整段收起');
  await run("applyState(structuredClone(original));provider='codex';render();");
  console.log('costs passed', { cases, decimals, hidden, shrunk });
}

async function checkResets({ run, at, picture, viewport, theme, settle, touch, wait }) {
  for (const id of providers) {
    at('reset ' + id);
    theme(id === 'codex' ? 'light' : 'dark');
    if (id === 'codex') await viewport(430, 932, 59, 34);
    else await viewport(390, 746, 47, 34);
    await run(`provider='${id}'; selectView('reset'); render(); els.resetView.scrollTop=0;`);
    await settle();
    const info = await run(`(() => {
      const rect = node => node.getBoundingClientRect();
      const area = els.resetView;
      return { inset: rect(q('#resetCards .sh')).top - rect(q('.sheet')).top,
        scroll: area.scrollHeight - area.clientHeight, edge: rect(area).bottom - innerHeight,
        behind: rect(q('#resetCards .tl')).bottom - rect(els.viewSwitch).top };
    })()`);
    assert(info.inset >= 20 && info.inset <= 28 && !info.edge, JSON.stringify(info));
    await picture('05-06-重置/' + id + '-顶部');
    if (id === 'codex') assert.equal(info.scroll, 0);
    else {
      assert(info.scroll > 0 && info.behind > 0, 'demo list should reach behind nav ' + JSON.stringify(info));
      await touch('Start', [170, 610]);
      await touch('Move', [170, 548]);
      await touch('Move', [170, 460]);
      await touch('End');
      await wait('els.resetView.scrollTop + els.resetView.clientHeight >= els.resetView.scrollHeight - 1');
      const gap = await run("els.viewSwitch.getBoundingClientRect().top - q('#resetCards .tl li:last-child').getBoundingClientRect().bottom");
      assert(gap >= 10 && gap <= 14, 'last row ' + gap);
      await picture('05-06-重置/' + id + '-底部');
    }
    console.log('reset passed', id, info);
  }
  theme('light');
}

async function checkLandscape({ viewport, at, run, settle, picture, touch, delay }) {
  let count = 0;
  for (const [w, h] of [[568,320], [746,390], [844,390], [932,430]]) {
    at('landscape ' + w);
    await viewport(w, h, 0, w === 568 ? 0 : 21);
    const errors = await run(`(() => {
      const errors = [];
      const rect = el => el.getBoundingClientRect();
      for (provider of ['codex','claude','antigravity']) {
        for (const page of ['quota','week','month','year','recap','reset', ...(provider==='codex' ? ['radar'] : [])]) {
          const usage = page !== 'reset' && page !== 'radar';
          if (usage) tokenRange=page;
          selectView(usage ? 'usage' : page);
          render();
          window.scrollTo(0, 0);
          const plot = q('.sheet-panel.active .ch');
          const top = rect(q('.sheet')).top;
          const heading = [...document.querySelectorAll('.hero .n, .hero .r')].map(rect).filter(b=>b.height);
          const nav = rect(els.viewSwitch).top;
          const label = provider + '/' + page;
          if (heading.some(b => b.bottom > top + 1 || b.bottom > nav)) errors.push(label + ' covered');
          if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight <= innerHeight) errors.push(label + ' document');
          if (plot && (plot.offsetHeight < 120 || plot.offsetHeight > nav || rect(plot).width <= 0)) errors.push(label + ' plot');
          if (page === 'quota' && Math.abs(rect(plot.querySelector('.gx')).width - rect(plot).width) > 1) errors.push(label + ' unused width');
          window.scrollTo(0, document.documentElement.scrollHeight);
          if (usage && plot && (rect(plot).top < -1 || rect(plot).bottom > nav)) errors.push(label + ' clipped plot ' + rect(plot).top);
          const last = q('.sheet-panel.active .dy') || els.resetCards.lastElementChild;
          const gap = rect(els.viewSwitch).top - rect(last).bottom;
          if (gap < 9 || gap > 15 || scrollY <= 0) errors.push(label + ' end ' + gap);
          if (page === 'reset' && els.resetView.scrollHeight > els.resetView.clientHeight + 1) errors.push(label + ' nested scroll');
        }
      }
      window.scrollTo(0, 0);
      provider='codex';selectView('usage');changeRange('quota');
      return errors;
    })()`);
    assert.deepEqual(errors, [], w + ' ' + JSON.stringify(errors));
    count += 19;
    await settle();
    await picture('07-横屏/' + w + 'x' + h + '-顶部');
    await touch('Start', [w * .62, 180]);
    await touch('Move', [w * .62, 107]);
    await touch('Move', [w * .62, 35]);
    await touch('End');
    await delay(480);
    assert(await run('scrollY > 0'), 'real touch did not scroll from hero');
    await run('window.scrollTo(0, document.documentElement.scrollHeight)');
    await picture('07-横屏/' + w + 'x' + h + '-底部');
  }
  await viewport(390, 746, 47, 34);
  assert(await run('scrollY === 0 && document.documentElement.scrollHeight === innerHeight'));
  await delay(1040);
  console.log('landscape passed', count);
}

module.exports = async function rework(context) {
  const { run, resize, setup, theme, idle, settle, delay } = context;
  context.viewport = async (w, h, top = 0, bottom = 0) => {
    resize(w, h);
    await delay(150);
    assert.deepEqual(await run(`document.documentElement.style.setProperty('--sat','${top}px');
      document.documentElement.style.setProperty('--sab','${bottom}px');
      render(); [innerWidth, innerHeight]`), [w, h]);
  };
  await checkFocus(context);
  theme('light');
  await setup(true, 390, 746);
  await settle();
  await checkSwipes(context);
  await checkNumbers(context);
  await checkCosts(context);
  await checkResets(context);
  await checkLandscape(context);
  await idle('rework');
};
