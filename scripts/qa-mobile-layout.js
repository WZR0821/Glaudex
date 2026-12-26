'use strict';

// 宽、高、顶部/底部安全区。每个尺寸也在两个 inset 都为零时测一遍。
const sizes = [
  [320, 568, 20, 0], [360, 800, 24, 24], [375, 667, 20, 0], [390, 746, 47, 34],
  [390, 844, 47, 34], [393, 852, 59, 34], [412, 915, 24, 24], [430, 739, 59, 34],
  [430, 932, 59, 34], [440, 956, 62, 34]
];

// 在 QA 页同步渲染每个状态，避免网络心跳在测量中途改变离线标志。
function measure(top, bottom) {
  const rect = (node) => node.getBoundingClientRect();
  const saved = { provider, tokenRange, activeView, connectionAlive };
  const rows = [];
  const style = document.documentElement.style;
  style.setProperty('--sat', top + 'px');
  style.setProperty('--sab', bottom + 'px');
  try {
    for (const id of ['codex', 'claude', 'antigravity']) {
      if (!providerIdsFromState().includes(id)) throw new Error('missing sample provider ' + id);
      provider = id;
      for (const online of [true, false]) {
        connectionAlive = online;
        const pages = ['quota', 'week', 'month', 'year', 'recap', 'reset'];
        if (providerHasRadar(id)) pages.push('radar');
        for (const page of pages) {
          const view = ['radar', 'reset'].includes(page) ? page : 'usage';
          if (view === 'usage') tokenRange = page;
          selectView(view);
          render();
          const panel = document.querySelector('.sheet-panel.active');
          const chart = panel.querySelector('.ch');
          const row = panel.querySelector('.dy');
          const nav = rect(els.viewSwitch);
          const issues = [];
          if (nav.height !== 54 || nav.left !== 20 || innerWidth - nav.right !== 20 ||
              Math.abs(innerHeight - nav.bottom - Math.max(10, bottom - 12)) > 1) issues.push('capsule');
          if (!online && !panel.querySelector('.nb.bad')) issues.push('offline');
          if (document.documentElement.scrollHeight > innerHeight + 1) issues.push('page scroll');
          const bounds = rect(panel);
          let gap = 0;
          let last = bounds.bottom;
          if (view !== 'reset') {
            if (!chart || !row) throw new Error(id + ' missing chart or summary ' + page);
            last = rect(row).bottom;
            // 雷达的六档强度条也是图的一部分。
            const end = chart.querySelector('.ft') || panel.querySelector('.ef') || chart;
            gap = rect(row).top - rect(end).bottom;
            if (gap < 0 || gap > 16 || chart.offsetHeight < 120 || chart.offsetHeight > 340) issues.push('plot');
            if (panel.scrollHeight > panel.clientHeight + 1) issues.push('clipping');
            const amount = row.querySelector('.cost:not([hidden])');
            if (amount && (rect(amount).right > rect(amount.parentElement).right ||
                rect(amount).right > rect(row).right)) issues.push('cost clipped');
            for (const item of chart.querySelectorAll('.lg li[role=button]')) {
              if (rect(item).height < 34 || rect(item).bottom > rect(chart).bottom + 1) issues.push('legend');
            }
            const cell = chart.querySelector('.sq button');
            if (cell && Math.abs(rect(cell).width - rect(cell).height) > 1) issues.push('square');
          } else {
            // 重置页没有图或摘要行。量实际时间线末端，长列表滚到底再检查。
            panel.scrollTop = 0;
            const inset = rect(els.resetCards.querySelector('.sh')).top - rect(panel.closest('.sheet')).top;
            if (online && (inset < 20 || inset > 28)) issues.push('reset title');
            if (Math.abs(innerHeight - bounds.bottom) > 1) issues.push('reset scrollport');
            panel.scrollTop = panel.scrollHeight;
            last = rect(els.resetCards.lastElementChild).bottom;
            panel.scrollTop = 0;
          }
          const navGap = nav.top - last;
          if (navGap < 10 || navGap > 14) issues.push('summary');
          const sections = [
            ...document.querySelectorAll('.hero .pv,.hero .q,.hero .gl,.hero .rd'),
            ...panel.querySelectorAll('.nb,.tabs,.st,.ch,.sh,.ef,.dy,.tks,.nt,.tl')
          ].map(rect).filter((r) => r.height && r.top < nav.top).sort((a, b) => a.top - b.top);
          let maxBlank = 0;
          let edge = top;
          for (const r of sections) {
            maxBlank = Math.max(maxBlank, r.top - edge);
            edge = Math.max(edge, r.bottom);
          }
          maxBlank = Math.max(maxBlank, nav.top - edge);
          if (maxBlank > 28) issues.push('blank');
          rows.push({ id, page, online, top, bottom, gap, navGap, maxBlank, h: chart?.offsetHeight, issues });
        }
      }
    }
  } finally {
    provider = saved.provider;
    connectionAlive = saved.connectionAlive;
    tokenRange = saved.tokenRange;
    style.removeProperty('--sat');
    style.removeProperty('--sab');
    selectView(saved.activeView);
    render();
  }
  return rows;
}

async function checkLayout({ evaluate, setViewport, at }) {
  let count = 0;
  const errors = [];
  for (const [w, h, sat, sab] of sizes) {
    at('layout ' + w + 'x' + h, '#mobileApp');
    await setViewport(w, h);
    for (const [top, bottom] of [[0, 0], [sat, sab]]) {
      const rows = await evaluate(`(${measure})(${top},${bottom})`);
      count += rows.length;
      const bad = rows.filter((row) => row.issues.length);
      if (bad.length) errors.push({ w, h, bad: bad.length, first: bad[0] });
      console.log('layout', w, h, top, bottom, 'cases', rows.length, 'max plot gap', Math.max(...rows.map(r => r.gap)),
        'nav gap', Math.min(...rows.map(r => r.navGap)), Math.max(...rows.map(r => r.navGap)),
        'max blank', Math.max(...rows.map(r => r.maxBlank)), 'failures', bad.length);
    }
  }
  if (errors.length) throw new Error('mobile layout ' + JSON.stringify(errors));
  console.log('mobile layout passed:', count);
}
module.exports = checkLayout;
module.exports.sizes = sizes;
