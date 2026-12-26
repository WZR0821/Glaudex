// 单指手势只在判定方向后接管。用暂停的 Web Animations 跟随位移，
// 松手时才按进度和末段速度决定去向。所有预览均为只读，落定后才改选择。
window.bindPhoneGestures = function bindPhoneGestures(els, actions) {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const easing = 'cubic-bezier(.2,.8,.2,1)';
  const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v));
  const x = (n) => ({ transform: `translateX(${n}px)` });
  const y = (n) => ({ transform: `translateY(${n}px)` });
  const app = els.app;
  const hero = app.querySelector('.hero');
  const sheet = app.querySelector('.sheet');
  const nav = els.viewSwitch;
  const selection = nav.querySelector('.nav-selection');
  let drag;
  let contact;
  let committing = false;
  let navMotion;

  function haptic() {
    if (/Android/i.test(navigator.userAgent)) navigator.vibrate?.(8);
  }

  function slideNav(view) {
    const left = selection.getBoundingClientRect().left;
    navMotion?.cancel();
    actions.view(view);
    const dx = left - selection.getBoundingClientRect().left;
    if (dx && !reduced.matches) navMotion = selection.animate({ translate: [dx + 'px', '0px'] }, { duration: 260, easing });
  }

  function preview(current, html, className) {
    const ghost = document.createElement('div');
    ghost.className = 'slide-copy ' + className;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.innerHTML = html;
    Object.assign(ghost.style, {
      left: current.offsetLeft + 'px', top: current.offsetTop + 'px',
      width: current.offsetWidth + 'px', height: current.offsetHeight + 'px'
    });
    current.parentElement.append(ghost);
    return ghost;
  }

  function createDrag(kind, direction) {
    const tracks = [];
    const transient = [];
    const width = app.clientWidth;
    let distance = width;
    let threshold = .35;
    let commit;
    const add = (node, frame) => tracks.push({ node, frame });
    const movePair = (current, copy) => {
      transient.push(copy);
      add(current, (p) => x(direction * width * p));
      add(copy, (p) => x(direction * width * (p - 1)));
    };
    if (kind === 'range' || kind === 'provider') {
      actions.cancelCharts();
      const ranges = kind === 'range';
      const bar = ranges ? els.tokenRange : els.providerSwitch;
      const buttons = [...bar.querySelectorAll('button')];
      const start = bar.querySelector('.on');
      const next = buttons[buttons.indexOf(start) - direction];
      const current = ranges ? els.tokenCard : hero.querySelector(':scope > div:not(.pv):not([hidden])');
      if (!next) {
        add(current, (p) => x(direction * width * .18 * p));
      } else if (ranges) {
        const id = next.dataset.tokenRange;
        const copy = preview(current, actions.rangeHtml(id), 'token-body');
        actions.fitSummary(copy);
        movePair(current, copy);
        const marker = document.createElement('i');
        marker.className = 'range-marker';
        bar.append(marker);
        transient.push(marker);
        const a = start.offsetLeft + 6;
        const dx = next.offsetLeft + 6 - a;
        const w = start.offsetWidth - 12;
        marker.style.width = w + 'px';
        const delta = (next.offsetWidth - 12) / w - 1;
        add(marker, (p) => ({ transform: `translateX(${a + dx * p}px) scaleX(${1 + delta * p})` }));
        commit = () => actions.range(id);
      } else {
        const id = next.dataset.provider;
        const copy = preview(current, actions.providerHtml(id), 'hero-copy');
        copy.style.setProperty('--meter-h', getComputedStyle(current).getPropertyValue('--meter-h'));
        movePair(current, copy);
        const base = getComputedStyle(hero).backgroundColor;
        // 目标色取自同一套明暗主题变量，避免松手后再跳到另一种底色。
        const probe = document.createElement('i');
        probe.className = 'ui';
        probe.style.position = 'absolute';
        probe.dataset.p = id;
        app.append(probe);
        const color = getComputedStyle(probe).getPropertyValue('--deep').trim();
        probe.remove();
        add(hero, (p) => ({ backgroundColor: `color-mix(in srgb, ${base}, ${color} ${p * 100}%)` }));
        const pill = document.createElement('i');
        pill.className = 'provider-cursor';
        pill.style.width = start.offsetWidth + 'px';
        pill.style.height = start.offsetHeight + 'px';
        pill.style.left = start.offsetLeft + 'px';
        pill.style.top = start.offsetTop + 'px';
        bar.append(pill);
        transient.push(pill);
        const dx = next.offsetLeft - start.offsetLeft;
        const dw = next.offsetWidth / start.offsetWidth - 1;
        add(pill, (p) => ({ transform: `translateX(${dx * p}px) scaleX(${1 + dw * p})` }));
        add(start, (p) => ({ color: p > .5 ? 'white' : base }));
        add(next, (p) => ({ color: p > .5 ? color : 'white' }));
        commit = () => actions.provider(id);
      }
    } else if (kind === 'nav') {
      navMotion?.cancel();
      const views = [...nav.querySelectorAll('button:not([hidden])')];
      const index = views.findIndex((v) => v.classList.contains('on'));
      const next = views[index + direction];
      distance = selection.getBoundingClientRect().width;
      add(selection, (p) => x((index + direction * p * (next ? 1 : .15)) * distance));
      if (next) commit = () => actions.view(next.dataset.view);
    } else if (kind === 'pull') {
      distance = 140;
      threshold = .5;
      add(sheet, (p) => y(p * distance));
      add(hero, (p) => y(p * distance));
      add(els.refreshButton.querySelector('svg'), (p) => ({ transform: `rotate(${p * 360}deg)` }));
      commit = () => els.refreshButton.click();
    } else if (kind === 'detail') {
      const over = els.sheetOverlay.querySelector('.over');
      distance = over.offsetHeight;
      threshold = .25;
      add(over, (p) => y(p * distance));
      for (const node of [hero, sheet, nav]) add(node, (p) => ({ transform: `scale(${.96 + p * .04})` }));
      commit = actions.close;
    }
    app.dataset.drag = kind;
    return { kind, distance, threshold, direction, tracks, transient, commit, progress: 0 };
  }

  function cancelTracks() {
    for (const track of drag.tracks) track.animation?.cancel();
  }

  function finish(change) {
    if (!drag) return;
    const { transient, commit, kind } = drag;
    cancelTracks();
    drag = null;
    for (const node of transient) node.remove();
    if (change && commit) {
      // 连滑时下一指已经按下，允许这一次同步渲染，下一页才能从新选项起步。
      committing = true;
      try { commit(); } finally { committing = false; }
      if (kind === 'range' || kind === 'provider') haptic();
    }
    delete app.dataset.drag;
    actions.resume();
  }

  function follow(p) {
    drag.progress = clamp(p);
    for (const t of drag.tracks) {
      if (!t.animation) {
        t.animation = t.node.animate([t.frame(0), t.frame(1)], { duration: 1000, fill: 'both' });
        t.animation.pause();
      }
      t.animation.currentTime = 1000 * drag.progress;
    }
  }

  function settle(change) {
    const d = drag;
    const to = change && d.commit && d.kind !== 'pull' ? 1 : 0;
    if (d.kind === 'pull' && change) {
      // 刷新从松手开始。图标还给原有的一次 spinOnce。
      if (d.tracks.at(-1).node === els.refreshButton.querySelector('svg')) d.tracks.pop().animation?.cancel();
      d.commit();
      change = false;
    }
    if (reduced.matches || Math.abs(to - d.progress) < .001) return finish(change);
    cancelTracks();
    d.to = to;
    for (const t of d.tracks) {
      t.animation = t.node.animate([t.frame(d.progress), t.frame(to)], { duration: 260, easing, fill: 'backwards' });
    }
    const animation = d.tracks[0].animation;
    animation.finished.then(() => {
      if (drag === d && d.tracks[0].animation === animation) finish(change);
    }, () => {});
  }

  function takeOver() {
    const p = drag.tracks[0].animation.effect.getComputedTiming().progress ?? 0;
    const current = drag.progress + (drag.to - drag.progress) * p;
    cancelTracks();
    for (const t of drag.tracks) t.animation = null;
    follow(current);
    return current * drag.distance;
  }

  function scrubber(chart) {
    const yearly = chart.dataset.chart === 'year';
    const marks = [...chart.querySelectorAll(yearly ? '.hl line[data-end]' : '[data-d]')];
    const points = marks.map((mark) => {
      const r = mark.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, key: mark.dataset.d || mark.dataset.end };
    });
    const grid = chart.dataset.chart === 'month';
    let last;
    return (touch) => {
      let min = Infinity;
      let key;
      for (const p of points) {
        const diff = Math.abs(p.x - touch.clientX) + (grid ? Math.abs(p.y - touch.clientY) : 0);
        if (diff < min) { min = diff; key = p.key; }
      }
      if (key && key !== last) {
        last = key;
        if (actions.scrub(key, yearly)) haptic();
      }
    };
  }

  const pressSelector = 'button:not(:disabled),a,[role=button],[data-it],.bc,[data-m],.burn-handle';
  function start(e) {
    if (contact) contact.cancel();
    if (e.touches.length !== 1 || e.target.closest('.burn-handle')) return;
    const target = e.target;
    const origin = e.touches[0];
    const atEdge = origin.clientX < 24 || origin.clientX > app.clientWidth - 24;
    const over = target.closest('.over');
    const scrolled = over?.querySelector('.scr')?.scrollTop > 0;
    const top = hero.contains(target);
    const area = over ? 'detail' : top ? 'provider' : nav.contains(target) ? 'nav'
      : sheet.contains(target) && !els.usageView.hidden ? 'range' : '';
    const press = target.closest(pressSelector);
    const bounds = press?.getBoundingClientRect();
    const chart = target.closest('.ch');
    const canScrub = !atEdge && chart && target.closest('.bc,.sq button,.gx [data-m]');
    const pressMotion = press && !reduced.matches ? press.animate(
      { scale: [1, .96], opacity: [1, .78] }, { duration: 75, fill: 'both' }
    ) : null;
    const handlers = new AbortController();
    const opts = { passive: false, signal: handlers.signal };
    let mode = '';
    let initial = 0;
    let pendingTurn = false;
    let pressed = Boolean(press);
    let suppress = false;
    let timer;
    let scrub;
    let recent = { x: origin.clientX, y: origin.clientY, t: e.timeStamp };
    let speed = 0;
    let lastTime = e.timeStamp;
    if (drag && drag.to != null) {
      if ((area === drag.kind || (top && drag.kind === 'pull')) && !atEdge) {
        mode = drag.kind;
        pendingTurn = drag.to === 1 && ['range', 'provider', 'nav'].includes(mode);
        initial = takeOver();
      } else finish(false);
    }
    function releasePress() {
      if (!pressed) return;
      pressed = false;
      if (pressMotion) {
        const p = pressMotion.effect.getComputedTiming().progress || 0;
        pressMotion.cancel();
        if (p && press.isConnected) press.animate({
          scale: [1 - p * .04, 1], opacity: [1 - p * .22, 1]
        }, { duration: 230, easing });
      }
    }
    if (!mode && canScrub) timer = setTimeout(() => {
      mode = 'scrub';
      releasePress();
      actions.cancelCharts();
      scrub = scrubber(chart);
      scrub(origin);
    }, 150);

    function move(event) {
      if (event.touches.length !== 1) return end(event, true);
      const point = event.touches[0];
      const dx = point.clientX - origin.clientX;
      const dy = point.clientY - origin.clientY;
      if (pressed && (point.clientX < bounds.left || point.clientX > bounds.right ||
          point.clientY < bounds.top || point.clientY > bounds.bottom)) {
        suppress = true;
        releasePress();
      }
      if (!mode || pendingTurn) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
        clearTimeout(timer);
        releasePress();
        suppress = true;
        const horizontal = Math.abs(dx) > Math.abs(dy) * 1.3;
        if (pendingTurn) {
          // 同向先完成上次翻页，反向保留接管时的位置。回弹不算已翻页。
          pendingTurn = false;
          if (!horizontal || dx * drag.direction > 0) {
            finish(true);
            initial = 0;
            if (!horizontal) mode = 'native';
            else drag = createDrag(mode, Math.sign(dx));
          }
        } else {
          if (horizontal && !atEdge && ['provider', 'nav', 'range'].includes(area)) mode = area;
          else if (!horizontal && dy > 0 && over && !scrolled && over.querySelector('.scr').scrollTop <= 0) mode = 'detail';
          else if (!horizontal && dy > 0 && top && window.scrollY <= 0 && origin.clientY <= els.providerSwitch.getBoundingClientRect().bottom + 28) mode = 'pull';
          else mode = 'native';
          if (mode !== 'native') drag = createDrag(mode, horizontal ? Math.sign(dx) : 1);
        }
      }
      if (mode === 'native') return;
      if (event.cancelable) event.preventDefault();
      if (mode === 'scrub') return scrub(point);
      const vertical = mode === 'detail' || mode === 'pull';
      const delta = vertical ? dy : dx;
      const pos = initial + delta * drag.direction;
      if (pos < -5 && !vertical) {
        const direction = -drag.direction;
        finish(false);
        drag = createDrag(mode, direction);
        initial = -initial;
      }
      follow((initial + delta * drag.direction) / drag.distance);
      const dt = event.timeStamp - recent.t;
      if (dt > 0) speed = drag.direction * (vertical ? point.clientY - recent.y : point.clientX - recent.x) / dt;
      if (dt >= 50) recent = { x: point.clientX, y: point.clientY, t: event.timeStamp };
      lastTime = event.timeStamp;
    }
    function end(event, cancelled = false) {
      handlers.abort();
      clearTimeout(timer);
      contact = null;
      releasePress();
      if (!cancelled && event.cancelable && (mode || suppress)) event.preventDefault();
      if (mode && mode !== 'native' && mode !== 'scrub' && drag) {
        const fling = mode !== 'pull' && event.timeStamp - lastTime < 90 && speed > .55 && drag.progress * drag.distance > 14;
        settle(!cancelled && (fling || drag.progress >= drag.threshold));
      } else actions.resume();
    }
    contact = { cancel: () => end(e, true) };
    // 触摸事件继续发到最初的目标，即使选中另一日后该图元已被重绘。
    target.addEventListener('touchmove', move, opts);
    target.addEventListener('touchend', end, opts);
    target.addEventListener('touchcancel', (event) => end(event, true), opts);
  }
  app.addEventListener('touchstart', start, { passive: true });
  app.addEventListener('contextmenu', (e) => { if (contact && !e.target.closest('a')) e.preventDefault(); });
  function cancel() {
    contact?.cancel();
    if (drag) finish(false);
    navMotion?.cancel();
  }
  window.addEventListener('resize', cancel);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
  reduced.addEventListener('change', cancel);
  return { slideNav, cancel, haptic, busy: () => !committing && Boolean(contact || drag) };
};
