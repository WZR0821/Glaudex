// 桌面和手机共用。所有临时节点及动画只属于当前一次交互。
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ease = 'cubic-bezier(.2,.8,.2,1)';
  const pace = window.CMM_PACE;

  function play(animations, cleanup, last) {
    let done = false;
    const stop = () => {
      if (done) return;
      done = true;
      for (const animation of animations) animation.cancel();
      cleanup();
    };
    const finished = last ? last.finished : Promise.all(animations.map((a) => a.finished));
    finished.then(stop, stop);
    return stop;
  }

  // 范围切换只测量两次。年柱按真实日期区间配对，不能假设一周从周一开始。
  function shapes(chart, range) {
    const origin = chart.getBoundingClientRect();
    const nodes = chart.querySelectorAll({
      week: '.bc[data-d]', month: '.sq button[data-d]', year: '.hl line[data-start]'
    }[range]);
    return Array.from(nodes, (node) => {
      const { d, start, end } = node.dataset;
      const bar = range === 'week';
      const line = range === 'year';
      const part = bar ? node.querySelector('.gr') : line ? node : node.querySelector('i');
      const layer = bar && part.lastElementChild; // 占比最大的型号画在最底层
      const rect = (bar && !layer ? node.querySelector('.hz') : part).getBoundingClientRect();
      const style = getComputedStyle(layer || part);
      const stroke = line ? parseFloat(style.strokeWidth) : 0;
      const width = rect.width + stroke;
      const empty = bar && !layer;
      return {
        node: bar ? part : node, start: d || start, end: d || end,
        x: rect.left - origin.left - stroke / 2,
        y: (empty ? rect.bottom - 24 : rect.top) - origin.top - stroke / 2,
        w: width, h: empty ? 1 : rect.height + stroke,
        color: empty ? 'transparent' : bar ? style.fill : line ? style.stroke : style.backgroundColor,
        radius: bar ? '8px 8px 0 0' : line ? '2px' : style.borderRadius
      };
    });
  }

  // 仅当桌面复用了同一对图元时，才重用已取消的动画。两端任一图元更换即失效。
  const transitions = new WeakMap();
  function morph(chart, source, range, complete) {
    const start = source[0].node;
    const end = chart.firstElementChild;
    const replay = transitions.get(start)?.get(end);
    if (replay) return replay(complete);
    const target = shapes(chart, range);
    const layer = document.createElement('div');
    layer.className = 'range-motion';
    layer.setAttribute('aria-hidden', 'true');
    chart.append(layer);
    const animations = [];
    let last;
    let finishAt = 0;
    const animate = (node, frames, duration, delay = 0) => {
      const animation = node.animate(frames, { duration, delay, easing: ease, fill: 'both' });
      animations.push(animation);
      if (duration + delay > finishAt) {
        last = animation;
        finishAt = duration + delay;
      }
    };
    const matched = new Set();
    const leaving = document.createElement('div');
    leaving.className = 'range-exit';
    for (const a of source) {
      const destinations = target.filter((b) => b.start <= a.end && a.start <= b.end);
      if (!destinations.length) {
        const block = document.createElement('i');
        Object.assign(block.style, {
          width: a.w + 'px', height: a.h + 'px', top: a.y + 'px', left: a.x + 'px',
          backgroundColor: a.color, borderRadius: a.radius
        });
        leaving.append(block);
      }
      for (const b of destinations) {
        const block = document.createElement('i');
        layer.append(block);
        const box = (p) => `translate(${p.x}px,${p.y}px) scale(${p.w / a.w},${p.h / a.h})`;
        // 保持来源色，落定时与目标淡接，移动中无需逐帧重绘圆角和底色。
        Object.assign(block.style, {
          width: a.w + 'px', height: a.h + 'px', transformOrigin: '0 0',
          borderRadius: a.radius, backgroundColor: a.color
        });
        matched.add(b);
        animate(block, { transform: [box(a), box(b)] }, 320);
      }
    }
    animate(layer, { opacity: [1, 0] }, 75, 245);
    // 同一基线的周柱共用一条动画，不为全年五十多根柱子分别保留合成层。
    if (leaving.childElementCount) {
      layer.prepend(leaving);
      const frames = { opacity: [1, 0] };
      if (source[0].node.matches('line')) {
        leaving.style.transformOrigin = '0 ' + (source[0].y + source[0].h) + 'px';
        frames.transform = ['scaleY(1)', 'scaleY(0)'];
      }
      animate(leaving, frames, 105);
    }
    const weeks = chart.querySelector('.gx .hl');
    if (weeks) animate(weeks, { transform: ['scaleY(0)', 'scaleY(1)'] }, 320, 70);
    const cells = chart.querySelector('.sq');
    const all = matched.size === target.length;
    if (cells && !all) animate(cells, { opacity: [0, 1] }, 230, 100);
    if (all && target.length && !weeks) {
      animate(cells || chart.querySelector('.gx'), { opacity: [0, 1] }, 90, 230);
    } else {
      for (const b of matched) animate(b.node, { opacity: [0, 1] }, 90, 230);
    }
    // 新图的标注与均线等到色块接近目标再显示。
    for (const node of chart.querySelectorAll('.lg,.ft,.rm,.gx > .cv,.gx > .pt,.gx > .ld,.gx > text')) {
      animate(node, { opacity: [0, 1] }, 200, 120);
    }
    const run = (done) => {
      if (!layer.parentNode) {
        chart.append(layer);
        for (const animation of animations) animation.play();
      }
      return play(animations, () => {
        layer.remove();
        done();
      }, last);
    };
    if (end && chart.closest('.desk')) {
      if (!transitions.has(start)) transitions.set(start, new WeakMap());
      transitions.get(start).set(end, run);
    }
    return run(complete);
  }

  function bindLegend(root, phone) {
    const row = (node) => node?.closest?.('.lg li[data-model]');
    const originals = new WeakMap();
    let locked = null;
    let temporary = null;
    function paint() {
      const id = temporary ?? locked;
      for (const item of root.querySelectorAll('.lg li[data-model]')) {
        item.setAttribute('aria-pressed', String(item.dataset.model === locked));
        item.classList.toggle('muted', id != null && id !== item.dataset.model);
        if (!item.className) item.removeAttribute('class');
      }
      for (const bar of root.querySelectorAll('.bc')) {
        let amount = '';
        for (const path of bar.querySelectorAll('.ly')) {
          if (path.dataset.model === id) amount = path.dataset.amount;
          path.classList.toggle('muted', id != null && path.dataset.model !== id);
        }
        const text = bar.querySelector('.vt');
        if (!text) continue;
        if (!originals.has(text)) originals.set(text, text.textContent);
        text.textContent = id == null ? originals.get(text) : amount;
      }
    }
    function reset() {
      if (locked == null && temporary == null) return;
      locked = temporary = null;
      paint();
    }
    function toggle(item) {
      temporary = null;
      locked = locked === item.dataset.model ? null : item.dataset.model;
      paint();
    }
    if (!phone) {
      root.addEventListener('pointerover', (e) => {
        const item = row(e.target);
        if (e.pointerType === 'touch' || !item || item === row(e.relatedTarget)) return;
        temporary = item.dataset.model;
        paint();
      });
      root.addEventListener('pointerout', (e) => {
        if (!row(e.target) || row(e.target) === row(e.relatedTarget)) return;
        temporary = null;
        paint();
      });
    }
    root.addEventListener('focusin', (e) => {
      const item = row(e.target);
      if (item && item.matches(':focus-visible')) {
        temporary = item.dataset.model;
        paint();
      }
    });
    root.addEventListener('focusout', (e) => {
      if (!row(e.target)) return;
      temporary = null;
      paint();
    });
    root.addEventListener('keydown', (e) => {
      const item = row(e.target);
      if (item && ['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        if (!e.repeat) toggle(item);
      }
    });
    root.addEventListener('click', (e) => {
      const item = row(e.target);
      if (item) toggle(item);
      if (e.target.closest('[data-d], [data-day]')) reset();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') reset();
    });
    return { reset, refresh() { if (locked !== null || temporary !== null) paint(); } };
  }

  // 保留最终文字参与排版和朗读。滚动层只有 aria-hidden 的装饰字形，
  // 不把中间数字放进 textContent，也不修改渲染器的 markup 缓存。
  function roll(node, before, after, finish) {
    const svg = node instanceof SVGTextElement;
    const holder = document.createElement('span');
    const final = document.createElement('span');
    const track = document.createElement('span');
    holder.className = 'digit-roll';
    final.className = 'digit-value';
    track.className = 'digit-track';
    track.setAttribute('aria-hidden', 'true');
    holder.append(final, track);
    let copy;
    if (svg) {
      const chart = node.closest('.ch');
      const rect = node.getBoundingClientRect();
      const origin = chart.getBoundingClientRect();
      const font = getComputedStyle(node);
      copy = document.createElement('span');
      copy.className = 'projection-roll';
      copy.setAttribute('aria-hidden', 'true');
      Object.assign(copy.style, {
        left: rect.left - origin.left + 'px', top: rect.top + rect.height / 2 - origin.top + 'px',
        fontSize: font.fontSize, fontWeight: font.fontWeight, color: font.fill
      });
      final.textContent = after;
      const unit = document.createElement('span');
      unit.textContent = '%';
      copy.append(node.textContent.split(after)[0], holder, unit);
      chart.append(copy);
      node.classList.add('rolling');
    } else {
      const text = node.firstChild;
      text.replaceWith(holder);
      final.append(text);
    }
    const step = final.getBoundingClientRect().width / after.length;
    const animations = [];
    const duration = 420;
    const slots = Math.max(before.length, after.length);
    const sign = Number(after) > Number(before) ? -1 : 1;
    const shift = (before.length - after.length) * step;
    const timing = { duration, easing: ease, fill: 'both' };
    if (shift) {
      // 最终宽度一次排好。右侧单位和字形一起移动，不在每帧重排额度卡。
      track.style.width = slots * step + 'px';
      const unit = holder.nextElementSibling;
      if (unit) animations.push(unit.animate({ translate: [shift + 'px', '0px'] }, timing));
    }
    for (let i = 0; i < slots; i++) {
      const prev = before.at(-1 - i);
      const next = after.at(-1 - i);
      const x = (after.length - 1 - i) * step;
      function glyph(digit, from, to) {
        if (!digit) return;
        const el = document.createElement('span');
        el.dataset.glyph = digit;
        el.style.left = x + 'px';
        track.append(el);
        if (shift) animations.push(el.animate({ translate: [shift + 'px', '0px'] }, timing));
        if (from !== to) animations.push(el.animate({
          transform: [`translateY(${from}%)`, `translateY(${to}%)`]
        }, { ...timing, delay: i * 30 }));
      }
      if (prev === next) glyph(next, 0, 0);
      else {
        glyph(prev, 0, sign * 100);
        glyph(next, -sign * 100, 0);
      }
    }
    return play(animations, () => {
      if (svg) {
        copy.remove();
        node.classList.remove('rolling');
      } else {
        holder.replaceWith(final.firstChild);
      }
      finish();
    });
  }

  function quotaNumbers(meters, root) {
    const seen = new Map();
    const running = new Map();
    let context;
    function stop() {
      for (const job of running.values()) job.stop();
    }
    function reset() {
      stop();
      seen.clear();
    }
    function refresh(key, visible, stale, intro = false) {
      if (context !== key) reset();
      context = key;
      if (!visible || document.hidden) return;
      const nodes = [
        meters.querySelector('.q > div:first-child .n'),
        meters.querySelector('.q > div:nth-child(2) .n'),
        root.querySelector('.projection text.on')
      ];
      nodes.forEach((node, i) => {
        const value = node?.textContent.match(/^(?:剩 )?(\d+)%$/)?.[1];
        const old = intro && i !== 2 ? '0' : seen.get(i);
        const job = running.get(i);
        if (job && (job.node !== node || value !== old || stale[i])) job.stop();
        if (value == null) {
          seen.delete(i);
          return;
        }
        seen.set(i, value);
        if (reduced.matches || stale[i] || old == null || old === value) return;
        running.set(i, { node, stop: roll(node, old, value, () => running.delete(i)) });
      });
    }
    return { refresh, stop, reset };
  }

  function bindPreview(root, hideTip) {
    let active;
    let pointer;
    let timer;
    let stopFade;

    function clear() {
      clearTimeout(timer);
      if (pointer && pointer.handle.hasPointerCapture(pointer.id)) pointer.handle.releasePointerCapture(pointer.id);
      pointer = null;
      if (stopFade) {
        const stop = stopFade;
        stopFade = null;
        stop();
      }
      if (!active) return;
      active.group.remove();
      active.projection?.removeAttribute('opacity');
      active.handle.setAttribute('aria-valuenow', '0');
      active.handle.removeAttribute('aria-valuetext');
      active = null;
    }

    function restore() {
      if (!active || reduced.matches) return clear();
      const { group, projection } = active;
      const animations = [group.animate({ opacity: [1, 0] }, 200)];
      if (projection) animations.push(projection.animate({ opacity: [.2, 1] }, 200));
      stopFade = play(animations, () => {
        stopFade = null;
        clear();
      });
    }

    function preview(handle, requested) {
      const hours = Math.min(Number(handle.getAttribute('aria-valuemax')), Math.max(0, Math.round(requested * 2) / 2));
      clearTimeout(timer);
      if (stopFade || (active && active.handle !== handle)) clear();
      if (active?.hours === hours) return;
      const svg = handle.ownerSVGElement;
      const { rate, now, reset, left, bottom, right, lang } = handle.dataset;
      const result = pace.whatIf({ left: +left, rate: +rate, now: +now, resetAt: +reset, hours });
      if (!active) {
        const point = svg.querySelector('.pt');
        const projection = svg.querySelector('.projection');
        const group = document.createElementNS(svg.namespaceURI, 'g');
        const path = document.createElementNS(svg.namespaceURI, 'path');
        const text = document.createElementNS(svg.namespaceURI, 'text');
        group.setAttribute('class', 'burn-preview');
        group.setAttribute('aria-hidden', 'true');
        text.setAttribute('x', svg.viewBox.baseVal.width - 2);
        text.setAttribute('y', '14');
        text.setAttribute('text-anchor', 'end');
        group.append(path, text);
        svg.append(group);
        projection?.setAttribute('opacity', '.2');
        active = { handle, group, path, text, projection, x: point.cx.baseVal.value, y: point.cy.baseVal.value };
        hideTip?.();
      }
      const { path, text, x, y } = active;
      active.hours = hours;
      const end = result.runOutAt ?? (+now + hours * pace.HOUR_MS);
      const endX = x + (end - now) / (reset - now) * (right - x);
      const endY = y + (1 - result.left / left) * (bottom - y);
      path.setAttribute('class', result.exhausted ? 'cv bad' : 'cv');
      path.setAttribute('d', `M${x} ${y}L${endX} ${endY}${result.exhausted ? '' : 'H' + right}`);
      text.setAttribute('class', result.exhausted ? 'bad' : 'on');
      text.textContent = window.CMM_CHARTS.whatIfLabel(lang, hours, result);
      handle.setAttribute('aria-valuenow', hours);
      handle.setAttribute('aria-valuetext', text.textContent);
    }

    root.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.burn-handle');
      if (!handle || pointer || e.button !== 0) return;
      clear();
      hideTip?.();
      pointer = { handle, id: e.pointerId, x: e.clientX };
      handle.setPointerCapture(e.pointerId);
    });
    root.addEventListener('pointermove', (e) => {
      if (pointer?.id !== e.pointerId) return;
      const dx = e.clientX - pointer.x;
      if (active || dx >= 3) preview(pointer.handle, dx / 12);
    });
    root.addEventListener('pointerup', (e) => {
      if (pointer?.id !== e.pointerId) return;
      pointer = null;
      if (active) timer = setTimeout(restore, 1200);
    });
    root.addEventListener('click', (e) => {
      const handle = e.target.closest('.burn-handle');
      if (!handle || active || pointer) return;
      preview(handle, .5);
      timer = setTimeout(restore, 1200);
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      root.addEventListener(type, (e) => { if (pointer?.id === e.pointerId) clear(); });
    }
    root.addEventListener('keydown', (e) => {
      const handle = e.target.closest('.burn-handle');
      if (!handle || pointer) return;
      const delta = { ArrowLeft: -.5, ArrowDown: -.5, ArrowRight: .5, ArrowUp: .5 }[e.key];
      if (!delta && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      preview(handle, delta ? (active?.hours || 0) + delta : e.key === 'Home' ? 0 : 24);
    });
    root.addEventListener('focusout', (e) => {
      if (!pointer && active?.handle === e.target) clear();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (active || pointer)) {
        e.preventDefault();
        clear();
      }
    });
    return {
      clear,
      refresh() {
        const handle = pointer?.handle || active?.handle;
        if (handle && !root.contains(handle)) clear();
      },
      busy: () => Boolean(pointer || active)
    };
  }

  function bind({ root, meters, phone = false, hideTip }) {
    const legend = bindLegend(root, phone);
    const numbers = quotaNumbers(meters, root);
    const preview = bindPreview(root, hideTip);
    let rangeMotion;
    let visible = phone;
    let first = phone;
    let provider;
    let session;
    let stale = [];
    const cancel = () => {
      rangeMotion?.stop();
      numbers.stop();
      preview.clear();
    };
    reduced.addEventListener('change', cancel);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancel();
      else if (visible && session) numbers.refresh(session, visible, stale);
    });

    function enterChart(chart) {
      if (!chart || reduced.matches) return;
      rangeMotion?.stop();
      chart.classList.add('in');
      const animations = chart.getAnimations({ subtree: true });
      const stop = play(animations, () => {
        chart.classList.remove('in');
        rangeMotion = null;
      });
      rangeMotion = { stop, chart };
    }

    function switchRange(from, to, render) {
      rangeMotion?.stop();
      preview.clear();
      legend.reset();
      const chart = root.querySelector('.ch');
      const ranges = ['week', 'month', 'year'];
      const move = chart && !reduced.matches && ranges.includes(from) && ranges.includes(to) && from !== to;
      if (move) chart.getAnimations({ subtree: true }).forEach((a) => a.finish());
      const source = move ? shapes(chart, from) : [];
      render();
      const next = root.querySelector('.ch');
      if (source.length && next) {
        // 同一轮事件内的连续切换仅为最后的目标创建覆盖层，在绘制前完成。
        const job = { chart: next, stop() { rangeMotion = null; } };
        rangeMotion = job;
        queueMicrotask(() => {
          if (rangeMotion !== job) return;
          job.stop = morph(next, source, to, () => { rangeMotion = null; });
        });
      } else enterChart(next);
    }

    function refresh(id, language, mode, usage) {
      if (provider !== id) legend.reset();
      provider = id;
      if (rangeMotion && !root.contains(rangeMotion.chart)) rangeMotion.stop();
      preview.refresh();
      legend.refresh();
      const data = usage?.data;
      session = JSON.stringify([id, language, mode, data?.planType]);
      const held = Boolean(data?.heldAt || usage?.status === 'error');
      stale = [held || data?.primaryWindow?.stale, held || data?.secondaryWindow?.stale, held || data?.secondaryWindow?.stale];
      const enter = first && !document.hidden && meters.querySelector('.q');
      numbers.refresh(session, visible, stale, enter);
      if (enter) {
        first = false;
        enterChart(root.querySelector('.ch'));
      }
    }
    return {
      switchRange, refresh, cancel, previewBusy: preview.busy,
      refreshLegend: legend.refresh,
      resetLegend: legend.reset,
      leave() { cancel(); legend.reset(); numbers.reset(); },
      setVisible(value) {
        visible = value;
        if (!visible) cancel();
        else if (session) numbers.refresh(session, visible, stale);
      }
    };
  }

  window.CMM_CHART_INTERACTIONS = { bind };
})();
