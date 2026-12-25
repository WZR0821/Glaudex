'use strict';

const { modelFamily } = require('../mobile/token-week');
const { HARNESS_IDS } = require('../provider-config');

function normalizeModel(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().split(/[/:]/).pop().toLowerCase().replaceAll('_', '-')
    .replace(/^glm(?=\d)/, 'glm-').replace(/^k2p5\b/, 'k2.5');
  return /^k[23](?:[.-]|$)/.test(name) ? 'kimi-' + name : name || null;
}

function resolveModelProvider(model, fallback) {
  const family = modelFamily(normalizeModel(model));
  return family === 'gpt' ? 'codex' : family === 'google' ? 'antigravity' : family || fallback;
}

// Keep first-party model groups inside their native meter (e.g. Google Claude/GPT).
function routeEntries(entries, fallback, harness) {
  const buckets = new Map();
  for (const entry of entries) {
    const owner = resolveModelProvider(entry.model, fallback);
    if (HARNESS_IDS.includes(fallback) && !HARNESS_IDS.includes(owner)) continue;
    const id = HARNESS_IDS.includes(owner) ? owner : fallback;
    if (!id) continue;
    if (!buckets.has(id)) buckets.set(id, []);
    if (HARNESS_IDS.includes(id)) {
      const base = entry.baseInputTokens ?? entry.inputTokens - entry.cachedInputTokens;
      const writes = (entry.cacheWrite5mTokens || 0) + (entry.cacheWrite1hTokens || 0);
      buckets.get(id).push({ ...entry, model: normalizeModel(entry.model), harness: entry.harness || harness,
        weighted: base + writes + entry.cachedInputTokens * 0.1 + entry.outputTokens * 5 });
    } else buckets.get(id).push(entry);
  }
  return buckets;
}

module.exports = { normalizeModel, resolveModelProvider, routeEntries };
