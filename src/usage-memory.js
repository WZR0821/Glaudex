'use strict';

// 4.1.0：关掉再开、断网、换账号之后，上一次读到的东西还在。
//   last-usage.json：各平台最后一次成功读到的额度。启动时先放回界面、标「数据截至」，读到新的就换掉。
//   采样按账号分开放：换账号时把这一份收起来，换回来再拿出来（以前直接清空，额度曲线从头开始）。
const VERSION = 1;
const DAY_MS = 86_400_000;
// 比一周的窗口再宽一点：更早的读数里每个窗口都重置过了，没有参考价值。
const MAX_AGE_MS = 8 * DAY_MS;
const MAX_ARCHIVED_ACCOUNTS = 5;

function packLastUsage(entries) {
  const slices = {};
  for (const { id, account, slice } of entries) {
    if (!account || !slice?.data || !Number(slice.fetchedAt)) continue;
    slices[id] = { account, fetchedAt: Number(slice.fetchedAt), data: slice.data };
  }
  return { version: VERSION, slices };
}

// 账号对不上就当没有：不把别人的额度放到现在这个账号名下。
function restoreSlice(raw, id, account, { now = Date.now(), staleAfterMs = null } = {}) {
  const saved = raw?.version === VERSION ? raw.slices?.[id] : null;
  const fetchedAt = Number(saved?.fetchedAt);
  if (!account || !saved || saved.account !== account || !saved.data || typeof saved.data !== 'object') return null;
  if (!(fetchedAt > now - MAX_AGE_MS && fetchedAt <= now)) return null;
  return { status: 'idle', data: saved.data, error: null, errorCode: null, fetchedAt, staleAfterMs, retryAt: null, restored: true };
}

// 放回来的数据遇到「没登录、登录过期、没有密钥」就撤掉，让界面照旧给出重新登录的入口；断网、超时、限流时留着。
function keepsRestored(error) {
  if (error?.status === 401 || error?.status === 403) return false;
  return !['claude-auth-expired', 'claude-no-creds', 'no-api-key'].includes(error?.code);
}

const latest = (samples) => Number(samples?.at(-1)?.t) || 0;

function normalizeArchive(raw, cutoff) {
  const accounts = Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})
    .map(([key, samples]) => [key, (Array.isArray(samples) ? samples : []).filter((s) => Number(s?.t) > cutoff).sort((a, b) => a.t - b.t)])
    .filter(([, samples]) => samples.length)
    .sort((a, b) => latest(b[1]) - latest(a[1]))
    .slice(0, MAX_ARCHIVED_ACCOUNTS);
  return Object.fromEntries(accounts);
}

// 换账号：收起 from 的采样，返回 to 以前留下的那份。
function swapSamples(archive, current, from, to, cutoff) {
  const next = { ...archive, ...(from && current?.length ? { [from]: current } : {}) };
  const samples = normalizeArchive({ [to]: next[to] }, cutoff)[to] || [];
  delete next[to];
  return { archive: normalizeArchive(next, cutoff), samples };
}

module.exports = { packLastUsage, restoreSlice, keepsRestored, normalizeArchive, swapSamples };
