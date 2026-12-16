'use strict';

const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const { availableParallelism } = require('node:os');
const fs = require('node:fs/promises');
const { readTranscriptFile, isCompressedTranscript } = require('../transcript-reader');
const { parseCodexRolloutLines } = require('../codex-token-activity');

if (!isMainThread) {
  parentPort.on('message', async file => {
    const cache = new Map();
    try {
      await readTranscriptFile(file, cache, parseCodexRolloutLines, { strict: true });
      parentPort.postMessage(cache.get(file));
    } catch { parentPort.postMessage(null); }
  });
}

function readWorker(worker, file) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      worker.off('message', done);
      worker.off('error', fail);
      worker.off('exit', fail);
    }
    function done(record) { cleanup(); resolve(record); }
    function fail(error) { cleanup(); reject(error); }
    worker.once('message', done);
    worker.once('error', fail);
    worker.once('exit', fail);
    worker.postMessage(file);
  });
}

// Read large cold files off the Electron event loop. Keep the full results only
// until the history pass consumes them. The live reader retains its append offset.
async function warmCodexCache(files, cache, history, cutoff, { historyOnly = false, onProgress, maxWorkers = 4 } = {}) {
  let warmed = false;
  const queue = [];
  for (const file of files) {
    if (history.has(file) || (!historyOnly && cache.has(file))) continue;
    const info = await fs.stat(file).catch(() => null);
    if (info && (historyOnly || info.mtimeMs >= cutoff) && (info.size > 256 * 1024 || isCompressedTranscript(file))) {
      queue.push({ file, size: info.size, mtime: info.mtimeMs });
    }
  }
  const total = queue.length;
  queue.sort((a, b) => historyOnly ? a.size - b.size : a.mtime - b.mtime);
  let done = 0;
  const count = Math.min(queue.length, maxWorkers, Math.max(1, availableParallelism() - 2));
  await Promise.all(Array.from({ length: count }, async () => {
    let worker;
    try {
      worker = new Worker(__filename);
      while (queue.length) {
        const { file } = queue.pop();
        const record = await readWorker(worker, file);
        if (!record) continue;
        if (historyOnly) {
          history.set(file, record);
          continue;
        }
        if (record.compressed) warmed = true;
        if (record.entries.some(e => e.ts < cutoff)) history.set(file, record);
        cache.set(file, { ...record, entries: record.entries.filter(e => e.ts >= cutoff) });
        onProgress?.(++done, total);
      }
    } catch { /* The regular reader retries every file missing from the cache. */ }
    finally { await worker?.terminate(); }
  }));
  return warmed;
}

module.exports = { warmCodexCache };
