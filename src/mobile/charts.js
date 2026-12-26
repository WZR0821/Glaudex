// 两端共用的新界面图表与雷达推荐规则（桌面面板 / 手机网页 / Node 单测）。
// 全部为纯函数：只读入参，不访问全局状态或 DOM，返回 HTML/SVG 字符串或纯数据对象。
(function (global, factory) {
  const tokenWeek = (global && global.CMM_TOKEN_WEEK)
    || (typeof require === 'function' ? require('./token-week.js') : null);
  const pace = (global && global.CMM_PACE)
    || (typeof require === 'function' ? require('./usage-pace.js') : null);
  const api = factory(tokenWeek, pace);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (global) global.CMM_CHARTS = api;
})(typeof window !== 'undefined' ? window : null, function (TOKEN_WEEK, PACE) {
  'use strict';

  const FIVE_HOUR_MS = 5 * 3_600_000;
  const WEEK_MS = 7 * 24 * 3_600_000;
  const LEGEND_WIDTH = 104;
  const LEGEND_GAP = 12;
  const { RESTART_DROP_POINTS, detectRestartIndexes } = PACE;
  const RADAR_SCORE_FLOOR = 125;
  const RADAR_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  const RADAR_TASKS = Object.freeze([
    { key: 'combined', max: 60 },
    { key: 'pompeii', max: 45 },
    { key: 'pelican', max: 22.5 },
    { key: 'candy', max: 22.5 }
  ]);
  const MONTH_NAMES_EN = Object.freeze([
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ]);
  const WEEKDAYS_SHORT = Object.freeze({
    zh: ['一', '二', '三', '四', '五', '六', '日'],
    en: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
    ja: ['月', '火', '水', '木', '金', '土', '日']
  });
  const WEEKDAYS_LABEL = Object.freeze({
    zh: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    ja: ['月', '火', '水', '木', '金', '土', '日']
  });
  const TASK_NAMES = Object.freeze({
    zh: ['秦始皇', '庞贝', '鹈鹕', '糖果'],
    en: ['Qin', 'Pompeii', 'Pelican', 'Candy'],
    ja: ['始皇帝', 'ポンペイ', 'ペリカン', 'キャンディ']
  });

  function normalizeLang(lang) {
    const raw = String(lang || 'zh').toLowerCase();
    if (raw.startsWith('en')) return 'en';
    if (raw.startsWith('ja')) return 'ja';
    return 'zh';
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"]/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;'
    }[ch]));
  }

  function finiteNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function formatAmountParts(value, lang = 'zh') {
    const l = normalizeLang(lang);
    const v = Math.max(0, Number(value) || 0);
    if (l === 'en') {
      if (v >= 1e9) return [(v / 1e9).toFixed(2), 'B'];
      if (v >= 1e6) return [(v / 1e6).toFixed(v >= 1e8 ? 0 : 1), 'M'];
      if (v >= 1e3) return [(v / 1e3).toFixed(0), 'K'];
      return [String(Math.round(v)), ''];
    }
    if (v >= 1e8) return [(v / 1e8).toFixed(v >= 1e10 ? 0 : v >= 1e9 ? 1 : 2), l === 'ja' ? '億' : '亿'];
    if (v >= 1e4) return [(v / 1e4).toFixed(v >= 1e7 ? 0 : 1), '万'];
    return [String(Math.round(v)), ''];
  }

  function formatAmount(value, lang = 'zh') {
    const l = normalizeLang(lang);
    return formatAmountParts(value, l).filter(Boolean).join(l === 'en' ? '' : ' ');
  }

  function formatMd(dayStr) {
    const s = String(dayStr || '');
    if (s.length < 10) return s;
    return `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  }

  function formatDateMd(timestamp) {
    const date = new Date(timestamp);
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }

  function formatDateTimeMdHm(timestamp) {
    const date = new Date(timestamp);
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
  }

  function shortModelName(name) {
    return String(name || '').replace(/^(Gemini 4|DeepSeek|Qwen3) /, '');
  }

  function svgText(x, y, content, opts = {}) {
    return `<text x="${Number(x).toFixed(1)}" y="${y}" text-anchor="${opts.a || 'start'}" class="${opts.c || ''}">${content}</text>`;
  }

  function svgWrap(w, h, inner, label, extraClass = '', role = 'img') {
    const cls = extraClass ? `gx ${extraClass}` : 'gx';
    return `<svg class="${cls}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="${role}" aria-label="${escapeHtml(label)}">${inner}</svg>`;
  }

  function polylinePath(points) {
    return points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
  }

  // 单调三次曲线（Fritsch-Carlson）：严格过每个点且不冲出极值。
  function monotoneCurvePath(points) {
    const n = points.length;
    if (n < 2) return '';
    const dx = [];
    const m = [];
    const t = [];
    for (let i = 0; i < n - 1; i += 1) {
      dx[i] = points[i + 1][0] - points[i][0];
      m[i] = dx[i] === 0 ? 0 : (points[i + 1][1] - points[i][1]) / dx[i];
    }
    t[0] = m[0];
    t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i += 1) {
      t[i] = m[i - 1] * m[i] <= 0 ? 0 : 2 / (1 / m[i - 1] + 1 / m[i]);
    }
    let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    for (let i = 0; i < n - 1; i += 1) {
      const q = points[i + 1];
      const c1x = points[i][0] + dx[i] / 3;
      const c1y = points[i][1] + t[i] * dx[i] / 3;
      const c2x = q[0] - dx[i] / 3;
      const c2y = q[1] - t[i + 1] * dx[i] / 3;
      d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
    }
    return d;
  }

  // 顶角圆、底边平的柱形路径。
  function topRoundedRectPath(x, y, w, h, r) {
    if (h <= 0 || w <= 0) return '';
    const radius = Math.min(r, h, w / 2);
    return `M${x},${y + h}V${y + radius}Q${x},${y} ${x + radius},${y}H${x + w - radius}Q${x + w},${y} ${x + w},${y + radius}V${y + h}Z`;
  }

  function resolveModelColor(id, entry, options) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry) && entry.color) {
      return entry.color;
    }
    const dark = Boolean(options?.dark);
    if (typeof options?.getModelColor === 'function') {
      const col = options.getModelColor(id, dark);
      if (col) return col;
    }
    const mapEntry = options?.models?.[id];
    if (mapEntry) {
      if (Array.isArray(mapEntry.c)) return mapEntry.c[dark ? 1 : 0] || mapEntry.c[0];
      if (typeof mapEntry.color === 'string') return mapEntry.color;
    }
    if (TOKEN_WEEK && typeof TOKEN_WEEK.shadeColor === 'function') {
      const fam = typeof TOKEN_WEEK.shadeFamily === 'function' ? TOKEN_WEEK.shadeFamily(id) : 'misc';
      return TOKEN_WEEK.shadeColor(fam, 0, Boolean(dark));
    }
    return '#999';
  }

  function resolveModelName(id, entry, options) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      if (entry.label) return String(entry.label);
      if (entry.name) return String(entry.name);
    }
    if (typeof options?.getModelName === 'function') {
      const name = options.getModelName(id);
      if (name) return String(name);
    }
    if (options?.models?.[id]?.n) return String(options.models[id].n);
    if (TOKEN_WEEK && typeof TOKEN_WEEK.formatModelName === 'function') {
      return TOKEN_WEEK.formatModelName(id);
    }
    return String(id || '');
  }

  function normalizeDayModels(rawModels, options) {
    if (!Array.isArray(rawModels)) return [];
    const out = [];
    for (const item of rawModels) {
      if (Array.isArray(item)) {
        const id = String(item[0] || '');
        const value = Math.max(0, Number(item[1]) || 0);
        if (value > 0) {
          out.push({
            id,
            value,
            name: resolveModelName(id, item, options),
            color: resolveModelColor(id, item, options),
            slot: item.slot ? String(item.slot) : null
          });
        }
      } else if (item && typeof item === 'object') {
        const id = String(item.id ?? item.model ?? item.key ?? '');
        const value = Math.max(0, Number(item.tokens ?? item.value ?? item.total ?? 0) || 0);
        if (value > 0) {
          out.push({
            id,
            value,
            name: resolveModelName(id, item, options),
            color: resolveModelColor(id, item, options),
            slot: item.slot ? String(item.slot) : null
          });
        }
      }
    }
    return out;
  }

  function normalizeDays(data, options) {
    const raw = Array.isArray(data) ? data : Array.isArray(data?.days) ? data.days : [];
    return raw.map((item) => {
      const day = String(item?.day ?? item?.d ?? '');
      const models = normalizeDayModels(item?.models ?? item?.m, options);
      const rawTotal = finiteNumber(item?.tokens ?? item?.t);
      const modelSum = models.reduce((sum, m) => sum + m.value, 0);
      const tokens = Math.max(0, rawTotal !== null ? rawTotal : modelSum);
      return { day, tokens, models };
    });
  }

  function computeHeatLevels(values) {
    if (TOKEN_WEEK && typeof TOKEN_WEEK.heatLevels === 'function') {
      return TOKEN_WEEK.heatLevels(values);
    }
    const nums = values.map((v) => Math.max(0, Number(v) || 0));
    const active = nums.filter((v) => v > 0).sort((a, b) => a - b);
    if (!active.length) return nums.map(() => 0);
    const top = active[active.length - 1];
    const span = Math.max(1, active.length - 1);
    return nums.map((v) => {
      if (!(v > 0)) return 0;
      if (v >= top) return 5;
      let atOrBelow = 0;
      while (atOrBelow < active.length && active[atOrBelow] <= v) atOrBelow += 1;
      return 1 + Math.min(4, Math.floor(((atOrBelow - 1) / span) * 5));
    });
  }

  // =========================================================================
  // 1. 7 天层叠柱状图 + 右侧竖排图例
  // =========================================================================
  function weekChart(data, options = {}) {
    const lang = normalizeLang(options.lang);
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const W = Math.max(160, Number(options.width) || 370);
    const H = Math.max(100, Number(options.height) || 174);
    const phone = Boolean(options.phone);
    const allDays = normalizeDays(data, options);
    const ds = allDays.slice(-7);
    if (!ds.length) {
      const emptyLabel = isEn ? 'No usage' : isJa ? '使用なし' : '没有用量';
      return `<div class="em"><span>${emptyLabel}</span></div>`;
    }

    const w0 = Math.max(60, W - LEGEND_WIDTH - LEGEND_GAP);
    const T = 17;
    const B = H - 24;
    const activeDay = options.hoverDay || options.selectedDay || ds[ds.length - 1].day;
    const sel = ds.find((d) => d.day === activeDay) || ds[ds.length - 1];
    const maxRaw = Math.max(...ds.map((d) => d.tokens), 0);
    const max = Math.max(maxRaw, 1);

    let unit;
    if (isEn) {
      unit = maxRaw >= 1e9 ? [1e9, 'B', 2]
        : maxRaw >= 1e6 || maxRaw === 0 ? [1e6, 'M', maxRaw >= 1e8 ? 0 : 1]
          : maxRaw >= 1e3 ? [1e3, 'K', 0]
            : [1, '', 0];
    } else {
      unit = maxRaw >= 1e8 ? [1e8, isJa ? '億' : '亿', 2]
        : maxRaw >= 1e4 || maxRaw === 0 ? [1e4, '万', maxRaw >= 1e7 ? 0 : 1]
          : [1, '', 0];
    }

    const pill = isEn ? 38 : 32;
    const cw = w0 / ds.length;
    // 柱间只留一条细缝（约列宽的 12%），柱子占满列宽，看起来更厚实。
    const gap = Math.min(5, Math.max(3, cw * 0.12));
    const bw = Math.max(4, cw - gap);
    const barHeight = (v) => (v > 0 ? Math.max(6, (v / max) * (B - T)) : 0);
    const grid = [0.33, 0.66, 1].map((k) => {
      const y = (B - k * (B - T)).toFixed(1);
      return `<line x1="0" x2="${w0}" y1="${y}" y2="${y}" class="gl0"/>`;
    }).join('');

    const todayText = isEn ? 'Today' : isJa ? '今日' : '今天';
    const todayDay = options.todayDay || ds[ds.length - 1].day;

    const cols = ds.map((d, i) => {
      const x = i * cw + gap / 2;
      const full = barHeight(d.tokens);
      const mid = x + bw / 2;
      let layers = '';
      if (d.tokens > 0 && full > 0) {
        const sorted = [...d.models].sort((a, b) => b.value - a.value);
        const attributed = sorted.reduce((sum, m) => sum + m.value, 0);
        const unattributed = Math.max(0, d.tokens - attributed);
        if (unattributed > 0) {
          sorted.push({ id: 'other', value: unattributed, name: 'other', color: 'var(--ink3)' });
        }
        // 从顶层往下叠画到柱底，后画的底部型号自然盖住上半截。
        let top = full;
        [...sorted].reverse().forEach((m) => {
          const segH = Math.max(0, top);
          if (segH > 0) {
            const cls = m.slot ? `ly series-${escapeHtml(m.slot)}` : 'ly';
            const fill = m.slot ? `var(--series-color, ${escapeHtml(m.color)})` : escapeHtml(m.color);
            layers += `<path d="${topRoundedRectPath(+x.toFixed(1), +(B - segH).toFixed(1), +bw.toFixed(1), +segH.toFixed(1), 8)}" style="--layer-fill:${fill}" class="${cls}" data-model="${escapeHtml(m.id)}" data-amount="${(m.value / unit[0]).toFixed(unit[2])}"/>`;
          }
          top = Math.max(0, top - (m.value / d.tokens) * full);
        });
      }
      const valText = d.tokens > 0
        ? svgText(mid, +(B - full - 5).toFixed(1), (d.tokens / unit[0]).toFixed(unit[2]), { a: 'middle', c: 'vt' })
        : '';
      const dayLabel = (d.day === todayDay && i === ds.length - 1)
        ? todayText
        : String(Number(d.day.slice(8)) || i + 1);
      const chatOnly = d.tokens === 0 && Number(options.chatDays?.[d.day]) > 0;
      const colAria = phone
        ? ` role="button" tabindex="${d === sel ? 0 : -1}" aria-pressed="${d === sel}" aria-label="${escapeHtml(formatMd(d.day) + ' · ' + (chatOnly ? '—' : formatAmount(d.tokens, lang)))}"`
        : chatOnly ? ` aria-label="${escapeHtml(`${formatMd(d.day)} · —`)}"` : '';
      return `<g data-d="${escapeHtml(d.day)}" class="bc ${d === sel ? 'sel' : ''}" style="--i:${i}"${colAria}>`
        + `<rect x="${(i * cw).toFixed(1)}" y="0" width="${cw.toFixed(1)}" height="${H}" class="hz"/>`
        + `<g class="gr">${layers}</g>${valText}`
        + `<rect x="${(mid - pill / 2).toFixed(1)}" y="${B + 5}" width="${pill}" height="18" rx="9" class="pb"/>`
        + `${svgText(mid, B + 18, escapeHtml(dayLabel), { a: 'middle', c: 'dn' })}</g>`;
    }).join('');

    const totalSel = sel.tokens || 0;
    const sortedSel = [...sel.models].sort((a, b) => b.value - a.value);
    const selAttributed = sortedSel.reduce((sum, m) => sum + m.value, 0);
    const selUnattributed = Math.max(0, totalSel - selAttributed);
    const room = Math.max(2, Math.floor((H - 20) / (phone ? 38 : 34)));
    const needsOther = sortedSel.length > room || (selUnattributed > 0 && sortedSel.length >= room);
    const keepCount = needsOther ? Math.max(1, room - 1) : sortedSel.length;
    const shown = sortedSel.slice(0, keepCount);
    const overflowItems = sortedSel.slice(keepCount);
    const restValue = overflowItems.reduce((sum, m) => sum + m.value, 0) + selUnattributed;
    const restCount = overflowItems.length + (selUnattributed > 0 ? 1 : 0);

    const restLabel = (n) => (isEn ? `${n} more` : isJa ? `他 ${n} 件` : `其余 ${n} 个`);
    const noUsageLabel = isEn ? 'No usage this day' : isJa ? 'この日は使用なし' : '这天没有用量';
    const unitLabel = unit[1]
      ? (isEn ? `In ${unit[1]} tokens` : isJa ? `単位 ${unit[1]}` : `柱顶单位 ${unit[1]}`)
      : (isEn ? 'In tokens' : isJa ? '単位 token' : '柱顶单位 token');

    const row = (color, name, val, slot = null, model = null) => {
      const share = Math.round((val / (totalSel || 1)) * 100);
      let attrs = '';
      if (model) {
        const label = isEn ? `${model.name}, ${share}%, press to isolate`
          : isJa ? `${model.name}、割合 ${share}%、押すとこのモデルだけを表示`
            : `${model.name}，占 ${share}%，点按只看它`;
        attrs = ` data-model="${escapeHtml(model.id)}" role="button" tabindex="0" aria-pressed="false" aria-label="${escapeHtml(label)}"`;
      }
      const dotClass = slot ? ` class="series-${escapeHtml(slot)}"` : '';
      const dotBg = slot ? `var(--series-color, ${escapeHtml(color)})` : escapeHtml(color);
      return `<li data-val="${val}"${attrs}><i${dotClass} style="background:${dotBg}"></i>`
        + `<span>${escapeHtml(name)}</span>`
        + `<b>${share}%</b>`
        + `<small>${escapeHtml(formatAmount(val, lang))}</small></li>`;
    };

    const legend = totalSel > 0
      ? shown.map((m) => row(m.color, shortModelName(m.name), m.value, m.slot, m)).join('')
        + (restValue > 0 ? row('var(--ink3)', restLabel(restCount), restValue) : '')
      : `<li class="no">${noUsageLabel}</li>`;

    const ariaLabel = isEn
      ? `Last 7 days usage, ${formatMd(sel.day)} ${formatAmount(sel.tokens, lang)}`
      : isJa
        ? `過去7日間の使用量、${formatMd(sel.day)} ${formatAmount(sel.tokens, lang)}`
        : `近 7 天用量，${formatMd(sel.day)} ${formatAmount(sel.tokens, lang)}`;

    const lines = shown.length + (restValue > 0 ? 1 : 0);
    const gapLimit = phone && lines > 1 ? `;--legend-gap:${Math.max(7, Math.floor((H - 31 - lines * 30) / (lines - 1)))}px` : '';
    return `<div class="wk" style="grid-template-columns:${w0}px ${LEGEND_WIDTH}px;gap:${LEGEND_GAP}px${gapLimit}">`
      + `${svgWrap(w0, H, grid + cols, ariaLabel, '', phone ? 'group' : 'img')}`
      + `<div class="lg"><ul>${legend}</ul><em>${escapeHtml(unitLabel)}</em></div></div>`;
  }

  // =========================================================================
  // 2. 30 天热度格阵（3 行 × 10 列，五档使用 TOKEN_WEEK.heatLevels）
  // =========================================================================
  function monthChart(data, options = {}) {
    const lang = normalizeLang(options.lang);
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const H = Number(options.height) || 174;
    const ds = normalizeDays(data, options).slice(-30);
    if (!ds.length) {
      const emptyLabel = isEn ? 'No usage' : isJa ? '使用なし' : '没有用量';
      return `<div class="em"><span>${emptyLabel}</span></div>`;
    }

    const levels = computeHeatLevels(ds.map((d) => d.tokens));
    const cur = options.hoverDay || options.selectedDay || ds[ds.length - 1].day;
    const rows = [];
    const columns = options.phone && H >= 234 ? 6 : 10;
    for (let i = 0; i < ds.length; i += columns) {
      rows.push({ offset: i, items: ds.slice(i, i + columns) });
    }

    let top = ds[0];
    let activeCount = 0;
    let run = 0;
    let bestRun = 0;
    for (const d of ds) {
      if (d.tokens > top.tokens) top = d;
      if (d.tokens > 0) {
        activeCount += 1;
        run += 1;
        if (run > bestRun) bestRun = run;
      } else {
        run = 0;
      }
    }

    const dayUnit = (n) => (isEn ? `${n} days` : isJa ? `${n}日` : `${n} 天`);
    const noUsage = isEn ? 'No usage' : isJa ? '使用なし' : '没有用量';
    const facts = isEn
      ? [
          ['Busiest day', top.tokens > 0 ? `${formatMd(top.day)} · ${formatAmount(top.tokens, lang)}` : '—'],
          ['Active', dayUnit(activeCount)],
          ['Longest streak', dayUnit(bestRun)]
        ]
      : isJa
        ? [
            ['最多の日', top.tokens > 0 ? `${formatMd(top.day)} · ${formatAmount(top.tokens, lang)}` : '—'],
            ['使用日数', dayUnit(activeCount)],
            ['最長連続', dayUnit(bestRun)]
          ]
        : [
            ['用得最多', top.tokens > 0 ? `${formatMd(top.day)} · ${formatAmount(top.tokens, lang)}` : '—'],
            ['有用量', dayUnit(activeCount)],
            ['最长连续', dayUnit(bestRun)]
          ];

    const gridHtml = rows.map((row, y) => (
      `<small>${escapeHtml(formatMd(row.items[0].day))}</small>`
      + row.items.map((d, x) => {
        const level = levels[row.offset + x] || 0;
        const label = `${formatMd(d.day)} ${d.tokens > 0 ? formatAmount(d.tokens, lang) : noUsage}`;
        const isSel = d.day === cur;
        return `<button type="button" data-d="${escapeHtml(d.day)}" data-l="${level}" class="${isSel ? 'sel' : ''}" tabindex="${isSel ? '0' : '-1'}" aria-pressed="${isSel}" style="--i:${x + y * 2}" aria-label="${escapeHtml(label)}"><i></i></button>`;
      }).join('')
    )).join('');

    const lessText = isEn ? 'Less' : '少';
    const moreText = isEn ? 'More' : '多';
    const rampHtml = H >= 230
      ? `<p class="rm">${lessText}${[1, 2, 3, 4, 5].map((l) => `<b data-l="${l}"><i></i></b>`).join('')}${moreText}</p>`
      : '';

    const factsHtml = `<dl class="ft">${facts.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>`;
    return `<div class="sq"${options.phone ? ` style="--cols:${columns};--rows:${rows.length}"` : ''}>${gridHtml}</div>${rampHtml}${factsHtml}`;
  }

  // =========================================================================
  // 3. 1 年：每周细条 + 4 周均线 + 按月选择
  // =========================================================================
  function normalizeWeeks(data) {
    const raw = Array.isArray(data) ? data : Array.isArray(data?.weeks) ? data.weeks : Array.isArray(data?.wk) ? data.wk : [];
    return raw.map((item) => {
      if (Array.isArray(item)) {
        return { start: String(item[0] || ''), end: String(item[1] || ''), tokens: item[2] == null ? null : Math.max(0, Number(item[2]) || 0) };
      }
      const val = item?.tokens ?? item?.t;
      return {
        start: String(item?.start ?? ''),
        end: String(item?.end ?? ''),
        tokens: val == null ? null : Math.max(0, Number(val) || 0)
      };
    });
  }

  function yearChart(data, options = {}) {
    const lang = normalizeLang(options.lang);
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const W = Math.max(160, Number(options.width) || 370);
    const H = Math.max(100, Number(options.height) || 174);
    const weeks = normalizeWeeks(data);
    const n = weeks.length;
    if (!n) {
      const emptyLabel = isEn ? 'No usage' : isJa ? '使用なし' : '没有用量';
      return `<div class="em"><span>${emptyLabel}</span></div>`;
    }

    const maxRaw = Math.max(...weeks.map((w) => (w.tokens == null ? 0 : w.tokens)), 0);
    const max = Math.max(maxRaw, 1);
    const T = 20;
    const B = H - 20;
    const y = (v) => B - (v / max) * (B - T);
    const x = (i) => ((i + 0.5) / n) * W;
    const monthOf = (i) => weeks[i].end.slice(0, 7);
    const cur = options.hoverMonth || options.selectedMonth || monthOf(n - 1);
    const pk = maxRaw > 0 ? weeks.findIndex((w) => w.tokens === maxRaw) : -1;

    const pts = [];
    weeks.forEach((w, i) => {
      if (w.tokens == null) return;
      const slice = weeks.slice(Math.max(0, i - 3), i + 1).filter((z) => z.tokens != null);
      const avg = slice.reduce((sum, z) => sum + z.tokens, 0) / slice.length;
      pts.push([x(i), y(avg)]);
    });

    const ms = [];
    weeks.forEach((w, i) => {
      const m = monthOf(i);
      if (!ms.length || ms[ms.length - 1].m !== m) ms.push({ m, a: i, b: i });
      else ms[ms.length - 1].b = i;
    });

    const bars = weeks.map((w, i) => {
      if (w.tokens == null) {
        return `<circle cx="${x(i).toFixed(1)}" cy="${B - 3}" r="1" class="nd"/>`;
      }
      const yTop = Math.min(B - 3, y(w.tokens));
      const selected = options.selectedWeek === w.end;
      const attrs = options.phone
        ? ` role="button" tabindex="${selected || (!options.selectedWeek && i === n - 1) ? 0 : -1}" aria-pressed="${selected}" aria-label="${escapeHtml(formatMd(w.start) + '–' + formatMd(w.end) + ' · ' + formatAmount(w.tokens, lang))}"` : '';
      return `<line data-start="${escapeHtml(w.start)}" data-end="${escapeHtml(w.end)}" x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${B - 1.5}" y2="${yTop.toFixed(1)}" class="${(options.selectedWeek ? selected : monthOf(i) === cur) ? 'on' : ''}"${attrs}/>`;
    }).join('');

    const curveSvg = pts.length >= 2 ? `<path d="${monotoneCurvePath(pts)}" class="cv"/>` : '';
    const endPoint = pts.length
      ? `<circle cx="${pts[pts.length - 1][0].toFixed(1)}" cy="${pts[pts.length - 1][1].toFixed(1)}" r="4" class="pt"/>`
      : '';

    let peakSvg = '';
    if (pk >= 0 && maxRaw > 0) {
      const lx = Math.min(W - 2, Math.max(2, x(pk)));
      const anchor = lx > W * 0.7 ? 'end' : lx < W * 0.3 ? 'start' : 'middle';
      const rangeStr = `${formatMd(weeks[pk].start)}–${formatMd(weeks[pk].end)}`;
      const amtStr = formatAmount(maxRaw, lang);
      const peakText = isEn
        ? `Peak week ${rangeStr} · ${amtStr}`
        : isJa
          ? `最多の週 ${rangeStr} · ${amtStr}`
          : `最高一周 ${rangeStr} · ${amtStr}`;
      peakSvg = `${svgText(lx, 11, escapeHtml(peakText), { a: anchor })}`
        + `<line x1="${lx.toFixed(1)}" x2="${lx.toFixed(1)}" y1="15" y2="${(y(maxRaw) - 3).toFixed(1)}" class="ld"/>`;
    }

    const formatMonthLabel = (ym, withUnit) => {
      const mNum = Number(ym.slice(5, 7));
      if (!withUnit) return String(mNum);
      if (isEn) return MONTH_NAMES_EN[mNum - 1] || String(mNum);
      if (isJa) return `${mNum}月`;
      return `${mNum} 月`;
    };

    const monthsSvg = ms.map((m, i) => {
      const a = (m.a / n) * W;
      const b = ((m.b + 1) / n) * W;
      const on = m.m === cur;
      const leftEdge = i === 0 && b - a < 32;
      const rightEdge = i === ms.length - 1 && (b - a) < (on ? 40 : 28);
      const lx = leftEdge ? 0 : rightEdge ? W : (a + b) / 2;
      const anchor = leftEdge ? 'start' : rightEdge ? 'end' : 'middle';
      const labelSvg = b - a > 16
        ? svgText(lx, H - 4, escapeHtml(formatMonthLabel(m.m, on || i === 0)), {
            a: anchor,
            c: on ? 'on' : ''
          })
        : '';
      const mAria = options.phone
        ? ` role="button" tabindex="${on ? 0 : -1}" aria-pressed="${on}" aria-label="${escapeHtml(m.m)}"`
        : options.monthAria?.[m.m] ? ` aria-label="${escapeHtml(options.monthAria[m.m])}"` : '';
      return `${labelSvg}<rect x="${a.toFixed(1)}" y="0" width="${(b - a).toFixed(1)}" height="${H}" data-m="${escapeHtml(m.m)}" class="ht0"${mAria}/>`;
    }).join('');

    const ariaLabel = isEn ? 'Weekly usage over the last year' : isJa ? '過去1年の週次使用量' : '近一年每周用量';
    return svgWrap(
      W,
      H,
      `<line x1="0" x2="${W}" y1="${B + 0.5}" y2="${B + 0.5}" class="bl"/><g class="hl">${bars}</g>${curveSvg}${endPoint}${peakSvg}${monthsSvg}`,
      ariaLabel, '', options.phone ? 'group' : 'img'
    );
  }

  // =========================================================================
  // 4. 额度燃尽图（固定斜纹 id、周中归零分段、点数不足空态、悬停读数）
  // =========================================================================
  function normalizeQuotaSamples(rawSamples, startAt, resetAt) {
    if (!Array.isArray(rawSamples)) return [];
    const out = [];
    for (const item of rawSamples) {
      let t = null;
      let left = null;
      if (Array.isArray(item)) {
        t = finiteNumber(item[0]);
        left = finiteNumber(item[1]);
      } else if (item && typeof item === 'object') {
        t = finiteNumber(item.t ?? item.timestamp);
        if (finiteNumber(item.remainingPercent ?? item.left) !== null) {
          left = finiteNumber(item.remainingPercent ?? item.left);
        } else if (finiteNumber(item.usedPercent ?? item.used) !== null) {
          left = 100 - finiteNumber(item.usedPercent ?? item.used);
        }
      }
      if (t === null || left === null) continue;
      if (t < startAt || t > resetAt) continue;
      const clampedLeft = clamp(left, 0, 100);
      out.push({ t, left: clampedLeft, used: 100 - clampedLeft });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  function normalizeFiveHourWindows(rawWindows, startAt, resetAt) {
    if (!Array.isArray(rawWindows)) return [];
    const out = [];
    for (const item of rawWindows) {
      let s = null;
      let e = null;
      let peak = null;
      if (Array.isArray(item)) {
        s = finiteNumber(item[0]);
        e = finiteNumber(item[1]);
        peak = finiteNumber(item[2]);
      } else if (item && typeof item === 'object') {
        s = finiteNumber(item.startAt ?? item.start);
        e = finiteNumber(item.endAt ?? item.end);
        peak = finiteNumber(item.peak ?? item.usedPercent);
      }
      if (s === null || e === null || peak === null) continue;
      if (e <= startAt || s >= resetAt) continue;
      out.push({ startAt: s, endAt: e, peak: clamp(peak, 0, 100) });
    }
    return out;
  }

  function whatIfLabel(lang, hours, { left, exhausted, runOutAt }) {
    const time = exhausted ? formatDateTimeMdHm(runOutAt).slice(-5) : '';
    const pct = Math.round(left);
    if (lang === 'en') return `Run ${hours}h more: ${exhausted ? `out at ${time}` : `${pct}% left`}`;
    if (lang === 'ja') return `あと${hours}時間使うと、${exhausted ? `${time} に使い切り` : `残り ${pct}%`}`;
    return `再跑 ${hours} 小时：${exhausted ? `${time} 用完` : `剩 ${pct}%`}`;
  }

  function quotaChart(data, options = {}) {
    const lang = normalizeLang(options.lang);
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const W = Math.max(180, Number(options.width) || 370);
    const H = Math.max(110, Number(options.height) || 174);

    const provider = options.provider || data?.provider || '';
    const paceKey = options.paceKey || data?.paceKey || 'week';
    const durationMs = finiteNumber(options.durationMs ?? data?.durationMs)
      || (PACE && typeof PACE.windowDurationMs === 'function' ? PACE.windowDurationMs(paceKey, provider) : null)
      || WEEK_MS;
    const resetAt = finiteNumber(options.resetAt ?? data?.resetAt ?? data?.reset);
    const now = finiteNumber(options.now ?? data?.now) ?? (resetAt ? resetAt - durationMs * 0.5 : Date.now());
    const startAt = resetAt !== null ? resetAt - durationMs : now - durationMs;
    const effectiveResetAt = resetAt !== null ? resetAt : startAt + durationMs;

    const rawSamples = data?.samples ?? data?.cyc ?? [];
    const samples = normalizeQuotaSamples(rawSamples, startAt, effectiveResetAt);
    if (samples.length < 3) {
      const emptyMsg = options.sampleProgressText
        || options.emptyText
        || (isEn
          ? `Collecting samples (${samples.length}/3)`
          : isJa
            ? `データ収集中（${samples.length}/3）`
            : `样本不足，正在记录（${samples.length}/3）`);
      return `<div class="em"><span>${escapeHtml(emptyMsg)}</span></div>`;
    }

    const currentLeft = clamp(
      finiteNumber(options.remainingPercent ?? data?.remainingPercent ?? data?.left)
        ?? samples[samples.length - 1].left,
      0,
      100
    );

    const wins = normalizeFiveHourWindows(data?.fiveHourWindows ?? data?.win ?? [], startAt, effectiveResetAt);
    const strip = wins.length > 0;
    // 手机图字号比桌面大 1px（12px vs 11px），右端给「剩 24%」多留 8px 防止 % 号被裁切
    const R = options.phone ? 54 : 46;
    const PW = W - R;
    const T = 6;
    const B = strip ? H - 54 : H - 22;
    const x = (t) => clamp(((t - startAt) / durationMs) * PW, 0, PW);
    const y = (v) => T + ((100 - clamp(v, 0, 100)) / 100) * (B - T);
    const nx = x(now);
    const ny = y(currentLeft);
    const evenPaceAt = (t) => clamp(100 - ((t - startAt) / durationMs) * 100, 0, 100);
    const paceNow = 100 - (nx / PW) * 100;

    // 检查周中归零（重置卡导致已用骤降 >= 10 且未弹回）
    const restarts = detectRestartIndexes(samples);
    const restartList = [...restarts].sort((a, b) => a - b);
    const hasRestart = restartList.length > 0;

    // 切分归零前后的段落
    const previousSegments = [];
    let activeStartT = startAt;
    let activePoints = [];
    if (hasRestart) {
      let segStart = 0;
      for (const idx of restartList) {
        const seg = samples.slice(segStart, idx).map((s) => [x(s.t), y(s.left)]);
        if (segStart === 0) seg.unshift([0, y(100)]);
        else seg.unshift([x(samples[segStart].t), y(100)]);
        if (seg.length >= 2) previousSegments.push(seg);
        segStart = idx;
      }
      const lastIdx = restartList[restartList.length - 1];
      activeStartT = samples[lastIdx].t;
      activePoints = samples.slice(lastIdx).map((s) => [x(s.t), y(s.left)]);
      activePoints.unshift([x(activeStartT), y(100)]);
      activePoints[activePoints.length - 1] = [nx, ny];
    } else {
      activePoints = samples.map((s) => [x(s.t), y(s.left)]);
      activePoints.unshift([0, y(100)]);
      activePoints[activePoints.length - 1] = [nx, ny];
    }

    // 匀速与预测：未归零时优先复用 PACE.computePace，归零后只用归零后速度
    let paceInfo = options.pace || data?.pace || null;
    if (!paceInfo && !hasRestart && PACE && typeof PACE.computePace === 'function') {
      paceInfo = PACE.computePace(
        { usedPercent: 100 - currentLeft, resetAt: effectiveResetAt },
        { durationMs, now }
      );
    }

    const isEarly = !hasRestart && paceInfo?.status === 'early';
    const ahead = currentLeft >= paceNow;
    const warn = ahead ? '' : 'bad';

    let dry = false;
    let zeroAt = null;
    let leftAtReset = currentLeft;
    let endPt = [PW, y(currentLeft)];

    if (!isEarly) {
      if (!hasRestart && paceInfo && paceInfo.ready) {
        if (paceInfo.lastsUntilReset === false && finiteNumber(paceInfo.runOutAt) !== null) {
          dry = true;
          zeroAt = paceInfo.runOutAt;
          endPt = [x(zeroAt), y(0)];
          leftAtReset = 0;
        } else {
          dry = false;
          const projUsed = finiteNumber(paceInfo.projectedPercent);
          leftAtReset = projUsed !== null ? Math.round(clamp(100 - projUsed, 0, 100)) : Math.round(currentLeft);
          endPt = [PW, y(clamp(100 - (projUsed ?? (100 - currentLeft)), 0, 100))];
        }
      } else {
        const elapsed = Math.max(1, now - activeStartT);
        const usedSinceStart = Math.max(0, 100 - currentLeft);
        const rate = usedSinceStart / elapsed;
        if (rate > 0) {
          zeroAt = now + currentLeft / rate;
          dry = zeroAt < effectiveResetAt;
          if (dry) {
            endPt = [x(zeroAt), y(0)];
            leftAtReset = 0;
          } else {
            const rem = clamp(currentLeft - rate * Math.max(0, effectiveResetAt - now), 0, 100);
            leftAtReset = Math.round(rem);
            endPt = [PW, y(rem)];
          }
        } else {
          dry = false;
          leftAtReset = Math.round(currentLeft);
          endPt = [PW, y(currentLeft)];
        }
      }
    }

    // 固定 pattern id（规划 10.7：不随机生成，避免 updateHtml 误判内容变动）
    const suffix = options.idSuffix || (options.short ? 'short' : options.phone ? 'phone' : 'desk');
    const patternId = String(options.patternId || `burn-hatch-${suffix}`);

    const prevPaths = previousSegments
      .map((seg) => `<path d="${polylinePath(seg)}" class="cv prev"/>`)
      .join('');

    const hatchStartX = hasRestart ? x(activeStartT) : 0;
    const hatchStartY = hasRestart ? y(evenPaceAt(activeStartT)) : y(100);
    const hatchPath = `${polylinePath(activePoints)}L${nx.toFixed(1)} ${y(paceNow).toFixed(1)}L${hatchStartX.toFixed(1)} ${hatchStartY.toFixed(1)}Z`;

    const projectionSvg = isEarly
      ? ''
      : `<path d="M${nx.toFixed(1)} ${ny.toFixed(1)}L${endPt[0].toFixed(1)} ${endPt[1].toFixed(1)}" class="pj ${warn}"/>`
        + `<circle cx="${endPt[0].toFixed(1)}" cy="${endPt[1].toFixed(1)}" r="3.5" class="eo ${warn}"/>`
        + (dry
          ? svgText(
              Math.min(W - 30, endPt[0]),
              strip ? B + 17 : B - 14,
              escapeHtml(isEn ? `Out on ${formatDateMd(zeroAt)}` : isJa ? `${formatDateMd(zeroAt)} に終了` : `${formatDateMd(zeroAt)} 用完`),
              { c: 'bad', a: 'middle' }
            )
          : svgText(
              PW + 9,
              Math.min(B - 1, endPt[1] + 4),
              escapeHtml(`${lang === 'zh' ? '剩 ' : ''}${leftAtReset}%`),
              { c: 'on' }
            ));

    const winsSvg = wins.map((q) => {
      const a = x(q.startAt);
      const barW = Math.max(4, x(Math.min(q.endAt, q.startAt + FIVE_HOUR_MS)) - a - 2);
      const barH = Math.max(2, (q.peak / 100) * 24);
      return `<rect x="${a.toFixed(1)}" y="${H - 46}" width="${barW.toFixed(1)}" height="24" rx="3" class="wt"/>`
        + `<rect x="${a.toFixed(1)}" y="${(H - 22 - barH).toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="${Math.min(3, barH / 2).toFixed(1)}" class="wf ${q.endAt > now ? 'on' : ''}"/>`;
    }).join('');

    const capRight = dry ? Math.min(W - 30, endPt[0]) - (isEn ? 42 : 34) : PW;
    const capText = isEn ? 'Each 5-hour window' : isJa ? '5時間ごと' : '每个 5 小时窗口';
    const capSvg = strip && (capRight - nx - 16 > (isEn ? 116 : 88))
      ? svgText(nx + 16, H - 30, escapeHtml(capText))
      : '';

    // 悬停读数热区（透明圆点，不改变可见像素，供面板 #chartTooltip 读取）
    const hoverTargets = samples.map((s) => {
      const px = x(s.t);
      const py = y(s.left);
      const paceVal = Math.round(evenPaceAt(s.t));
      const leftVal = Math.round(s.left);
      const tip = isEn
        ? `${formatDateTimeMdHm(s.t)}  ${leftVal}% left  pace ${paceVal}%`
        : isJa
          ? `${formatDateTimeMdHm(s.t)}　残り ${leftVal}%　均等 ${paceVal}%`
          : `${formatDateTimeMdHm(s.t)}　剩 ${leftVal}%　匀速 ${paceVal}%`;
      return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="7" class="ht0" data-burn-t="${s.t}" data-burn-left="${leftVal}" data-burn-pace="${paceVal}" data-burn-tip="${escapeHtml(tip)}"/>`;
    }).join('');

    const tagX = clamp(nx - 19, 0, Math.max(0, PW - 38));
    const tagY = Math.max(0, ny - 29);
    const nowLabel = isEn ? 'Now' : isJa ? '今' : '现在';
    const resetLabel = isEn
      ? `${formatDateMd(effectiveResetAt)} reset`
      : isJa
        ? `${formatDateMd(effectiveResetAt)} リセット`
        : `${formatDateMd(effectiveResetAt)} 重置`;
    const ariaLabel = isEn
      ? 'Weekly quota remaining and projected pace'
      : isJa
        ? '今週の利用枠残りと現在のペース予測'
        : '本周额度剩余和照现在速度的走势';

    // 底部刻度：一周刚开始或快结束时，若「现在 / Now / 今」与左右日期标签距离过近，只留端点的日期标签，避免重叠。
    const startLabel = formatDateMd(startAt);
    const nowHalf = isEn ? 14 : isJa ? 10 : 15;
    const resetHalf = isJa ? 46 : isEn ? 38 : 30;
    const startRight = isEn ? 34 : 36;
    const clampedNowX = clamp(nx, startRight + nowHalf + 4, PW - resetHalf - nowHalf - 4);
    const showNowLabel = nx > startRight + nowHalf + 4 && nx < PW - resetHalf - nowHalf - 4;
    const nowLabelSvg = showNowLabel
      ? svgText(clampedNowX, H - 4, escapeHtml(nowLabel), { a: 'middle', c: 'on' })
      : '';

    // 试算只携带本次绘图的坐标和实测速度，不修改预测或历史。
    const rate = resetAt > now && currentLeft > 0 && !options.disablePreview
      ? PACE.activeBurnRate(rawSamples, { now, startAt }) : null;
    const maxHours = Math.min(24, Math.floor((resetAt - now) / PACE.HOUR_MS * 2) / 2);
    const size = options.phone ? 44 : 16;
    const sliderName = isEn ? 'Now, extra hours of use' : isJa ? '今から使う時間' : '现在，再跑几小时';
    const handle = rate && maxHours > 0
      ? `<rect class="burn-handle" role="slider" tabindex="0" aria-label="${sliderName}" aria-valuemin="0" aria-valuemax="${maxHours}" aria-valuenow="0"`
        + ` x="${clamp(nx - size / 2, 0, W - size).toFixed(1)}" y="${clamp(ny - size / 2, 0, H - size).toFixed(1)}" width="${size}" height="${size}"`
        + ` data-rate="${rate}" data-now="${now}" data-reset="${resetAt}" data-left="${currentLeft}" data-bottom="${B}" data-right="${PW}" data-lang="${lang}"/>`
        + `<circle class="burn-focus" aria-hidden="true" cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="9"/>`
      : '';

    const inner = `<defs><pattern id="${escapeHtml(patternId)}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" x2="0" y1="0" y2="5" class="ha ${warn}"/></pattern></defs>`
      + `<line x1="0" x2="${PW}" y1="${B + 0.5}" y2="${B + 0.5}" class="bl"/>`
      + `<path d="${hatchPath}" fill="url(#${escapeHtml(patternId)})"/>`
      + `<path d="M0 ${y(100).toFixed(1)}L${PW} ${y(0).toFixed(1)}" class="pc"/>`
      + `${prevPaths}`
      + `<path d="${polylinePath(activePoints)}" class="cv"/>`
      + (projectionSvg ? `<g class="projection">${projectionSvg}</g>` : '')
      + `<circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="5" class="pt"/>`
      + `<g class="tg"><rect x="${tagX.toFixed(1)}" y="${tagY.toFixed(1)}" width="38" height="19" rx="9.5"/>${svgText(tagX + 19, Math.max(14, ny - 15), `${Math.round(currentLeft)}%`, { a: 'middle' })}</g>`
      + `${winsSvg}${capSvg}`
      + `${svgText(0, H - 4, escapeHtml(startLabel))}`
      + `${nowLabelSvg}`
      + `${svgText(PW, H - 4, escapeHtml(resetLabel), { a: 'middle' })}`
      + `${hoverTargets}${handle}`;

    return svgWrap(W, H, inner, ariaLabel, '', handle ? 'group' : 'img');
  }

  // =========================================================================
  // 5. 周报：周一到周日 7 根小柱 + 右侧 5 行结论
  // =========================================================================
  function recapChart(data, options = {}) {
    const lang = normalizeLang(options.lang);
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const days = normalizeDays(data?.days ?? [], options).slice(0, 7);
    const wdShort = WEEKDAYS_SHORT[lang];
    const wdLabel = WEEKDAYS_LABEL[lang];
    const max = Math.max(...days.map((d) => d.tokens), 1);

    const recap = data?.recap || data?.rep || data || {};
    const busiestDay = recap?.busiestDay?.day ?? recap?.bd?.day ?? null;
    let busiestIdx = busiestDay ? days.findIndex((d) => d.day === busiestDay) : -1;
    if (busiestIdx < 0 && days.length) {
      let best = 0;
      days.forEach((d, i) => {
        if (d.tokens > best) {
          best = d.tokens;
          busiestIdx = i;
        }
      });
    }

    const barsHtml = (days.length ? days : wdShort.map((_, i) => ({ day: String(i), tokens: 0 }))).map((d, i) => {
      const pct = d.tokens > 0 ? Math.max(4, (d.tokens / max) * 100) : 4;
      return `<span class="${i === busiestIdx && d.tokens > 0 ? 'on' : ''}" style="--i:${i}"><b><i style="height:${pct}%"></i></b><em>${wdShort[i] || ''}</em></span>`;
    }).join('');

    let rows = Array.isArray(options.rows) ? options.rows : null;
    if (!rows) {
      const busiestTokens = finiteNumber(recap?.busiestDay?.tokens ?? recap?.bd?.tokens)
        ?? (busiestIdx >= 0 ? days[busiestIdx]?.tokens : 0);
      const busiestStr = busiestIdx >= 0 && busiestTokens > 0
        ? `${wdLabel[busiestIdx]} · ${formatAmount(busiestTokens, lang)}`
        : '—';

      const bh = finiteNumber(recap?.busiestHour ?? recap?.bh);
      const peakStr = bh !== null
        ? (isEn ? `${bh}–${bh + 1}h` : isJa ? `${bh}–${bh + 1}時` : `${bh}–${bh + 1} 点`)
        : '—';

      const models = normalizeDayModels(recap?.models ?? recap?.m, options);
      const modelSum = models.reduce((sum, m) => sum + m.value, 0);
      // 分母用整周总量（含未知型号与前几名之外的型号），避免仅加认得型号导致占比偏高
      const weekTotal = finiteNumber(recap?.tokens ?? recap?.totalTokens) ?? days.reduce((s, d) => s + d.tokens, 0);
      const denom = Math.max(weekTotal || 0, modelSum) || 1;
      const topModelStr = models.length
        ? `${shortModelName(models[0].name)} ${Math.round((models[0].value / denom) * 100)}%`
        : '—';

      const rawProjects = recap?.projects ?? recap?.pj ?? [];
      const topProj = Array.isArray(rawProjects) && rawProjects.length
        ? (Array.isArray(rawProjects[0]) ? rawProjects[0][0] : rawProjects[0]?.name || rawProjects[0]?.label)
        : null;
      const projStr = topProj ? String(topProj) : '—';

      const rawLow = recap?.quotaLow ?? recap?.low ?? null;
      let lowStr = '—';
      if (typeof rawLow === 'number' && Number.isFinite(rawLow)) {
        lowStr = isEn ? `${rawLow}% left` : isJa ? `残り ${rawLow}%` : `剩 ${rawLow}%`;
      } else if (typeof rawLow === 'string' && rawLow.trim()) {
        const match = rawLow.match(/^剩\s*(\d+)%$/);
        if (match && isEn) lowStr = `${match[1]}% left`;
        else if (match && isJa) lowStr = `残り ${match[1]}%`;
        else lowStr = rawLow;
      }

      const labels = isEn
        ? ['Busiest', 'Peak', 'Model', 'Project', 'Weekly low']
        : isJa
          ? ['最多', 'ピーク', 'モデル', 'プロジェクト', '週間の最低']
          : ['最忙', '高峰', '型号', '项目', '周额度最低'];

      rows = [
        [labels[0], busiestStr],
        [labels[1], peakStr],
        [labels[2], topModelStr],
        [labels[3], projStr],
        [labels[4], lowStr]
      ];
    }

    const dlHtml = rows.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('');
    return `<div class="rw"><div class="rb">${barsHtml}</div><dl>${dlHtml}</dl></div>`;
  }

  // =========================================================================
  // 6. 单日按小时小柱 + 5 小时窗口横杠
  // =========================================================================
  function hoursChart(data, options = {}) {
    const lang = normalizeLang(options.lang);
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const W = Math.max(160, Number(options.width) || 370);
    const H = 62;
    const rawHours = Array.isArray(data?.hours) ? data.hours : Array.isArray(data?.hr) ? data.hr : [];
    const hrs = Array.from({ length: 24 }, (_, i) => Math.max(0, Number(rawHours[i]) || 0));
    const maxRaw = Math.max(...hrs, 0);
    const max = Math.max(maxRaw, 1);
    const peakIdx = maxRaw > 0 ? hrs.indexOf(maxRaw) : -1;

    const dayStr = String(data?.day ?? data?.d ?? options.day ?? '');
    const dayStart = dayStr ? new Date(`${dayStr}T00:00:00`).getTime() : NaN;
    const dayEnd = Number.isFinite(dayStart) ? dayStart + 24 * 3_600_000 : NaN;

    const rawWins = data?.fiveHourWindows ?? data?.w5 ?? options.fiveHourWindows ?? [];
    const ws = Number.isFinite(dayStart)
      ? normalizeFiveHourWindows(rawWins, dayStart, dayEnd)
      : [];

    const colW = W / 24;
    const cols = hrs.map((v, i) => {
      const x = (i * colW + 1.5).toFixed(1);
      const rectW = Math.max(2, colW - 3).toFixed(1);
      const h = v > 0 ? Math.max(5, (v / max) * H) : 0;
      return `<rect x="${x}" y="0" width="${rectW}" height="${H}" rx="4" class="wt"/>`
        + (v > 0 ? `<rect x="${x}" y="${(H - h).toFixed(1)}" width="${rectW}" height="${h.toFixed(1)}" rx="4" class="wf ${i === peakIdx ? 'on' : ''}"/>` : '');
    }).join('');

    const winsSvg = ws.map((q) => {
      const a = Math.max(0, (q.startAt - dayStart) / 3_600_000) * colW;
      const b = Math.min(24, (q.endAt - dayStart) / 3_600_000) * colW;
      const barPath = b - a > 4
        ? `<path d="M${(a + 2).toFixed(1)} ${H + 7}H${(b - 2).toFixed(1)}" class="br"/>`
        : '';
      const pctText = b - a > 34
        ? svgText((a + b) / 2, H + 20, `${Math.round(q.peak)}%`, { a: 'middle' })
        : '';
      return barPath + pctText;
    }).join('');

    const hourTick = (h) => (isEn ? `${h}:00` : isJa ? `${h}時` : `${h} 点`);
    const ticksY = H + (ws.length ? 33 : 16);
    const ticks = [0, 6, 12, 18].map((h) => svgText(h * colW + (h ? 0 : 1), ticksY, escapeHtml(hourTick(h)), {
      a: h ? 'middle' : 'start'
    })).join('');

    const totalH = H + (ws.length ? 34 : 18);
    const ariaLabel = isEn ? 'Hourly usage for this day' : isJa ? 'この日の時間別使用量' : '这一天每小时用量';
    return svgWrap(W, totalH, cols + winsSvg + ticks, ariaLabel);
  }

  // =========================================================================
  // 7 & 8. 雷达推荐规则、四题风筝图、选型图
  // =========================================================================
  function isStandard150ScoreMode(scoreMode) {
    if (!scoreMode) return true;
    const mode = String(scoreMode);
    return mode.startsWith('codex-four') || mode === 'radar-bench-v2-150';
  }

  function radarAverageCost(item) {
    if (!item || typeof item !== 'object') return null;
    const direct = finiteNumber(item.averageCostUsd ?? item.avgCostUsd ?? item.c);
    if (direct !== null && direct > 0) return direct;
    const total = finiteNumber(item.costUsd ?? item.totalCostUsd);
    const tasks = finiteNumber(item.tasks);
    if (total !== null && total > 0 && tasks !== null && tasks > 0) return total / tasks;
    if (total !== null && total > 0 && Array.isArray(item.taskScores) && item.taskScores.length > 0) {
      return total / item.taskScores.length;
    }
    return null;
  }

  function radarAverageSeconds(item) {
    if (!item || typeof item !== 'object') return null;
    const direct = finiteNumber(item.averageTaskSeconds ?? item.avgTaskSeconds ?? item.t);
    if (direct !== null && direct > 0) return direct;
    const total = finiteNumber(item.totalTaskSeconds);
    const tasks = finiteNumber(item.tasks);
    if (total !== null && total > 0 && tasks !== null && tasks > 0) return total / tasks;
    if (total !== null && total > 0 && Array.isArray(item.taskScores) && item.taskScores.length > 0) {
      return total / item.taskScores.length;
    }
    const hours = finiteNumber(item.wallHours);
    if (hours !== null && hours > 0) return hours * 3600;
    return null;
  }

  function radarScore(item) {
    return finiteNumber(item?.score ?? item?.s);
  }

  function radarModelLabel(item) {
    return String(item?.modelLabel ?? item?.n ?? item?.label ?? '');
  }

  function radarEffort(item) {
    return String(item?.reasoningEffort ?? item?.e ?? '');
  }

  function radarIsLatest(item) {
    return Boolean(item?.isLatest ?? item?.isCurrentGeneration ?? item?.l);
  }

  function radarKey(item) {
    return `${radarModelLabel(item)}|${radarEffort(item)}`;
  }

  function sameRadarItem(a, b) {
    if (!a || !b) return false;
    return radarModelLabel(a) === radarModelLabel(b) && radarEffort(a) === radarEffort(b);
  }

  function shortRadarName(name) {
    return String(name || '').replace(/^GPT-/, '');
  }

  function compareNullable(left, right, ascending = false) {
    const lv = finiteNumber(left);
    const rv = finiteNumber(right);
    if (lv === null && rv === null) return 0;
    if (lv === null) return 1;
    if (rv === null) return -1;
    return ascending ? lv - rv : rv - lv;
  }

  // 规划第 7.4 节推荐规则：
  // - smart / iq：分数最高，同分取每题费用最低的
  // - value：先过 125 分，再取每题费用最低的（无 125 分以上档位时退回分数最高）
  // - fast / speed：先过 125 分，再取每题耗时最短的（无 125 分以上档位时退回分数最高）
  // - 非 150 分制（规划 7.3）：退回旧规则（value 按 分数/费用，fast 按耗时，不设 125 分门槛）
  function sortRadarItems(items, goal = 'smart', options = {}) {
    const list = Array.isArray(items) ? [...items] : [];
    if (!list.length) return [];
    const normalizedGoal = goal === 'iq' ? 'smart' : goal === 'speed' ? 'fast' : goal;
    const standard150 = isStandard150ScoreMode(options.scoreMode);
    const floor = finiteNumber(options.floor) ?? RADAR_SCORE_FLOOR;

    const bySmart = (a, b) => (
      compareNullable(radarScore(a), radarScore(b), false)
      || compareNullable(radarAverageCost(a), radarAverageCost(b), true)
      || compareNullable(radarAverageSeconds(a), radarAverageSeconds(b), true)
      || radarModelLabel(a).localeCompare(radarModelLabel(b), 'en', { sensitivity: 'base' })
    );

    if (normalizedGoal === 'smart') {
      return list.sort(bySmart);
    }

    if (!standard150) {
      if (normalizedGoal === 'value') {
        return list.sort((a, b) => {
          const sa = radarScore(a);
          const ca = radarAverageCost(a);
          const sb = radarScore(b);
          const cb = radarAverageCost(b);
          const va = sa !== null && ca !== null ? sa / ca : null;
          const vb = sb !== null && cb !== null ? sb / cb : null;
          return compareNullable(va, vb, false) || bySmart(a, b);
        });
      }
      if (normalizedGoal === 'fast') {
        return list.sort((a, b) => compareNullable(radarAverageSeconds(a), radarAverageSeconds(b), true) || bySmart(a, b));
      }
      return list.sort(bySmart);
    }

    const qualified = list.filter((item) => {
      const s = radarScore(item);
      if (s === null || s < floor) return false;
      if (normalizedGoal === 'value') return radarAverageCost(item) !== null;
      if (normalizedGoal === 'fast') return radarAverageSeconds(item) !== null;
      return true;
    });

    if (!qualified.length) {
      return list.sort(bySmart);
    }

    const rest = list.filter((item) => !qualified.includes(item)).sort(bySmart);
    if (normalizedGoal === 'value') {
      qualified.sort((a, b) => compareNullable(radarAverageCost(a), radarAverageCost(b), true) || bySmart(a, b));
    } else if (normalizedGoal === 'fast') {
      qualified.sort((a, b) => compareNullable(radarAverageSeconds(a), radarAverageSeconds(b), true) || bySmart(a, b));
    }
    return [...qualified, ...rest];
  }

  function recommendRadarItem(items, goal = 'smart', options = {}) {
    return sortRadarItems(items, goal, options)[0] || null;
  }

  function radarFamilies(items, selected, options = {}) {
    const list = Array.isArray(items) ? items : [];
    const names = [...new Set(list.map(radarModelLabel).filter(Boolean))];
    const families = names.map((name) => {
      const it = list
        .filter((i) => radarModelLabel(i) === name)
        .sort((a, b) => {
          const ia = RADAR_EFFORTS.indexOf(radarEffort(a));
          const ib = RADAR_EFFORTS.indexOf(radarEffort(b));
          return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
        });
      const best = [...it].sort((a, b) => compareNullable(radarScore(a), radarScore(b), false))[0] || it[0];
      return {
        n: name,
        it,
        latest: it.some(radarIsLatest),
        top: radarScore(best) ?? -Infinity,
        best
      };
    }).sort((a, b) => b.top - a.top);

    if (options.all) return families;
    const picks = ['smart', 'value', 'fast']
      .map((g) => recommendRadarItem(list, g, options))
      .filter(Boolean)
      .map(radarModelLabel);
    const selName = selected ? radarModelLabel(selected) : '';
    return families.filter((f) => f.latest || picks.includes(f.n) || f.n === selName);
  }

  function radarSavingsTip(familyItems, selected, options = {}) {
    const list = Array.isArray(familyItems) ? familyItems : [];
    if (!selected) return null;
    const selScore = radarScore(selected);
    const selCost = radarAverageCost(selected);
    if (selScore === null || selCost === null || selCost <= 0) return null;
    const near = list
      .filter((i) => {
        const s = radarScore(i);
        const c = radarAverageCost(i);
        return s !== null && c !== null && s >= selScore - 8 && c < selCost * 0.6;
      })
      .sort((a, b) => radarAverageCost(a) - radarAverageCost(b))[0];
    if (!near) return null;
    const scoreDiff = Math.max(0, selScore - radarScore(near));
    const savePct = Math.round((1 - radarAverageCost(near) / selCost) * 100);
    return { item: near, effort: radarEffort(near), scoreDiff, savePct };
  }

  function extractKiteScores(item) {
    if (!item || typeof item !== 'object') return null;
    if (Array.isArray(item.k) && item.k.length >= 4) {
      return RADAR_TASKS.map((task, idx) => ({
        points: Math.max(0, Number(item.k[idx]) || 0),
        max: task.max
      }));
    }
    if (Array.isArray(item.taskScores) && item.taskScores.length >= 4) {
      const byKey = new Map(item.taskScores.map((t) => [String(t?.key || '').toLowerCase(), t]));
      return RADAR_TASKS.map((task, idx) => {
        const found = byKey.get(task.key) || item.taskScores[idx];
        const max = finiteNumber(found?.max) || task.max;
        const points = Math.max(0, finiteNumber(found?.points) ?? 0);
        return { points, max };
      });
    }
    return null;
  }

  // 四道题风筝图：上秦始皇、右庞贝、下鹈鹕、左糖果。
  function kiteChart(item, options = {}) {
    const scores = extractKiteScores(item);
    if (!scores) return '';
    const lang = normalizeLang(options.lang);
    const phone = Boolean(options.phone);
    const defaults = lang === 'zh'
      ? (phone ? { w: 184, h: 178, r: 50 } : { w: 164, h: 128, r: 42 })
      : (phone ? { w: 188, h: 178, r: lang === 'ja' ? 31 : 42 } : { w: 188, h: 128, r: 42 });

    const w = Number(options.width) || defaults.w;
    const h = Number(options.height) || defaults.h;
    const R = Number(options.radius) || defaults.r;
    const compactKite = h <= 136 || R <= 36;
    const cx = w / 2;
    const cy = h / 2 + 1;
    const names = Array.isArray(options.taskNames) && options.taskNames.length >= 4
      ? options.taskNames
      : TASK_NAMES[lang];

    const ratios = scores.map((s) => Math.max(0.04, clamp(s.points / (s.max || 1), 0, 1)));
    const pcts = scores.map((s) => Math.round(clamp(s.points / (s.max || 1), 0, 1) * 100));
    const four = (k) => [
      [cx, cy - R * k[0]],
      [cx + R * k[1], cy],
      [cx, cy + R * k[2]],
      [cx - R * k[3], cy]
    ];
    const poly = (k) => `M${four(k).map((q) => q.map((z) => z.toFixed(1)).join(' ')).join('L')}Z`;
    const topBot = (i) => `${escapeHtml(names[i])} ${pcts[i]}%`;
    const sideDy = compactKite ? 11 : 13;
    const sidePad = compactKite ? 5 : 6;
    const side = (i, x, anchor) => `<text x="${x.toFixed(1)}" y="${(cy - 3).toFixed(1)}" text-anchor="${anchor}">${escapeHtml(names[i])}<tspan x="${x.toFixed(1)}" dy="${sideDy}">${pcts[i]}%</tspan></text>`;

    const ariaLabel = lang === 'en'
      ? `Four tasks ${names.map((n, i) => `${n} ${pcts[i]}%`).join(', ')}`
      : lang === 'ja'
        ? `4問の得点 ${names.map((n, i) => `${n} ${pcts[i]}%`).join('、')}`
        : `四道题得分 ${names.map((n, i) => `${n}${pcts[i]}%`).join('，')}`;

    const rings = [1, 0.66, 0.33].map((k) => `<path d="${poly([k, k, k, k])}" class="rg"/>`).join('');
    const axes = `<path d="M${cx} ${cy - R}V${cy + R}M${cx - R} ${cy}H${cx + R}" class="rg"/>`;
    const area = `<path d="${poly(ratios)}" class="ar"/>`;
    const dots = four(ratios).map((q) => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="2.5"/>`).join('');

    return `<svg class="kt" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(ariaLabel)}">`
      + `${rings}${axes}${area}${dots}`
      + `<text x="${cx}" y="${(cy - R - (compactKite ? 5 : 6)).toFixed(1)}" text-anchor="middle">${topBot(0)}</text>`
      + `<text x="${cx}" y="${(cy + R + (compactKite ? 13 : 15)).toFixed(1)}" text-anchor="middle">${topBot(2)}</text>`
      + `${side(1, cx + R + sidePad, 'start')}${side(3, cx - R - sidePad, 'end')}</svg>`;
  }

  // 雷达选型图：横轴费用（对数）、纵轴分数。
  function radarMapChart(data, options = {}) {
    const lang = normalizeLang(options.lang);
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const W = Math.max(180, Number(options.width) || 370);
    const H = Math.max(82, Number(options.height) || 178);
    const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    const scoreMode = options.scoreMode ?? data?.scoreMode ?? null;
    const standard150 = isStandard150ScoreMode(scoreMode);
    const floor = finiteNumber(options.floor) ?? RADAR_SCORE_FLOOR;

    // 过滤出有合法分数和正费用的项
    const validItems = items.filter((i) => radarScore(i) !== null && radarAverageCost(i) !== null);
    if (!validItems.length) {
      const emptyLabel = isEn ? 'No radar data' : isJa ? 'データがありません' : '没有雷达数据';
      return `<div class="ch" style="height:${H}px"><div class="em"><span>${emptyLabel}</span></div></div>`;
    }

    const goal = options.goal || 'smart';
    const sel = (options.selected && validItems.find((i) => sameRadarItem(i, options.selected)))
      || recommendRadarItem(validItems, goal, { scoreMode, floor })
      || validItems[0];

    const families = radarFamilies(validItems, sel, { scoreMode, floor, all: Boolean(options.all) });
    const me = families.find((f) => f.n === radarModelLabel(sel)) || families[0];
    if (!me || !me.it.length) {
      return `<div class="ch" style="height:${H}px"><div class="em"><span>—</span></div></div>`;
    }

    const B = H - 20;
    const T = 12;
    const allScores = validItems.map(radarScore);
    const maxScore = standard150 ? 152 : Math.max(...allScores) * 1.05 + 1;
    const minMeScore = Math.min(...me.it.map(radarScore));
    const S0 = standard150 ? Math.min(85, minMeScore - 8) : Math.max(0, Math.min(...allScores) - (maxScore - Math.min(...allScores)) * 0.12 - 2);
    const scoreSpan = Math.max(1, maxScore - S0);

    const minMeCost = Math.min(...me.it.map(radarAverageCost));
    const maxItemCost = Math.max(...validItems.map(radarAverageCost));
    const x0 = Math.log10(Math.min(0.0045, minMeCost * 0.7));
    const x1 = Math.log10(maxItemCost > 3 ? maxItemCost * 1.1 : 3);
    const xSpan = Math.max(0.1, x1 - x0);

    const x = (cost) => Math.max(6, ((Math.log10(cost) - x0) / xSpan) * W);
    const y = (score) => B - Math.max(2, ((score - S0) / scoreSpan) * (B - T));

    const line = [...me.it]
      .sort((a, b) => radarAverageCost(a) - radarAverageCost(b))
      .map((i) => [x(radarAverageCost(i)), y(radarScore(i)), i]);
    const others = families
      .filter((f) => f !== me && f.best && radarAverageCost(f.best) !== null && radarScore(f.best) !== null)
      .map((f) => [x(radarAverageCost(f.best)), y(radarScore(f.best)), f.best]);
    const S = line.find((q) => sameRadarItem(q[2], sel)) || line[0];

    const dots = [
      ...others,
      ...line,
      ...line.slice(1).flatMap((q, i) => [0.25, 0.5, 0.75].map((k) => [
        line[i][0] + (q[0] - line[i][0]) * k,
        line[i][1] + (q[1] - line[i][1]) * k
      ]))
    ];
    const used = standard150 ? [[2, y(floor) + 14, isEn ? 120 : 96]] : [];

    const placeLabel = (q, text, cls) => {
      const w = text.length * 6.3 + 4;
      const [px, py] = q;
      const spots = [
        [px + 10, py + 4], [px - w - 8, py + 4], [px - w / 2, py + 19], [px - w / 2, py - 10],
        [px + 8, py + 17], [px - w - 4, py + 17], [px - w - 6, py - 9], [px - w / 2, py + 28],
        [px + 8, py - 9], [px - w / 2, py - 20], [px + 8, py + 28], [px - w, py + 28],
        [px - w, py + 40], [px, py + 40]
      ];
      const costOf = (z) => (
        (z[0] < 0 || z[0] + w > W || z[1] < 10 || z[1] > B - 2 ? 2000 : 0)
        + used.filter((u) => z[0] < u[0] + u[2] && z[0] + w > u[0] && Math.abs(z[1] - u[1]) < 15).length * 500
        + dots.filter((d) => d !== q && d[0] > z[0] - 7 && d[0] < z[0] + w + 7 && d[1] > z[1] - 17 && d[1] < z[1] + 8).length * 8
      );
      const bestSpot = [...spots].sort((a, b) => costOf(a) - costOf(b))[0];
      if (cls === 'ot' && costOf(bestSpot) >= 500) return '';
      used.push([bestSpot[0], bestSpot[1], w]);
      return `<text x="${bestSpot[0].toFixed(1)}" y="${bestSpot[1].toFixed(1)}" class="${cls}" data-it="${escapeHtml(radarKey(q[2]))}">${escapeHtml(text)}</text>`;
    };

    const names = placeLabel(S, `${shortRadarName(radarModelLabel(sel))} ${radarEffort(sel)}`.trim(), 'me')
      + others.map((q) => placeLabel(q, shortRadarName(radarModelLabel(q[2])), 'ot')).join('');

    const path = line.map((p, i) => {
      if (!i) return `M${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
      const a = line[i - 1];
      const m = (a[0] + p[0]) / 2;
      return `C${m.toFixed(1)} ${a[1].toFixed(1)} ${m.toFixed(1)} ${p[1].toFixed(1)} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    }).join('');

    const dot = (q, r, cls) => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${r}" class="${cls}" data-it="${escapeHtml(radarKey(q[2]))}"/>`;
    const tickLabels = isEn || isJa
      ? [[0.01, '1¢'], [0.1, '10¢'], [1, '$1']]
      : [[0.01, '1 美分'], [0.1, '10 美分'], [1, '1 美元']];
    const ticks = tickLabels.map(([c, label]) => svgText(x(c), H - 4, escapeHtml(label), { a: 'middle' })).join('');

    const zoneText = isEn
      ? `Recommended: ${floor}+`
      : isJa
        ? `${floor}点以上を推薦`
        : `${floor} 分以上才推荐`;
    const zoneSvg = standard150
      ? `<rect x="0" y="0" width="${W}" height="${Math.max(0, y(floor)).toFixed(1)}" rx="8" class="zn"/>`
        + `${svgText(2, +(y(floor) + 14).toFixed(1), escapeHtml(zoneText))}`
      : '';

    const ariaLabel = isEn ? 'Score vs. cost' : isJa ? '費用と点数' : '分数对费用';
    const inner = `${zoneSvg}<line x1="0" x2="${W}" y1="${B}" y2="${B}" class="ax"/>${ticks}`
      + `<path d="${path}" class="ln"/>`
      + `${line.map((q) => dot(q, 4, 'd1')).join('')}`
      + `${others.map((q) => dot(q, 5.5, 'd0')).join('')}`
      + `${dot(S, 8, 'dh')}${dot(S, 4.5, 'ds')}${names}`;

    return `<div class="ch" style="height:${H}px">${svgWrap(W, H, inner, ariaLabel, 'mp')}</div>`;
  }

  return {
    LEGEND_WIDTH,
    LEGEND_GAP,
    RESTART_DROP_POINTS,
    RADAR_SCORE_FLOOR,
    RADAR_EFFORTS,
    RADAR_TASKS,
    formatAmountParts,
    formatAmount,
    monotoneCurvePath,
    topRoundedRectPath,
    detectRestartIndexes,
    isStandard150ScoreMode,
    radarAverageCost,
    radarAverageSeconds,
    sortRadarItems,
    recommendRadarItem,
    radarFamilies,
    radarSavingsTip,
    weekChart,
    monthChart,
    yearChart,
    quotaChart,
    whatIfLabel,
    recapChart,
    hoursChart,
    kiteChart,
    radarMapChart
  };
});
