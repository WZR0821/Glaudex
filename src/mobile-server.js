const { PROVIDERS, sliceFor } = require('./provider-config');
const crypto = require('crypto');
const { normalizeBatches } = require('./manual-credits');
const http = require('http');
const fs = require('fs/promises');
const path = require('path');

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

const STATIC_FILES = new Map([
  ['/mobile/', 'index.html'],
  ['/mobile/index.html', 'index.html'],
  ['/mobile/app.css', 'app.css'],
  ['/mobile/runtime-config.js', 'runtime-config.js'],
  ['/mobile/cloud-sync-crypto.js', 'cloud-sync-crypto.js'],
  ['/mobile/usage-pace.js', 'usage-pace.js'],
  ['/mobile/token-week.js', 'token-week.js'],
  ['/mobile/cards.js', 'cards.js'],
  ['/mobile/mobile.js', 'mobile.js'],
  ['/mobile/manifest.webmanifest', 'manifest.webmanifest'],
  ['/mobile/icon.svg', 'icon.svg'],
  ['/mobile/apple-touch-icon.png', 'apple-touch-icon.png'],
  ['/mobile/icon-192.png', 'icon-192.png'],
  ['/mobile/icon-512.png', 'icon-512.png']
]);
const MOBILE_COOKIE_NAME = 'cmm_mobile_token';

function createAccessToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function findPreferredLanAddress(networkInterfaces) {
  const candidates = [];
  for (const [name, entries] of Object.entries(networkInterfaces || {})) {
    // 同一 Wi-Fi 的二维码不能退回 VPN 接口或 Tailscale 的 CGNAT 地址。
    if (/^(?:utun|tailscale|tun|tap|wg)\d*$/i.test(name)) continue;
    for (const entry of entries || []) {
      const family = entry.family === 4 ? 'IPv4' : entry.family;
      const address = String(entry.address || '');
      if (family !== 'IPv4' || entry.internal || !address || address.startsWith('169.254.')
        || /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address)) continue;
      const interfaceRank = name === 'en0'
        ? 0
        : /^en\d+$/.test(name)
          ? 1
          : /^bridge\d+$/.test(name)
            ? 2
            : 3;
      const privateRank = /^(10\.|192\.168\.)/.test(address)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(address)
        ? 0
        : 1;
      candidates.push({ address, interfaceRank, privateRank });
    }
  }
  candidates.sort((left, right) => (
    left.interfaceRank - right.interfaceRank
    || left.privateRank - right.privateRank
    || left.address.localeCompare(right.address)
  ));
  return candidates[0]?.address || null;
}

function safeNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// 到期时间两种写法都有：Claude 侧是毫秒数，Codex 侧是 ISO 字符串。
function safeTimestamp(value) {
  const number = safeNumber(value);
  if (number !== null) return number;
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? null : parsed;
}

function sanitizeWindow(windowValue) {
  if (!windowValue || typeof windowValue !== 'object') return null;
  return {
    name: String(windowValue.name || ''),
    ...(windowValue.creditPack ? { creditPack: true } : {}),
    ...(windowValue.limitReached != null ? { limitReached: Boolean(windowValue.limitReached) } : {}),
    ...(windowValue.amount != null ? { amount: safeNumber(windowValue.amount), spent: safeNumber(windowValue.spent),
      currency: windowValue.currency === 'USD' ? 'USD' : 'CNY', durationMs: safeNumber(windowValue.durationMs),
      partial: Boolean(windowValue.partial) } : {}),
    remainingPercent: safeNumber(windowValue.remainingPercent),
    usedPercent: safeNumber(windowValue.usedPercent),
    resetAt: safeNumber(windowValue.resetAt),
    inactive: Boolean(windowValue.inactive),
    // 3.0.2：这次没读出来、沿用上次值的窗口，和那次值的时间。
    ...(windowValue.stale ? { stale: true, asOf: safeNumber(windowValue.asOf) } : {}),
    // Antigravity（2.1.0）：卡片标题后的分组名、显示名、并进哪张卡。
    group: windowValue.group ? String(windowValue.group).slice(0, 24) : null,
    label: windowValue.label ? String(windowValue.label).slice(0, 24) : null,
    shortLabel: windowValue.shortLabel ? String(windowValue.shortLabel).slice(0, 12) : null,
    fold: windowValue.fold === 'five' || windowValue.fold === 'week' ? windowValue.fold : null
  };
}

function sanitizeUsageSlice(slice) {
  const data = slice?.data;
  return {
    status: String(slice?.status || 'idle'),
    error: slice?.error ? String(slice.error) : null,
    errorCode: slice?.errorCode ? String(slice.errorCode) : null,
    fetchedAt: safeNumber(slice?.fetchedAt),
    staleAfterMs: safeNumber(slice?.staleAfterMs),
    retryAt: safeNumber(slice?.retryAt),
    data: data ? {
      fiveHourUnlimited: Boolean(data.fiveHourUnlimited),
      ...(data.localOnly != null ? { localOnly: Boolean(data.localOnly) } : {}),
      ...(data.limitReached != null ? { limitReached: Boolean(data.limitReached) } : {}),
      ...(data.balance ? { balance: {
        currency: data.balance.currency === 'USD' ? 'USD' : 'CNY', total: safeNumber(data.balance.total),
        granted: safeNumber(data.balance.granted), toppedUp: safeNumber(data.balance.toppedUp)
      } } : {}),
      planType: data.planType ? String(data.planType) : null,
      primaryWindow: sanitizeWindow(data.primaryWindow),
      secondaryWindow: sanitizeWindow(data.secondaryWindow),
      extraWindows: Array.isArray(data.extraWindows)
        ? data.extraWindows.map(sanitizeWindow).filter(Boolean)
        : [],
      resetCredits: data.resetCredits ? {
        availableCount: safeNumber(data.resetCredits.availableCount) || 0,
        error: data.resetCredits.error ? String(data.resetCredits.error) : null,
        unavailableReason: data.resetCredits.unavailableReason ? String(data.resetCredits.unavailableReason) : null,
        credits: Array.isArray(data.resetCredits.credits)
          ? data.resetCredits.credits.map((credit) => ({
              status: credit?.status ? String(credit.status) : 'unknown',
              title: credit?.title ? String(credit.title) : null,
              kind: credit?.kind ? String(credit.kind) : null,
              resetsLeft: safeNumber(credit?.resetsLeft),
              resetsTotal: safeNumber(credit?.resetsTotal),
              expiresAt: safeTimestamp(credit?.expiresAt)
            }))
          : []
      } : null,
      surfaceBreakdown: sanitizeSurfaceBreakdown(data.surfaceBreakdown)
    } : null
  };
}

// Claude 本周按入口拆分（3.0.2）：只带入口名和两个百分比。
function sanitizeSurfaceBreakdown(value) {
  const rows = Array.isArray(value?.rows) ? value.rows.slice(0, 8).map((row) => {
    const share = safeNumber(row?.sharePercent);
    const ofLimit = safeNumber(row?.limitPercent);
    const key = String(row?.key || '').slice(0, 40);
    if (!key || (share === null && ofLimit === null)) return null;
    return {
      key,
      label: String(row?.label || key).slice(0, 40),
      sharePercent: share === null ? null : Math.min(100, Math.max(0, share)),
      limitPercent: ofLimit === null ? null : Math.min(100, Math.max(0, ofLimit))
    };
  }).filter(Boolean) : [];
  if (!rows.length) return null;
  return { asOf: safeTimestamp(value.asOf), windowStart: safeTimestamp(value.windowStart), rows };
}

// 手机页的 1 年视图要更早的日汇总（2.0.0）：主进程最多给近一年里 30 天以前的部分（约 336 天）。
// 只带画柱子和明细要用的字段，保留所有已知型号，较大的云快照在加密前压缩。
const HISTORY_PAYLOAD_DAYS = 340;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeDayModels(models) {
  return Array.isArray(models) ? models.map((model) => ({
    model: String(model?.model || ''),
    ...(model?.costUsd !== undefined ? { costUsd: safeNumber(model.costUsd) } : {}),
    value: safeNumber(model?.value ?? model?.tokens ?? model?.weighted) || 0
  })).filter((model) => model.model) : [];
}

function sanitizeUnpriced(target, day) {
  const unpricedTokens = safeNumber(day?.unpricedTokens) || 0;
  if (unpricedTokens > 0) {
    target.unpricedTokens = unpricedTokens;
    target.unpricedModels = Array.isArray(day.unpricedModels) ? day.unpricedModels.slice(0, 4).map(String) : [];
  }
  return target;
}

// 3.0.2：存档天的估算标记。费用范围的上限、token 可能偏少，只在有的时候带。
function sanitizeEstimates(day) {
  const out = {};
  if (day?.costEstimated) {
    out.costEstimated = true;
    out.costUsdHigh = safeNumber(day.costUsdHigh) || 0;
  }
  if (day?.estimated) out.estimated = true;
  const work = safeNumber(day?.chatWorkEstimate?.tokens);
  if (work > 0) out.chatWorkTokens = work;
  const chat = safeNumber(day?.chatEstimate?.tokens);
  if (chat > 0) out.chatEstimate = { tokens: chat, visible: Math.min(chat, Math.max(0, safeNumber(day.chatEstimate.visible) || 0)) };
  const cloudPoints = safeNumber(day?.coworkEstimate?.points);
  if (cloudPoints > 0) out.cloudPoints = cloudPoints;
  const points = safeNumber(day?.pendingCloudPoints);
  if (points > 0) out.pendingCloudPoints = points;
  return out;
}

function sanitizeActivityDay(day) {
  return sanitizeUnpriced({
    day: String(day.day || ''),
    future: Boolean(day.future),
    value: safeNumber(day.value) || 0,
    tokens: safeNumber(day.tokens) || 0,
    ioTokens: safeNumber(day.ioTokens) || 0,
    inputTokens: safeNumber(day.inputTokens),
    cachedInputTokens: safeNumber(day.cachedInputTokens),
    threads: safeNumber(day.threads) || 0,
    costUsd: safeNumber(day.costUsd) || 0,
    ...sanitizeEstimates(day),
    models: sanitizeDayModels(day.models),
    ...sanitizeHours(day.hours)
  }, day);
}

// 单日明细的按小时分布（2.0.0，第 28 条）：24 个数，不是正好 24 个就不带。
function sanitizeHours(hours) {
  if (!Array.isArray(hours) || hours.length !== 24) return {};
  return { hours: hours.map((value) => Math.max(0, safeNumber(value) || 0)) };
}

// 单日明细里的 5 小时窗口（第 28 条）：起止时间和窗口里用到的最高百分比，近 30 天最多几百个。
const FIVE_HOUR_WINDOWS_LIMIT = 240;

function sanitizeFiveHourWindows(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(-FIVE_HOUR_WINDOWS_LIMIT)
    .map((item) => ({
      startAt: safeNumber(item?.startAt),
      endAt: safeNumber(item?.endAt),
      peak: safeNumber(item?.peak),
      ...(item?.group ? { group: String(item.group).slice(0, 24) } : {}),
      ...(item?.alt ? { alt: true } : {})
    }))
    .filter((item) => item.startAt !== null && item.endAt !== null && item.peak !== null && item.endAt > item.startAt);
}

// 周报（第 27 条）：上周一到周日的合计、最忙的一天和时段、前三个模型和项目（其余并成一行）、周额度最低点。
function sanitizeReportRow(row, nameKey) {
  return {
    [nameKey]: row?.[nameKey] ? String(row[nameKey]).slice(0, 80) : null,
    other: safeNumber(row?.other) || 0,
    tokens: safeNumber(row?.tokens) || 0,
    costUsd: safeNumber(row?.costUsd),
    ...(nameKey === 'name' ? { sessions: safeNumber(row?.sessions) || 0 } : {})
  };
}

function sanitizeWeeklyReport(report) {
  if (!report || typeof report !== 'object' || !ISO_DAY.test(String(report.start || '')) || !ISO_DAY.test(String(report.end || ''))) return null;
  const busiestDay = report.busiestDay && ISO_DAY.test(String(report.busiestDay.day || ''))
    ? { day: String(report.busiestDay.day), tokens: safeNumber(report.busiestDay.tokens) || 0 }
    : null;
  const hour = safeNumber(report.busiestHour?.hour);
  const quotaUsed = safeNumber(report.quotaLow?.usedPercent);
  return {
    start: String(report.start),
    end: String(report.end),
    previousStart: ISO_DAY.test(String(report.previousStart || '')) ? String(report.previousStart) : null,
    tokens: safeNumber(report.tokens) || 0,
    ioTokens: safeNumber(report.ioTokens) || 0,
    inputTokens: safeNumber(report.inputTokens),
    cachedInputTokens: safeNumber(report.cachedInputTokens),
    costUsd: safeNumber(report.costUsd) || 0,
    unpricedTokens: safeNumber(report.unpricedTokens) || 0,
    sessions: safeNumber(report.sessions) || 0,
    chatActiveDays: safeNumber(report.chatActiveDays) || 0,
    activeDays: safeNumber(report.activeDays) || 0,
    busiestDay,
    busiestHour: Number.isInteger(hour) && hour >= 0 && hour < 24 ? { hour, tokens: safeNumber(report.busiestHour.tokens) || 0 } : null,
    models: Array.isArray(report.models) ? report.models.slice(0, 4).map((row) => sanitizeReportRow(row, 'model')) : [],
    projects: Array.isArray(report.projects) ? report.projects.slice(0, 4).map((row) => sanitizeReportRow(row, 'name')) : [],
    previousTokens: safeNumber(report.previousTokens),
    quotaLow: quotaUsed !== null && safeNumber(report.quotaLow?.at) !== null
      ? { usedPercent: Math.max(0, Math.min(100, quotaUsed)), at: safeNumber(report.quotaLow.at) }
      : null
  };
}

function sanitizeHistoryDay(day) {
  return sanitizeUnpriced({
    day: String(day.day),
    tokens: safeNumber(day.tokens) || 0,
    ioTokens: safeNumber(day.ioTokens) || 0,
    inputTokens: safeNumber(day.inputTokens),
    cachedInputTokens: safeNumber(day.cachedInputTokens),
    costUsd: safeNumber(day.costUsd) || 0,
    ...sanitizeEstimates(day),
    models: sanitizeDayModels(day.models)
  }, day);
}

function sanitizeActivityHistory(history) {
  if (!history || typeof history !== 'object') return null;
  return {
    status: history.status === 'ready' ? 'ready' : 'pending',
    coverageStart: ISO_DAY.test(String(history.coverageStart || '')) ? String(history.coverageStart) : null,
    days: Array.isArray(history.days)
      ? history.days.filter((day) => ISO_DAY.test(String(day?.day || ''))).slice(-HISTORY_PAYLOAD_DAYS).map(sanitizeHistoryDay)
      : []
  };
}

function sanitizeActivitySlice(slice) {
  const data = slice?.data;
  return {
    status: String(slice?.status || 'idle'),
    error: slice?.error ? String(slice.error) : null,
    fetchedAt: safeNumber(slice?.fetchedAt),
    data: data ? {
      source: data.source ? String(data.source) : null,
      units: data.units ? String(data.units) : null,
      windowDays: safeNumber(data.windowDays),
      pricingAsOf: ISO_DAY.test(String(data.pricingAsOf || '')) ? String(data.pricingAsOf) : null,
      windows: data.windows ? {
        fiveHour: sanitizeActivityWindow(data.windows.fiveHour),
        week: sanitizeActivityWindow(data.windows.week),
        extras: sanitizeExtraActivityWindows(data.windows.extras)
      } : null,
      ...(Array.isArray(data.harnesses) ? { harnesses: data.harnesses.filter(id =>
        ['kimi-code','dsh','qwen-code','mmx','opencode','custom','claude-code','codex'].includes(id)) } : {}),
      ...(data.chatDays ? { chatDays: Object.fromEntries(Object.entries(data.chatDays)
        .filter(([day, n]) => ISO_DAY.test(day) && Number.isSafeInteger(n) && n > 0)
        .sort(([a], [b]) => a.localeCompare(b)).slice(-800)) } : {}),
      ...(data.codexDays ? { codexDays: Object.fromEntries(Object.entries(data.codexDays)
        .filter(([date, rows]) => ISO_DAY.test(date) && Array.isArray(rows)).sort(([a], [b]) => a.localeCompare(b)).slice(-30)
        .map(([date, rows]) => [date, rows.map(row => ({
          model: String(row?.model || '?').slice(0, 96), share: safeNumber(row?.share)
        }))])) } : {}),
      days: Array.isArray(data.days) ? data.days.slice(-30).map(sanitizeActivityDay) : [],
      history: sanitizeActivityHistory(data.history),
      ...(Number.isInteger(data.scanProgress?.done) && data.scanProgress.total > 0
        ? { scanProgress: { done: data.scanProgress.done, total: Number(data.scanProgress.total) } } : {}),
      weeklyReport: sanitizeWeeklyReport(data.weeklyReport),
      fiveHourWindows: sanitizeFiveHourWindows(data.fiveHourWindows),
      fiveHourUnlimited: Boolean(data.fiveHourUnlimited),
      modelColors: sanitizeModelColors(data.modelColors)
    } : null
  };
}

// 型号配色登记表（3.0.1）：colorKey → { family, shade, main }，手机画图时按它查颜色，和桌面同色。
function sanitizeModelColors(value) {
  if (!value || typeof value !== 'object') return null;
  const out = {};
  let count = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (count >= 400) break;
    if (!entry || typeof entry !== 'object') continue;
    const name = String(key).slice(0, 120);
    const family = ['misc', ...PROVIDERS.map(p => p.colorFamily)].includes(entry.family) ? entry.family : null;
    if (!name || !family) continue;
    const main = entry.main === true && family !== 'misc';
    const shade = Number(entry.shade);
    if (!main && !(Number.isInteger(shade) && shade >= 0 && shade < 1000)) continue;
    out[name] = { family, shade: main ? null : shade, main };
    count += 1;
  }
  return out;
}

// 额度去向（2.0.0）：周窗口里本机记录的等价费用和前两个项目（其余并成一行）。
function sanitizeAttribution(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    costUsd: safeNumber(value.costUsd) || 0,
    pricedTokens: safeNumber(value.pricedTokens) || 0,
    unpricedTokens: safeNumber(value.unpricedTokens) || 0,
    projects: Array.isArray(value.projects) ? value.projects.slice(0, 4).map((row) => ({
      name: row?.name ? String(row.name).slice(0, 80) : null,
      other: safeNumber(row?.other) || 0,
      costUsd: safeNumber(row?.costUsd) || 0,
      tokens: safeNumber(row?.tokens) || 0
    })) : []
  };
}

function sanitizeActivityWindow(windowValue) {
  if (!windowValue || typeof windowValue !== 'object') return null;
  const sanitized = {
    startAt: safeNumber(windowValue.startAt),
    endAt: safeNumber(windowValue.endAt),
    basis: windowValue.basis === 'cycle' ? 'cycle' : 'rolling',
    tokens: safeNumber(windowValue.tokens) || 0,
    ioTokens: safeNumber(windowValue.ioTokens) || 0,
    inputTokens: safeNumber(windowValue.inputTokens),
    cachedInputTokens: safeNumber(windowValue.cachedInputTokens),
    requests: safeNumber(windowValue.requests) || 0,
    threads: safeNumber(windowValue.threads) || 0
  };
  const breakdown = windowValue.codexBreakdown;
  if (Array.isArray(breakdown?.rows)) {
    sanitized.codexBreakdown = {
      startAt: safeNumber(breakdown.startAt),
      pending: safeNumber(breakdown.pending) || 0,
      unavailable: Boolean(breakdown.unavailable),
      rows: breakdown.rows.map(row => ({
        model: String(row?.model || '?').slice(0, 96),
        points: safeNumber(row?.points),
        tokens: safeNumber(row?.tokens)
      }))
    };
  }
  const attribution = sanitizeAttribution(windowValue.attribution);
  if (attribution) sanitized.attribution = attribution;
  return sanitized;
}

// 专项窗口（Antigravity 的 GPT/Claude 组、Claude 的 Fable 等）各自的本机用量，键是窗口名。
function sanitizeExtraActivityWindows(value) {
  if (!value || typeof value !== 'object') return null;
  const result = {};
  for (const [name, windowValue] of Object.entries(value).slice(0, 8)) {
    const key = String(name || '').trim().slice(0, 80);
    const sanitized = sanitizeActivityWindow(windowValue);
    if (key && sanitized) result[key] = sanitized;
  }
  return Object.keys(result).length ? result : null;
}

function sanitizeIqItem(item) {
  return {
    label: String(item?.label || ''),
    modelLabel: String(item?.modelLabel || item?.label || ''),
    isLatest: Boolean(item?.isLatest),
    isCurrentGeneration: Boolean(item?.isCurrentGeneration),
    catalogOnly: Boolean(item?.catalogOnly),
    reasoningEffort: item?.reasoningEffort ? String(item.reasoningEffort) : null,
    score: safeNumber(item?.score),
    status: item?.status ? String(item.status) : 'unknown',
    passed: safeNumber(item?.passed),
    tasks: safeNumber(item?.tasks),
    costUsd: safeNumber(item?.costUsd),
    wallTimeHuman: item?.wallTimeHuman ? String(item.wallTimeHuman) : null,
    wallHours: safeNumber(item?.wallHours),
    averageCostUsd: safeNumber(item?.averageCostUsd ?? item?.avgCostUsd),
    averageTaskSeconds: safeNumber(item?.averageTaskSeconds ?? item?.avgTaskSeconds),
    averageTaskTimeHuman: item?.averageTaskTimeHuman ? String(item.averageTaskTimeHuman) : null,
    sampleCount24h: safeNumber(item?.sampleCount24h),
    sampleCount: safeNumber(item?.sampleCount),
    sampleBasis: item?.sampleBasis === 'graded' ? 'graded' : null,
    coverage: safeNumber(item?.coverage),
    benchmarkTasks: safeNumber(item?.benchmarkTasks),
    costKnownSamples: safeNumber(item?.costKnownSamples),
    costTotalSamples: safeNumber(item?.costTotalSamples),
    costBasis: item?.costBasis ? String(item.costBasis) : null,
    costPartial: Boolean(item?.costPartial),
    // 四题众测：四题合计费用、耗时和每题加权得分。
    totalCostUsd: safeNumber(item?.totalCostUsd),
    totalTaskSeconds: safeNumber(item?.totalTaskSeconds),
    taskScores: Array.isArray(item?.taskScores) ? item.taskScores.slice(0, 8).map((task) => ({
      key: String(task?.key || '').slice(0, 24),
      points: safeNumber(task?.points),
      max: safeNumber(task?.max)
    })).filter((task) => task.key) : [],
    recentScores: Array.isArray(item?.recentScores) ? item.recentScores.slice(-32).map((sample) => ({
      date: sample?.date ? String(sample.date) : null,
      score: safeNumber(sample?.score)
    })).filter((sample) => sample.score !== null) : []
  };
}

function sanitizeRadarSlice(slice, provider) {
  const data = slice?.data;
  const base = {
    status: String(slice?.status || 'idle'),
    error: slice?.error ? String(slice.error) : null,
    // 手机端靠它区分「雷达数据源已下线」和普通读取失败
    errorCode: slice?.errorCode ? String(slice.errorCode) : null,
    fetchedAt: safeNumber(slice?.fetchedAt),
    data: null
  };
  if (!data) return base;

  if (provider === 'claude') {
    base.data = {
      sourceUrl: data.sourceUrl ? String(data.sourceUrl) : null,
      updatedAt: data.updatedAt ? String(data.updatedAt) : null,
      iqUpdatedAt: data.iqUpdatedAt ? String(data.iqUpdatedAt) : null,
      items: Array.isArray(data.items) ? data.items.slice(0, 96).map(sanitizeIqItem) : [],
      quota: data.quota ? {
        updatedAt: data.quota.updatedAt ? String(data.quota.updatedAt) : null,
        chartLabel: data.quota.chartLabel ? String(data.quota.chartLabel) : null,
        note: data.quota.note ? String(data.quota.note) : null,
        baseH5: safeNumber(data.quota.baseH5),
        baseD7: safeNumber(data.quota.baseD7),
        usage: Array.isArray(data.quota.usage) ? data.quota.usage.map((row) => ({
          key: String(row?.key || ''),
          usedPercent: safeNumber(row?.usedPercent),
          resetText: row?.resetText ? String(row.resetText) : null
        })) : []
      } : null
    };
    return base;
  }

  base.data = {
    sourceUrl: data.sourceUrl ? String(data.sourceUrl) : null,
    monitoredAt: data.monitoredAt ? String(data.monitoredAt) : null,
    modelIq: data.modelIq ? {
      scoreMode: data.modelIq.scoreMode ? String(data.modelIq.scoreMode) : null,
      timestampBasis: data.modelIq.timestampBasis === 'read' ? 'read' : null,
      partial: Boolean(data.modelIq.partial),
      requestedCount: safeNumber(data.modelIq.requestedCount),
      receivedCount: safeNumber(data.modelIq.receivedCount),
      updatedAt: data.modelIq.updatedAt ? String(data.modelIq.updatedAt) : null,
      latestDate: data.modelIq.latestDate ? String(data.modelIq.latestDate) : null,
      roundTestedAt: data.modelIq.roundTestedAt ? String(data.modelIq.roundTestedAt) : null,
      items: Array.isArray(data.modelIq.items) ? data.modelIq.items.slice(0, 96).map(sanitizeIqItem) : []
    } : null,
    quotaRadar: data.quotaRadar ? {
      updatedAt: data.quotaRadar.updatedAt ? String(data.quotaRadar.updatedAt) : null,
      rows: Array.isArray(data.quotaRadar.rows) ? data.quotaRadar.rows.slice(0, 12).map((row) => ({
        tier: String(row?.tier || ''),
        five_h: safeNumber(row?.five_h),
        seven_d: safeNumber(row?.seven_d)
      })) : []
    } : null
  };
  return base;
}

const MOBILE_HISTORY_DAY_POINTS = 96;
const MOBILE_HISTORY_WEEK_POINTS = 84;

function roundPercent(value) {
  const number = safeNumber(value);
  return number === null ? null : Math.round(number * 10) / 10;
}

// 手机只画迷你曲线：抽稀到固定点数，百分比保留一位小数；首尾两点总是保留。
function sanitizeHistorySeries(samples, maxPoints) {
  if (!Array.isArray(samples) || !samples.length) return [];
  const step = Math.max(1, Math.ceil(samples.length / maxPoints));
  return samples
    .filter((_, index) => index % step === 0 || index === samples.length - 1)
    .map((sample) => {
      const point = { t: safeNumber(sample?.t), five: roundPercent(sample?.five), week: roundPercent(sample?.week) };
      if (sample?.ex && typeof sample.ex === 'object') {
        const ex = {};
        for (const [name, value] of Object.entries(sample.ex).slice(0, 4)) {
          const rounded = roundPercent(value);
          if (rounded !== null) ex[String(name).slice(0, 40)] = rounded;
        }
        if (Object.keys(ex).length) point.ex = ex;
      }
      return point;
    })
    .filter((point) => point.t !== null);
}

function sanitizeHistory(state, provider) {
  const day = sanitizeHistorySeries(state?.usageHistory?.[provider], MOBILE_HISTORY_DAY_POINTS);
  const week = sanitizeHistorySeries(state?.usageHistoryWeek?.[provider], MOBILE_HISTORY_WEEK_POINTS);
  return day.length || week.length ? { day, week } : null;
}

const STATUS_LEVELS = ['none', 'maintenance', 'minor', 'major', 'critical'];

// 官方状态页摘要：只带等级、相关组件和未解决事件的标题，不带链接以外的任何字段。
function sanitizeServiceStatus(slice) {
  const data = slice?.data;
  if (!data || typeof data !== 'object') return null;
  const level = (value) => (STATUS_LEVELS.includes(value) ? value : 'none');
  return {
    level: level(data.level),
    fetchedAt: safeNumber(slice.fetchedAt),
    home: typeof data.home === 'string' && /^https:\/\//.test(data.home) ? data.home : null,
    components: Array.isArray(data.components)
      ? data.components.slice(0, 6).map((component) => ({ name: String(component?.name || '').slice(0, 60), level: level(component?.level) }))
      : [],
    incidents: Array.isArray(data.incidents)
      ? data.incidents.slice(0, 3).map((incident) => ({
          name: String(incident?.name || '').slice(0, 160),
          impact: level(incident?.impact),
          updatedAt: safeNumber(incident?.updatedAt)
        }))
      : []
  };
}

function createMobilePayload(state) {
  const providers = {};
  const enabled = Array.isArray(state?.enabledProviders) ? state.enabledProviders : ['codex'];

  for (const { id, switchLabel, capabilities } of PROVIDERS) {
    if (!enabled.includes(id)) continue;
    providers[id] = {
      label: switchLabel, capabilities,
      manualCredits: normalizeBatches(state.manualCredits?.[id]),
      usage: sanitizeUsageSlice(sliceFor(state, id, 'usage')),
      activity: capabilities.localActivity ? sanitizeActivitySlice(sliceFor(state, id, 'activity')) : null,
      radar: capabilities.radar || id === 'claude' ? sanitizeRadarSlice(sliceFor(state, id, 'radar'), id) : null,
      history: capabilities.usageHistory ? sanitizeHistory(state, id) : null,
      serviceStatus: capabilities.serviceStatus ? sanitizeServiceStatus(sliceFor(state, id, 'status')) : null
    };
  }

  return {
    version: 1,
    serverTime: Date.now(),
    language: String(state?.language || 'zh-CN'),
    providers
  };
}

// 修复手册第 09 项：快照里每天的型号全部保留（3.0.1 近期每天只留 24 个、历史只留 6 个，差额在图上变成「未知型号」）。
// 云端一份快照上限 1 MiB（加密、编码后）。一般远远用不到；真放不下时才把每天排名靠后的型号并成一条
// 「其他型号（已折叠）」，型号名用下面这个保留字，和日志里真正没记型号的用量（不带型号、显示为未知）分开。
const FOLDED_MODELS_KEY = 'glaudex:folded-models';

function foldDayModels(day, keep) {
  if (!Array.isArray(day?.models) || day.models.length <= keep) return false;
  const sorted = [...day.models].sort((left, right) => (Number(right.value) || 0) - (Number(left.value) || 0));
  const head = sorted.slice(0, keep);
  const rest = sorted.slice(keep);
  head.push({
    model: FOLDED_MODELS_KEY,
    value: rest.reduce((sum, item) => sum + (Number(item.value) || 0), 0),
    folded: rest.length
  });
  day.models = head;
  return true;
}

// 返回折叠后的新快照（不改原来的）；keep 是每天保留的型号数。
function foldPayloadModels(payload, keep = 6) {
  const copy = JSON.parse(JSON.stringify(payload));
  let folded = false;
  for (const provider of Object.values(copy?.providers || {})) {
    const data = provider?.activity?.data;
    if (!data) continue;
    for (const day of data.history?.days || []) if (foldDayModels(day, keep)) folded = true;
    for (const day of data.days || []) if (foldDayModels(day, keep)) folded = true;
  }
  if (folded) copy.foldedModels = true;
  return copy;
}

function tokenMatches(actual, expected) {
  if (!actual || !expected) return false;
  const actualBuffer = Buffer.from(String(actual));
  const expectedBuffer = Buffer.from(String(expected));
  return actualBuffer.length === expectedBuffer.length
    && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function extractCookie(request, name) {
  const raw = String(request.headers.cookie || '');
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

// 接口只认请求头和 Cookie，不认 URL 里的 ?token=：地址会留在浏览器历史、代理和 Tailscale Serve 的日志里。
// URL 里的密钥只用于首次打开页面和安装清单（见 serveStatic 和 manifest 分支），页面随后用它换 Cookie。
function extractToken(request) {
  const authorization = request.headers.authorization || '';
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  return bearer
    || extractCookie(request, MOBILE_COOKIE_NAME)
    || '';
}

// 经反向代理（Tailscale Serve 等）转来的请求会带这些头；「仅本机」时拒绝。
function isProxiedRequest(request) {
  const headers = request.headers || {};
  return Boolean(headers['x-forwarded-for'] || headers['x-forwarded-host'] || headers['tailscale-user-login'] || headers['tailscale-user-name'] || headers.forwarded || headers['x-real-ip'] || headers.via);
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Type': CONTENT_TYPES['.json'],
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(body));
}

function createMobileManifest(accessToken = '') {
  const startUrl = accessToken
    ? `/mobile/?token=${encodeURIComponent(accessToken)}`
    : '/mobile/';
  return {
    name: 'Glaudex Mobile',
    short_name: 'AI 用量',
    description: 'Local coding activity, quotas and balances.',
    id: '/mobile/',
    start_url: startUrl,
    scope: '/mobile/',
    display: 'standalone',
    background_color: '#f2f2f7',
    theme_color: '#f2f2f7',
    icons: [
      { src: '/mobile/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/mobile/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
    ]
  };
}

function createMobileServer({
  assetsDir,
  getAccessToken,
  getState,
  onRefresh,
  host = '127.0.0.1',
  port = 43821,
  rejectProxied = false
}) {
  let server = null;
  let address = null;
  let heartbeatTimer = null;
  const eventClients = new Set();
  let lastRefreshAt = 0;

  async function serveStatic(url, response) {
    const requestPath = url.pathname;
    const fileName = STATIC_FILES.get(requestPath);
    if (!fileName) return false;
    const filePath = path.join(assetsDir, fileName);
    const extension = path.extname(fileName);
    try {
      let body = await fs.readFile(filePath);
      if (fileName === 'index.html') {
        const token = url.searchParams.get('token') || '';
        if (tokenMatches(token, getAccessToken())) {
          const manifestUrl = `./manifest.webmanifest?token=${encodeURIComponent(token)}`;
          body = Buffer.from(String(body).replace('./manifest.webmanifest', manifestUrl));
        }
      }
      response.writeHead(200, {
        'Cache-Control': ['.html', '.css', '.js', '.webmanifest'].includes(extension)
          ? (extension === '.html' ? 'no-store' : 'no-cache')
          : 'public, max-age=3600',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        'Content-Type': CONTENT_TYPES[extension] || 'application/octet-stream',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY'
      });
      response.end(body);
    } catch {
      sendJson(response, 404, { error: 'not_found' });
    }
    return true;
  }

  async function handleRequest(request, response) {
    const url = new URL(request.url || '/', 'http://localhost');
    const origin = request.headers.origin;
    const site = request.headers['sec-fetch-site'];
    const authority = request.headers.host;
    if ((site && !['same-origin', 'none'].includes(site)) ||
        (origin && !['http://' + authority, 'https://' + authority].includes(origin))) {
      return sendJson(response, 403, { error: 'origin' });
    }
    if (rejectProxied && isProxiedRequest(request)) {
      sendJson(response, 403, { error: 'local_only' });
      return;
    }
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/mobile')) {
      response.writeHead(302, { Location: '/mobile/' + url.search, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      response.end();
      return;
    }
    if (request.method === 'GET' && url.pathname === '/mobile/manifest.webmanifest' && url.searchParams.has('token')) {
      const token = url.searchParams.get('token') || '';
      if (!tokenMatches(token, getAccessToken())) {
        sendJson(response, 401, { error: 'unauthorized' });
        return;
      }
      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': CONTENT_TYPES['.webmanifest'],
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(JSON.stringify(createMobileManifest(token)));
      return;
    }
    if (request.method === 'GET' && await serveStatic(url, response)) return;
    if (request.method === 'GET' && url.pathname === '/health') {
      sendJson(response, 200, { ok: true, service: 'Glaudex Mobile' });
      return;
    }

    if (!tokenMatches(extractToken(request), getAccessToken())) {
      sendJson(response, 401, { error: 'unauthorized' });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/session') {
      const token = getAccessToken();
      const forwardedProto = String(request.headers['x-forwarded-proto'] || '').toLowerCase();
      const secure = Boolean(request.socket.encrypted) || forwardedProto === 'https';
      const attributes = [
        `${MOBILE_COOKIE_NAME}=${encodeURIComponent(token)}`,
        'HttpOnly',
        'SameSite=Strict',
        'Path=/',
        'Max-Age=31536000'
      ];
      if (secure) attributes.push('Secure');
      response.writeHead(204, {
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Set-Cookie': attributes.join('; '),
        'X-Content-Type-Options': 'nosniff'
      });
      response.end();
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/state') {
      sendJson(response, 200, createMobilePayload(getState()));
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/events') {
      if (eventClients.size >= 20) return sendJson(response, 429, { error: 'too_many_clients' });
      response.on('error', () => eventClients.delete(response));
      response.writeHead(200, {
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Content-Type': 'text/event-stream; charset=utf-8',
        'X-Accel-Buffering': 'no'
      });
      response.write(`event: state\ndata: ${JSON.stringify(createMobilePayload(getState()))}\n\n`);
      eventClients.add(response);
      request.on('close', () => eventClients.delete(response));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/refresh') {
      const now = Date.now();
      if (now - lastRefreshAt < 10_000) {
        sendJson(response, 429, { error: 'rate_limited' });
        return;
      }
      lastRefreshAt = now;
      sendJson(response, 202, { ok: true });
      Promise.resolve(onRefresh()).catch(() => {});
      return;
    }
    sendJson(response, 404, { error: 'not_found' });
  }

  return {
    async start() {
      if (server) return address;
      const candidate = http.createServer((request, response) => {
        handleRequest(request, response).catch(() => {
          if (!response.headersSent) sendJson(response, 500, { error: 'internal_error' });
          else response.end();
        });
      });
      candidate.keepAliveTimeout = 65_000;
      try {
        address = await new Promise((resolve, reject) => {
          candidate.once('error', reject);
          candidate.listen(port, host, () => {
            candidate.off('error', reject);
            resolve(candidate.address());
          });
        });
        server = candidate;
      } catch (error) {
        candidate.close();
        throw error;
      }
      heartbeatTimer = setInterval(() => {
        for (const response of eventClients) {
          try {
            response.write('event: heartbeat\ndata: ok\n\n');
          } catch {
            eventClients.delete(response);
          }
        }
      }, 25_000);
      heartbeatTimer.unref?.();
      return address;
    },
    async stop() {
      if (!server) return;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      for (const response of eventClients) response.end();
      eventClients.clear();
      const closing = new Promise((resolve) => server.close(resolve));
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      await closing;
      server = null;
      address = null;
    },
    broadcast(state) {
      if (!server || !eventClients.size) return;
      const message = `event: state\ndata: ${JSON.stringify(createMobilePayload(state))}\n\n`;
      for (const response of eventClients) {
        try {
          response.write(message);
        } catch {
          eventClients.delete(response);
        }
      }
    },
    disconnectClients() {
      for (const response of eventClients) response.end();
      eventClients.clear();
    },
    getAddress() {
      return address;
    }
  };
}

// 云端上传去重用的内容签名：去掉每次都会变的时间戳和"刷新中"这类瞬时状态，
// 只有用户能看到的数字或状态变了才重新加密上传。
const TRANSIENT_SLICE_STATUSES = new Set(['refreshing', 'loading']);

function mobilePayloadSignature(payload) {
  return JSON.stringify(payload, (key, value) => {
    // 历史每次刷新都会多一个点；数字没变时靠心跳顺带更新，不单独触发上传。
    if (key === 'serverTime' || key === 'fetchedAt' || key === 'generatedAt' || key === 'sync') return undefined;
    if (key === 'history' && (value == null || (typeof value === 'object' && ('day' in value || 'week' in value) && !Array.isArray(value.days)))) return undefined;
    if (key === 'status' && TRANSIENT_SLICE_STATUSES.has(value)) return 'ok';
    return value;
  });
}

module.exports = {
  FOLDED_MODELS_KEY,
  foldPayloadModels,
  createAccessToken,
  createMobileManifest,
  createMobilePayload,
  mobilePayloadSignature,
  createMobileServer,
  findPreferredLanAddress
};
