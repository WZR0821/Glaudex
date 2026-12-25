// Token 活动「近 7 天」直方图的纯计算（1.1.0）：每个模型配什么色、每天每段多高、型号怎么写；3.0.0 起 30 天格子的深浅分档也在这里，3.0.1 起家族色系的颜色换算也在这里。
// 桌面面板（src/renderer.js）和手机页（src/mobile/mobile.js）共用这一份，测试在 test/token-week.test.js。
(function (global, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (global) global.CMM_TOKEN_WEEK = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const WEEK_DAYS = 7;
  // 3.0.0 起每个型号单独一色，不再把用量少的并成「其他」。
  // 3.0.1 起按「家族色系」配色（用户从三个方案里选的方案 C）：
  //   - 各家当前最强的型号用这一家的代表色（GPT 蓝、Claude 橙、Google 绿，和平台切换的主题色一致），slot 是 'gpt' / 'claude' / 'google'；
  //   - 同一家的其他型号用这一家色相的深浅变化（shadeColor），slot 写成 '<家族>-<号>'，例如 'claude-0'；
  //     认不出是哪家的型号（Kimi 等）用紫色系，家族记作 'misc'，没有代表色。
  //   - 号由主进程的登记表（src/model-colors.js，存在 model-colors.json）发，一个型号一个号、发了不改，
  //     所以同一型号在三家面板、每次刷新、过了几个月都是同一个颜色，所有型号之间也不重复。
  //     登记表随活动数据下发（activity.modelColors），这里只按它查；登记表里没有的型号临时挑一个没人用的号。
  // 颜色在这里算（OKLCH 换成 sRGB），cards.js 把用到的号写成样式规则插进页面，两端共用。
  const FAMILY_HUES = { gpt: 257, claude: 39, google: 147, kimi: 286, deepseek: 205, glm: 175, qwen: 240, minimax: 342, misc: 315 };
  // 每个号的 [明度, 彩度]。浅色这一组就是给用户看过的方案 C 预览；深色另配一组（深底上明度要高，
  // 照浅色平移会让 Claude 的第 2 个号和代表色撞成一样），两组同一家里两两 CIEDE2000 都在 7.8 / 9.2 以上，
  // 和代表色、未知型号的灰色也拉开。第 7 个号起色相依次偏 +10、−10、+20、−20 度再循环这 6 档。
  const LIGHT_STEPS = [[0.80, 0.08], [0.52, 0.13], [0.88, 0.05], [0.44, 0.10], [0.72, 0.06], [0.60, 0.05]];
  const DARK_STEPS = [[0.78, 0.12], [0.56, 0.10], [0.92, 0.06], [0.68, 0.06], [0.78, 0.04], [0.60, 0.04]];
  const HUE_SHIFTS = [0, 10, -10, 20, -20];
  const SHADE_FAMILIES = Object.keys(FAMILY_HUES);
  // 兼容旧调用：以前只给前三个型号单独配色。现在不再截断，这个常数只留作导出。
  const SERIES_LIMIT = Infinity;

  function modelTokens(model) {
    return Math.max(0, Number(model?.value ?? model?.tokens ?? model?.weighted ?? 0) || 0);
  }

  // 型号属于哪一家：决定能不能用这一家的代表色。gpt-oss 也算 OpenAI（在 Antigravity 里会用到）。
  function modelFamily(value) {
    const raw = String(value || '').toLowerCase().split(/[/:]/).pop().replaceAll('_', '-');
    if (/^claude-/.test(raw)) return 'claude';
    if (/^(gpt-|o\d|codex-)/.test(raw)) return 'gpt';
    if (/^gemini-/.test(raw)) return 'google';
    if (/^(?:(?:kimi|moonshot)(?:-|$)|k[23](?:[.p-]|$))/.test(raw)) return 'kimi';
    if (/^deepseek(-|$)/.test(raw)) return 'deepseek';
    if (/^(?:chatglm|glm|codegeex)(?:\d|-|$)/.test(raw)) return 'glm';
    if (/^(qwen|qwq|qvq)/.test(raw)) return 'qwen';
    if (/^(minimax|abab)/.test(raw)) return 'minimax';
    return null;
  }

  // 同一家里谁更强：先比档位，再比版本号。档位按各家官方的定位排：
  //   Claude：Fable/Mythos > Opus > Sonnet > Haiku；
  //   GPT：Astra > Sol > Terra > Luna，没写档位的（gpt-6.2、-codex 等）放在 Sol 和 Terra 之间，gpt-oss 最低；
  //   Gemini：按 Antigravity 型号列表的顺序 Neon > Carbon > Argon > Hydrogen > Flash。
  const CLAUDE_TIERS = { fable: 6, mythos: 6, opus: 5, sonnet: 4, haiku: 3 };
  const GPT_TIERS = { astra: 6, sol: 5, terra: 3, luna: 2 };
  const GEMINI_TIERS = { neon: 6, carbon: 5, argon: 4, pro: 4, hydrogen: 3, flash: 2, lite: 1 };

  function versionScore(text) {
    const parts = String(text || '').split(/[.-]/).map((part) => Number(part)).filter((part) => Number.isFinite(part));
    return (parts[0] || 0) * 100 + Math.min(99, parts[1] || 0);
  }

  function modelStrength(value) {
    const raw = String(value || '').toLowerCase().replace(/-(\d{8})$/, '');
    if (modelFamily(raw) === 'deepseek') {
      const hierarchy = [/-chat/, /flash/, /-v3/, /-reasoner/, /-r1/, /-r2/, /-v4/, /-v4-pro/];
      if (raw.includes('flash')) return 3;
      return 2 + hierarchy.findLastIndex(pattern => pattern.test(raw));
    }
    if (['kimi', 'glm', 'qwen', 'minimax'].includes(modelFamily(raw))) {
      const tier = /coder-plus/.test(raw) ? 9 : /pro|max$/.test(raw) ? 8 : /thinking|plus/.test(raw) ? 6
        : /flash|turbo/.test(raw) ? 1 : /air/.test(raw) ? 2 : 4;
      return versionScore(raw.replace(/\d+(?:\.\d+)?b\b/gi, '').match(/\d+(?:\.\d+)?/)?.[0]) * 10 + tier;
    }
    let match = raw.match(/^claude-([a-z]+)-(\d+(?:-\d+)*)/);
    if (match) return (CLAUDE_TIERS[match[1]] || 2) * 10_000 + versionScore(match[2]);
    if (/^gpt-oss/.test(raw)) return 10_000;
    match = raw.match(/^gpt-(\d+(?:\.\d+)*)(?:-([a-z]+))?/);
    if (match) return (GPT_TIERS[match[2]] || 4) * 10_000 + versionScore(match[1]);
    match = raw.match(/^gemini-(\d+(?:\.\d+)*)(?:-([a-z]+))?/);
    if (match) return (GEMINI_TIERS[match[2]] || 2) * 10_000 + versionScore(match[1]);
    return 0;
  }

  // 登记表和配色用的型号名：去掉日期和思考档后缀，Claude 面板里的 claude-opus-5-5 和 Antigravity 里的
  // claude-opus-5-5-high 算同一个型号、同一个颜色。
  // 云端估算（对话 · Cowork）以前分 Fable / Opus 两个名字（glaudex:cowork-estimate:fable / :opus），3.0.8 起合成一项、一个颜色。
  function colorKey(name) {
    const key = String(name || '').toLowerCase();
    if (['kimi', 'deepseek', 'glm', 'qwen', 'minimax'].includes(modelFamily(key))) return key.replace(/-\d{8}$/, '');
    if (key.startsWith('glaudex:cowork-estimate')) return 'glaudex:cowork-estimate';
    return key
      .replace(/-(\d{8})$/, '')
      .replace(/-(?:high|medium|low|max|xhigh|thinking)$/, '');
  }

  // 配色按哪一家的色系：认不出的归 'misc'（紫色系）。
  function shadeFamily(name) {
    return modelFamily(name) || 'misc';
  }

  function isShadeFamily(value) {
    return SHADE_FAMILIES.includes(value);
  }

  // OKLCH → sRGB 十六进制；超出 sRGB 时逐步降彩度，色相和明度不变。
  function oklchHex(lightness, chroma, hue) {
    const angle = (hue * Math.PI) / 180;
    for (let c = chroma; c >= 0; c -= 0.005) {
      const a = c * Math.cos(angle);
      const b = c * Math.sin(angle);
      const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
      const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
      const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3;
      const rgb = [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
      ];
      if (rgb.every((value) => value >= -0.0005 && value <= 1.0005)) {
        return `#${rgb.map((value) => {
          const linear = Math.min(1, Math.max(0, value));
          const encoded = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
          return Math.round(encoded * 255).toString(16).padStart(2, '0');
        }).join('')}`;
      }
    }
    return '#8e8e93';
  }

  // 某一家第 shade 号的颜色（shade 从 0 起），dark 为真给深色模式用的那一组。
  function shadeColor(family, shade, dark = false) {
    const index = Math.max(0, Math.floor(Number(shade) || 0));
    const steps = dark ? DARK_STEPS : LIGHT_STEPS;
    const [lightness, chroma] = steps[index % steps.length];
    const hue = (FAMILY_HUES[family] ?? FAMILY_HUES.misc) + HUE_SHIFTS[Math.floor(index / steps.length) % HUE_SHIFTS.length];
    return oklchHex(lightness, chroma, hue);
  }

  // 'claude-3' → { family: 'claude', shade: 3 }；代表色、灰色等其他 slot 返回 null。
  function parseShadeSlot(slot) {
    const match = String(slot || '').match(/^([a-z]+)-(\d{1,3})$/);
    if (!match || !isShadeFamily(match[1])) return null;
    return { family: match[1], shade: Number(match[2]) };
  }

  // 登记表里一条记录对应的 slot；记录不完整返回 null。
  function bookSlot(entry) {
    if (!entry || typeof entry !== 'object' || !isShadeFamily(entry.family)) return null;
    if (entry.main === true && entry.family !== 'misc') return entry.family;
    const shade = Number(entry.shade);
    return Number.isInteger(shade) && shade >= 0 ? `${entry.family}-${shade}` : null;
  }

  // 配色跟着模型走：按整个范围的合计排名排图例，同一张图、图例和提示用同一套 slot。
  // book 是登记表（activity.modelColors：colorKey → { family, shade, main }）。同一个 colorKey 的几个原始型号名
  // （带不带 -high）并成图例里的一项，用量最多的那个名字当代表，slots 里每个原始名字都能查到。
  // 登记表里没有的型号（或没传登记表时）临时配色：这一家在登记表里还没有代表色型号的话，图里最强的那个用代表色；
  // 其余从这一家没被登记表、也没被这张图占用的号里挑最小的。
  // 没记型号的用量（day.tokens 比各模型之和多出的部分，以及型号写成 '?' 的）单独一个灰色 'other'，图例写「未知型号」。
  function weekSeries(days, book = null) {
    const totals = new Map();
    let unattributed = 0;
    for (const day of days || []) {
      let attributed = 0;
      for (const model of day?.models || []) {
        const name = String(model?.model || '');
        const value = modelTokens(model);
        attributed += value;
        if (name && name !== '?' && value > 0) totals.set(name, (totals.get(name) || 0) + value);
        else if (value > 0) unattributed += value;
      }
      unattributed += Math.max(0, Number(day?.tokens || 0) - attributed);
    }
    const groups = new Map();
    for (const [name, value] of [...totals.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))) {
      const key = colorKey(name);
      const group = groups.get(key) || { key, names: [], total: 0 };
      group.names.push(name);
      group.total += value;
      groups.set(key, group);
    }
    const ranked = [...groups.values()].sort((left, right) => right.total - left.total || left.key.localeCompare(right.key));
    const entries = book && typeof book === 'object' ? book : {};
    const reserved = new Set();
    const bookMains = new Set();
    for (const entry of Object.values(entries)) {
      const slot = bookSlot(entry);
      if (!slot) continue;
      reserved.add(slot);
      if (slot === entry.family) bookMains.add(slot);
    }
    const used = new Set();
    const slotOf = new Map();
    const loose = [];
    for (const group of ranked) {
      const slot = bookSlot(entries[group.key]);
      if (slot && !used.has(slot)) {
        used.add(slot);
        slotOf.set(group.key, slot);
      } else {
        loose.push(group);
      }
    }
    // 临时配色：先定各家代表色（一样强时用量多的优先），再按用量依次发号。
    const looseMains = new Map();
    for (const group of loose) {
      const family = modelFamily(group.key);
      if (!family || bookMains.has(family) || used.has(family)) continue;
      const current = looseMains.get(family);
      if (!current || modelStrength(group.key) > modelStrength(current.key)) looseMains.set(family, group);
    }
    for (const group of loose) {
      const family = shadeFamily(group.key);
      let slot;
      if (looseMains.get(family) === group) {
        slot = family;
      } else {
        let shade = 0;
        while (reserved.has(`${family}-${shade}`) || used.has(`${family}-${shade}`)) shade += 1;
        slot = `${family}-${shade}`;
      }
      used.add(slot);
      slotOf.set(group.key, slot);
    }
    const named = [];
    const slots = new Map();
    for (const group of ranked) {
      named.push(group.names[0]);
      for (const name of group.names) slots.set(name, slotOf.get(group.key));
    }
    return { named, slots, hasOther: unattributed > 0 };
  }

  // 一天的柱子从下往上按整个范围的用量排名叠，没记型号的灰色一段放最上面；用量为 0 的段不画。
  function weekSegments(day, series) {
    const values = new Map();
    let attributed = 0;
    for (const model of day?.models || []) {
      const value = modelTokens(model);
      attributed += value;
      const slot = series.slots.get(String(model?.model || '')) || 'other';
      values.set(slot, (values.get(slot) || 0) + value);
    }
    const rest = Math.max(0, Number(day?.tokens || 0) - attributed);
    if (rest > 0) values.set('other', (values.get('other') || 0) + rest);
    return [...series.named.map((name) => series.slots.get(name)), 'other']
      .map((slot) => ({ slot, value: values.get(slot) || 0 }))
      .filter((segment) => segment.value > 0);
  }

  // 柱高按 7 天里最高的一天折成百分比；有用量的天至少 4%，免得小数值看不见。
  function barHeights(rows) {
    const max = Math.max(1, ...rows.map((row) => row.total));
    return rows.map((row) => (row.total > 0 ? Math.max(4, (row.total / max) * 100) : 0));
  }

  // 30 天格子的深浅（3.0.0 起）：按这段时间里有用量的天排名分五档，每档大约五分之一，
  // 用量最多的那天一定是最深一档。以前按「占最高那天的比例」分档，一两天特别忙时其余大多挤在最浅一档，看不出差别。
  // 用量一样的天档位一样，取并列里排在最后的那一位（3.0.2）：最多的那天一定是第 5 档，
  // 几天并列最多时都是第 5 档，全部相等时也都是第 5 档。以前按「严格小于它的天数」排位，[10,20,20] 会得 [1,3,3]。
  // values 里 0 或无效值是没用量的天，返回 0（零用量单独一种颜色）。
  function heatLevels(values) {
    const numbers = (values || []).map((value) => Math.max(0, Number(value) || 0));
    const active = numbers.filter((value) => value > 0).sort((left, right) => left - right);
    if (!active.length) return numbers.map(() => 0);
    const top = active.at(-1);
    const span = Math.max(1, active.length - 1);
    return numbers.map((value) => {
      if (!(value > 0)) return 0;
      if (value >= top) return 5;
      let atOrBelow = 0;
      while (atOrBelow < active.length && active[atOrBelow] <= value) atOrBelow += 1;
      return 1 + Math.min(4, Math.floor(((atOrBelow - 1) / span) * 5));
    });
  }

  // 型号写法和雷达页一致：gpt-6.2-sol → GPT-6.2 Sol，claude-opus-5-5 → Opus 5.5。
  function formatModelName(value) {
    const raw = String(value || '').replace(/-(\d{8})$/, '');
    const alias = raw.match(/^(moonshot|qwq|qvq|codegeex|abab|chatglm)/i);
    if (alias) return ({ moonshot: 'Moonshot', qwq: 'QwQ', qvq: 'QVQ', codegeex: 'CodeGeeX', abab: 'ABAB', chatglm: 'ChatGLM' })[alias[1].toLowerCase()]
      + raw.slice(alias[1].length).replace(/[-_]([a-z0-9])/gi, (_, c) => ' ' + c.toUpperCase()).replace(/(\d)b\b/gi, '$1B');
    const brand = { kimi: 'Kimi', deepseek: 'DeepSeek', glm: 'GLM', qwen: 'Qwen', minimax: 'MiniMax' }[modelFamily(raw)];
    if (brand && raw.toLowerCase().startsWith(brand.toLowerCase())) {
      if (/^deepseek-reasoner$/i.test(raw)) return 'DeepSeek R1';
      if (/^kimi-for-coding$/i.test(raw)) return 'Kimi Coding';
      return brand + raw.slice(brand.length).replace(/-([a-z0-9])/gi, (_, c) => ' ' + c.toUpperCase());
    }
    if (raw === 'glaudex:chat-estimate') return 'Chat';
    if (raw === 'glaudex:chat-work') return 'Chat · Work';
    const claudeMatch = raw.match(/^claude-([a-z]+)-(\d+(?:-\d+)*)(?:-(?:high|medium|low|max|xhigh|thinking))?$/i);
    if (claudeMatch) {
      const family = claudeMatch[1];
      const version = claudeMatch[2].split('-').join('.');
      return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version}`;
    }
    const gptMatch = raw.match(/^gpt-(\d+(?:\.\d+)*)(?:-(.+))?$/i);
    if (gptMatch) {
      const suffix = gptMatch[2]
        ? ` ${gptMatch[2].split('-').filter(Boolean).map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join(' ')}`
        : '';
      return `GPT-${gptMatch[1]}${suffix}`;
    }
    if (/^gpt-oss(?:[-_].+)?$/i.test(raw)) {
      const rest = raw.slice(7).replace(/^[-_]+/, '').toUpperCase();
      return rest ? `GPT-OSS ${rest}` : 'GPT-OSS';
    }
    if (/^gpt-/i.test(raw)) return raw.replace(/^gpt/i, 'GPT');
    // Antigravity（2.1.0）：gemini-4-hydrogen → Gemini 4 Hydrogen，gemini-3.8-flash → Gemini 3.8 Flash。
    const geminiMatch = raw.match(/^gemini-(\d+(?:\.\d+)*)(?:-(.+))?$/i);
    if (geminiMatch) {
      const suffix = geminiMatch[2]
        ? ` ${geminiMatch[2].split('-').filter(Boolean).map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join(' ')}`
        : '';
      return `Gemini ${geminiMatch[1]}${suffix}`;
    }
    return raw.replace(/^claude-/i, '');
  }

  return {
    WEEK_DAYS,
    SERIES_LIMIT,
    FAMILY_HUES,
    LIGHT_STEPS,
    DARK_STEPS,
    colorKey,
    shadeFamily,
    shadeColor,
    parseShadeSlot,
    bookSlot,
    modelTokens,
    modelFamily,
    modelStrength,
    weekSeries,
    heatLevels,
    weekSegments,
    barHeights,
    formatModelName
  };
});
