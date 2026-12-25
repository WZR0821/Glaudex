'use strict';

const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const hash = value => createHash('sha256').update(value).digest('hex');
const dayKey = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');

// OpenAI reports no usage for regular chats, so Glaudex counts them and never
// turns that count into tokens. Usage from Work comes from codex-breakdown.js.
const STORE_VERSION = 2;
// Renaming, archiving or syncing a list rewrites the update time of several
// conversations within seconds. Nobody replies in three of them that fast.
const BULK_GAP_MS = 5000;
const BULK_MIN = 3;

function accountKey(account, user) {
  return account ? hash(JSON.stringify([account, user || ''])).slice(0, 24) : null;
}

function chatSince(nowMs) {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 799).getTime();
}

// Conversations whose latest update belongs to such a batch.
function bulkUpdated(rows) {
  const out = new Set();
  const sorted = [...rows].sort((a, b) => a.updated - b.updated);
  let run = [];
  const close = () => {
    if (new Set(run.map(row => row.id)).size >= BULK_MIN) for (const row of run) out.add(row);
    run = [];
  };
  for (const row of sorted) {
    if (run.length && row.updated - run.at(-1).updated > BULK_GAP_MS) close();
    run.push(row);
  }
  close();
  return out;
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
      SELECT DISTINCT thread_hash(thread_id) AS id, source_created_at * 1000 AS created, source_updated_at * 1000 AS updated
      FROM local_thread_catalog
      WHERE source_kind = 'chatgpt' AND missing_candidate = 0 AND thread_id <> ''
        AND (host_id = ? OR host_id = ? OR substr(host_id, 1, length(?)) = ?)
        AND source_updated_at >= ?
    `).all(host, userHost, userId ? userHost + ':' : userHost, userId ? userHost + ':' : userHost, sinceMs / 1000);
    const bulk = bulkUpdated(rows);
    const events = new Map();
    const add = (id, at, extra) => {
      if (!(at >= sinceMs && at <= nowMs)) return;
      const event = { day: dayKey(new Date(at)), id, at: Math.trunc(at), ...extra };
      events.set(id + '/' + event.at, event);
    };
    for (const row of rows) {
      add(row.id, row.updated, bulk.has(row) ? { bulk: true } : null);
      add(row.id, row.created);
    }
    return [...events.values()].sort((a, b) => a.at - b.at);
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
  const known = saved?.version === 1 || saved?.version === STORE_VERSION;
  if (known) {
    for (const [day, ids] of Object.entries(saved.days || {})) if (Array.isArray(ids)) for (const id of ids) add(day, id);
  }
  const real = (events || []).filter(event => !event.bulk);
  // Version 1 counted batch updates as activity. Remove them once, while the
  // catalog still shows them. Later batches are ignored and never stored.
  if (saved?.version === 1 && events) {
    const kept = new Set(real.map(event => event.day + '/' + event.id));
    for (const { day, id, bulk } of events) {
      if (!bulk || kept.has(day + '/' + id) || !sets.get(day)?.delete(id)) continue;
      if (!sets.get(day).size) sets.delete(day);
    }
  }
  for (const { day, id } of real) add(day, id);
  const sorted = [...sets].sort(([a], [b]) => a.localeCompare(b));
  // A failed read cannot finish the cleanup, so it keeps the old version.
  return {
    store: { version: known && !events ? saved.version : STORE_VERSION, days: Object.fromEntries(sorted.map(([day, ids]) => [day, [...ids]])) },
    counts: Object.fromEntries(sorted.map(([day, ids]) => [day, ids.size]))
  };
}

module.exports = { accountKey, chatSince, dayKey, readChatActivity, mergeChatActivity };
