'use strict';

const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const hash = value => createHash('sha256').update(value).digest('hex');
const dayKey = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');

function accountKey(account, user) {
  return account ? hash(JSON.stringify([account, user || ''])).slice(0, 24) : null;
}

function chatSince(nowMs) {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 799).getTime();
}

// Only the two visible endpoints of a conversation are evidence of activity.
// Return null on errors so callers can retain the last good observation.
function readChatActivity(file, sinceMs, { nowMs = Date.now(), accountId, userId } = {}) {
  if (!accountId) return null;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const live = fs.existsSync(file + '-journal') || fs.existsSync(file + '-wal') || fs.existsSync(file + '-shm');
    db = new DatabaseSync(live ? file : pathToFileURL(file).href + '?immutable=1',
      { readOnly: true, allowExtension: false, timeout: 300 });
    db.function('thread_hash', id => hash(String(id)).slice(0, 16));
    const host = 'chatgpt:' + accountId;
    const userHost = host + ':' + (userId || '');
    const rows = db.prepare(`
      WITH chat AS (
        SELECT thread_id, source_created_at, source_updated_at FROM local_thread_catalog
        WHERE source_kind = 'chatgpt' AND missing_candidate = 0 AND thread_id <> ''
          AND (host_id = ? OR host_id = ? OR substr(host_id, 1, length(?)) = ?)
      ), events AS (
        SELECT thread_id, source_created_at AS ts FROM chat
        UNION SELECT thread_id, source_updated_at AS ts FROM chat
      )
      SELECT thread_hash(thread_id) AS id, ts * 1000 AS at
      FROM events WHERE ts BETWEEN ? AND ? ORDER BY ts
    `).all(host, userHost, userId ? userHost + ':' : userHost, userId ? userHost + ':' : userHost, sinceMs / 1000, nowMs / 1000);
    return rows.map(({ id, at }) => ({ day: dayKey(new Date(at)), id, at: Math.trunc(at) }));
  } catch { return null; }
  finally { db?.close(); }
}

function mergeChatActivity(saved, events, now = Date.now()) {
  const oldest = dayKey(new Date(chatSince(now)));
  const today = dayKey(new Date(now));
  const sets = new Map();
  function add(day, id) {
    if (day < oldest || day > today || !/^\d{4}-\d\d-\d\d$/.test(day) || !/^[a-f0-9]{12,16}$/.test(id)) return;
    if (!sets.has(day)) sets.set(day, new Set());
    sets.get(day).add(id);
  }
  if (saved?.version === 1) {
    for (const [day, ids] of Object.entries(saved.days || {})) if (Array.isArray(ids)) for (const id of ids) add(day, id);
  }
  for (const { day, id } of events || []) add(day, id);
  const days = Object.fromEntries([...sets].map(([day, ids]) => [day, [...ids]]));
  const counts = Object.fromEntries([...sets].map(([day, ids]) => [day, ids.size]));
  const store = { version: 1, days };
  const latest = new Map();
  for (const { day, id, at } of events || []) {
    if (Number.isSafeInteger(at) && at <= now && sets.get(day)?.has(id)) {
      const key = day + '/' + id;
      latest.set(key, Math.max(latest.get(key) || 0, at));
    }
  }
  // Samples contain only counts from a local tokenizer. Never persist message
  // text, titles or raw conversation IDs. Drop samples with their catalog day.
  for (const [key, sample] of Object.entries(saved?.version === 1 && saved.samples || {})) {
    const [day, id] = key.split('/');
    if (!sets.get(day)?.has(id) || key !== day + '/' + id) continue;
    const { input, output, turns, through } = sample || {};
    if (![input, output, turns, through].every(Number.isSafeInteger) || input < 0 || output < 0 ||
        input + output <= 0 || input + output > 1e9 || turns < 1 || turns > input + output ||
        through > now || dayKey(new Date(through)) !== day) continue;
    (store.samples ||= {})[key] = { input, output, turns, through };
  }
  if (store.samples) {
    const first = Object.keys(store.samples).sort()[0].slice(0, 10);
    for (const [day, ids] of sets) {
      if (day < first) continue;
      for (const id of ids) {
        const key = day + '/' + id;
        const sample = store.samples[key];
        const prior = saved.observations?.[key];
        const old = Number.isSafeInteger(prior?.at) && prior.at <= now && dayKey(new Date(prior.at)) === day &&
          Number.isSafeInteger(prior.rounds) && prior.rounds > 0 && prior.rounds <= 1440 &&
          prior.at > (sample?.through || 0) ? prior : null;
        const at = latest.get(key) || 0;
        // A catalog refresh may report the same turn repeatedly. Count at
        // most one new observation per minute, never multiply by idle time.
        if (at >= (old?.at || sample?.through || 0) + 60000) {
          (store.observations ||= {})[key] = { at, rounds: (old?.rounds || 0) + 1 };
        } else if (old) {
          (store.observations ||= {})[key] = { at: old.at, rounds: old.rounds };
        }
      }
    }
  }
  return { store, counts };
}

const CHAT_ESTIMATE = 'glaudex:chat-estimate';

// Build an overlay from this account's observations on every refresh. A
// positive cloud allocation replaces the overlay, including across midnight.
function chatTokenEstimates(store, cloud, entries = []) {
  if (!store?.samples) return {};
  const rates = Object.values(store.samples).map(s => (s.input + s.output) / s.turns).sort((a,b) => a-b);
  const middle = Math.floor(rates.length / 2);
  const rate = Math.round((rates[middle] + rates[rates.length - middle - 1]) / 2);
  if (!Number.isSafeInteger(rate) || rate < 1) return {};
  const covered = new Set();
  for (const estimate of Object.values(cloud || {})) {
    for (const [date, part] of Object.entries(estimate.utcSources || {})) if (part.tokens > 0) covered.add(date);
  }
  const measured = new Set();
  for (const e of entries) {
    if (e.chatWork && e.sessionId && e.tokens > 0) measured.add(dayKey(new Date(e.ts)) + '/' + hash(String(e.sessionId)).slice(0, 16));
  }
  const out = {};
  function add(key, at, tokens, visible) {
    const day = key.slice(0, 10);
    if (measured.has(key) || cloud?.[day]?.tokens > 0 || covered.has(new Date(at).toISOString().slice(0, 10))) return;
    const row = out[day] ||= { tokens: 0, visible: 0 };
    row.tokens += tokens;
    if (visible) row.visible += tokens;
  }
  for (const [key, s] of Object.entries(store.samples)) add(key, s.through, s.input + s.output, true);
  for (const [key, item] of Object.entries(store.observations || {})) add(key, item.at, item.rounds * rate, false);
  return out;
}

function mergeChatTokenDays(days, estimates, from, to) {
  const byDay = new Map(days.map(day => [day.day, day]));
  for (const key of new Set([...byDay.keys(), ...Object.keys(estimates)])) {
    if (key < from || key >= to) continue;
    const day = byDay.get(key) || { day: key, threads: 0, hours: Array(24).fill(0), projects: [], ioTokens: 0 };
    const prev = day.chatEstimate?.tokens || 0;
    const estimate = day.chatWorkEstimate?.tokens > 0 ? null : estimates[key];
    const tokens = estimate?.tokens || 0;
    if (!prev && !tokens) continue;
    const models = (day.models || []).filter(row => row.model !== CHAT_ESTIMATE);
    const unpricedModels = (day.unpricedModels || []).filter(name => name !== CHAT_ESTIMATE);
    if (tokens) {
      models.push({ model: CHAT_ESTIMATE, value: tokens, costUsd: null });
      models.sort((a, b) => b.value - a.value);
      unpricedModels.push(CHAT_ESTIMATE);
    }
    const updated = { ...day, models, unpricedModels,
      tokens: (day.tokens || 0) - prev + tokens, value: (day.value || 0) - prev + tokens,
      unpricedTokens: (day.unpricedTokens || 0) - prev + tokens };
    if (estimate) updated.chatEstimate = estimate;
    else delete updated.chatEstimate;
    if (!updated.tokens && !day.threads) byDay.delete(key);
    else byDay.set(key, updated);
  }
  return [...byDay.values()].sort((a,b) => a.day.localeCompare(b.day));
}

module.exports = { CHAT_ESTIMATE, chatTokenEstimates, mergeChatTokenDays, accountKey, chatSince, dayKey, readChatActivity, mergeChatActivity };
