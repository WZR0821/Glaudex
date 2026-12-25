'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { readTranscriptFile } = require('../transcript-reader');
const { normalizeModel, routeEntries } = require('../core/harness-router');
const { toFiniteNumber } = require('../core/utils');

const count = value => Math.max(0, Math.floor(toFiniteNumber(value) || 0));
function timestamp(value) {
  const n = toFiniteNumber(value);
  return n == null ? Date.parse(value) : n < 1e11 ? n * 1000 : n;
}

function tokenParts(u) {
  const read = count(u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens
    ?? u.cachedContentTokenCount ?? u.input_cache_read ?? u.inputCacheRead ?? u.cacheReadTokens
    ?? u.cacheRead ?? u.cache_read_input_tokens ?? u.cache?.read ?? u.input_tokens_details?.cached_tokens);
  const write = count(u.input_cache_creation ?? u.inputCacheCreation ?? u.cacheWriteTokens
    ?? u.cacheCreation ?? u.cache_creation_input_tokens ?? u.cache?.write);
  const total = count(u.prompt_tokens ?? u.promptTokenCount ?? u.inputTokens ?? u.input_tokens);
  const base = count(u.input_other ?? u.inputOther ?? u.uncachedInputTokens ?? u.prompt_cache_miss_tokens
    ?? u.input ?? (u.cacheReadTokens != null || u.cacheWriteTokens != null ? u.inputTokens : undefined)
    ?? (u.cache_read_input_tokens != null || u.cache_creation_input_tokens != null ? u.input_tokens : total - read - write));
  const output = count(u.output ?? u.outputTokens ?? u.completion_tokens ?? u.output_tokens
    ?? (count(u.candidatesTokenCount) + count(u.thoughtsTokenCount)));
  return [base, read, write, output + (u.output != null ? count(u.reasoning) : 0)];
}

function parseRecord(row, state, meta) {
  if (!row || typeof row !== 'object') return;
  const envelope = meta.harness === 'kimi-code' && row.message?.type;
  const r = envelope ? row.message : row.event && typeof row.event === 'object' ? row.event : row;
  const data = r.payload || r.data || r;
  const message = data.message || data.response || data;
  const type = r.type || data.type;
  const config = data.header?.config;
  const model = normalizeModel(config?.model || data.model || r.model || message.source?.model || message.model || message.modelID || data.request?.model);
  if (model) state.model = model;
  const cwd = data.cwd || r.cwd || data.header?.cwd || data.directory || message.path?.cwd;
  if (typeof cwd === 'string') state.cwd = cwd;
  if (meta.harness === 'dsh') {
    if (type === 'session') {
      state.sessionId = r.id || data.sessionId;
      state.seeded = (r.isSeeded ?? data.isSeeded) === true;
      state.inherited = count(r.inheritedEventCount ?? data.inheritedEventCount);
      return;
    }
    if (type === 'session/end-seed') { state.seeded = false; return; }
    if (state.seeded || (r.seq != null && r.seq < state.inherited)) return;
  }
  const sessionId = data.sessionId || r.sessionId || r.session_id || message.sessionID || state.sessionId || meta.sessionId;
  const clock = v => typeof v === 'number' || typeof v === 'string' ? v : undefined;
  const ts = timestamp((envelope ? row.timestamp : null) ?? r.time?.created ?? clock(r.time) ?? r.timestamp
    ?? row.timestamp ?? data.timestamp ?? r.ts ?? clock(row.time));
  if (!(ts > 0) || !Number.isFinite(new Date(ts).getTime())) return;
  let usage = data.usage || r.usage || message.usage || message.usageMetadata || data.usageMetadata || data.token_usage || data.tokenUsage;
  let id = r.requestId || r.request_id || row.uuid || r.id || data.requestId || message.id;
  if (meta.harness === 'kimi-code') {
    id = data.message_id || message.message_id || r.message_id || id;
    if (type === 'usage.record') {
      if ((r.usageScope ?? r.usage_scope ?? data.usageScope ?? data.usage_scope ?? data.scope ?? r.scope) !== 'turn') return;
      usage ||= data;
    } else if (type !== 'StatusUpdate') return;
  } else if (meta.harness === 'dsh') {
    const chunk = data.chunk;
    if (type === 'assistant/chunk' && chunk?.type === 'usage') usage = chunk.usage;
    if (type === 'assistant/message' || type === 'assistant/attempt') {
      const stream = message.stream || data.stream;
      if (Array.isArray(stream)) usage ||= stream.findLast(c => c?.type === 'usage')?.usage;
      usage ||= message.tokenUsage || message.parts?.find?.(p => p?.type === 'usage')?.usage;
    }
    const turn = data.turn ?? data.turnId ?? r.turn;
    const step = data.step ?? data.stepId ?? r.step;
    if (turn != null && step != null && type !== 'compaction/summary') id = 'step:' + turn + ':' + step;
    if (type === 'compaction/summary') id = 'compact:' + (r.seq ?? id ?? ts);
  } else if (meta.harness === 'opencode') {
    if (message.role !== 'assistant') return;
    usage = message.tokens || usage;
  }
  if (!usage || typeof usage !== 'object' || (type !== 'compaction/summary' && /summary|session.total/i.test(type))) return;
  const parts = tokenParts(usage);
  if (data.cumulative || usage.cumulative) {
    const last = state.last;
    state.last = parts.slice();
    if (last && parts.every((n, i) => n >= last[i])) parts.forEach((n, i) => { parts[i] = n - last[i]; });
  }
  const [base, read, write, output] = parts;
  const inputTokens = base + read + write;
  if (!inputTokens && !output) return;
  const key = id || [meta.harness === 'kimi-code' ? meta.source : '', ts, state.model, ...parts].join(':');
  return {
    id: sessionId + ':' + key, ts, sessionId, cwd: state.cwd || meta.cwd || null,
    model: state.model || meta.model || null, source: ['dsh','opencode'].includes(meta.harness) ? meta.harness + ':' + sessionId : meta.source, harness: meta.harness,
    tokens: inputTokens + output, ioTokens: base + write + output, inputTokens, baseInputTokens: base,
    cachedInputTokens: read, cacheWrite5mTokens: write, cacheWrite1hTokens: 0, outputTokens: output,
    weighted: base + write + read * 0.1 + output * 5, final: type === 'assistant/message'
  };
}

function parseLines(raw, state, meta) {
  const entries = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = parseRecord(JSON.parse(line), state, meta);
      if (entry) entries.push(entry);
    } catch { /* partial lines and unsupported records */ }
  }
  return entries;
}

function distinct(entries) {
  const unique = new Map();
  for (const entry of entries) {
    const key = entry.harness + ':' + entry.id;
    const previous = unique.get(key);
    if (!previous?.final || entry.final) {
      unique.set(key, previous?.legacySource ? { ...entry, legacySource: previous.legacySource } : entry);
    }
  }
  return [...unique.values()];
}

function qwenRoots(home, env) {
  return [...new Set([env.QWEN_RUNTIME_DIR, env.QWEN_DATA_DIR, env.QWEN_HOME, path.join(home, '.qwen')].filter(Boolean))];
}

function roots(home = os.homedir(), env = process.env, custom = {}) {
  return [
    ['kimi', 'kimi-code', path.join(env.KIMI_CODE_HOME || path.join(home, '.kimi-code'), 'sessions')],
    ['kimi', 'kimi-code', path.join(env.KIMI_DATA_DIR || path.join(home, '.kimi'), 'sessions')],
    ['deepseek', 'dsh', path.join(env.DSH_HOME || path.join(home, '.dsh'), 'sessions')],
    ...qwenRoots(home, env).map(dir => ['qwen', 'qwen-code', path.join(dir, 'projects')]),
    ['minimax', 'mmx', path.join(home, '.mmx/sessions')],
    [null, 'opencode', path.join(home, '.local/share/opencode/storage/message')],
    ...Object.entries(custom).flatMap(([id, dir]) => {
      if (typeof dir !== 'string') return [];
      if (dir.startsWith('~/')) dir = path.join(home, dir.slice(2));
      if (!path.isAbsolute(dir)) return [];
      return [[id, id === 'deepseek' ? 'dsh' : 'custom', path.normalize(dir)]];
    })
  ];
}

async function* walk(dir, depth = 0) {
  if (depth > 12) return;
  for (const item of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) yield* walk(file, depth + 1);
    else if (item.isFile()) yield file;
  }
}

async function metadata(file, harness) {
  let dir = path.dirname(file);
  const stem = path.basename(file).replace(/\.jsonl?(?:\.zstd?)?$/, '');
  if (harness === 'kimi-code' && path.basename(path.dirname(dir)) === 'agents') dir = path.dirname(path.dirname(dir));
  const session = /^(wire|session(?:\.v\d+)?)$/.test(stem) || harness === 'opencode';
  let state = {};
  if (session && harness !== 'opencode') {
    try { state = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8')) || {}; } catch {}
  }
  return { harness, source: harness + ':' + file.replace(/\.zstd?$/, ''),
    sessionId: state.sessionId || state.session_id || (session ? path.basename(dir) : stem),
    cwd: state.cwd || state.workDir || null, model: normalizeModel(state.model) };
}

// Only read known event/message tables. Never copy the conversation text into the store.
function databaseRows(file, harness, since) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  const entries = [];
  const states = new Map();
  try {
    // DSH's usage view includes inherited rows and archived calls. Only count
    // calls made after a fork, and never decompress message bodies for this view.
    if (harness === 'dsh' && db.prepare('PRAGMA table_info(session_llm_calls)').all().length) {
      const summary = db.prepare('PRAGMA table_info(session_summary)').all().map(c => c.name);
      const joined = summary.includes('session_id') && summary.includes('inherited_count');
      const query = 'SELECT c.*, ' + (joined && summary.includes('cwd') ? 's.cwd' : 'NULL AS cwd')
        + ' FROM session_llm_calls c ' + (joined ? 'LEFT JOIN session_summary s USING(session_id) ' : '')
        + 'WHERE (c.time >= ? OR (c.time < 100000000000 AND c.time >= ?)) ' + (joined ? 'AND c.seq >= coalesce(s.inherited_count, 0)' : '');
      for (const row of db.prepare(query).iterate(since, since / 1000)) {
        const sessionId = row.session_id;
        const entry = parseRecord({
          type: row.turn == null ? 'compaction/summary' : 'assistant/message',
          time: row.time, model: row.model, seq: row.seq, turn: row.turn, step: row.step,
          usage: { inputTokens: row.input_tokens, cacheReadTokens: row.cache_read_tokens || 0,
            cacheWriteTokens: row.cache_write_tokens || 0, outputTokens: row.output_tokens }
        }, {}, { harness, sessionId, cwd: row.cwd });
        if (entry) entries.push(entry);
      }
      return entries;
    }
    for (const table of harness === 'opencode' ? ['message'] : ['session_events', 'events', 'token_meter', 'messages']) {
      const columns = db.prepare('PRAGMA table_info(' + table + ')').all().map(c => c.name);
      if (!columns.length) continue;
      const time = ['time_created', 'timestamp', 'time', 'created_at'].find(key => columns.includes(key));
      const fields = ['id', 'session_id', 'request_id', 'type', 'data', 'event', 'payload', 'usage', 'model',
        'time_created', 'timestamp', 'time', 'created_at', 'turn', 'step', 'seq', 'codec'].filter(key => columns.includes(key));
      if (!fields.length) continue;
      const bound = harness === 'opencode' && time;
      const where = bound ? ` WHERE (${time} >= ? OR (${time} < 100000000000 AND ${time} >= ?))` : '';
      const query = 'SELECT ' + fields.join(',') + ' FROM ' + table + where + (time ? ' ORDER BY ' + time : '');
      for (const row of db.prepare(query).iterate(...(bound ? [since, since / 1000] : []))) {
        let body = row.data ?? row.event ?? row.payload;
        let usage = row.usage;
        try {
          if (row.codec === 1 && body != null) body = require('node:zlib').zstdDecompressSync(body, { maxOutputLength: 32 * 1024 * 1024 }).toString();
          if (typeof body === 'string') body = JSON.parse(body);
        } catch { body = null; }
        try { if (typeof usage === 'string') usage = JSON.parse(usage); } catch { usage = null; }
        const sessionId = row.session_id || body?.sessionID || body?.sessionId || 'db';
        if (!states.has(sessionId)) states.set(sessionId, {});
        const raw = { ...row, data: undefined, event: undefined, payload: undefined, timestamp: row[time],
          usage, ...(body || {}), sessionId };
        if (harness === 'opencode' && raw.role === 'assistant' && !raw.sessionID) raw.sessionID = sessionId;
        const entry = parseRecord(raw, states.get(sessionId), { harness, sessionId, source: harness + ':db:' + sessionId });
        if (entry?.ts >= since) entries.push(entry);
      }
      if (entries.length) break;
    }
  } finally { db.close(); }
  return entries;
}

function createScanner({ home = os.homedir(), env = process.env } = {}) {
  const cache = new Map();
  const dbCache = new Map();
  let snapshot, pending;
  async function scan(enabled, since, custom, { force, scanned } = {}) {
    const signatures = {};
    const sharedFailures = new Set();
    const failure = (id, harness) => id ? failures.add(id) : sharedFailures.add(harness);
    const skip = (file, signature) => {
      if (!scanned) return false;
      const key = createHash('sha256').update('harness:' + file).digest('hex').slice(0, 24);
      signatures[key] = { g: signature, c: '' };
      return !force && scanned[key]?.g === signature;
    };
    const result = new Map();
    const failures = new Set();
    const live = new Set();
    const add = (entries, fallback, harness) => {
      for (const [id, rows] of routeEntries(distinct(entries), fallback, harness)) {
        if (!result.has(id)) result.set(id, []);
        for (const row of rows) result.get(id).push(row);
      }
    };
    const databases = [
      ['opencode', null, path.join(home, '.local/share/opencode/opencode.db')],
      ['dsh', 'deepseek', path.join(env.DSH_HOME || path.join(home, '.dsh'), 'data.db')]
    ];
    for (const [id, harness, dir] of roots(home, env, custom)) {
      if (id && !enabled.includes(id)) continue;
      const rows = [];
      const files = [];
      const generations = new Map();
      if (harness === 'dsh') databases.push(['dsh', id, path.join(dir, '.segments/sessions.sqlite')]);
      for await (const file of walk(dir)) {
        const match = harness === 'dsh' && /^session(?:\.v(\d+))?\.jsonl(?:\.zstd?)?$/.exec(path.basename(file));
        if (!match) { files.push(file); continue; }
        const parent = path.dirname(file);
        const version = Number(match[1] || 0);
        const old = generations.get(parent);
        const plain = file.endsWith('.jsonl');
        const mtime = (await fs.stat(file).catch(() => null))?.mtimeMs || 0;
        if (!old || old.version < version || old.version === version && (plain !== old.plain ? plain : mtime > old.mtime))
          generations.set(parent, { version, file, plain, mtime });
      }
      for (const item of generations.values()) files.push(item.file);
      // One OpenCode session can span many files. Re-read a changed group
      // together so the archive never receives partial per-session totals.
      if (harness === 'opencode' && scanned) {
        const groups = new Map();
        for (const file of files) {
          if (!file.endsWith('.json')) continue;
          const dir = path.dirname(file);
          if (!groups.has(dir)) groups.set(dir, []);
          const info = await fs.stat(file).catch(() => null);
          if (info) groups.get(dir).push([file, info.ino, info.size, info.mtimeMs]);
        }
        files.length = 0;
        for (const [dir, group] of groups) {
          const digest = createHash('sha256').update(JSON.stringify(group)).digest('hex');
          if (!skip(dir, digest)) for (const [file] of group) files.push(file);
        }
      }
      for (const file of files) {
        if (harness === 'kimi-code' ? !file.endsWith('/wire.jsonl')
          : harness === 'opencode' ? !file.endsWith('.json')
          : !/\.jsonl(\.zstd?)?$/.test(file) || (harness === 'qwen-code' && !file.includes('/chats/'))) continue;
        const stat = await fs.stat(file).catch(() => null);
        if (!stat || stat.mtimeMs < since || live.has(file)) continue;
        live.add(file);
        const signature = [stat.ino, stat.size, stat.mtimeMs].join(':');
        if (harness !== 'opencode' && skip(file, signature)) continue;
        if (force) cache.delete(file);
        const meta = await metadata(file, harness);
        try {
          if (harness === 'opencode') {
            let record = cache.get(file);
            if (record?.signature !== signature) {
              const entry = parseRecord(JSON.parse(await fs.readFile(file, 'utf8')), {}, meta);
              record = { signature, entry };
              cache.set(file, record);
            }
            if (record.entry?.ts >= since) rows.push({ ...record.entry, legacySource: meta.source });
            continue;
          }
          const parsed = await readTranscriptFile(file, cache, (raw, state) => parseLines(raw, state, meta),
            { retainFromTs: since, strict: true, framed: harness === 'dsh' });
          for (const entry of parsed) rows.push(entry);
        } catch { failure(id, harness); }
      }
      add(rows, id, harness);
    }
    for (const [harness, id, file] of databases) {
      if (id && !enabled.includes(id)) continue;
      const info = await fs.stat(file).catch(() => null);
      if (!info) { dbCache.delete(file); continue; }
      const wal = await fs.stat(file + '-wal').catch(() => null);
      const signature = [info.ino, info.mtimeMs, info.size, wal?.ino, wal?.mtimeMs, wal?.size, since].join(':');
      if (skip(file, createHash('sha256').update(signature).digest('hex'))) continue;
      try {
        let record = force ? null : dbCache.get(file);
        if (record?.signature !== signature) {
          record = { signature, entries: databaseRows(file, harness, since) };
          dbCache.set(file, record);
        }
        add(record.entries, id, harness);
      } catch {
        failure(id, harness);
      }
    }
    for (const file of cache.keys()) if (!live.has(file)) cache.delete(file);
    for (const [id, rows] of result) result.set(id, distinct(rows));
    result.failures = failures;
    result.sharedFailures = sharedFailures;
    result.scanned = signatures;
    return result;
  }
  return async (enabled, since, custom = {}, options = {}) => {
    const key = JSON.stringify([enabled, since, custom, options.owner]);
    if (!options.force && !options.scanned && snapshot?.key === key && Date.now() - snapshot.at < 15000) return snapshot.result;
    while (pending) {
      if (pending.key === key && (!options.force || pending.force)) return pending.promise;
      await pending.promise.catch(() => {});
    }
    const promise = scan(enabled, since, custom, options).then(result => {
      snapshot = { key, at: Date.now(), result };
      return result;
    }).finally(() => { if (pending?.key === key) pending = null; });
    pending = { key, promise, force: options.force };
    return promise;
  };
}

module.exports = { tokenParts, parseRecord, qwenRoots, roots, parseLines, distinct, createScanner, databaseRows };
