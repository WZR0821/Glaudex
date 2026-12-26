const I18N = window.CMM_I18N;
const PROVIDERS = window.CMM_PROVIDERS;
const CARDS = window.CMM_CARDS;
const CHARTS = window.CMM_CHARTS;
const PACE = window.CMM_PACE;
const TOKEN_WEEK = window.CMM_TOKEN_WEEK;

const EXTRA_PROVIDER_IDS = PROVIDERS.HARNESS_IDS;
const PROVIDER_LABELS = Object.fromEntries(PROVIDERS.PROVIDERS.map((provider) => [provider.id, provider.switchLabel]));
const EXTRA_PROVIDER_NAMES = Object.fromEntries(EXTRA_PROVIDER_IDS.map((id) => [id, PROVIDERS.PROVIDER_BY_ID[id].label]));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const FIXED_PANEL_HEIGHT = 584;
const DESK_CHART_W = 370;
const DESK_CHART_H = 174;
const DESK_RADAR_H = 178;
const NOTICE_HEIGHT = 34;
const FIVE_HOUR_MS = 5 * 3_600_000;
const WEEK_MS = 7 * 24 * 3_600_000;
// 主进程给「雷达数据源已下线」标的错误码：界面按中性提示处理，不当成读取失败。
const RADAR_PAUSED_CODE = 'radar-source-unavailable';
const CLAUDE_RECONNECT_CODES = ['claude-auth-expired', 'claude-no-creds'];
const SERVICE_LEVEL_TONE = { none: 'good', maintenance: 'info', minor: 'warning', major: 'danger', critical: 'danger' };
const DAY_NAMES_ZH = '日一二三四五六';
const MONTH_NAMES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ICONS = Object.freeze({
  go: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4"/></svg>',
  x: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  bk: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg>',
  fw: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>'
});

const els = {
  panel: document.querySelector('.panel'),
  hero: document.getElementById('hero'),
  sheet: document.getElementById('sheet'),
  providerSwitch: document.getElementById('providerSwitch'),
  settingsShortcut: document.getElementById('settingsShortcut'),
  refresh: document.getElementById('refresh'),
  meters: document.getElementById('meters'),
  resetHero: document.getElementById('resetHero'),
  radarHero: document.getElementById('radarHero'),
  usagePanel: document.getElementById('usagePanel'),
  resetPanel: document.getElementById('resetPanel'),
  radarPanel: document.getElementById('radarPanel'),
  usageNotice: document.getElementById('usageNotice'),
  tokenRange: document.getElementById('tokenRange'),
  tokenActivity: document.getElementById('tokenActivity'),
  resetCards: document.getElementById('resetCards'),
  manualCredits: document.getElementById('manualCredits'),
  officialCredits: document.getElementById('officialCredits'),
  creditList: document.getElementById('creditList'),
  resetSchedule: document.getElementById('resetSchedule'),
  openRadar: document.getElementById('openRadar'),
  radarNotice: document.getElementById('radarNotice'),
  radarContent: document.getElementById('radarContent'),
  usageTab: document.getElementById('usageTab'),
  resetTab: document.getElementById('resetTab'),
  radarTab: document.getElementById('radarTab'),
  tabUsageLabel: document.getElementById('tabUsageLabel'),
  tabResetLabel: document.getElementById('tabResetLabel'),
  tabRadarLabel: document.getElementById('tabRadarLabel'),
  statusLine: document.getElementById('statusLine'),
  sheetOverlay: document.getElementById('sheetOverlay'),
  creditOverlay: document.getElementById('creditOverlay'),
  creditFormTitle: document.getElementById('creditFormTitle'),
  creditForm: document.getElementById('creditForm'),
  creditError: document.getElementById('creditError'),
  chartTooltip: document.getElementById('chartTooltip'),
  tabs: [...document.querySelectorAll('.tab-button')],
  panels: [...document.querySelectorAll('.tab-panel')]
};

let currentState = null;
let lang = I18N.FALLBACK;
let providerSwitching = false;
let activeTokenDay = null;
let hoverTokenDay = null;
let activeTokenMonth = null;
let hoverTokenMonth = null;
const chartInteractions = window.CMM_CHART_INTERACTIONS.bind({
  root: els.tokenActivity, meters: els.meters, hideTip: hideChartTooltip
});
// 在同一份快照内最多复用三张静态图。悬停、选日和键盘移焦会改写图元，立即失效。
const rangeMarkup = new Map();
let activeSheet = null; // { type: 'day'|'month'|'quota'|'report'|'status'|'model'|'models'|'worth' }
let claudeReconnect = { pending: false, failed: '' };
let creditEditor = null;

// 雷达交互状态（第 4 期）
const radarGoalByProvider = {};
const radarSelectedByProvider = {};
const radarAxisByProvider = {};
const radarShowAllByProvider = {};

const renderedMarkup = new WeakMap();
const sectionSignatures = new Map();

const TOKEN_RANGE_STORAGE_KEY = 'cmm.tokenRange';
let tokenRange = readTokenRange();

const QUOTA_CARD_MODE_STORAGE_KEY = 'cmm.quotaCardMode';
const quotaCardMode = readQuotaCardMode();
let quotaCardModeVersion = 0;

function shortLang() {
  if (lang === 'en-US') return 'en';
  if (lang === 'ja-JP') return 'ja';
  return 'zh';
}

function isDarkMode() {
  return document.documentElement.classList.contains('dark')
    || document.documentElement.dataset.appearance === 'dark';
}

function T(key, params) {
  return I18N.t(lang, key, params);
}

function currentProviderKey() {
  return currentState?.provider || els.panel.dataset.provider || 'codex';
}

function providerList(state) {
  const enabled = Array.isArray(state?.enabledProviders) ? state.enabledProviders : ['codex'];
  const known = enabled.filter((id) => PROVIDERS.PROVIDER_BY_ID[id]);
  return known.includes('codex') ? known : ['codex', ...known];
}

function activeSlices(state, providerId = null) {
  const id = providerId || state?.provider || 'codex';
  const get = (kind) => PROVIDERS.sliceFor(state, id, kind) || { status: 'idle' };
  return { usage: get('usage'), activity: get('activity'), radar: get('radar'), service: get('status') };
}

function hasRadar(provider) {
  return PROVIDERS.hasCapability(provider, 'radar');
}

function hasReset(provider) {
  return PROVIDERS.hasCapability(provider, 'resetTab');
}

function hasOfficialQuota(provider, usage) {
  if (provider === 'qwen') return false;
  if (provider === 'deepseek') return Boolean(usage?.secondaryWindow);
  if (PROVIDERS.HARNESS_IDS.includes(provider) && !usage) return false;
  return PROVIDERS.hasCapability(provider, 'usageHistory');
}

// IPC 每次会带来新的状态对象；按可见区块的 HTML 和依赖签名判断变化，
// 跳过未变化的 DOM 重写，保留按钮悬停、输入焦点与滚动位置。
function updateHtml(element, markup) {
  if (!element || renderedMarkup.get(element) === markup) return false;
  element.innerHTML = markup;
  renderedMarkup.set(element, markup);
  return true;
}

function renderSection(key, dependencies, renderContent) {
  const signature = JSON.stringify([currentProviderKey(), lang, isDarkMode(), ...dependencies]);
  if (sectionSignatures.get(key) === signature) return;
  renderContent();
  sectionSignatures.set(key, signature);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function clamp(value, min, max) {
  return Math.min(Math.max(min, max), Math.max(min, value));
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}

function formatMonthDay(value) {
  if (!value) return '-';
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '-' : `${d.getMonth() + 1}/${d.getDate()}`;
  }
  const s = String(value).split('T')[0];
  if (s.length >= 10 && /^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '-' : `${date.getMonth() + 1}/${date.getDate()}`;
}

function formatClock(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '--:--';
  return new Intl.DateTimeFormat(lang, {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).format(new Date(value));
}

function formatShortTime(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '--:--';
  return new Intl.DateTimeFormat(lang, {
    hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(value));
}

function formatDateTime(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '--';
  return new Intl.DateTimeFormat(lang, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(value));
}

function formatResetClock(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '--:--';
  const date = new Date(value);
  const time = formatShortTime(date);
  const today = new Date();
  if (isSameDay(date, today)) return time;
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (isSameDay(date, tomorrow)) return T('tomorrowAt', { time });
  return `${formatMonthDay(date.getTime())} ${time}`;
}

function formatReset(value, compact = false) {
  if (!value) return T('noResetFooter');
  const diffMs = Number(value) - Date.now();
  if (diffMs <= 0) return T('resetPassed');
  const totalMinutes = Math.max(0, Math.round(diffMs / 60_000));
  const d = Math.floor(totalMinutes / 1440);
  const h = Math.floor((totalMinutes % 1440) / 60);
  const m = totalMinutes % 60;
  if (compact) {
    if (d > 0) return T('uiShortDaysHours', { d, h });
    if (h > 0) return T('uiShortHoursMins', { h, m });
    return T('uiShortMins', { m: Math.max(1, m) });
  }
  if (d > 0) return T('uiResetInDaysHours', { d, h });
  if (h > 0) return T('uiResetInHoursMins', { h, m });
  if (m > 0) return T('uiResetInMins', { m });
  return T('resetSoon');
}

function formatBigAmount(value, tail = '') {
  const parts = CHARTS.formatAmountParts(value, shortLang());
  const unit = `${parts[1]}${tail}`;
  return `${escapeHtml(parts[0])}${unit ? `<span class="u">${escapeHtml(unit)}</span>` : ''}`;
}

function formatDurationShort(ms, compact = false) {
  const mins = Math.max(1, Math.round(ms / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (lang === 'en-US') {
    if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
    if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
    return compact ? `${m}m` : `${m} min`;
  }
  if (lang === 'ja-JP') {
    if (d > 0) return h > 0 ? `${d}日${h}時間` : `${d}日`;
    if (h > 0) return m > 0 ? `${h}時間${m}分` : `${h}時間`;
    return `${m}分`;
  }
  if (d > 0) return h > 0 ? `${d} 天 ${h} 小时` : `${d} 天`;
  if (h > 0) return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
  return compact ? `${m} 分` : `${m} 分钟`;
}

function formatCostUsd(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '$0';
  if (number >= 100) return `$${Math.round(number)}`;
  if (number >= 10) return `$${number.toFixed(1)}`;
  return `$${number.toFixed(2)}`;
}

function cacheHitPercent(cachedInputTokens, inputTokens) {
  const cached = Number(cachedInputTokens);
  const input = Number(inputTokens);
  if (!Number.isFinite(cached) || !Number.isFinite(input) || input <= 0) return null;
  return clamp((cached / input) * 100, 0, 100);
}

// 规划第 2 节：命中率颜色分界 97 / 93，按显示出来的那位小数判断；Google 不上色。
function hitRateHtml(cachedInputTokens, inputTokens, provider = currentProviderKey()) {
  const rate = cacheHitPercent(cachedInputTokens, inputTokens);
  if (rate === null) return '<em class="hc">--</em>';
  const shown = Math.round(rate * 10) / 10;
  const tone = provider === 'antigravity' ? '' : shown >= 97 ? 'g' : shown >= 93 ? 'w' : 'b';
  const formatted = `${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(shown)}%`;
  return `<em class="hc ${tone}">${escapeHtml(formatted)}</em>`;
}

function formatModelName(value) {
  if (value === 'glaudex:folded-models') return CARDS.text(lang, 'modelsFolded');
  if (/^glaudex:(?:cowork-estimate|chat-work)/.test(String(value || ''))) return CARDS.modelLabel(value, lang);
  return TOKEN_WEEK.formatModelName(value);
}

function formatPlanType(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function displayQuotaGroup(raw, provider = '') {
  const text = String(raw || '').trim();
  if (provider === 'antigravity') {
    if (/^gemini$/i.test(text)) return 'Antigravity';
    if (/claude/i.test(text) && /gpt/i.test(text)) return 'GPT/Claude';
  }
  return text;
}

function scopedWindowName(windowValue) {
  return String(windowValue?.shortLabel || windowValue?.label || windowValue?.name || '').trim();
}

function scopedWindowLabel(windowValue) {
  const name = scopedWindowName(windowValue);
  if (!name) return T('labelWeek');
  return T(windowValue?.fold === 'five' ? 'windowNameScopedFive' : 'windowNameScoped', { name });
}

// ---- 持久化读取 ----

function readTokenRange() {
  try {
    return CARDS.normalizeRange(window.localStorage.getItem(TOKEN_RANGE_STORAGE_KEY));
  } catch {
    return 'month';
  }
}

function effectiveTokenRange(provider, usage) {
  if (!hasOfficialQuota(provider, usage) && tokenRange === 'quota') return 'week';
  return tokenRange;
}

function setTokenRange(range) {
  const next = CARDS.normalizeRange(range);
  if (next === tokenRange) return;
  const previous = tokenRange;
  tokenRange = next;
  try {
    window.localStorage.setItem(TOKEN_RANGE_STORAGE_KEY, next);
  } catch {
    // 存储不可用时仅本次生效
  }
  hoverTokenDay = null;
  hoverTokenMonth = null;
  hideChartTooltip();
  if (currentState) chartInteractions.switchRange(previous, next, () => {
    const slices = activeSlices(currentState);
    sectionSignatures.delete('tokens');
    renderTokenActivity(currentState, slices);
    refreshChartInteractions(currentState, slices);
  });
}

function readQuotaCardMode() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(QUOTA_CARD_MODE_STORAGE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveQuotaCardMode() {
  try {
    window.localStorage.setItem(QUOTA_CARD_MODE_STORAGE_KEY, JSON.stringify(quotaCardMode));
  } catch {
    // 存储不可用时仅本次生效
  }
}

function quotaModeKey(provider, kind) {
  return provider === 'antigravity' ? 'antigravity' : `${provider}:${kind}`;
}

function buildQuotaCardOptions(usage, provider, kind, activityWindows) {
  const isFive = kind === 'fiveHour';
  const baseWindow = isFive ? usage?.primaryWindow : usage?.secondaryWindow;
  if (!baseWindow) return [];
  const basePaceKey = isFive ? 'five' : 'week';
  const baseActivity = isFive ? activityWindows?.fiveHour : activityWindows?.week;
  const scopedList = (usage?.extraWindows || []).filter((item) => item && scopedWindowName(item));
  const matchingExtras = scopedList.filter((item) => (
    isFive
      ? item.fold === 'five'
      : item.fold === 'week' || (!item.fold && !['antigravity', 'minimax'].includes(provider))
  ));

  const mainLabel = provider === 'antigravity'
    ? displayQuotaGroup(baseWindow.group, provider)
    : matchingExtras.length
      ? (provider === 'claude' ? 'Claude' : PROVIDER_LABELS[provider] || T('providerPrimary'))
      : displayQuotaGroup(baseWindow.group, provider);

  const options = [{
    id: 'main',
    group: String(baseWindow.group || '').trim() || 'main',
    label: mainLabel,
    window: baseWindow,
    paceKey: basePaceKey,
    activityWindow: baseActivity,
    seriesKey: isFive ? 'five' : 'week'
  }];

  for (const extra of matchingExtras) {
    const name = String(extra.name || '').trim();
    options.push({
      id: `extra:${name}`,
      group: String(extra.group || '').trim() || name,
      label: displayQuotaGroup(extra.group || scopedWindowName(extra), provider),
      window: extra,
      paceKey: `extra:${name}`,
      activityWindow: activityWindows?.extras?.[name] || null,
      seriesKey: `extra:${name}`,
      extraName: name
    });
  }
  return options;
}

function resolveQuotaOption(options, provider, kind) {
  if (!options.length) return { option: null, index: 0 };
  if (options.length === 1) return { option: options[0], index: 0 };
  const saved = quotaCardMode[quotaModeKey(provider, kind)];
  let found = -1;
  if (provider === 'antigravity') {
    if (saved === 'secondary') found = 1;
    else if (saved && saved !== 'primary') found = options.findIndex((item) => item.group === saved);
  } else {
    found = options.findIndex((item) => item.id === saved);
  }
  const index = found >= 0 && found < options.length ? found : 0;
  return { option: options[index], index };
}

function cycleQuotaCardOption(provider, kind) {
  if (!currentState) return;
  const slices = activeSlices(currentState);
  const usage = slices.usage?.data;
  if (!usage) return;
  const options = buildQuotaCardOptions(usage, provider, kind, slices.activity?.data?.windows || {});
  if (options.length < 2) return;
  const { index } = resolveQuotaOption(options, provider, kind);
  const next = options[(index + 1) % options.length];
  quotaCardMode[quotaModeKey(provider, kind)] = provider === 'antigravity' ? next.group : next.id;
  quotaCardModeVersion += 1;
  saveQuotaCardMode();
  renderVisibleContent(currentState, 'usage');
  if (activeSheet?.type === 'quota') renderOverlay();
  const again = els.meters.querySelector(`[data-quota-toggle][data-quota-kind="${kind}"]`);
  if (again && document.body.classList.contains('keyboard-focus')) again.focus({ preventScroll: true });
}

// ---- 键盘焦点保护（规划 10.8 节，由 test/panel-show.test.js 守卫） ----

// 面板用 showInactive() 弹出（别的应用全屏时也能排到最前），成为键盘窗口时 macOS 会按 Tab 顺序
// 把焦点放到第一个平台按钮上，使按钮无故带蓝色焦点框；且页面繁忙时焦点可能晚于 focus 事件才落下。
// 分三层防护：1) 仅真用键盘导航时给 body 加 keyboard-focus；2) 窗口拿焦点时清掉已有焦点；
// 3) 打开后 STRAY_FOCUS_GUARD_MS 内清掉非键盘触发的游离焦点，避免误按空格切平台。
const KEYBOARD_FOCUS_CLASS = 'keyboard-focus';
const STRAY_FOCUS_GUARD_MS = 1000;
const MODIFIER_KEYS = new Set(['Shift', 'Meta', 'Alt', 'Control', 'CapsLock', 'Fn']);
let strayFocusGuardUntil = 0;

function armStrayFocusGuard() {
  document.body.classList.remove(KEYBOARD_FOCUS_CLASS);
  strayFocusGuardUntil = performance.now() + STRAY_FOCUS_GUARD_MS;
}

document.addEventListener('keydown', (event) => {
  // 快捷键（含打开面板的 ⌥⌘U）和单按修饰键不算键盘导航。
  if (event.metaKey || event.ctrlKey || event.altKey || MODIFIER_KEYS.has(event.key)) return;
  strayFocusGuardUntil = 0;
  document.body.classList.add(KEYBOARD_FOCUS_CLASS);
}, true);
document.addEventListener('pointerdown', () => {
  document.body.classList.remove(KEYBOARD_FOCUS_CLASS);
}, true);
document.addEventListener('focusin', (event) => {
  if (document.body.classList.contains(KEYBOARD_FOCUS_CLASS)) return;
  if (performance.now() > strayFocusGuardUntil) return;
  const target = event.target;
  if (target instanceof HTMLInputElement) return;
  if (target instanceof HTMLElement && target.matches(':focus-visible')) target.blur();
});
window.addEventListener('focus', () => {
  armStrayFocusGuard();
  const active = document.activeElement;
  if (active instanceof HTMLInputElement) return;
  if (active && active !== document.body && typeof active.blur === 'function') active.blur();
});

// ---- 面板高度固定 584px（规划第 3 节、8.2 节）与首屏就绪握手 ----
// 主进程在收到 panel:renderer-ready（经 preload.js 的 markPanelReady）之前不会把面板 show 出来。
// 首开先等首屏切片落定（或最多 PANEL_INITIAL_READY_MAX_WAIT_MS 超时兜底），再等两帧布局稳定后通知主进程，
// 避免展示空白或半成品；若数据一直读不出来也会在超时后正常打开窗口。
const PANEL_INITIAL_READY_MIN_WAIT_MS = 220;
const PANEL_INITIAL_READY_MAX_WAIT_MS = 3200;
const PANEL_INITIAL_READY_POLL_MS = 45;

let reportedPanelHeight = 0;
let rendererReadySent = false;
let initialReadyStartedAt = 0;
let initialReadyTimer = null;

function measurePanelHeight() {
  return FIXED_PANEL_HEIGHT;
}

function hasSettledInitialContent() {
  if (!currentState) return false;
  const slices = activeSlices(currentState);
  const tab = els.panel?.dataset.activeTab || 'usage';
  const visibleSlices = tab === 'radar'
    ? [slices.radar]
    : [slices.usage, ...(PROVIDERS.hasCapability(currentState.provider, 'localActivity') ? [slices.activity] : [])];
  return visibleSlices.every((slice) => (
    slice
    && !['loading', 'refreshing', 'idle'].includes(slice.status)
    && (slice.data !== null || slice.status === 'error')
  ));
}

function scheduleRendererReady() {
  if (rendererReadySent || initialReadyTimer) return;
  if (!initialReadyStartedAt) initialReadyStartedAt = performance.now();

  const check = () => {
    initialReadyTimer = null;
    if (rendererReadySent) return;
    const elapsed = performance.now() - initialReadyStartedAt;
    if (elapsed < PANEL_INITIAL_READY_MIN_WAIT_MS
      || (!hasSettledInitialContent() && elapsed < PANEL_INITIAL_READY_MAX_WAIT_MS)) {
      initialReadyTimer = window.setTimeout(check, PANEL_INITIAL_READY_POLL_MS);
      return;
    }

    // 先让最终内容完成两次动画帧布局，再允许主进程显示窗口，避免首开闪烁；
    // 若窗口处于后台节流态导致 rAF 暂停，120ms 兜底直接发送，绝不卡死首开握手。
    const emitReady = () => {
      if (rendererReadySent) return;
      rendererReadySent = true;
      const finalHeight = measurePanelHeight();
      reportPanelHeight({ force: true });
      if (window.codexMeter?.markPanelReady) {
        window.codexMeter.markPanelReady(finalHeight);
      }
    };
    window.setTimeout(emitReady, 120);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(emitReady);
    });
  };

  initialReadyTimer = window.setTimeout(check, 0);
}

function reportPanelHeight({ force = false } = {}) {
  if (!window.codexMeter?.reportPanelHeight) return;
  const height = measurePanelHeight();
  if (!force && height === reportedPanelHeight) return;
  reportedPanelHeight = height;
  window.codexMeter.reportPanelHeight(height);
}

function queuePanelHeightReport() {
  reportPanelHeight();
  scheduleRendererReady();
}

// ---- 顶栏平台切换、页签切换、静态文案 ----

function applyStaticText() {
  if (els.settingsShortcut) {
    const label = T('settingsTitle', { name: 'Glaudex' });
    els.settingsShortcut.title = label;
    els.settingsShortcut.setAttribute('aria-label', label);
  }
  if (els.refresh) {
    const label = T('refreshButton');
    els.refresh.title = label;
    els.refresh.setAttribute('aria-label', label);
  }
  if (els.providerSwitch) els.providerSwitch.setAttribute('aria-label', T('providerNav'));
  if (els.tabUsageLabel) els.tabUsageLabel.textContent = T('tabUsage');
  if (els.tabResetLabel) els.tabResetLabel.textContent = T('tabReset');
  if (els.tabRadarLabel) els.tabRadarLabel.textContent = T('tabRadar');
}

function providerWeekLeftText(state, id) {
  const usage = PROVIDERS.sliceFor(state, id, 'usage')?.data;
  const rem = usage?.secondaryWindow?.remainingPercent;
  if (rem === null || rem === undefined || !Number.isFinite(Number(rem))) return '';
  return `${clamp(Math.round(Number(rem)), 0, 100)}%`;
}

function syncProviderUi(provider) {
  els.panel.dataset.provider = provider;
  els.panel.dataset.p = provider;
  els.panel.dataset.lang = shortLang();
  const list = providerList(currentState);
  const many = list.length >= 4;
  els.providerSwitch.classList.toggle('many', many);

  const prevScroll = els.providerSwitch.scrollLeft;
  const prevList = els.providerSwitch.dataset.list;
  const sig = list.map((id) => `${id}:${id === provider ? 'on' : (many ? '' : providerWeekLeftText(currentState, id))}`).join('|');
  if (els.providerSwitch.dataset.sig !== sig) {
    els.providerSwitch.dataset.sig = sig;
    els.providerSwitch.dataset.list = list.join(',');
    els.providerSwitch.innerHTML = list.map((id) => {
      const active = id === provider;
      const pct = !active && !many ? providerWeekLeftText(currentState, id) : '';
      const pctHtml = pct ? `<small title="${escapeHtml(T('uiWeekLeft'))}">${escapeHtml(pct)}</small>` : '';
      return `<button class="p provider-option${active ? ' on active' : ''}" type="button" data-provider="${escapeHtml(id)}" aria-pressed="${active}">${escapeHtml(PROVIDER_LABELS[id] || id)}${pctHtml}</button>`;
    }).join('');
  } else {
    els.providerSwitch.querySelectorAll('[data-provider]').forEach((btn) => {
      const active = btn.dataset.provider === provider;
      btn.classList.toggle('on', active);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  if (many) {
    if (!els.providerSwitch.dataset.wheelBound) {
      els.providerSwitch.dataset.wheelBound = '1';
      els.providerSwitch.addEventListener('wheel', (event) => {
        if (els.providerSwitch.scrollWidth <= els.providerSwitch.clientWidth) return;
        if (!event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
        event.preventDefault();
        els.providerSwitch.scrollLeft += event.deltaY;
      }, { passive: false });
    }
    const activeBtn = els.providerSwitch.querySelector('.p.on');
    if (activeBtn && (els.providerSwitch.dataset.selected !== provider || prevList !== list.join(','))) {
      els.providerSwitch.dataset.selected = provider;
      const left = activeBtn.offsetLeft - (els.providerSwitch.clientWidth - activeBtn.offsetWidth) / 2;
      els.providerSwitch.scrollTo({ left: Math.max(0, left), behavior: 'instant' });
    } else if (prevScroll > 0) {
      els.providerSwitch.scrollLeft = prevScroll;
    }
  }
}

async function handleProviderClick(provider) {
  if (providerSwitching || !provider) return;
  const current = currentProviderKey();
  if (provider === current) return;
  const previousTab = els.panel.dataset.activeTab || 'usage';
  providerSwitching = true;
  const setDisabled = (disabled) => {
    els.providerSwitch.querySelectorAll('[data-provider]').forEach((btn) => { btn.disabled = disabled; });
  };
  setDisabled(true);
  closeOverlay();
  if (creditEditor) closeCreditForm(false);
  hoverTokenDay = null;
  hoverTokenMonth = null;
  activeTokenDay = null;
  activeTokenMonth = null;
  syncProviderUi(provider);
  setActiveTab('usage', { provider, animate: false, renderContent: false });
  try {
    const state = await window.codexMeter.setProvider(provider);
    requestRender(state);
  } catch {
    if (currentState) {
      currentState = { ...currentState, provider: current };
      setActiveTab(previousTab, { provider: current, animate: false, renderContent: false });
      requestRender(currentState);
    }
  } finally {
    providerSwitching = false;
    setDisabled(false);
  }
}

function pageAttrForTab(tab) {
  if (tab === 'reset') return 'reset';
  if (tab === 'radar') return 'radar';
  return 'use';
}

function playSwapAnimation() {
  if (reduceMotion.matches || !els.sheet) return;
  els.sheet.classList.remove('swap');
  void els.sheet.offsetWidth;
  els.sheet.classList.add('swap');
}

function setActiveTab(tab, {
  provider = currentProviderKey(),
  animate = true,
  renderContent = true
} = {}) {
  const allowed = tab === 'radar' && !hasRadar(provider)
    ? 'usage'
    : tab === 'reset' && !hasReset(provider)
      ? 'usage'
      : tab;
  const previousTab = els.panel.dataset.activeTab || 'usage';
  const changed = previousTab !== allowed;
  if (changed && previousTab === 'usage') chartInteractions.leave();
  els.panel.dataset.activeTab = allowed;
  els.panel.dataset.page = pageAttrForTab(allowed);
  hideChartTooltip();
  closeOverlay();

  els.tabs.forEach((button) => {
    const active = button.dataset.tab === allowed;
    button.classList.toggle('on', active);
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  els.panels.forEach((panel) => {
    const active = panel.id === `${allowed}Panel`;
    panel.classList.toggle('active', active);
    panel.hidden = !active;
  });
  if (els.meters) els.meters.hidden = allowed !== 'usage';
  if (els.resetHero) els.resetHero.hidden = allowed !== 'reset';
  if (els.radarHero) els.radarHero.hidden = allowed !== 'radar';

  if (changed && renderContent && currentState) {
    renderVisibleContent(currentState, allowed);
    if (animate) playSwapAnimation();
  }
  queuePanelHeightReport();
}

// ---- 状态指示（底栏右侧 #statusLine）与官方服务状态 ----

function serviceStatusSummary(slice) {
  const data = slice?.data;
  if (!data || !data.level) return null;
  const level = SERVICE_LEVEL_TONE[data.level] ? data.level : 'none';
  const provider = currentProviderKey();
  const name = provider === 'codex' ? 'OpenAI' : PROVIDER_LABELS[provider];
  const affected = (data.components || []).filter((item) => item.level && item.level !== 'none').map((item) => item.name);
  const detail = data.incidents?.[0]?.name || affected.join(' / ');
  const levelText = T(`serviceLevel_${level}`);
  return {
    level,
    tone: SERVICE_LEVEL_TONE[level],
    home: typeof data.home === 'string' && data.home.startsWith('https://') ? data.home : '',
    text: detail && level !== 'none'
      ? T('serviceStatusDetail', { name, level: levelText, detail })
      : T('serviceStatusLine', { name, level: levelText }),
    brief: T('serviceStatusBrief', { name, level: levelText })
  };
}

function renderHeader(slices) {
  if (!els.statusLine) return;
  const usage = slices.usage || {};
  const radar = slices.radar || {};
  const token = slices.activity || {};
  const service = serviceStatusSummary(slices.service);
  const radarPaused = radar.status === 'error' && radar.errorCode === RADAR_PAUSED_CODE;
  const errors = [usage, radar, token].filter((s) => s.status === 'error' && !(s === radar && radarPaused)).length;
  const loading = [usage, radar, token].some((s) => ['loading', 'refreshing'].includes(s.status))
    || Boolean(token.data?.scanProgress && Number(token.data.scanProgress.total) > 0);
  const held = Boolean(usage.data?.heldAt);
  const usageStale = Boolean(usage.data) && (usage.status === 'error' || PACE?.isStale(usage.fetchedAt, usage.staleAfterMs));
  const outage = service && service.level !== 'none' && service.level !== 'maintenance';
  const fetchedAt = [usage, radar, token].map((s) => s.fetchedAt).filter(Boolean).sort((a, b) => a - b).at(-1);

  let dotClass = '';
  let label = '';
  if (usageStale && usage.fetchedAt) {
    dotClass = 'bad';
    label = T('uiDataAsOfShort', { time: formatShortTime(usage.fetchedAt) });
  } else if (held && usage.fetchedAt) {
    dotClass = 'off';
    label = T('uiDataAsOfShort', { time: formatShortTime(usage.fetchedAt) });
  } else if (errors > 0) {
    dotClass = 'bad';
    label = T('statusCompactError', { n: errors });
  } else if (outage) {
    dotClass = 'bad';
    label = service.brief;
  } else if (loading) {
    dotClass = 'off';
    label = T('statusCompactLoading');
  } else if (fetchedAt) {
    dotClass = '';
    label = T('statusCompactOk', { time: formatShortTime(fetchedAt) });
  } else {
    dotClass = 'off';
    label = T('statusWaiting');
  }

  updateHtml(els.statusLine, `<i class="dot ${dotClass}" aria-hidden="true"></i><span>${escapeHtml(label)}</span>`);
}

// ---- 提示条优先级（规划第 6 节：读取失败 > 官方故障 > Google 没开 > 首次扫描） ----

function resolveUsageNotice(slices) {
  const usage = slices.usage || {};
  const activity = slices.activity?.data;
  const held = Boolean(usage.data?.heldAt);
  const stale = Boolean(usage.data) && !held && (usage.status === 'error' || PACE?.isStale(usage.fetchedAt, usage.staleAfterMs));
  if (stale) {
    const time = usage.fetchedAt ? formatShortTime(usage.fetchedAt) : '--:--';
    return {
      tone: 'bad',
      text: T('uiNoticeRefreshFailed', { time }),
      action: T('uiRetry'),
      actionAttr: 'data-notice-action="retry"'
    };
  }
  const service = serviceStatusSummary(slices.service);
  if (service && service.level !== 'none' && service.level !== 'maintenance') {
    return {
      tone: 'bad',
      text: service.brief,
      action: service.home ? T('uiStatusPageShort') : '',
      actionAttr: service.home ? `data-open-url="${escapeHtml(service.home)}"` : ''
    };
  }
  if (held) {
    const time = formatShortTime(usage.data.heldAt || usage.fetchedAt);
    return {
      tone: '',
      text: T('uiNoticeHeld', { time }),
      action: '',
      actionAttr: ''
    };
  }
  if (activity?.scanProgress && Number(activity.scanProgress.total) > 0) {
    const pct = clamp(Math.floor((Number(activity.scanProgress.done) / Number(activity.scanProgress.total)) * 100), 0, 99);
    return {
      tone: '',
      text: T('uiNoticeScanning', { pct }),
      action: '',
      actionAttr: ''
    };
  }
  return null;
}

function renderUsageNotice(slices) {
  const note = resolveUsageNotice(slices);
  if (!els.usageNotice) return 0;
  if (!note) {
    els.usageNotice.hidden = true;
    updateHtml(els.usageNotice, '');
    return 0;
  }
  els.usageNotice.hidden = false;
  const actionBtn = note.action ? `<button type="button" ${note.actionAttr}>${escapeHtml(note.action)}</button>` : '';
  updateHtml(els.usageNotice, `<div class="nb ${note.tone}" role="status"><i></i><span>${escapeHtml(note.text)}</span>${actionBtn}</div>`);
  return NOTICE_HEIGHT;
}

// ---- 色块里的额度（规划 5.2 节 + 第 6 节特殊情况） ----

function paceLeftAtNow(windowValue, paceKey, provider) {
  if (!windowValue?.resetAt || windowValue.inactive) return null;
  const durationMs = PACE?.windowDurationMs(paceKey, provider) || (paceKey === 'five' ? FIVE_HOUR_MS : WEEK_MS);
  const remRatio = (Number(windowValue.resetAt) - Date.now()) / durationMs;
  return clamp(remRatio * 100, 0, 100);
}

// 进度条显示「剩余百分比」，匀速刻度放在「按匀速此刻应剩」的位置：
// 填充短于刻度说明消耗比匀速快，长于刻度说明比匀速省。
function quotaBarHtml(remainingPct, pacePct) {
  const v = clamp(Number(remainingPct) || 0, 0, 100);
  const tick = pacePct !== null && Number.isFinite(pacePct)
    ? `<b title="${escapeHtml(T('paceTickTip', { v: Math.round(pacePct) }))}"></b>`
    : '';
  return `<div class="bar" style="--v:${v};--t:${pacePct ?? 0}"><i></i>${tick}</div>`;
}

function quotaWindowPace(windowValue, paceKey, provider) {
  if (!PACE || !windowValue || windowValue.inactive) return null;
  const durationMs = PACE.windowDurationMs(paceKey, provider);
  return PACE.computePace(windowValue, { durationMs });
}

function quotaCardFooter(windowValue, pace, compact) {
  if (!windowValue) return T('noResetFooter');
  if (windowValue.inactive) return T('inactiveFooter');
  if (pace?.status === 'exhausted' && windowValue.resetAt) {
    return T(compact ? 'uiWeekExhaustedBack' : 'uiExhaustedBack', { time: formatResetClock(windowValue.resetAt) });
  }
  const remaining = clamp(Math.round(Number(windowValue.remainingPercent) || 0), 0, 100);
  if (remaining <= 10 && pace?.lastsUntilReset === false && Number.isFinite(pace?.runOutAt)) {
    const leftMs = Math.max(60_000, pace.runOutAt - Date.now());
    return T(compact ? 'uiWeekRunOutIn' : 'uiRunOutIn', { time: formatDurationShort(leftMs, compact) });
  }
  if (windowValue.stale) {
    return T('resetPassed');
  }
  return windowValue.resetAt ? formatReset(windowValue.resetAt, compact) : T('noResetFooter');
}

function claudeConnectTemplate(errorCode) {
  const missing = errorCode === 'claude-no-creds';
  const title = T(missing ? 'claudeConnectTitleMissing' : 'claudeConnectTitleExpired');
  const body = claudeReconnect.failed
    || (claudeReconnect.pending ? T('claudeConnectWaitingHint') : (missing ? T('claudeConnectBodyMissing') : T('uiClaudeExpiredHint')));
  const action = claudeReconnect.pending
    ? T('claudeConnectWaiting')
    : T(missing ? 'claudeConnectActionMissing' : 'claudeConnectAction');
  return `<div class="cn"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(body)}</p><button type="button" data-action="claude-reconnect"${claudeReconnect.pending ? ' disabled' : ''}>${escapeHtml(action)}</button></div>`;
}

async function handleClaudeReconnect() {
  if (claudeReconnect.pending) return;
  const attempt = claudeReconnect = { pending: true, failed: '' };
  setTimeout(() => {
    if (claudeReconnect !== attempt) return;
    claudeReconnect = { pending: false, failed: '' };
    if (currentState) requestRender(currentState);
  }, 25000);
  if (currentState) requestRender(currentState);
  let result = null;
  try {
    result = await window.codexMeter.reconnectClaude?.();
  } catch (error) {
    result = { ok: false, error: error?.message };
  }
  if (claudeReconnect === attempt && !result?.ok) {
    claudeReconnect = {
      pending: false,
      failed: T('claudeConnectFailed', { command: result?.command || 'claude auth login --claudeai' })
    };
    if (currentState) requestRender(currentState);
  }
}

function localHeroTemplate(provider, usage, activityWindows) {
  const week = activityWindows?.week || {};
  const five = activityWindows?.fiveHour || {};
  const detailsBtn = `<button type="button" class="lk" data-go="quota">${escapeHtml(T('detailsShort'))}${ICONS.go}</button>`;
  if (provider === 'deepseek' && (usage?.balance || usage?.secondaryWindow)) {
    const b = usage.balance;
    const money = (n) => (n == null ? '—' : `${n < 0 ? '-' : ''}${b?.currency === 'USD' ? '$' : '¥'}${Math.abs(Number(n)).toFixed(2)}`);
    const leftVal = b ? escapeHtml(money(b.total)) : formatBigAmount(five.tokens || 0);
    const leftSub = b
      ? T('uiBalanceDetail', { paid: money(b.toppedUp), gift: money(b.granted) })
      : T('uiRequestsCount', { n: Number(five.requests || 0) });
    const leftCrit = Boolean(usage.limitReached);

    const budget = usage.secondaryWindow;
    const hitPct = cacheHitPercent(week.cachedInputTokens, week.inputTokens);
    const hitStr = hitPct !== null ? `${Math.round(hitPct)}%` : '—';
    const rightTitle = budget ? CARDS.budgetLabel(lang) : T('uiSevenDayEst');
    const rightVal = budget
      ? `${clamp(Math.round(Number(budget.remainingPercent) || 0), 0, 100)}<span class="u">%</span>`
      : (week.attribution?.costUsd != null && !week.attribution?.unpricedTokens
        ? escapeHtml(formatCostUsd(week.attribution.costUsd))
        : '—');
    const rightSub = budget
      ? `${T('tabReset')} ${formatMonthDay(budget.resetAt)}`
      : T('uiHitSummary', { hit: hitStr });
    const rightCrit = Boolean(budget && !budget.inactive && Number(budget.remainingPercent) <= 10);

    return `<div class="q">
      <div class="local-meter${leftCrit ? ' crit' : ''}">
        <div class="l"><span>${escapeHtml(b ? T('uiBalance') : T('uiLast5h'))}</span></div>
        <div class="n big num">${leftVal}</div>
        <div class="r">${escapeHtml(leftSub)}</div>
      </div>
      <div class="local-meter${rightCrit ? ' crit' : ''}">
        <div class="l"><span>${escapeHtml(rightTitle)}</span>${detailsBtn}</div>
        <div class="n sm num">${rightVal}</div>
        <div class="r">${escapeHtml(rightSub)}</div>
      </div>
    </div>`;
  }

  return `<div class="q">
    <div class="local-meter">
      <div class="l"><span>${escapeHtml(T('uiLast5h'))}</span></div>
      <div class="n big num">${formatBigAmount(five.tokens || 0)}</div>
      <div class="r">${escapeHtml(T('uiRequestsCount', { n: Number(five.requests || 0) }))}</div>
    </div>
    <div class="local-meter">
      <div class="l"><span>${escapeHtml(T('uiLast7d'))}</span>${detailsBtn}</div>
      <div class="n sm num">${formatBigAmount(week.tokens || 0)}</div>
      <div class="r">${escapeHtml(T('uiNoOfficialQuota'))}</div>
    </div>
  </div>`;
}

function renderMeters(usageState, provider, activityState) {
  if (!els.meters) return;
  const usage = usageState?.data;
  const activityWindows = activityState?.data?.windows || {};

  if (provider === 'qwen' || (provider === 'deepseek' && (usage?.balance || !usage?.primaryWindow))
    || (!usage && PROVIDERS.HARNESS_IDS.includes(provider) && usageState?.status !== 'error')) {
    updateHtml(els.meters, localHeroTemplate(provider, usage, activityWindows));
    return;
  }

  if (!usage) {
    const reconnect = provider === 'claude' && CLAUDE_RECONNECT_CODES.includes(usageState?.errorCode);
    if (!reconnect) claudeReconnect = { pending: false, failed: '' };
    if (reconnect) {
      updateHtml(els.meters, claudeConnectTemplate(usageState.errorCode));
      return;
    }
    // 区分「启动读取中」和「读取失败」：读取中只提示正在读取，不提供重试按钮误导用户。
    if (!usageState || ['idle', 'loading', 'refreshing'].includes(usageState.status)) {
      updateHtml(els.meters, `<div class="cn"><h3>${escapeHtml(T('uiLoadingShort'))}</h3><p>${escapeHtml(T('uiLoadingQuotaHint'))}</p></div>`);
      return;
    }
    const retry = Number(usageState?.retryAt) > Date.now()
      ? T('uiNoQuotaBody', { time: formatShortTime(usageState.retryAt) })
      : (usageState?.error || T('uiNoQuotaBodySimple'));
    updateHtml(els.meters, `<div class="cn"><h3>${escapeHtml(T('uiNoQuotaYet'))}</h3><p>${escapeHtml(retry)}</p><button type="button" data-notice-action="retry">${escapeHtml(T('uiRetryNow'))}</button></div>`);
    return;
  }
  claudeReconnect = { pending: false, failed: '' };

  const fiveOptions = usage.fiveHourUnlimited ? [] : buildQuotaCardOptions(usage, provider, 'fiveHour', activityWindows);
  const weekOptions = buildQuotaCardOptions(usage, provider, 'week', activityWindows);
  const { option: activeFive, index: fiveIdx } = resolveQuotaOption(fiveOptions, provider, 'fiveHour');
  const { option: activeWeek, index: weekIdx } = resolveQuotaOption(weekOptions, provider, 'week');

  const isCritOpt = (opt) => Boolean(
    opt?.window && !opt.window.inactive && Number.isFinite(Number(opt.window.remainingPercent))
    && Math.round(Number(opt.window.remainingPercent)) <= 10
  );
  const hiddenCritical = weekOptions.some((opt, idx) => idx !== weekIdx && isCritOpt(opt))
    || (provider === 'antigravity' && fiveOptions.some((opt, idx) => idx !== fiveIdx && isCritOpt(opt)));

  // 左格：5 小时
  let fiveHtml = '';
  if (usage.fiveHourUnlimited) {
    fiveHtml = `<div>
      <div class="l"><span>${escapeHtml(T('uiFiveLeft'))}</span></div>
      <div class="n txt">${escapeHtml(T('unlimitedBadge'))}</div>
      ${quotaBarHtml(100, null)}
      <div class="r">${escapeHtml(T('unlimitedFooter'))}</div>
    </div>`;
  } else if (activeFive?.window) {
    const w = activeFive.window;
    const rem = w.inactive && (w.remainingPercent == null || !Number.isFinite(Number(w.remainingPercent)))
      ? 100
      : clamp(Math.round(Number(w.remainingPercent) || 0), 0, 100);
    const pace = quotaWindowPace(w, activeFive.paceKey, provider);
    const crit = (!w.inactive && rem <= 10) || pace?.status === 'exhausted';
    const pacePct = paceLeftAtNow(w, activeFive.paceKey, provider);
    const staticChip = activeFive.label && (provider === 'antigravity' || fiveOptions.length === 1 && w.group)
      ? `<span class="chip">${escapeHtml(activeFive.label)}</span>`
      : '';
    const toggleOnFive = fiveOptions.length > 1 && weekOptions.length <= 1;
    const footerHtml = toggleOnFive
      ? `<button type="button" class="chip" data-quota-toggle data-quota-provider="${escapeHtml(provider)}" data-quota-kind="fiveHour">${escapeHtml(activeFive.label)} ⇄${fiveOptions.some((o, i) => i !== fiveIdx && isCritOpt(o)) ? '<i class="al" aria-hidden="true"></i>' : ''}</button>`
      : escapeHtml(quotaCardFooter(w, pace, false));
    fiveHtml = `<div class="${crit ? 'crit' : ''}">
      <div class="l"><span>${escapeHtml(T('uiFiveLeft'))}</span>${staticChip}</div>
      <div class="n big">${rem}<span class="u">%</span></div>
      ${quotaBarHtml(rem, pacePct)}
      <div class="r">${footerHtml}</div>
    </div>`;
  } else {
    fiveHtml = `<div>
      <div class="l"><span>${escapeHtml(T('uiFiveLeft'))}</span></div>
      <div class="n big">—</div>
      ${quotaBarHtml(0, null)}
      <div class="r">${escapeHtml(T('windowUnavailable'))}</div>
    </div>`;
  }

  // 右格：一周（右上固定「明细 ›」，有两组切换时放唯一 ⇄ 按钮）
  let weekHtml = '';
  const detailsBtn = `<button type="button" class="lk" data-go="quota">${escapeHtml(T('detailsShort'))}${ICONS.go}</button>`;
  if (activeWeek?.window) {
    const w = activeWeek.window;
    const rem = w.inactive && (w.remainingPercent == null || !Number.isFinite(Number(w.remainingPercent)))
      ? 100
      : clamp(Math.round(Number(w.remainingPercent) || 0), 0, 100);
    const pace = quotaWindowPace(w, activeWeek.paceKey, provider);
    const crit = (!w.inactive && rem <= 10) || pace?.status === 'exhausted';
    const pacePct = paceLeftAtNow(w, activeWeek.paceKey, provider);
    const footerHtml = weekOptions.length > 1
      ? `<button type="button" class="chip" data-quota-toggle data-quota-provider="${escapeHtml(provider)}" data-quota-kind="week">${escapeHtml(activeWeek.label)} ⇄${hiddenCritical ? '<i class="al" aria-hidden="true"></i>' : ''}</button>`
      : escapeHtml(quotaCardFooter(w, pace, true));
    weekHtml = `<div class="${crit ? 'crit' : ''}">
      <div class="l"><span>${escapeHtml(T('uiWeekLeft'))}</span>${detailsBtn}</div>
      <div class="n sm">${rem}<span class="u">%</span></div>
      ${quotaBarHtml(rem, pacePct)}
      <div class="r">${footerHtml}</div>
    </div>`;
  } else {
    weekHtml = `<div>
      <div class="l"><span>${escapeHtml(T('uiWeekLeft'))}</span>${detailsBtn}</div>
      <div class="n sm">—</div>
      ${quotaBarHtml(0, null)}
      <div class="r">${escapeHtml(T('windowUnavailable'))}</div>
    </div>`;
  }

  updateHtml(els.meters, `<div class="q">${fiveHtml}${weekHtml}</div>`);
}

// ---- 用量白页：五个标签、两个合计、图区、底部一行摘要（规划 5.3 节） ----

function buildLast30Days(activity) {
  const byDay = CARDS.collectDays(activity);
  const rawByDay = new Map();
  for (const d of activity?.days || []) {
    if (d?.day && !d.future) rawByDay.set(d.day, d);
  }
  const today = startOfDay(new Date());
  const out = [];
  for (let i = 29; i >= 0; i -= 1) {
    const dt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = formatIsoDate(dt);
    const norm = byDay.get(key);
    const raw = rawByDay.get(key);
    out.push({
      day: key,
      tokens: norm ? norm.tokens : 0,
      ioTokens: norm ? norm.ioTokens : 0,
      inputTokens: norm ? norm.inputTokens : null,
      cachedInputTokens: norm ? norm.cachedInputTokens : null,
      costUsd: norm ? norm.costUsd : 0,
      costUsdHigh: norm ? norm.costUsdHigh : 0,
      costEstimated: Boolean(norm?.costEstimated),
      unpricedTokens: norm ? norm.unpricedTokens : 0,
      unpricedModels: norm ? norm.unpricedModels : [],
      threads: norm ? norm.threads : 0,
      models: norm ? norm.models : [],
      hours: Array.isArray(raw?.hours) ? raw.hours : null,
      projects: Array.isArray(raw?.projects) ? raw.projects : []
    });
  }
  return out;
}

function hasAnyUsageHistory(activity, days30) {
  if (days30.some((d) => d.tokens > 0)) return true;
  if (Object.values(activity?.chatDays || {}).some((n) => Number(n) > 0)) return true;
  if ((activity?.history?.days || []).some((d) => Number(d?.tokens) > 0)) return true;
  if (Number(activity?.weeklyReport?.tokens) > 0) return true;
  return false;
}

function activeWeekQuotaContext(state, provider) {
  const slices = activeSlices(state, provider);
  const usage = slices.usage?.data;
  const activity = slices.activity?.data;
  const weekOptions = buildQuotaCardOptions(usage, provider, 'week', activity?.windows || {});
  const { option: activeWeek } = resolveQuotaOption(weekOptions, provider, 'week');
  if (!activeWeek?.window) return null;
  const w = activeWeek.window;
  const paceKey = activeWeek.paceKey || 'week';
  const durationMs = PACE?.windowDurationMs(paceKey, provider) || WEEK_MS;
  const held = Boolean(usage?.heldAt);
  const stale = Boolean(usage) && !held && (slices.usage?.status === 'error' || PACE?.isStale(slices.usage?.fetchedAt, slices.usage?.staleAfterMs));
  const now = (held ? Number(usage.heldAt) : stale ? Number(slices.usage?.fetchedAt) : Date.now()) || Date.now();

  const rawHistory = Array.isArray(state?.usageHistoryWeek?.[provider]) ? state.usageHistoryWeek[provider] : [];
  const samples = rawHistory.map((sample) => {
    const t = Number(sample?.t);
    const used = activeWeek.extraName
      ? sample?.ex?.[activeWeek.extraName]
      : sample?.week;
    if (!Number.isFinite(t) || !Number.isFinite(Number(used))) return null;
    // 保留原图的采样和预测口径，试算只认有读数的时段。
    return { t, usedPercent: Number(used), missing: used == null || used === '' };
  }).filter(Boolean);

  let fiveHourWindows = [];
  if (!usage?.fiveHourUnlimited && Array.isArray(activity?.fiveHourWindows)) {
    fiveHourWindows = provider === 'antigravity' && activeWeek.label
      ? activity.fiveHourWindows.filter((win) => !win.group || displayQuotaGroup(win.group, 'antigravity') === activeWeek.label)
      : activity.fiveHourWindows;
  }

  const pace = w.inactive ? null : PACE?.computePace(w, { durationMs, now });
  return {
    option: activeWeek,
    window: w,
    paceKey,
    durationMs,
    now,
    samples,
    fiveHourWindows,
    pace
  };
}

function mixBarHtml(models, total, series) {
  if (!total || !models?.length) return '<span class="mx"></span>';
  const dark = isDarkMode();
  const segments = CARDS.dayModelsForChart({ tokens: total, models }, series, lang, dark);
  if (!segments.length) return '<span class="mx"></span>';
  return `<span class="mx">${segments.map((seg) => `<i class="series-${escapeHtml(seg.slot)}" style="background:var(--series-color, ${escapeHtml(seg.color)});--w:${(seg.tokens / total).toFixed(4)}" title="${escapeHtml(seg.label)}"></i>`).join('')}</span>`;
}

function diffBadgeHtml(view) {
  const info = CARDS.changeInfo(view, lang);
  if (!info) return '';
  return `<em class="ud" title="${escapeHtml(info.title)}">${escapeHtml(info.short)}</em>`;
}

function monthShortName(ym) {
  const m = Number(String(ym || '').slice(5, 7)) || 1;
  return T('uiMonthLabel', { m, monthEn: MONTH_NAMES_EN[m - 1] || String(m) });
}

function monthToDateName(ym) {
  const m = Number(String(ym || '').slice(5, 7)) || 1;
  return T('uiMonthToDate', { m, monthEn: MONTH_NAMES_EN[m - 1] || String(m) });
}

function renderTokenRangeToggle(provider, usage) {
  if (!els.tokenRange) return;
  const showQuota = hasOfficialQuota(provider, usage);
  const active = effectiveTokenRange(provider, usage);
  els.tokenRange.hidden = false;
  els.tokenRange.setAttribute('aria-label', T('tokenRangeAria'));
  els.tokenRange.dataset.range = active;
  CARDS.syncRange(els.tokenRange, active, lang, '', { showQuota });
}

function renderUsageBody(state, slices, chartHeight, { hoverOnly = false } = {}) {
  const provider = state.provider || 'codex';
  const usage = slices.usage?.data;
  const activity = slices.activity?.data;
  const range = effectiveTokenRange(provider, usage);
  const dark = isDarkMode();
  const reusable = !hoverOnly && !hoverTokenDay && !hoverTokenMonth && ['week', 'month', 'year'].includes(range);
  const key = reusable && JSON.stringify([provider, lang, dark, chartHeight, activeTokenDay, activeTokenMonth, formatIsoDate(new Date())]);
  const cached = reusable && rangeMarkup.get(range);
  if (cached && cached.key === key) {
    els.tokenActivity.replaceChildren(...cached.nodes);
    renderedMarkup.set(els.tokenActivity, cached.markup);
    return;
  }
  const days30 = buildLast30Days(activity);
  const today = days30[days30.length - 1];
  const anyUsage = hasAnyUsageHistory(activity, days30);

  if (!anyUsage && range !== 'quota') {
    const name = PROVIDER_LABELS[provider] || provider;
    const actStatus = slices.activity?.status;
    if (!slices.activity || ['idle', 'loading', 'refreshing'].includes(actStatus)) {
      updateHtml(els.tokenActivity, `<div class="em"><b>${escapeHtml(T('uiLoadingShort'))}</b><span>${escapeHtml(T('uiLoadingActivityHint'))}</span></div>`);
      return;
    }
    if (actStatus === 'error') {
      const reason = slices.activity?.error || T('uiActivityErrorTitle');
      updateHtml(els.tokenActivity, `<div class="em"><b>${escapeHtml(T('uiActivityErrorTitle'))}</b><span>${escapeHtml(reason)}</span></div>`);
      return;
    }
    updateHtml(els.tokenActivity, `<div class="em"><b>${escapeHtml(T('uiNoUsageRecords'))}</b><span>${escapeHtml(T('uiNoUsageRecordsHint', { name }))}</span></div>`);
    return;
  }

  const viewRange = range === 'quota' ? 'month' : range;
  const view = CARDS.buildView(viewRange, activity || {});
  const series = CARDS.seriesFor(view);

  const selectedDayKey = (activeTokenDay && days30.some((d) => d.day === activeTokenDay))
    ? activeTokenDay
    : today.day;
  const shownDayKey = (hoverTokenDay && days30.some((d) => d.day === hoverTokenDay))
    ? hoverTokenDay
    : selectedDayKey;
  const shownDay = days30.find((d) => d.day === shownDayKey) || today;

  const statCell = (label, valueHtml, badgeHtml = '') => (
    `<div><small>${escapeHtml(label)}${badgeHtml}</small><strong>${valueHtml}</strong></div>`
  );
  const dayValHtml = (d, tail = '') => {
    if (d.tokens > 0) return formatBigAmount(d.tokens, tail);
    if (Number(activity?.chatDays?.[d.day]) > 0) return '—';
    return escapeHtml(T('uiNoUsage'));
  };

  let statHtml = '';
  let chartMarkup = '';
  let rowHtml = '';

  if (range === 'quota') {
    const qCtx = activeWeekQuotaContext(state, provider);
    if (!qCtx) {
      statHtml = statCell(T('uiVsPace'), '—') + statCell(T('uiAtPace'), '—');
      chartMarkup = `<div class="em"><span>${escapeHtml(T('trendEmpty'))}</span></div>`;
    } else {
      const rem = clamp(Math.round(Number(qCtx.window.remainingPercent) || 0), 0, 100);
      const pace = qCtx.pace;
      const isEarly = pace?.status === 'early';
      const expectedLeft = paceLeftAtNow(qCtx.window, qCtx.paceKey, provider);
      const gap = expectedLeft !== null ? Math.round(rem - expectedLeft) : null;
      let leftStat = '—';
      if (gap !== null) {
        const prefix = gap >= 0 ? T('uiPaceAheadLeft', { v: Math.abs(gap) }) : T('uiPaceBehindLeft', { v: Math.abs(gap) });
        leftStat = `${escapeHtml(prefix)}<span class="u">${escapeHtml(T('uiPtsUnit'))}</span>`;
      }
      let rightStat = escapeHtml(T('uiLastsReset'));
      if (qCtx.window.inactive) {
        rightStat = escapeHtml(T('inactiveFooter'));
      } else if (isEarly) {
        rightStat = escapeHtml(T('uiPaceEarly'));
      } else if (pace?.status === 'exhausted') {
        rightStat = escapeHtml(T('uiExhaustedBack', { time: formatResetClock(qCtx.window.resetAt) }));
      } else if (pace?.lastsUntilReset === false && Number.isFinite(pace?.runOutAt)) {
        rightStat = escapeHtml(T('uiOutOnDate', { date: formatMonthDay(pace.runOutAt) }));
      }
      statHtml = statCell(T('uiVsPace'), leftStat) + statCell(T('uiAtPace'), rightStat);

      const sampleCount = qCtx.samples.filter((s) => s.t >= qCtx.window.resetAt - qCtx.durationMs && s.t <= qCtx.window.resetAt).length;
      const emptyMsg = sampleCount > 0 && sampleCount < 3
        ? T('trendSampleProgress', { count: sampleCount, needed: 3 })
        : T('trendEmpty');
      chartMarkup = CHARTS.quotaChart({
        samples: qCtx.samples,
        resetAt: qCtx.window.resetAt,
        now: qCtx.now,
        remainingPercent: rem,
        fiveHourWindows: qCtx.fiveHourWindows,
        pace: qCtx.pace,
        durationMs: qCtx.durationMs,
        provider,
        paceKey: qCtx.paceKey
      }, {
        width: DESK_CHART_W,
        height: chartHeight,
        lang: shortLang(),
        dark,
        provider,
        paceKey: qCtx.paceKey,
        patternId: 'burn-hatch-desk',
        disablePreview: Boolean(usage?.heldAt || qCtx.window.stale || qCtx.window.inactive || slices.usage?.status === 'error'
          || PACE.isStale(slices.usage?.fetchedAt, slices.usage?.staleAfterMs)),
        sampleProgressText: emptyMsg
      });
    }
  } else if (range === 'recap') {
    const report = view.report;
    const weekChange = diffBadgeHtml(view);
    const recapTotalHtml = report && report.tokens > 0
      ? formatBigAmount(report.tokens, ' token')
      : escapeHtml(T('uiNoUsage'));
    statHtml = statCell(T('uiToday'), dayValHtml(today))
      + statCell(CARDS.text(lang, 'nameRecap'), recapTotalHtml, weekChange);
    chartMarkup = CARDS.chartHtml(view, { lang, skin: 'desktop', series, width: DESK_CHART_W, height: chartHeight, dark });
    const recapMeta = report
      ? `${formatMonthDay(report.start)}–${formatMonthDay(report.end)} · ${T('uiSessionsShort', { n: report.sessions })}${report.costUsd > 0 ? ` · ≈${formatCostUsd(report.costUsd)}` : ''}`
      : CARDS.text(lang, 'recapMissing');
    rowHtml = `<button type="button" class="dy" data-go="report"><b>${escapeHtml(CARDS.text(lang, 'nameRecap'))}</b><span class="sp">${escapeHtml(recapMeta)}</span>${escapeHtml(T('uiFullReport'))}${ICONS.go}</button>`;
  } else if (range === 'year') {
    const buckets = view.buckets || [];
    const lastBucket = buckets[buckets.length - 1];
    const lastYm = lastBucket ? lastBucket.start.slice(0, 7) : formatIsoDate(new Date()).slice(0, 7);
    const selYm = (activeTokenMonth && buckets.some((b) => b.start.slice(0, 7) === activeTokenMonth))
      ? activeTokenMonth
      : lastYm;
    const shownYm = (hoverTokenMonth && buckets.some((b) => b.start.slice(0, 7) === hoverTokenMonth))
      ? hoverTokenMonth
      : selYm;
    const bucket = buckets.find((b) => b.start.slice(0, 7) === shownYm) || lastBucket;
    const monthTitle = shownYm === lastYm ? monthToDateName(shownYm) : monthShortName(shownYm);
    const monthVal = bucket?.totals?.tokens > 0
      ? formatBigAmount(bucket.totals.tokens)
      : (CARDS.bucketTokenLabel(bucket, activity?.chatDays, '0') === '—' ? '—' : escapeHtml(T('uiNoUsage')));
    const yearVal = view.totals.tokens > 0
      ? formatBigAmount(view.totals.tokens, ' token')
      : escapeHtml(T('uiNoUsage'));
    statHtml = statCell(monthTitle, monthVal) + statCell(T('uiLastYear'), yearVal);
    chartMarkup = CARDS.chartHtml(view, {
      lang,
      skin: 'desktop',
      selectedKey: selYm,
      hoverKey: hoverTokenMonth,
      series,
      width: DESK_CHART_W,
      height: chartHeight,
      dark
    });
    const hasMonthTokens = bucket && bucket.totals.tokens > 0;
    rowHtml = `<button type="button" class="dy" data-go="month" data-month="${escapeHtml(shownYm)}"><b>${escapeHtml(monthShortName(shownYm))}</b>${
      hasMonthTokens
        ? `${mixBarHtml(bucket.totals.models, bucket.totals.tokens, series)}<span>${T('uiHitSummary', { hit: hitRateHtml(bucket.totals.cachedInputTokens, bucket.totals.inputTokens, provider) })} · ${escapeHtml(T('uiActiveDaysShort', { n: bucket.totals.activeDays }))}</span>`
        : `<span class="sp">${escapeHtml(T('uiNoUsage'))}</span>`
    }${ICONS.go}</button>`;
  } else {
    const n = range === 'month' ? 30 : 7;
    const rangeLabelText = range === 'month' ? CARDS.text(lang, 'nameDays', { n: 30 }) : CARDS.text(lang, 'nameDays', { n: 7 });
    const isShownToday = shownDay.day === today.day;
    const totalVal = view.totals.tokens > 0
      ? formatBigAmount(view.totals.tokens, ' token')
      : (CARDS.rangeTokenLabel(view, activity?.chatDays, '0') === '—' ? '—' : escapeHtml(T('uiNoUsage')));
    statHtml = statCell(isShownToday ? T('uiToday') : formatMonthDay(shownDay.day), dayValHtml(shownDay))
      + statCell(rangeLabelText, totalVal, diffBadgeHtml(view));

    if (range === 'week') {
      const weekSelected = (activeTokenDay && view.buckets.some((b) => b.key === activeTokenDay))
        ? activeTokenDay
        : today.day;
      const weekHover = (hoverTokenDay && view.buckets.some((b) => b.key === hoverTokenDay))
        ? hoverTokenDay
        : null;
      chartMarkup = CARDS.chartHtml(view, {
        lang,
        skin: 'desktop',
        selectedKey: weekSelected,
        hoverKey: weekHover,
        series,
        width: DESK_CHART_W,
        height: chartHeight,
        dark
      });
    } else {
      chartMarkup = CHARTS.monthChart({ days: days30 }, {
        width: DESK_CHART_W,
        height: chartHeight,
        lang: shortLang(),
        dark,
        selectedDay: selectedDayKey,
        hoverDay: hoverTokenDay
      });
    }
  }

  if (!rowHtml) {
    const chatCount = Number(activity?.chatDays?.[shownDay.day]) || 0;
    const infoHtml = shownDay.tokens > 0
      ? `${T('uiHitSummary', { hit: hitRateHtml(shownDay.cachedInputTokens, shownDay.inputTokens, provider) })} · ${escapeHtml(T('uiSessionsShort', { n: shownDay.threads }))}`
      : chatCount > 0
        ? escapeHtml(CARDS.text(lang, 'chatTip', { n: chatCount }))
        : escapeHtml(T('uiNoUsage'));
    if (range === 'week') {
      const costPart = shownDay.tokens > 0 && shownDay.costUsd > 0 ? ` · ≈${escapeHtml(formatCostUsd(shownDay.costUsd))}` : '';
      rowHtml = `<button type="button" class="dy" data-go="day" data-day="${escapeHtml(shownDay.day)}"><b>${escapeHtml(formatMonthDay(shownDay.day))}</b><span class="sp">${infoHtml}${costPart}</span>${ICONS.go}</button>`;
    } else {
      rowHtml = `<button type="button" class="dy" data-go="day" data-day="${escapeHtml(shownDay.day)}"><b>${escapeHtml(formatMonthDay(shownDay.day))}</b>${mixBarHtml(shownDay.models, shownDay.tokens, series)}<span>${infoHtml}</span>${ICONS.go}</button>`;
    }
  }

  // 悬停或键盘回车局部重画时，先记下当前聚焦的 30 天格子，重画完再把焦点放回，避免方向键失灵。
  const focusedDay = document.activeElement?.closest?.('.sq button[data-d]')?.dataset?.d || null;
  const existingSt = els.tokenActivity.querySelector(':scope > .st');
  const existingCh = els.tokenActivity.querySelector(':scope > .ch');
  const existingDy = els.tokenActivity.querySelector(':scope > .dy');
  if (hoverOnly) rangeMarkup.delete(range);
  if (hoverOnly && existingSt && existingCh && existingDy) {
    existingSt.innerHTML = statHtml;
    existingCh.classList.remove('in');
    existingCh.style.height = `${chartHeight}px`;
    existingCh.innerHTML = chartMarkup;
    chartInteractions.refreshLegend();
    existingDy.outerHTML = rowHtml;
    renderedMarkup.delete(els.tokenActivity);
    if (focusedDay) {
      const target = els.tokenActivity.querySelector(`.sq button[data-d="${CSS.escape(focusedDay)}"]`);
      if (target) target.focus({ preventScroll: true });
    }
    return;
  }

  const markup = `<div class="st">${statHtml}</div><div class="ch" style="height:${chartHeight}px">${chartMarkup}</div>${rowHtml}`;
  const changed = updateHtml(els.tokenActivity, markup);
  if (reusable) rangeMarkup.set(range, { key, markup, nodes: [...els.tokenActivity.childNodes] });
  if (changed && focusedDay) {
    const target = els.tokenActivity.querySelector(`.sq button[data-d="${CSS.escape(focusedDay)}"]`);
    if (target) target.focus({ preventScroll: true });
  }
}

function renderTokenActivity(state, slices, { hoverOnly = false } = {}) {
  const provider = state.provider || 'codex';
  const noteH = renderUsageNotice(slices);
  renderTokenRangeToggle(provider, slices.usage?.data);
  const chartHeight = Math.max(96, DESK_CHART_H - noteH);
  renderUsageBody(state, slices, chartHeight, { hoverOnly });
}

// ---- 重置页占位与手动卡逻辑（第 3 期将全面升级为票根与时间线，这里先保证功能不断） ----

function localMinute(date) {
  return `${formatIsoDate(date)}T${[date.getHours(), date.getMinutes()].map((v) => String(v).padStart(2, '0')).join(':')}`;
}

function closeCreditForm(restore = true) {
  creditEditor = null;
  if (els.creditOverlay) els.creditOverlay.hidden = true;
  if (els.creditForm) els.creditForm.hidden = true;
  if (els.creditError) els.creditError.hidden = true;
  const addBtn = els.manualCredits?.querySelector('[data-credit="add"]');
  if (addBtn) {
    addBtn.disabled = false;
    addBtn.setAttribute('aria-expanded', 'false');
    if (restore) addBtn.focus({ preventScroll: true });
  }
}

function openCreditForm(row = null) {
  if (creditEditor?.saving || !els.creditForm || !els.creditOverlay) return;
  creditEditor = { provider: currentProviderKey(), original: row?.expiresAt };
  if (els.creditFormTitle) els.creditFormTitle.textContent = T(row ? 'uiEditCardTitle' : 'uiLogCardTitle');
  const removeBtn = els.creditForm.querySelector('[data-credit="remove"]');
  if (removeBtn) removeBtn.hidden = !row;
  if (els.creditError) els.creditError.hidden = true;
  els.creditForm.hidden = false;
  els.creditOverlay.hidden = false;
  els.creditOverlay.classList.remove('rise');
  if (!reduceMotion.matches) {
    void els.creditOverlay.offsetWidth;
    els.creditOverlay.classList.add('rise');
  }
  els.creditForm.elements.count.value = row?.count || 1;
  els.creditForm.elements.expiry.min = localMinute(new Date(Date.now() + 60_000));
  els.creditForm.elements.expiry.value = row ? localMinute(new Date(row.expiresAt)) : '';
  const addBtn = els.manualCredits?.querySelector('[data-credit="add"]');
  if (addBtn) {
    addBtn.disabled = true;
    addBtn.setAttribute('aria-expanded', 'true');
  }
  els.creditForm.elements.count.focus({ preventScroll: true });
  els.creditForm.elements.count.select();
}

async function saveCreditForm(remove = false) {
  const editor = creditEditor;
  if (!editor || editor.saving || editor.provider !== currentProviderKey()) return;
  const count = els.creditForm.elements.count.valueAsNumber;
  const date = new Date(els.creditForm.elements.expiry.value);
  const expiresAt = date.getTime();
  if (!remove && (!Number.isSafeInteger(count) || count < 1 || !(expiresAt > Date.now())
    || localMinute(date) !== els.creditForm.elements.expiry.value)) {
    els.creditError.textContent = T('manualCreditInvalid');
    els.creditError.hidden = false;
    return;
  }
  editor.saving = true;
  const action = remove ? 'remove' : editor.original ? 'edit' : 'add';
  try {
    const manualCredits = await window.codexMeter.changeCredits({
      action, provider: editor.provider, original: editor.original, count, expiresAt
    });
    if (creditEditor !== editor) return;
    currentState = { ...currentState, manualCredits };
    closeCreditForm();
    renderVisibleContent(currentState, 'reset');
  } catch {
    if (creditEditor !== editor) return;
    editor.saving = false;
    els.creditError.textContent = T('manualCreditFailed');
    els.creditError.hidden = false;
  }
}

function resetKindLabel(kind, provider) {
  const keys = { session: 'resetKindSession', weekly: 'resetKindWeekly', full: 'resetKindFull' };
  if (keys[kind]) return T(keys[kind]);
  return provider === 'claude' ? T('resetKindGeneric') : T('resetKindFull');
}

function resetWithheldText(reason) {
  if (reason === 'surface') return T('resetReasonSurface');
  if (reason === 'not_released') return T('resetReasonNotReleased');
  return T('resetReasonOther', { reason });
}

function formatWeekdayShort(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  if (lang === 'zh-CN') return `周${DAY_NAMES_ZH[d.getDay()]}`;
  return new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(d);
}

function formatCountdownUnitsHtml(targetMs) {
  const mins = Math.max(0, Math.round((Number(targetMs) - Date.now()) / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const uD = lang === 'en-US' ? 'd' : lang === 'ja-JP' ? '日' : '天';
  const uH = lang === 'en-US' ? 'h' : lang === 'ja-JP' ? '時間' : '时';
  const uM = lang === 'en-US' ? 'm' : '分';
  if (d > 0) return `${d}<span class="u">${uD}</span>${h}<span class="u">${uH}</span>`;
  if (h > 0) return `${h}<span class="u">${uH}</span>${m}<span class="u">${uM}</span>`;
  return `${Math.max(1, m)}<span class="u">${uM}</span>`;
}

function formatRelativeAfter(targetMs) {
  const mins = Math.max(0, Math.round((Number(targetMs) - Date.now()) / 60_000));
  if (mins <= 0) return T('resetPassed');
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (lang === 'en-US') {
    if (d > 0) return h > 0 ? `in ${d}d ${h}h` : `in ${d}d`;
    if (h > 0) return m > 0 ? `in ${h}h ${m}m` : `in ${h}h`;
    return `in ${m}m`;
  }
  if (lang === 'ja-JP') {
    if (d > 0) return h > 0 ? `${d}日${h}時間後` : `${d}日後`;
    if (h > 0) return m > 0 ? `${h}時間${m}分後` : `${h}時間後`;
    return `${m}分後`;
  }
  if (d > 0) return h > 0 ? `${d} 天 ${h} 时后` : `${d} 天后`;
  if (h > 0) return m > 0 ? `${h} 时 ${m} 分后` : `${h} 时后`;
  return `${m} 分后`;
}

function formatResetAtLine(ts) {
  const d = new Date(Math.round(Number(ts) / 60_000) * 60_000);
  if (Number.isNaN(d.getTime())) return '';
  const md = formatMonthDay(d.getTime());
  const wd = formatWeekdayShort(d);
  const hm = formatShortTime(d);
  if (lang === 'en-US') return `${wd} ${md} ${hm}`;
  if (lang === 'ja-JP') return `${md}（${wd}）${hm} リセット`;
  return `${md} ${wd} ${hm} 重置`;
}

// 手动重置卡表单常驻在 DOM 中，后台自动刷新只更新票根列表 #creditList，避免打断输入与日期选择。
function renderResetCards(state, provider) {
  const usageState = activeSlices(state, provider).usage || {};
  const usage = usageState.data;
  const manualRows = Array.isArray(state.manualCredits?.[provider]) ? state.manualCredits[provider] : [];
  if (creditEditor && creditEditor.provider !== provider) closeCreditForm(false);

  const now = Date.now();
  const creditsMeta = usage?.resetCredits;
  const rawOfficial = Array.isArray(creditsMeta?.credits) ? creditsMeta.credits : [];

  const officialCards = rawOfficial
    .filter((c) => c && c.status !== 'redeemed')
    .map((c) => {
      const rawLeft = c.resetsLeft ?? c.count;
      const count = rawLeft !== null && rawLeft !== undefined && Number.isFinite(Number(rawLeft))
        ? Math.max(0, Number(rawLeft))
        : 1;
      const expiresAt = Number(c.expiresAt) || null;
      const status = String(c.status || 'available');
      const expired = status === 'expired' || (expiresAt !== null && expiresAt <= now);
      // 只有状态为 available 或 pending、未过期且剩余次数 > 0 的官方卡才计入可用张数；
      // paused / unavailable / 0 次 / 已过期的卡仍列出来但灰态并标明状态，不算可用张数。
      const usable = !expired && count > 0 && (status === 'available' || status === 'pending');
      return {
        official: true,
        count,
        status,
        usable,
        title: c.title || resetKindLabel(c.kind, provider),
        expiresAt,
        expired
      };
    });

  const manualCards = manualRows.map((row) => {
    const expiresAt = Number(row.expiresAt);
    const expired = expiresAt <= now;
    return {
      official: false,
      count: Math.max(1, Number(row.count) || 1),
      status: expired ? 'expired' : 'available',
      usable: !expired,
      title: T('manualCreditTitle'),
      expiresAt,
      expired
    };
  });

  const allCards = [...officialCards, ...manualCards].sort((a, b) => {
    if (a.usable !== b.usable) return a.usable ? -1 : 1;
    if (a.expired !== b.expired) return a.expired ? 1 : -1;
    return (a.expiresAt || Infinity) - (b.expiresAt || Infinity);
  });
  const activeCards = allCards.filter((c) => c.usable);
  const totalActiveCount = activeCards.reduce((sum, c) => sum + c.count, 0);
  const soonestExpiry = activeCards.map((c) => c.expiresAt).filter(Boolean).sort((a, b) => a - b)[0] || null;

  // 色块左格：最近一次重置倒计时
  const hasFive = Boolean(usage && !usage.fiveHourUnlimited && usage.primaryWindow?.resetAt);
  const firstWindow = hasFive
    ? { w: usage.primaryWindow, span: FIVE_HOUR_MS, title: T('uiFiveResetsIn') }
    : usage?.secondaryWindow?.resetAt
      ? { w: usage.secondaryWindow, span: PACE?.windowDurationMs('week', provider) || WEEK_MS, title: T('uiWeekResetsIn') }
      : null;

  let leftHero = '';
  if (firstWindow) {
    const pctLeft = clamp(((Number(firstWindow.w.resetAt) - now) / firstWindow.span) * 100, 0, 100);
    leftHero = `<div>
      <div class="l"><span>${escapeHtml(firstWindow.title)}</span></div>
      <div class="n big two">${formatCountdownUnitsHtml(firstWindow.w.resetAt)}</div>
      ${quotaBarHtml(pctLeft, null)}
      <div class="r">${escapeHtml(formatResetAtLine(firstWindow.w.resetAt))}</div>
    </div>`;
  } else {
    leftHero = `<div>
      <div class="l"><span>${escapeHtml(T('uiQuotaWindow'))}</span></div>
      <div class="n txt">${escapeHtml(T('uiNone'))}</div>
      <div class="r">${escapeHtml(T('uiNoAutoReset', { name: PROVIDER_LABELS[provider] || provider }))}</div>
    </div>`;
  }

  // 色块右格：重置卡数量、圆点、最早到期
  const pips = activeCards
    .flatMap((c) => Array(Math.min(c.count, 10)).fill(c.official))
    .slice(0, 16)
    .map((off) => `<i class="${off ? '' : 'm'}"></i>`)
    .join('');
  const unitHtml = T('uiCardUnit') ? `<span class="u">${escapeHtml(T('uiCardUnit'))}</span>` : '';
  const rightHero = `<div>
    <div class="l"><span>${escapeHtml(T('resetCardsTitle'))}</span></div>
    <div class="n sm">${totalActiveCount}${unitHtml}</div>
    <div class="pips">${pips}</div>
    <div class="r">${escapeHtml(soonestExpiry ? T('uiNextExpires', { date: formatMonthDay(soonestExpiry) }) : T('uiNoneYet'))}</div>
  </div>`;

  updateHtml(els.resetHero, `<div class="q">${leftHero}${rightHero}</div>`);

  // 更新常驻表单标签（不碰表单内用户的输入值！）
  const titleEl = document.getElementById('manualTitle');
  if (titleEl) titleEl.textContent = T('resetCardsTitle');
  const addBtn = els.manualCredits?.querySelector('[data-credit="add"]');
  if (addBtn) addBtn.textContent = T('uiAddCard');
  const qtyEl = document.getElementById('creditQuantity');
  if (qtyEl) qtyEl.textContent = T('manualCreditQuantity');
  const expEl = document.getElementById('creditExpiry');
  if (expEl) expEl.textContent = T('uiExpiryShort');
  const noteEl = document.getElementById('creditNote');
  if (noteEl) noteEl.textContent = T('manualCreditNote');
  const saveBtn = els.creditForm?.querySelector('[data-credit="save"]');
  if (saveBtn) saveBtn.textContent = T('manualCreditSave');
  const removeBtn = els.creditForm?.querySelector('[data-credit="remove"]');
  if (removeBtn) removeBtn.textContent = T('manualCreditRemove');

  // 票根列表
  const unitSmall = T('uiCardUnit') ? `<small>${escapeHtml(T('uiCardUnit'))}</small>` : '';
  const ticketHtml = (c) => {
    const daysLeft = c.expiresAt ? Math.max(1, Math.ceil((c.expiresAt - now) / 86_400_000)) : null;
    const soon = c.usable && daysLeft !== null && daysLeft <= 3;
    let subText = '';
    if (c.expired) {
      subText = T('uiCardExpired');
    } else if (!c.usable) {
      const statusLabel = c.status === 'paused' ? T('statusPaused') : T('statusUnavailable');
      subText = c.expiresAt ? `${statusLabel} · ${formatMonthDay(c.expiresAt)}` : statusLabel;
    } else if (c.status === 'pending') {
      subText = c.expiresAt
        ? `${T('uiCardExpiresDays', { date: formatMonthDay(c.expiresAt), days: daysLeft })} · ${T('statusPending')}`
        : T('statusPending');
    } else {
      subText = c.expiresAt
        ? T('uiCardExpiresDays', { date: formatMonthDay(c.expiresAt), days: daysLeft })
        : T('noExpiry');
    }
    const cls = `tk1${c.official ? '' : ' m'}${c.usable ? '' : ' exp'}`;
    const attrs = c.official
      ? 'disabled'
      : `data-credit="edit" data-expiry="${c.expiresAt}"`;
    return `<button type="button" class="${cls}" ${attrs}><span class="no">${c.count}${unitSmall}</span><span class="tx"><b>${escapeHtml(c.title)}</b><small class="${soon ? 'bad' : ''}">${escapeHtml(subText)}</small></span></button>`;
  };

  let withheldNote = '';
  const withheld = creditsMeta && !rawOfficial.length && creditsMeta.unavailableReason && creditsMeta.unavailableReason !== 'no_grant';
  if (creditsMeta?.error) withheldNote = creditsMeta.error;
  else if (withheld) withheldNote = resetWithheldText(creditsMeta.unavailableReason);

  const listMarkup = (allCards.length
    ? `<div class="tks">${allCards.map(ticketHtml).join('')}</div>`
    : `<p class="nt">${escapeHtml(T('uiNoResetCardsTip'))}</p>`)
    + (withheldNote ? `<p class="nt">${escapeHtml(withheldNote)}</p>` : '');
  updateHtml(els.creditList, listMarkup);

  // 「接下来」时间线：合并额度窗口 + 未过期重置卡，按时间升序
  const events = [];
  if (usage) {
    if (!usage.fiveHourUnlimited && usage.primaryWindow?.resetAt) {
      const w = usage.primaryWindow;
      const grp = displayQuotaGroup(w.group, provider);
      events.push({
        t: Number(w.resetAt),
        title: grp && provider === 'antigravity' ? `${T('uiFiveQuota')} · ${grp}` : T('uiFiveQuota'),
        sub: T('uiLeftPct', { v: clamp(Math.round(Number(w.remainingPercent) || 0), 0, 100) }),
        kind: 'r'
      });
    }
    const hasExtras = Array.isArray(usage.extraWindows) && usage.extraWindows.length > 0;
    if (usage.secondaryWindow?.resetAt) {
      const w = usage.secondaryWindow;
      const mainGrp = provider === 'antigravity'
        ? displayQuotaGroup(w.group, 'antigravity')
        : hasExtras
          ? (provider === 'claude' ? 'Claude' : PROVIDER_LABELS[provider])
          : '';
      events.push({
        t: Number(w.resetAt),
        title: mainGrp ? T('uiWeekScopedEvent', { name: mainGrp }) : T('windowNameWeek'),
        sub: T('uiLeftPct', { v: clamp(Math.round(Number(w.remainingPercent) || 0), 0, 100) }),
        kind: 'r'
      });
    }
    for (const ex of usage.extraWindows || []) {
      if (!ex?.resetAt) continue;
      const name = displayQuotaGroup(ex.group || scopedWindowName(ex), provider);
      events.push({
        t: Number(ex.resetAt),
        title: ex.fold === 'five' ? `${T('uiFiveQuota')} · ${name}` : T('uiWeekScopedEvent', { name }),
        sub: T('uiLeftPct', { v: clamp(Math.round(Number(ex.remainingPercent) || 0), 0, 100) }),
        kind: 'r'
      });
    }
  }
  for (const c of activeCards) {
    if (!c.expiresAt) continue;
    events.push({
      t: c.expiresAt,
      title: T('uiCardsExpireEvent', { n: c.count }),
      sub: c.title,
      kind: c.expiresAt - now < 3 * 86_400_000 ? 'w' : 'c'
    });
  }
  events.sort((a, b) => a.t - b.t);

  const officialBtn = provider === 'claude'
    ? `<button type="button" class="lk" data-open-url="https://claude.ai/settings/usage">${escapeHtml(T('openOfficialUsage'))}${ICONS.go}</button>`
    : '';
  const timelineHtml = events.length
    ? `<div class="sh"><b>${escapeHtml(T('uiComingUp'))}</b>${officialBtn}</div><ol class="tl">${events.map((ev) => {
      const d = new Date(Math.round(ev.t / 60_000) * 60_000);
      return `<li class="${ev.kind}"><time>${escapeHtml(formatMonthDay(d.getTime()))}<small>${escapeHtml(`${formatWeekdayShort(d)} ${formatShortTime(d)}`)}</small></time><i></i><span>${escapeHtml(ev.title)}<small>${escapeHtml(ev.sub)}</small></span><em>${escapeHtml(formatRelativeAfter(ev.t))}</em></li>`;
    }).join('')}</ol>`
    : (officialBtn ? `<div class="sh"><b>${escapeHtml(T('uiComingUp'))}</b>${officialBtn}</div>` : '');
  updateHtml(els.resetSchedule, timelineHtml);
}

function formatRadarUsd(c) {
  const n = Number(c);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 0.1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(4)}`;
}

function formatRadarDuration(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '—';
  if (s < 60) {
    const v = Math.max(1, Math.round(s));
    return lang === 'en-US' ? `${v} s` : lang === 'ja-JP' ? `${v}秒` : `${v} 秒`;
  }
  const m = s / 60;
  const txt = m.toFixed(s < 600 ? 1 : 0);
  return lang === 'en-US' ? `${txt} min` : lang === 'ja-JP' ? `${txt}分` : `${txt} 分钟`;
}

function formatRadarMetaLine(item) {
  const cost = CHARTS.radarAverageCost(item);
  const sec = CHARTS.radarAverageSeconds(item);
  const costStr = formatRadarUsd(cost);
  const secStr = formatRadarDuration(sec);
  if (lang === 'en-US') return `${costStr} · ${secStr} per task`;
  if (lang === 'ja-JP') return `1問 ${costStr} · ${secStr}`;
  return `每题 ${costStr} · ${secStr}`;
}

function radarDegradationCheck(items) {
  const changes = (items || []).map((item) => {
    const series = Array.isArray(item?.recentScores)
      ? item.recentScores.filter((s) => s?.score !== null && s?.score !== undefined && Number.isFinite(Number(s.score)))
      : [];
    if (series.length < 2) return null;
    const delta = Number(series[series.length - 1].score) - Number(series[0].score);
    return { item, delta };
  }).filter(Boolean);
  if (!changes.length) return null;
  const worst = changes.reduce((a, b) => (b.delta < a.delta ? b : a));
  if (worst.delta <= -2) {
    return {
      level: worst.delta <= -5 ? 'warning' : 'watch',
      model: worst.item.modelLabel || worst.item.label || 'Model',
      drop: Math.abs(worst.delta).toFixed(1)
    };
  }
  return null;
}

function resolveRadarNotice(radarState, items) {
  const radar = radarState?.data;
  if (!radar) return null;
  if (radarState?.status === 'error') {
    // 提示条始终用本地化文案，不把底层英文解析报错原文吐给用户
    return { tone: 'bad', text: T('uiNoticeRadarFailed'), action: T('uiRetry'), actionAttr: 'data-notice-action="retry"' };
  }
  const updatedRaw = radar.modelIq?.updatedAt || radar.modelIq?.latestDate || radar.monitoredAt;
  const ts = Date.parse(updatedRaw);
  if (Number.isFinite(ts) && Date.now() - ts > 72 * 3_600_000) {
    return { tone: 'bad', text: T('uiNoticeRadarStale', { date: formatMonthDay(ts) }), action: '', actionAttr: '' };
  }
  if (radar.modelIq?.partial) {
    return {
      tone: '',
      text: T('uiNoticeRadarPartial', {
        done: Number(radar.modelIq.receivedCount) || items.length,
        total: Number(radar.modelIq.requestedCount) || items.length
      }),
      action: '',
      actionAttr: ''
    };
  }
  const deg = radarDegradationCheck(items);
  if (deg && (deg.level === 'watch' || deg.level === 'warning')) {
    return { tone: 'bad', text: T('uiNoticeRadarDrop', { name: deg.model, pts: deg.drop }), action: '', actionAttr: '' };
  }
  return null;
}

function todayModelsBlock(activity) {
  const days30 = buildLast30Days(activity);
  const today = days30[days30.length - 1];
  if (!today || !(today.tokens > 0)) {
    return `<div class="sh"><b>${escapeHtml(T('uiTodayModels'))}</b></div><p class="nt">${escapeHtml(T('uiNoUsage'))}</p>`;
  }
  const view = CARDS.buildView('week', activity || {});
  const series = CARDS.seriesFor(view);
  const list = CARDS.dayModelsForChart(today, series, lang, isDarkMode());
  const summary = `${CHARTS.formatAmount(today.tokens, shortLang())}${today.costUsd > 0 ? ` · ≈${formatCostUsd(today.costUsd)}` : ''}`;
  const items = list.map((m) => ({
    name: m.label,
    ratio: m.tokens / today.tokens,
    right: CHARTS.formatAmount(m.tokens, shortLang()),
    slot: m.slot,
    color: `var(--series-color, ${m.color})`
  }));
  return `<div class="sh"><b>${escapeHtml(T('uiTodayModels'))}</b><small>${escapeHtml(summary)}</small></div>${barsRowsHtml(items)}`;
}

function radarSelectionContext(state, provider) {
  const slices = activeSlices(state, provider);
  const radarState = slices.radar || {};
  const radar = radarState.data;
  const rawItems = Array.isArray(radar?.modelIq?.items) ? radar.modelIq.items : [];
  const items = rawItems.filter((item) => item && !item.catalogOnly && Number.isFinite(Number(item.score ?? item.s)));
  const scoreMode = radar?.modelIq?.scoreMode || null;
  const standard150 = CHARTS.isStandard150ScoreMode(scoreMode);
  const goal = radarGoalByProvider[provider] || 'smart';
  const savedSel = radarSelectedByProvider[provider] || null;
  const matchSel = savedSel
    ? items.find((i) => (i.modelLabel || i.n) === savedSel.n && (i.reasoningEffort || i.e) === savedSel.e)
    : null;
  const selected = matchSel || CHARTS.recommendRadarItem(items, goal, { scoreMode }) || items[0] || null;
  const families = CHARTS.radarFamilies(items, selected, { scoreMode, all: false });
  const allFamilies = CHARTS.radarFamilies(items, selected, { scoreMode, all: true });
  const currentFamily = selected ? allFamilies.find((f) => f.n === (selected.modelLabel || selected.n)) : null;
  return { slices, radarState, radar, items, scoreMode, standard150, goal, manualSelected: Boolean(matchSel), selected, families, allFamilies, currentFamily };
}

function renderRadarPage(state, provider) {
  const ctx = radarSelectionContext(state, provider);
  const { slices, radarState, radar, items, scoreMode, standard150, goal, manualSelected, selected, currentFamily } = ctx;
  const sourceUrl = radar?.sourceUrl || 'https://codexradar.com/';

  if (!radar || radarState.errorCode === RADAR_PAUSED_CODE || !items.length || !selected) {
    if (els.radarNotice) {
      els.radarNotice.hidden = true;
      updateHtml(els.radarNotice, '');
    }
    updateHtml(els.radarHero, `<div class="cn"><h3>${escapeHtml(T('uiRadarNoData'))}</h3><p>${escapeHtml(T('uiRadarOfflineHint'))}</p><button type="button" data-open-url="${escapeHtml(sourceUrl)}">${escapeHtml(T('uiOpenRadarSiteShort'))}</button></div>`);
    updateHtml(els.radarContent, `<div class="scr">${todayModelsBlock(slices.activity?.data)}</div>`);
    return;
  }

  // 色块：目标切换 + 额度折算链接 + 选中型号大分数 + 四题风筝图（旧分制无 taskScores 时显示样本覆盖）
  const goals = [['smart', T('uiSmartest')], ['value', T('uiBestValue')], ['fast', T('uiFastest')]];
  const goalBar = `<div class="gl">${goals.map(([g, label]) => `<button type="button" data-goal="${g}" class="${goal === g && !manualSelected ? 'on' : ''}">${escapeHtml(label)}</button>`).join('')}<span class="sp"></span><button type="button" class="lk" data-go="worth">${escapeHtml(T('uiQuotaValue'))}${ICONS.go}</button></div>`;
  const scoreVal = Number(selected.score ?? selected.s);
  const scoreUnit = standard150 ? '<span class="u">/150</span>' : '';
  const effort = selected.reasoningEffort || selected.e || '';
  const kiteSvg = CHARTS.kiteChart(selected, { lang: shortLang(), phone: false });
  const fallbackRight = !kiteSvg && (selected.tasks || selected.passed != null)
    ? `<div class="rl" style="align-items:flex-end;justify-content:center;font-size:12px;color:rgba(255,255,255,.88)"><span>${escapeHtml(`${selected.passed ?? '-'}/${selected.tasks ?? '-'}`)}</span><small>${escapeHtml(selected.wallTimeHuman || '')}</small></div>`
    : '';
  const heroHtml = `${goalBar}<div class="rd"><div class="rl"><div class="rn"><b>${escapeHtml(selected.modelLabel || selected.n)}</b>${effort ? `<span class="chip">${escapeHtml(effort)}</span>` : ''}</div><div class="n big">${escapeHtml(scoreVal.toFixed(0))}${scoreUnit}</div><div class="r">${escapeHtml(formatRadarMetaLine(selected))}</div></div>${kiteSvg || fallbackRight}</div>`;
  updateHtml(els.radarHero, heroHtml);

  // 提示条（扣选型图高度）
  const note = resolveRadarNotice(radarState, items);
  let noteH = 0;
  if (els.radarNotice) {
    if (note) {
      noteH = NOTICE_HEIGHT;
      els.radarNotice.hidden = false;
      const actBtn = note.action ? `<button type="button" ${note.actionAttr}>${escapeHtml(note.action)}</button>` : '';
      updateHtml(els.radarNotice, `<div class="nb ${note.tone}" role="status"><i></i><span>${escapeHtml(note.text)}</span>${actBtn}</div>`);
    } else {
      els.radarNotice.hidden = true;
      updateHtml(els.radarNotice, '');
    }
  }

  // 选型图 + 六个强度档 + 省钱提示底行
  const mapH = Math.max(120, DESK_RADAR_H - noteH);
  const mapHtml = CHARTS.radarMapChart({ items, scoreMode }, {
    width: DESK_CHART_W,
    height: mapH,
    lang: shortLang(),
    goal,
    selected,
    scoreMode
  });

  const famItems = currentFamily?.it || [selected];
  const stepsHtml = CHARTS.RADAR_EFFORTS.map((ef) => {
    const it = famItems.find((x) => (x.reasoningEffort || x.e) === ef);
    if (!it) return '';
    const sc = Number(it.score ?? it.s);
    const barPct = standard150 ? clamp(((sc - 38) / 112) * 100, 6, 100) : clamp((sc / 100) * 100, 6, 100);
    const isSel = (it.modelLabel || it.n) === (selected.modelLabel || selected.n) && ef === effort;
    const itKey = `${it.modelLabel || it.n}|${ef}`;
    return `<button type="button" data-it="${escapeHtml(itKey)}" class="${isSel ? 'on' : ''}"><span><i style="height:${barPct.toFixed(1)}%"></i></span><b>${escapeHtml(sc.toFixed(0))}</b><small>${escapeHtml(ef)}</small></button>`;
  }).join('');

  const tipData = CHARTS.radarSavingsTip(famItems, selected);
  let tipHtml = escapeHtml(T('uiNoCheaperLevel'));
  if (tipData) {
    const efBold = `<b>${escapeHtml(tipData.effort)}</b>`;
    if (tipData.scoreDiff > 0.05) {
      tipHtml = T('uiTryLowerDiff', { effort: '__EF__', diff: tipData.scoreDiff.toFixed(1), pct: tipData.savePct })
        .replace('__EF__', efBold);
    } else {
      tipHtml = T('uiTrySameScore', { effort: '__EF__', pct: tipData.savePct })
        .replace('__EF__', efBold);
    }
  }
  const hasTasks = Boolean(kiteSvg);
  const bottomLink = hasTasks ? T('uiByTask') : T('detailsShort');

  const bodyHtml = `<div class="rh"><b>${escapeHtml(T('uiCostVsScore'))}</b><small>${escapeHtml(T('uiTopLeftBest'))}</small><span class="sp"></span><button type="button" class="lk" data-go="models">${escapeHtml(T('uiAllModels'))}${ICONS.go}</button></div>`
    + mapHtml
    + `<div class="ef">${stepsHtml}</div>`
    + `<button type="button" class="dy" data-go="model"><span class="sp">${tipHtml}</span>${escapeHtml(bottomLink)}${ICONS.go}</button>`;
  updateHtml(els.radarContent, bodyHtml);
}

function radarModelsSheetHtml(state, animate) {
  const provider = state.provider || 'codex';
  const ctx = radarSelectionContext(state, provider);
  const { radar, selected, families, allFamilies } = ctx;
  if (!selected) return overlayShell(T('uiAllModels'), `<p class="nt">${escapeHtml(T('uiRadarNoData'))}</p>`, { animate });
  const axis = radarAxisByProvider[provider] || 's';
  const showAll = Boolean(radarShowAllByProvider[provider]);
  const shown = showAll ? allFamilies : families;
  const rest = Math.max(0, allFamilies.length - families.length);

  const cellVal = (it) => {
    if (axis === 'c') {
      const c = CHARTS.radarAverageCost(it);
      return c == null ? '—' : c.toFixed(c >= 0.01 ? 2 : 3);
    }
    if (axis === 't') {
      const t = CHARTS.radarAverageSeconds(it);
      return t == null ? '—' : (t / 60).toFixed(t < 600 ? 1 : 0);
    }
    return Number(it.score ?? it.s).toFixed(0);
  };
  const cellDepth = (it) => {
    if (axis === 'c') {
      const c = CHARTS.radarAverageCost(it) ?? 99;
      return [1, 0.4, 0.12, 0.03].filter((k) => c <= k).length + 1;
    }
    if (axis === 't') {
      const t = CHARTS.radarAverageSeconds(it) ?? 9999;
      return [600, 300, 150, 80].filter((k) => t <= k).length + 1;
    }
    const s = Number(it.score ?? it.s) || 0;
    return [90, 110, 125, 140].filter((k) => s >= k).length + 1;
  };
  const selName = selected.modelLabel || selected.n;
  const selEff = selected.reasoningEffort || selected.e;
  const rowsHtml = shown.map((f) => {
    const shortN = f.n.replace(/^GPT-/, '');
    const cells = CHARTS.RADAR_EFFORTS.map((ef) => {
      const it = f.it.find((x) => (x.reasoningEffort || x.e) === ef);
      if (!it) return '<span class="na"></span>';
      const isSel = f.n === selName && ef === selEff;
      const v = cellVal(it);
      return `<button type="button" data-it="${escapeHtml(`${f.n}|${ef}`)}" data-v="${cellDepth(it)}" class="${isSel ? 'on' : ''}" aria-label="${escapeHtml(`${f.n} ${ef} ${v}`)}">${escapeHtml(v)}</button>`;
    }).join('');
    return `<b class="${f.n === selName ? 'on' : ''}">${escapeHtml(shortN)}</b>${cells}`;
  }).join('');

  const metrics = [['s', T('uiScoreLabel')], ['c', T('iqColumnCost')], ['t', T('iqColumnTime')]];
  const headHtml = `<b>${escapeHtml(T('uiAllModels'))}</b><span class="sg">${metrics.map(([k, label]) => `<button type="button" data-axis="${k}" class="${axis === k ? 'on' : ''}">${escapeHtml(label)}</button>`).join('')}</span>`;
  const hint = axis === 'c' ? T('uiMatrixHintCost') : axis === 't' ? T('uiMatrixHintTime') : T('uiMatrixHintScore');
  const toggleBtn = rest > 0 || showAll
    ? `<button type="button" data-radar-all>${escapeHtml(showAll ? T('uiHideOlderModels') : T('uiShowOlderModels', { n: rest }))}</button>`
    : '';
  const sourceUrl = radar?.sourceUrl || 'https://codexradar.com/';

  const body = `<div class="mt"><span></span>${CHARTS.RADAR_EFFORTS.map((e) => `<small>${escapeHtml(e)}</small>`).join('')}${rowsHtml}</div>`
    + `<div class="mf"><span>${escapeHtml(hint)}</span>${toggleBtn}</div>`
    + `<button type="button" class="lk ex" data-open-url="${escapeHtml(sourceUrl)}">${escapeHtml(T('openRadarSite'))}${ICONS.go}</button>`;
  return overlayShell('', body, { headHtml, animate });
}

function radarModelSheetHtml(state, animate) {
  const provider = state.provider || 'codex';
  const ctx = radarSelectionContext(state, provider);
  const { radar, selected } = ctx;
  if (!selected) return overlayShell(T('uiByTask'), `<p class="nt">${escapeHtml(T('uiRadarNoData'))}</p>`, { cls: 'small', animate });
  const title = `${selected.modelLabel || selected.n} · ${selected.reasoningEffort || selected.e || ''}`;
  const scoreVal = Number(selected.score ?? selected.s);
  const topFacts = factsHtml([
    [T('uiTotalScore'), escapeHtml(scoreVal.toFixed(1))],
    [T('uiCostPerTask'), escapeHtml(formatRadarUsd(CHARTS.radarAverageCost(selected)))],
    [T('uiTimePerTask'), escapeHtml(formatRadarDuration(CHARTS.radarAverageSeconds(selected)))]
  ]);
  const taskDefs = [
    { key: 'combined', label: T('iqTaskCombined'), max: 60 },
    { key: 'pompeii', label: T('iqTaskPompeii'), max: 45 },
    { key: 'pelican', label: T('iqTaskPelican'), max: 22.5 },
    { key: 'candy', label: T('iqTaskCandy'), max: 22.5 }
  ];
  let tasksHtml = '';
  if (Array.isArray(selected.taskScores) && selected.taskScores.length >= 4) {
    const byKey = new Map(selected.taskScores.map((t) => [String(t.key || '').toLowerCase(), t]));
    tasksHtml = `<div class="sh"><b>${escapeHtml(T('uiFourTasks'))}</b></div>` + taskDefs.map((def, i) => {
      const found = byKey.get(def.key) || selected.taskScores[i];
      const max = Number(found?.max) || def.max;
      const pts = Math.max(0, Number(found?.points) || 0);
      const pct = clamp((pts / max) * 100, 0, 100).toFixed(1);
      const ptsText = Number.isInteger(pts) ? String(pts) : pts.toFixed(1).replace(/\.0$/, '');
      return `<div class="wr1"><span>${escapeHtml(def.label)}</span><u><i style="width:${pct}%"></i></u><b>${escapeHtml(ptsText)}<small>/${escapeHtml(String(max))}</small></b></div>`;
    }).join('');
  }
  const roundDate = formatMonthDay(radar?.modelIq?.roundTestedAt || radar?.modelIq?.updatedAt || Date.now());
  const note = `<p class="nt">${escapeHtml(T('uiRadarBatchNote', { date: roundDate }))}</p>`;
  return overlayShell(title, topFacts + tasksHtml + note, { cls: 'small', animate });
}

function radarWorthSheetHtml(state, slices, animate) {
  const radar = slices.radar?.data;
  const rawRows = Array.isArray(radar?.quotaRadar?.rows) ? radar.quotaRadar.rows : [];
  const tiers = rawRows
    .map((r) => ({ tier: String(r.tier || ''), value: Number(r.seven_d) }))
    .filter((r) => r.tier && Number.isFinite(r.value) && r.value > 0)
    .sort((a, b) => a.value - b.value);
  const maxVal = tiers.length ? tiers[tiers.length - 1].value : 1;
  const squares = tiers.length
    ? `<div class="wq">${tiers.map((t) => {
      const side = Math.max(16, Math.round(Math.sqrt(t.value / maxVal) * 104));
      return `<div><i style="width:${side}px;height:${side}px"></i><b>$${escapeHtml(Math.round(t.value).toLocaleString('en-US'))}</b><small>${escapeHtml(t.tier)}</small></div>`;
    }).join('')}</div>`
    : `<p class="nt">${escapeHtml(T('uiRadarNoData'))}</p>`;
  const updatedDate = formatMonthDay(radar?.quotaRadar?.updatedAt || Date.now());
  const note = `<p class="nt">${escapeHtml(T('uiQuotaValueNote', { date: updatedDate }))}</p>`;
  return overlayShell(T('uiWeeklyQuotaDollars'), squares + note + todayModelsBlock(slices.activity?.data), { animate });
}

// ---- 五个明细页（单日、单月、额度、周报、数据状态；从底下升上来，Esc 或 × 关闭，窗口不变高） ----

function factsHtml(items) {
  return `<dl class="fc">${items.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
}

function barsRowsHtml(items) {
  if (!items.length) return '';
  const maxRatio = Math.max(0.0001, ...items.map((r) => Number(r.ratio) || 0));
  return `<div class="rw2">${items.map((r) => {
    const w = Math.max(2, ((Number(r.ratio) || 0) / maxRatio) * 100).toFixed(1);
    const pct = Math.round((Number(r.share ?? r.ratio) || 0) * 100);
    const bgStyle = r.color ? `;background:${escapeHtml(r.color)}` : '';
    const barCls = r.slot ? ` class="series-${escapeHtml(r.slot)}"` : '';
    return `<div><span>${escapeHtml(r.name)}</span><u><i${barCls} style="width:${w}%${bgStyle}"></i></u><small>${pct}%</small><b>${escapeHtml(r.right)}</b></div>`;
  }).join('')}</div>`;
}

function modelsBreakdownBlock(totals, series, provider) {
  const day = { tokens: totals?.tokens || 0, models: totals?.models || [] };
  if (!(day.tokens > 0)) return '';
  const dark = isDarkMode();
  const list = CARDS.dayModelsForChart(day, series, lang, dark);
  if (!list.length) return '';
  const bar = `<div class="sbr">${list.map((m) => `<i class="series-${escapeHtml(m.slot)}" style="flex:${(m.tokens / day.tokens).toFixed(4)};background:var(--series-color, ${escapeHtml(m.color)})"></i>`).join('')}</div>`;
  const hasCowork = list.some((m) => /^glaudex:cowork-estimate/.test(m.id));
  const hasChatWork = Number(totals.chatWorkTokens) > 0;
  const rows = `<div class="ml">${list.map((m) => {
    const pct = Math.round((m.tokens / day.tokens) * 100);
    const est = /^glaudex:cowork-estimate/.test(m.id) || (hasChatWork && m.id === 'glaudex:chat-work');
    return `<div><i class="series-${escapeHtml(m.slot)}" style="background:var(--series-color, ${escapeHtml(m.color)})"></i><span>${escapeHtml(m.label)}</span><small>${pct}%</small><b>${est ? '≈' : ''}${escapeHtml(CHARTS.formatAmount(m.tokens, shortLang()))}</b></div>`;
  }).join('')}</div>`;
  const notes = [];
  if (hasChatWork) notes.push(CARDS.text(lang, 'chatWorkNote'));
  if (hasCowork) {
    const pts = Number(totals.cloudPoints || 0);
    notes.push(pts > 0 ? CARDS.text(lang, 'cloudEquivalent', { n: Number(pts.toFixed(2)) }) : CARDS.text(lang, 'coworkNote'));
  }
  void provider;
  return `<div class="sh"><b>${escapeHtml(T('uiByModel'))}</b></div>${bar}${rows}${notes.map((n) => `<p class="nt">${escapeHtml(n)}</p>`).join('')}`;
}

function overlayShell(title, body, { cls = '', headHtml = '', animate = false } = {}) {
  const anim = animate && !reduceMotion.matches ? ' rise' : '';
  return `<div class="over ${cls}${anim}" role="dialog" aria-modal="true"><div class="oh">${headHtml || `<b>${escapeHtml(title)}</b>`}<span class="sp"></span><button type="button" class="ico" data-close aria-label="${escapeHtml(T('uiClose'))}">${ICONS.x}</button></div><div class="scr">${body}</div></div>`;
}

function dayDetailSheetHtml(state, slices, animate) {
  const provider = state.provider || 'codex';
  const activity = slices.activity?.data || {};
  const usage = slices.usage?.data;
  const days30 = buildLast30Days(activity);
  const idx = Math.max(0, days30.findIndex((d) => d.day === (activeTokenDay || days30[days30.length - 1].day)));
  const d = days30[idx] || days30[days30.length - 1];
  const dateObj = new Date(`${d.day}T00:00:00`);
  const titleText = lang === 'en-US'
    ? `${formatWeekdayShort(dateObj)} ${formatMonthDay(d.day)}`
    : lang === 'ja-JP'
      ? `${formatMonthDay(d.day)}（${formatWeekdayShort(dateObj)}）`
      : `${formatMonthDay(d.day)} ${formatWeekdayShort(dateObj)}`;
  const headHtml = `<button type="button" class="ico" data-step="-1"${idx <= 0 ? ' disabled' : ''} aria-label="${escapeHtml(T('uiPrevDay'))}">${ICONS.bk}</button><b>${escapeHtml(titleText)}</b><button type="button" class="ico" data-step="1"${idx >= days30.length - 1 ? ' disabled' : ''} aria-label="${escapeHtml(T('uiNextDay'))}">${ICONS.fw}</button>`;

  const chatCount = Number(activity.chatDays?.[d.day]) || 0;
  if (!(d.tokens > 0)) {
    const emptyNote = `<p class="nt" style="margin-top:40px;text-align:center">${escapeHtml(T('uiNoUsageDay'))}</p>`;
    const chatNote = chatCount > 0 ? `<p class="nt" style="text-align:center">${escapeHtml(CARDS.text(lang, 'chatCount', { n: chatCount }))}</p>` : '';
    return overlayShell('', emptyNote + chatNote, { headHtml, animate });
  }

  const view = CARDS.buildView('month', activity);
  const series = CARDS.seriesFor(view);
  const hoursArr = Array.isArray(d.hours) && d.hours.length === 24 ? d.hours : null;
  const maxHr = hoursArr ? Math.max(...hoursArr, 0) : 0;
  const peakHr = maxHr > 0 ? hoursArr.indexOf(maxHr) : -1;
  const hoursSvg = CARDS.hoursHtml(d, {
    lang,
    windows: activity.fiveHourWindows || [],
    fiveHourUnlimited: Boolean(usage?.fiveHourUnlimited || activity.fiveHourUnlimited),
    width: DESK_CHART_W,
    dark: isDarkMode()
  });

  const projects = (Array.isArray(d.projects) ? d.projects : []).filter((p) => Number(p?.tokens) > 0);
  const projTotal = projects.reduce((sum, p) => sum + Number(p.tokens || 0), 0) || 1;
  const projBlock = projects.length
    ? `<div class="sh"><b>${escapeHtml(T('uiByProject'))}</b></div>${barsRowsHtml(projects.map((p) => ({
      name: p.other > 0 ? CARDS.text(lang, 'attrOther', { n: p.other }) : (p.name || CARDS.text(lang, 'attrUnknown')),
      ratio: Number(p.tokens) / projTotal,
      right: p.costUsd != null ? formatCostUsd(p.costUsd) : CHARTS.formatAmount(p.tokens, shortLang())
    })))}`
    : '';

  const notes = [];
  if (d.unpricedTokens > 0) {
    notes.push(T('costUnpriced', {
      v: I18N.formatTokenCount(lang, d.unpricedTokens),
      models: (d.unpricedModels || []).slice(0, 2).map((m) => (m === '?' ? T('modelUnknown') : formatModelName(m))).join(' / ')
    }));
  }
  if (activity.pricingAsOf) notes.push(T('costHint', { date: formatMonthDay(activity.pricingAsOf) }));

  const costText = `≈${CARDS.formatCostRange(d)}`;
  const body = `<div class="hd1">${formatBigAmount(d.tokens, ' token')}</div>`
    + factsHtml([
      [T('uiInOut'), escapeHtml(CHARTS.formatAmount(d.ioTokens, shortLang()))],
      [T('uiCacheHits'), hitRateHtml(d.cachedInputTokens, d.inputTokens, provider)],
      [T('uiSessions'), escapeHtml(String(d.threads || 0))],
      [CARDS.text(lang, 'recapCost'), escapeHtml(costText)]
    ])
    + (hoursSvg ? `<div class="sh"><b>${escapeHtml(CARDS.text(lang, 'hoursTitle'))}</b>${peakHr >= 0 ? `<small>${escapeHtml(T('uiPeakRange', { a: peakHr, b: peakHr + 1 }))}</small>` : ''}</div>${hoursSvg}` : '')
    + modelsBreakdownBlock(d, series, provider)
    + (chatCount > 0 ? `<p class="nt">${escapeHtml(CARDS.text(lang, 'chatCount', { n: chatCount }))}</p>` : '')
    + projBlock
    + notes.map((n) => `<p class="nt">${escapeHtml(n)}</p>`).join('');

  return overlayShell('', body, { headHtml, animate });
}

function monthDetailSheetHtml(state, slices, animate) {
  const provider = state.provider || 'codex';
  const activity = slices.activity?.data || {};
  const view = CARDS.buildView('year', activity);
  const buckets = view.buckets || [];
  if (!buckets.length) {
    return overlayShell(T('uiLastYear'), `<p class="nt">${escapeHtml(T('uiNoUsage'))}</p>`, { animate });
  }
  const lastYm = buckets[buckets.length - 1].start.slice(0, 7);
  const curYm = (activeTokenMonth && buckets.some((b) => b.start.slice(0, 7) === activeTokenMonth)) ? activeTokenMonth : lastYm;
  const idx = Math.max(0, buckets.findIndex((b) => b.start.slice(0, 7) === curYm));
  const bucket = buckets[idx];
  const prevYm = idx > 0 ? buckets[idx - 1].start.slice(0, 7) : '';
  const nextYm = idx < buckets.length - 1 ? buckets[idx + 1].start.slice(0, 7) : '';
  const headHtml = `<button type="button" class="ico" data-month="${escapeHtml(prevYm)}"${prevYm ? '' : ' disabled'} aria-label="${escapeHtml(T('uiPrevMonth'))}">${ICONS.bk}</button><b>${escapeHtml(monthShortName(curYm))}</b><button type="button" class="ico" data-month="${escapeHtml(nextYm)}"${nextYm ? '' : ' disabled'} aria-label="${escapeHtml(T('uiNextMonth'))}">${ICONS.fw}</button>`;

  const own = bucket.totals;
  const series = CARDS.seriesFor(view);
  const notes = [
    own.unpricedTokens > 0 ? T('costUnpriced', {
      v: I18N.formatTokenCount(lang, own.unpricedTokens),
      models: (own.unpricedModels || []).slice(0, 2).map((m) => formatModelName(m)).join(' / ')
    }) : '',
    CARDS.historyNote(view, lang),
    view.pricingAsOf ? T('costHint', { date: formatMonthDay(view.pricingAsOf) }) : ''
  ].filter(Boolean);

  const body = !(own.tokens > 0)
    ? `<p class="nt" style="margin-top:40px;text-align:center">${escapeHtml(T('uiNoUsage'))}</p>`
    : `<div class="hd1">${formatBigAmount(own.tokens, ' token')}</div>`
      + factsHtml([
        [T('uiInOut'), escapeHtml(CHARTS.formatAmount(own.ioTokens, shortLang()))],
        [T('uiCacheHits'), hitRateHtml(own.cachedInputTokens, own.inputTokens, provider)],
        [T('uiActiveDays'), escapeHtml(T('uiActiveDaysRatio', { n: own.activeDays, total: own.dayCount }))],
        [CARDS.text(lang, 'recapCost'), escapeHtml(`≈${CARDS.formatCostRange(own)}`)]
      ])
      + modelsBreakdownBlock(own, series, provider)
      + notes.map((n) => `<p class="nt">${escapeHtml(n)}</p>`).join('');

  return overlayShell('', body, { headHtml, animate });
}

function quotaDetailSheetHtml(state, slices, animate) {
  const provider = state.provider || 'codex';
  const usage = slices.usage?.data;
  const activityWindows = slices.activity?.data?.windows || {};
  const fiveOptions = usage && !usage.fiveHourUnlimited ? buildQuotaCardOptions(usage, provider, 'fiveHour', activityWindows) : [];
  const weekOptions = usage ? buildQuotaCardOptions(usage, provider, 'week', activityWindows) : [];
  const { option: activeFive } = resolveQuotaOption(fiveOptions, provider, 'fiveHour');
  const { option: activeWeek } = resolveQuotaOption(weekOptions, provider, 'week');

  const fiveAct = activeFive ? activeFive.activityWindow : activityWindows.fiveHour;
  const weekAct = activeWeek ? activeWeek.activityWindow : activityWindows.week;
  const fmtAmt = (v) => (Number(v) > 0 ? CHARTS.formatAmount(v, shortLang()) : '—');
  const tableRows = [
    [T('uiLast5h'), fmtAmt(fiveAct?.tokens), fmtAmt(fiveAct?.ioTokens), fiveAct ? hitRateHtml(fiveAct.cachedInputTokens, fiveAct.inputTokens, provider) : '—'],
    [T('uiThisWeek'), fmtAmt(weekAct?.tokens), fmtAmt(weekAct?.ioTokens), weekAct ? hitRateHtml(weekAct.cachedInputTokens, weekAct.inputTokens, provider) : '—']
  ];
  const tableHtml = `<table class="tb"><tr><th></th><th>${escapeHtml(T('uiTotal'))}</th><th>${escapeHtml(T('uiInOut'))}</th><th>${escapeHtml(T('uiHitsShort'))}</th></tr>${tableRows.map((r) => `<tr><th>${escapeHtml(r[0])}</th><td>${escapeHtml(r[1])}</td><td>${escapeHtml(r[2])}</td><td>${r[3]}</td></tr>`).join('')}</table>`;

  const isExtra = PROVIDERS.HARNESS_IDS.includes(provider);
  let goBlock = '';
  let srcBlock = '';
  const notes = [];

  if (isExtra) {
    notes.push(T('uiExtraLocalOnlyNote'));
  } else if (activeWeek?.window) {
    const surfaces = activeWeek.id === 'main' ? (usage?.surfaceBreakdown || null) : null;
    const attr = CARDS.attributionModel(activeWeek.window, weekAct, { surfaces });
    if (attr?.ready && attr.rows.length) {
      const unitStr = attr.perPointUsd != null
        ? `1% ≈ ${formatCostUsd(attr.perPointUsd)}${attr.tokensPerPoint ? ` · ${CHARTS.formatAmount(attr.tokensPerPoint, shortLang())} token` : ''}`
        : '';
      const goItems = attr.rows.filter((r) => r.points > 0).map((r) => ({
        name: r.cloud ? CARDS.text(lang, 'modelCoworkEstimate') : r.other > 0 ? CARDS.text(lang, 'attrOther', { n: r.other }) : (r.name || CARDS.text(lang, 'attrUnknown')),
        ratio: r.points / Math.max(1, attr.usedPercent || 100),
        share: r.points / 100,
        right: r.cloud ? CARDS.text(lang, 'surfOfficial') : (r.costUsd != null ? formatCostUsd(r.costUsd) : CARDS.formatPoints(r.points))
      }));
      if (goItems.length) {
        goBlock = `<div class="sh"><b>${escapeHtml(T('uiWhereWeekWent'))}</b>${unitStr ? `<small>${escapeHtml(unitStr)}</small>` : ''}</div>${barsRowsHtml(goItems)}`;
      }
      notes.push(CARDS.text(lang, attr.cloudPoints > 0 ? 'attrNoteCloud' : 'attrNote'));
    } else if (attr && !attr.ready) {
      notes.push(CARDS.text(lang, attr.unpricedOnly ? 'attrUnpriced' : 'attrTooLittle'));
    }

    // 从哪个入口用的（Claude 官方 surfaceBreakdown 或 Codex 日报拆分）
    if (surfaces?.rows?.length) {
      const localRow = surfaces.rows.find((r) => r.key === 'claude_code');
      const cloudParts = surfaces.rows.filter((r) => r.key !== 'claude_code');
      const cloudLimit = cloudParts.reduce((s, r) => s + (Number(r.limitPercent) || 0), 0);
      const srcItems = [];
      if (localRow && Number(localRow.limitPercent) > 0) {
        srcItems.push({ name: 'Claude Code', ratio: localRow.limitPercent / 100, right: T('uiOfWeekShort') });
      }
      if (cloudLimit > 0) {
        srcItems.push({ name: CARDS.text(lang, 'modelCoworkEstimate'), ratio: cloudLimit / 100, right: T('uiOfWeekShort') });
      }
      if (srcItems.length) {
        srcBlock = `<div class="sh"><b>${escapeHtml(T('uiByEntryPoint'))}</b></div>${barsRowsHtml(srcItems)}`;
      }
    } else if (provider === 'codex' && weekAct?.codexBreakdown?.rows?.length) {
      const cb = weekAct.codexBreakdown;
      const srcItems = cb.rows.filter((r) => Number(r.limitPercent ?? r.sharePercent) > 0).map((r) => ({
        name: r.label || r.key,
        ratio: Number(r.limitPercent ?? r.sharePercent) / 100,
        right: r.limitPercent != null ? T('uiOfWeekShort') : ''
      }));
      if (srcItems.length) {
        srcBlock = `<div class="sh"><b>${escapeHtml(T('uiByEntryPoint'))}</b></div>${barsRowsHtml(srcItems)}`;
        notes.push(CARDS.text(lang, 'codexNote'));
      }
    }
  }

  const planHtml = usage?.planType ? `<p class="nt pl">${escapeHtml(T('uiPlanLine', { plan: formatPlanType(usage.planType) }))}</p>` : '';
  const body = planHtml + tableHtml + goBlock + srcBlock + notes.map((n) => `<p class="nt">${escapeHtml(n)}</p>`).join('');
  return overlayShell(T('uiQuotaDetails'), body, { animate });
}

function reportDetailSheetHtml(state, slices, animate) {
  const provider = state.provider || 'codex';
  const activity = slices.activity?.data || {};
  const view = CARDS.buildRecapView(activity);
  const report = view.report;
  if (!report) {
    return overlayShell(CARDS.text(lang, 'nameRecap'), `<p class="nt">${escapeHtml(CARDS.text(lang, 'recapMissing'))}</p>`, { animate });
  }
  const title = `${CARDS.text(lang, 'nameRecap')} ${formatMonthDay(report.start)}–${formatMonthDay(report.end)}`;
  const change = CARDS.changeInfo(view, lang);
  const deltaStr = change ? `　${change.title}` : '';
  const series = CARDS.seriesFor(view);
  const projects = (report.projects || []).filter((p) => Number(p.tokens) > 0);
  const projTotal = projects.reduce((s, p) => s + Number(p.tokens), 0) || 1;
  const projBlock = projects.length
    ? `<div class="sh"><b>${escapeHtml(T('uiByProject'))}</b></div>${barsRowsHtml(projects.map((p) => ({
      name: p.other > 0 ? CARDS.text(lang, 'attrOther', { n: p.other }) : (p.name || CARDS.text(lang, 'attrUnknown')),
      ratio: Number(p.tokens) / projTotal,
      right: p.costUsd != null ? formatCostUsd(p.costUsd) : CHARTS.formatAmount(p.tokens, shortLang())
    })))}`
    : '';
  const notes = [
    report.unpricedTokens > 0 ? CARDS.text(lang, 'recapUnpriced', { v: I18N.formatTokenCount(lang, report.unpricedTokens) }) : '',
    report.chatActiveDays > 0 ? CARDS.text(lang, 'chatRecap', { n: report.chatActiveDays }) : '',
    CARDS.text(lang, 'recapNote')
  ].filter(Boolean);

  const body = `<div class="hd1">${formatBigAmount(report.tokens, ` token${deltaStr}`)}</div>`
    + factsHtml([
      [T('uiActiveDays'), escapeHtml(T('uiActiveDaysRatio', { n: report.activeDays, total: 7 }))],
      [T('uiCacheHits'), hitRateHtml(report.cachedInputTokens, report.inputTokens, provider)],
      [T('uiSessions'), escapeHtml(String(report.sessions || 0))],
      [CARDS.text(lang, 'recapCost'), escapeHtml(`≈${formatCostUsd(report.costUsd)}`)]
    ])
    + modelsBreakdownBlock(view.totals, series, provider)
    + projBlock
    + notes.map((n) => `<p class="nt">${escapeHtml(n)}</p>`).join('');

  return overlayShell(title, body, { animate });
}

function statusDetailSheetHtml(state, slices, animate) {
  const provider = state.provider || 'codex';
  const usage = slices.usage || {};
  const token = slices.activity || {};
  const radar = slices.radar || {};
  const service = serviceStatusSummary(slices.service);

  const rows = [];
  const held = Boolean(usage.data?.heldAt);
  const usageErr = usage.status === 'error';
  if (usageErr) {
    const detail = Number(usage.retryAt) > Date.now()
      ? T('uiTimeoutRetryDetail', { time: formatShortTime(usage.retryAt) })
      : (usage.error || T('statusUsageFailed'));
    rows.push(['bad', T('radarSubtabQuota'), detail]);
  } else if (held) {
    rows.push(['off', T('radarSubtabQuota'), T('uiHeldStatusDetail', { time: formatShortTime(usage.data.heldAt || usage.fetchedAt) })]);
  } else {
    rows.push(['', T('radarSubtabQuota'), usage.fetchedAt ? formatClock(usage.fetchedAt) : T('statusWaiting')]);
  }

  if (token.status === 'error') rows.push(['bad', 'Token', token.error || T('noTokenData')]);
  else if (token.data?.scanProgress) {
    const pct = Math.floor((token.data.scanProgress.done / Math.max(1, token.data.scanProgress.total)) * 100);
    rows.push(['off', 'Token', `${pct}%`]);
  } else rows.push(['', 'Token', token.fetchedAt ? formatClock(token.fetchedAt) : T('statusWaiting')]);

  if (hasRadar(provider)) {
    const paused = radar.status === 'error' && radar.errorCode === RADAR_PAUSED_CODE;
    if (paused) rows.push(['off', T('tabRadar'), T('radarPaused')]);
    else if (radar.status === 'error') rows.push(['bad', T('tabRadar'), radar.error || T('statusRadarFailed')]);
    else rows.push(['', T('tabRadar'), radar.fetchedAt ? formatShortTime(radar.fetchedAt) : T('statusWaiting')]);
  }

  let extraServiceHtml = '';
  if (service) {
    const isBad = service.level !== 'none' && service.level !== 'maintenance';
    const svcName = T('uiServiceName', { name: provider === 'codex' ? 'OpenAI' : PROVIDER_LABELS[provider] });
    rows.push([isBad ? 'bad' : '', svcName, T(`serviceLevel_${service.level}`)]);
    if (isBad) {
      const comps = (slices.service?.data?.components || []).filter((c) => c.level && c.level !== 'none');
      const incidents = slices.service?.data?.incidents || [];
      const items = [
        ...comps.map((c) => `<li><i class="dot bad"></i>${escapeHtml(c.name)}<small>${escapeHtml(T(`serviceLevel_${SERVICE_LEVEL_TONE[c.level] ? c.level : 'minor'}`))}</small></li>`),
        ...incidents.map((inc) => `<li><i class="dot bad"></i>${escapeHtml(inc.name)}</li>`)
      ].join('');
      extraServiceHtml = (items ? `<ul class="ss">${items}</ul>` : '')
        + (service.home ? `<button type="button" class="lk ex" data-open-url="${escapeHtml(service.home)}">${escapeHtml(T('serviceStatusOpen'))}${ICONS.go}</button>` : '');
    }
  }

  const listHtml = `<ul class="ss">${rows.map(([tone, label, val]) => `<li><i class="dot ${tone}"></i>${escapeHtml(label)}<small>${escapeHtml(val)}</small></li>`).join('')}</ul>${extraServiceHtml}`;
  return overlayShell(T('uiDataStatus'), listHtml, { cls: 'small', animate });
}

function openOverlay(type, extra = {}) {
  activeSheet = { type, ...extra };
  renderOverlay(true);
}

function closeOverlay() {
  if (!activeSheet) return;
  activeSheet = null;
  if (els.sheetOverlay) {
    els.sheetOverlay.hidden = true;
    updateHtml(els.sheetOverlay, '');
  }
}

function renderOverlay(animate = false) {
  if (!activeSheet || !els.sheetOverlay || !currentState) return;
  // 保存当前滚动位置；浮层模板本身不带一次性动画类，避免自动刷新因类名差异触发整块重写把滚动跳回顶部。
  const prevScr = els.sheetOverlay.querySelector('.scr');
  const prevScroll = prevScr ? prevScr.scrollTop : 0;
  const slices = activeSlices(currentState);
  let html = '';
  switch (activeSheet.type) {
    case 'day': html = dayDetailSheetHtml(currentState, slices, false); break;
    case 'month': html = monthDetailSheetHtml(currentState, slices, false); break;
    case 'quota': html = quotaDetailSheetHtml(currentState, slices, false); break;
    case 'report': html = reportDetailSheetHtml(currentState, slices, false); break;
    case 'status': html = statusDetailSheetHtml(currentState, slices, false); break;
    case 'models': html = radarModelsSheetHtml(currentState, false); break;
    case 'model': html = radarModelSheetHtml(currentState, false); break;
    case 'worth': html = radarWorthSheetHtml(currentState, slices, false); break;
    default: html = overlayShell(T('detailsShort'), '', { cls: 'small', animate: false }); break;
  }
  els.sheetOverlay.hidden = false;
  const changed = updateHtml(els.sheetOverlay, html);
  if (animate) {
    const over = els.sheetOverlay.querySelector('.over');
    if (over && !reduceMotion.matches) {
      over.classList.remove('rise');
      void over.offsetWidth;
      over.classList.add('rise');
    }
  } else if (changed && prevScroll > 0) {
    const nextScr = els.sheetOverlay.querySelector('.scr');
    if (nextScr) nextScr.scrollTop = prevScroll;
  }
}

// ---- 悬停提示框（额度燃尽图读数，规划 5.3 节） ----

function showTrendTooltip(text, event) {
  if (!els.chartTooltip) return;
  if (els.chartTooltip.textContent !== text) els.chartTooltip.textContent = text;
  els.chartTooltip.classList.add('visible');
  const size = els.chartTooltip.getBoundingClientRect();
  const margin = 8;
  const x = clamp(event.clientX - size.width / 2, margin, window.innerWidth - size.width - margin);
  const above = event.clientY - size.height - 12;
  const y = clamp(above < margin ? event.clientY + 14 : above, margin, window.innerHeight - size.height - margin);
  els.chartTooltip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

function hideChartTooltip() {
  if (!els.chartTooltip) return;
  els.chartTooltip.classList.remove('visible');
}

// ---- 主渲染入口 ----

function refreshChartInteractions(stateValue, slices) {
  const provider = stateValue.provider || 'codex';
  chartInteractions.refresh(provider, lang, [quotaCardModeVersion, stateValue.usageGeneration?.[provider]], slices.usage);
}

function renderVisibleContent(stateValue, tab, providedSlices = null) {
  const provider = stateValue.provider || 'codex';
  const slices = providedSlices || activeSlices(stateValue, provider);
  if (tab === 'usage') {
    const clockBucket = Math.floor(Date.now() / 30_000);
    renderSection('meters', [slices.usage, slices.activity?.data?.windows, clockBucket, claudeReconnect, quotaCardModeVersion], () => {
      renderMeters(slices.usage, provider, slices.activity);
    });
    renderSection('tokens', [
      slices.usage,
      slices.activity,
      slices.service,
      stateValue.usageHistoryWeek?.[provider],
      activeTokenDay,
      activeTokenMonth,
      tokenRange,
      quotaCardModeVersion,
      clockBucket
    ], () => {
      renderTokenActivity(stateValue, slices);
    });
    refreshChartInteractions(stateValue, slices);
    return;
  }
  if (tab === 'reset') {
    if (hasReset(provider)) {
      renderSection('reset', [slices.usage, stateValue.manualCredits?.[provider], Math.floor(Date.now() / 30_000)], () => {
        renderResetCards(stateValue, provider);
      });
    }
    return;
  }
  if (tab === 'radar' && hasRadar(provider)) {
    renderSection('radar', [slices.radar, slices.activity, slices.service, radarGoalByProvider[provider], radarSelectedByProvider[provider]], () => {
      renderRadarPage(stateValue, provider);
    });
  }
}

function render(state) {
  rangeMarkup.clear();
  const previousProvider = currentState?.provider;
  currentState = state;
  const nextLanguage = I18N.normalizeLanguage(state.language);
  const languageChanged = !previousProvider || lang !== nextLanguage;
  lang = nextLanguage;
  document.documentElement.lang = lang;
  if (languageChanged) applyStaticText();

  const provider = state.provider || 'codex';
  const noRadar = !hasRadar(provider);
  const noReset = !hasReset(provider);
  if (els.radarTab) els.radarTab.hidden = noRadar;
  if (els.resetTab) els.resetTab.hidden = noReset;

  const activeTab = els.panel.dataset.activeTab || 'usage';
  if (previousProvider && previousProvider !== provider) {
    if (creditEditor) closeCreditForm(false);
    setActiveTab('usage', { provider, animate: false, renderContent: false });
  } else if ((noRadar && activeTab === 'radar') || (noReset && activeTab === 'reset')) {
    setActiveTab('usage', { provider, animate: false, renderContent: false });
  } else {
    els.panel.dataset.page = pageAttrForTab(els.panel.dataset.activeTab || 'usage');
  }

  syncProviderUi(provider);
  const slices = activeSlices(state, provider);
  renderHeader(slices);
  renderVisibleContent(state, els.panel.dataset.activeTab || 'usage', slices);
  if (activeSheet) renderOverlay(false);
  queuePanelHeightReport();
}

let pendingRenderState = null;
let renderFrame = null;

function requestRender(state) {
  pendingRenderState = state;
  if (renderFrame) return;
  renderFrame = window.requestAnimationFrame(() => {
    renderFrame = null;
    const next = pendingRenderState;
    pendingRenderState = null;
    if (next) render(next);
  });
}

// ---- 事件绑定 ----

els.tabs.forEach((button) => {
  button.addEventListener('click', () => setActiveTab(button.dataset.tab));
});

els.providerSwitch?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-provider]');
  if (button && els.providerSwitch.contains(button)) handleProviderClick(button.dataset.provider);
});

els.settingsShortcut?.addEventListener('click', () => window.codexMeter.openSettings());

async function triggerRefresh() {
  if (!els.refresh || els.refresh.disabled) return;
  claudeReconnect = { pending: false, failed: '' };
  els.refresh.disabled = true;
  els.refresh.setAttribute('aria-busy', 'true');
  if (!reduceMotion.matches) {
    els.refresh.classList.remove('spinning');
    void els.refresh.offsetWidth;
    els.refresh.classList.add('spinning');
  }
  try {
    const state = await window.codexMeter.refresh();
    requestRender(state);
  } catch {
    // 保留旧数据
  } finally {
    els.refresh.disabled = false;
    els.refresh.removeAttribute('aria-busy');
    setTimeout(() => els.refresh?.classList.remove('spinning'), 560);
  }
}

els.refresh?.addEventListener('click', triggerRefresh);

els.tokenRange?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-token-range]');
  if (!button || !els.tokenRange.contains(button)) return;
  event.preventDefault();
  setTokenRange(button.dataset.tokenRange);
});

els.meters?.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-quota-toggle]');
  if (toggle && els.meters.contains(toggle)) {
    event.preventDefault();
    cycleQuotaCardOption(toggle.dataset.quotaProvider, toggle.dataset.quotaKind);
    return;
  }
  const reconnect = event.target.closest('[data-action="claude-reconnect"]');
  if (reconnect && els.meters.contains(reconnect)) {
    event.preventDefault();
    handleClaudeReconnect();
    return;
  }
  const retry = event.target.closest('[data-notice-action="retry"]');
  if (retry && els.meters.contains(retry)) {
    event.preventDefault();
    triggerRefresh();
    return;
  }
  const go = event.target.closest('[data-go]');
  if (go && els.meters.contains(go)) {
    event.preventDefault();
    openOverlay(go.dataset.go);
  }
});

els.usageNotice?.addEventListener('click', (event) => {
  const retry = event.target.closest('[data-notice-action="retry"]');
  if (retry) {
    event.preventDefault();
    triggerRefresh();
    return;
  }
  const link = event.target.closest('[data-open-url]');
  if (link) {
    event.preventDefault();
    window.codexMeter.openExternal(link.dataset.openUrl);
  }
});

els.statusLine?.addEventListener('click', () => openOverlay('status'));

// 用量区交互：点选柱子/格子/月份、悬停局部重画、额度燃尽图悬停读数、键盘方向键在 30 天格子间移动
els.tokenActivity?.addEventListener('click', (event) => {
  const go = event.target.closest('[data-go]');
  if (go && els.tokenActivity.contains(go)) {
    event.preventDefault();
    // 底行当前展示哪一天/哪一月（含悬停预览态），点下去就打开对应那天/那月
    if (go.dataset.day) activeTokenDay = go.dataset.day;
    if (go.dataset.month) activeTokenMonth = go.dataset.month;
    hoverTokenDay = null;
    hoverTokenMonth = null;
    openOverlay(go.dataset.go);
    return;
  }
  const dayNode = event.target.closest('[data-d]');
  if (dayNode && els.tokenActivity.contains(dayNode)) {
    activeTokenDay = dayNode.dataset.d;
    hoverTokenDay = null;
    if (currentState) renderTokenActivity(currentState, activeSlices(currentState), { hoverOnly: true });
    return;
  }
  const monNode = event.target.closest('[data-m]');
  if (monNode && els.tokenActivity.contains(monNode)) {
    activeTokenMonth = monNode.dataset.m;
    hoverTokenMonth = null;
    if (currentState) renderTokenActivity(currentState, activeSlices(currentState), { hoverOnly: true });
  }
});

els.tokenActivity?.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'touch' || !currentState) return;
  if (chartInteractions.previewBusy()) return;
  if (event.target.closest('.burn-handle')) {
    showTrendTooltip(T('uiQuotaDragHint'), event);
    return;
  }
  const burn = event.target.closest('[data-burn-tip]');
  if (burn && els.tokenActivity.contains(burn)) {
    showTrendTooltip(burn.dataset.burnTip, event);
    return;
  }
  const dayNode = event.target.closest('.ch [data-d]');
  if (dayNode && els.tokenActivity.contains(dayNode)) {
    const next = dayNode.dataset.d;
    if (hoverTokenDay !== next) {
      hoverTokenDay = next;
      hoverTokenMonth = null;
      renderTokenActivity(currentState, activeSlices(currentState), { hoverOnly: true });
    }
    return;
  }
  const monNode = event.target.closest('.ch [data-m]');
  if (monNode && els.tokenActivity.contains(monNode)) {
    const next = monNode.dataset.m;
    if (hoverTokenMonth !== next) {
      hoverTokenMonth = next;
      hoverTokenDay = null;
      renderTokenActivity(currentState, activeSlices(currentState), { hoverOnly: true });
    }
  }
});

els.tokenActivity?.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch' || chartInteractions.previewBusy()) return;
  if (event.target.closest('.burn-handle')) {
    showTrendTooltip(T('uiQuotaDragHint'), event);
    return;
  }
  const burn = event.target.closest('[data-burn-tip]');
  if (burn && els.tokenActivity.contains(burn)) {
    showTrendTooltip(burn.dataset.burnTip, event);
  } else {
    hideChartTooltip();
  }
});

els.tokenActivity?.addEventListener('pointerleave', () => {
  hideChartTooltip();
  if ((hoverTokenDay || hoverTokenMonth) && currentState) {
    hoverTokenDay = null;
    hoverTokenMonth = null;
    renderTokenActivity(currentState, activeSlices(currentState), { hoverOnly: true });
  }
});

els.tokenActivity?.addEventListener('keydown', (event) => {
  const cells = [...els.tokenActivity.querySelectorAll('.sq button[data-d]')];
  const index = cells.indexOf(event.target.closest('.sq button[data-d]'));
  if (index >= 0 && ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const target = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      ArrowUp: index - 10,
      ArrowDown: index + 10,
      Home: 0,
      End: cells.length - 1
    }[event.key];
    if (target < 0 || target >= cells.length) return;
    rangeMarkup.delete('month');
    cells.forEach((cell) => { cell.tabIndex = cell === cells[target] ? 0 : -1; });
    cells[target].focus({ preventScroll: true });
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    const cell = event.target.closest('.sq button[data-d]');
    if (!cell) return;
    event.preventDefault();
    activeTokenDay = cell.dataset.d;
    if (currentState) renderTokenActivity(currentState, activeSlices(currentState), { hoverOnly: true });
  }
});

// 浮层、重置页链接与手动重置卡事件
els.sheetOverlay?.addEventListener('click', (event) => {
  if (event.target.closest('[data-close]')) {
    event.preventDefault();
    closeOverlay();
    return;
  }
  const link = event.target.closest('[data-open-url]');
  if (link) {
    event.preventDefault();
    window.codexMeter.openExternal(link.dataset.openUrl);
    return;
  }
  const step = event.target.closest('[data-step]');
  if (step && currentState) {
    event.preventDefault();
    const days30 = buildLast30Days(activeSlices(currentState).activity?.data);
    const curIdx = Math.max(0, days30.findIndex((d) => d.day === (activeTokenDay || days30[days30.length - 1].day)));
    const nextIdx = clamp(curIdx + Number(step.dataset.step), 0, days30.length - 1);
    activeTokenDay = days30[nextIdx].day;
    renderOverlay(false);
    renderVisibleContent(currentState, 'usage');
    return;
  }
  const mon = event.target.closest('[data-month]');
  if (mon && mon.dataset.month && currentState) {
    event.preventDefault();
    activeTokenMonth = mon.dataset.month;
    renderOverlay(false);
    renderVisibleContent(currentState, 'usage');
    return;
  }
  const axisBtn = event.target.closest('[data-axis]');
  if (axisBtn && currentState) {
    event.preventDefault();
    radarAxisByProvider[currentProviderKey()] = axisBtn.dataset.axis;
    renderOverlay(false);
    return;
  }
  if (event.target.closest('[data-radar-all]') && currentState) {
    event.preventDefault();
    const p = currentProviderKey();
    radarShowAllByProvider[p] = !radarShowAllByProvider[p];
    renderOverlay(false);
    return;
  }
  const itBtn = event.target.closest('[data-it]');
  if (itBtn && currentState) {
    event.preventDefault();
    const [n, e] = String(itBtn.dataset.it).split('|');
    radarSelectedByProvider[currentProviderKey()] = { n, e };
    closeOverlay();
    renderVisibleContent(currentState, 'radar');
  }
});

// 雷达页交互（目标切换、额度折算、选型图点选、强度档切换、全部型号、四题得分、外链）
els.radarHero?.addEventListener('click', (event) => {
  const goalBtn = event.target.closest('[data-goal]');
  if (goalBtn && currentState) {
    event.preventDefault();
    const p = currentProviderKey();
    radarGoalByProvider[p] = goalBtn.dataset.goal;
    radarSelectedByProvider[p] = null;
    renderVisibleContent(currentState, 'radar');
    return;
  }
  const go = event.target.closest('[data-go]');
  if (go) {
    event.preventDefault();
    openOverlay(go.dataset.go);
    return;
  }
  const link = event.target.closest('[data-open-url]');
  if (link) {
    event.preventDefault();
    window.codexMeter.openExternal(link.dataset.openUrl);
  }
});

els.radarNotice?.addEventListener('click', (event) => {
  if (event.target.closest('[data-notice-action="retry"]')) {
    event.preventDefault();
    triggerRefresh();
  }
});

els.radarContent?.addEventListener('click', (event) => {
  const go = event.target.closest('[data-go]');
  if (go) {
    event.preventDefault();
    openOverlay(go.dataset.go);
    return;
  }
  const itNode = event.target.closest('[data-it]');
  if (itNode && currentState) {
    event.preventDefault();
    const [n, e] = String(itNode.dataset.it).split('|');
    radarSelectedByProvider[currentProviderKey()] = { n, e };
    renderVisibleContent(currentState, 'radar');
  }
});

els.resetSchedule?.addEventListener('click', (event) => {
  const link = event.target.closest('[data-open-url]');
  if (link) {
    event.preventDefault();
    window.codexMeter.openExternal(link.dataset.openUrl);
  }
});

els.manualCredits?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-credit]');
  if (!button || creditEditor?.saving) return;
  if (button.dataset.credit === 'add') openCreditForm();
  else if (button.dataset.credit === 'edit') {
    const row = currentState?.manualCredits?.[currentProviderKey()]?.find((r) => r.expiresAt === Number(button.dataset.expiry));
    if (row) openCreditForm(row);
  }
});

els.creditOverlay?.addEventListener('click', (event) => {
  const step = event.target.closest('[data-credit-step]');
  if (step && els.creditForm) {
    const cur = Number(els.creditForm.elements.count.value) || 1;
    els.creditForm.elements.count.value = Math.max(1, cur + Number(step.dataset.creditStep));
    return;
  }
  const btn = event.target.closest('[data-credit]');
  if (!btn || creditEditor?.saving) return;
  if (btn.dataset.credit === 'cancel') closeCreditForm();
  else if (btn.dataset.credit === 'remove') saveCreditForm(true);
});

els.creditForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  saveCreditForm();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (creditEditor && !creditEditor.saving) {
    event.preventDefault();
    closeCreditForm();
    return;
  }
  if (activeSheet) {
    event.preventDefault();
    closeOverlay();
  }
});

// 外观切换（系统暗黑/亮色）同步重画图区颜色
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  sectionSignatures.clear();
  if (currentState) requestRender(currentState);
});

window.codexMeter.onState(requestRender);
window.codexMeter.onPanelMotion((motion) => {
  if (motion === 'opening') armStrayFocusGuard();
  if (motion === 'opening' || motion === 'closing') chartInteractions.setVisible(motion === 'opening');
});

// 立即启动首屏就绪计时器：数据就位后最快 220ms 通知主进程显示面板；
// 即便首屏读取卡住或迟迟无数据，也会在 3.2s 超时后通知主进程，绝不让面板永远打不开。
scheduleRendererReady();
window.codexMeter.getState().then((state) => {
  requestRender(state);
});

setInterval(() => {
  if (!document.hidden && currentState) requestRender(currentState);
}, 30_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && currentState) requestRender(currentState);
});
