'use strict';

// 本机备忘和官方重置卡分开保存。同一平台、同一分钟到期的记录合成一批。
const { MANUAL_CREDIT_PROVIDER_IDS: PROVIDERS } = require('./provider-config');

function validCount(count) {
  return Number.isSafeInteger(count) && count > 0;
}

function validExpiry(time) {
  return Number.isSafeInteger(time) && time > 0 && time <= 253402300799999;
}

function normalizeBatches(rows) {
  const counts = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!validCount(row?.count) || !validExpiry(row.expiresAt)) continue;
    const time = Math.floor(row.expiresAt / 60_000) * 60_000;
    const count = (counts.get(time) || 0) + row.count;
    if (time > 0 && validCount(count)) counts.set(time, count);
  }
  return [...counts].sort(([a], [b]) => a - b).map(([expiresAt, count]) => ({ count, expiresAt }));
}

function normalizeManualCredits(raw) {
  return Object.fromEntries(PROVIDERS.map((id) => [id, normalizeBatches(raw?.[id])]));
}

// 在主进程的设置写入队列中对最新值操作，多个窗口或连续点按不会覆盖其他平台。
function changeManualCredits(raw, request, now = Date.now()) {
  const { provider, action, original, count, expiresAt } = request || {};
  if (!PROVIDERS.includes(provider) || !['add', 'edit', 'remove'].includes(action)) throw new Error('invalid request');
  const next = normalizeManualCredits(raw);
  const rows = next[provider];
  if (action !== 'add') {
    const index = rows.findIndex((row) => row.expiresAt === original);
    if (index < 0) throw new Error('unknown batch');
    rows.splice(index, 1);
  }
  if (action !== 'remove') {
    if (!validCount(count) || !validExpiry(expiresAt) || expiresAt % 60_000 !== 0 || expiresAt <= now) throw new Error('invalid credit');
    if (!validCount(rows.reduce((total, row) => total + row.count, count))) throw new Error('count overflow');
    rows.push({ count, expiresAt });
  }
  next[provider] = normalizeBatches(rows);
  return next;
}

module.exports = { normalizeManualCredits, normalizeBatches, changeManualCredits };
