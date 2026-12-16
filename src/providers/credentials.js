'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PROVIDER_BY_ID } = require('../provider-config');
const { roots } = require('./local-activity');

async function read(file) {
  try {
    const info = await fs.stat(file);
    if (info.isFile() && info.size < 1024 * 1024) return (await fs.readFile(file, 'utf8')).trim();
  } catch {}
  return '';
}

function officialUrl(value, id) {
  if (!value) return true;
  const origins = { kimi: ['https://api.kimi.com', 'https://api.moonshot.cn', 'https://api.moonshot.ai'],
    deepseek: ['https://api.deepseek.com'], minimax: ['https://api.minimax.io', 'https://api.minimaxi.com'] };
  try { return origins[id]?.includes(new URL(value).origin); } catch { return false; }
}

async function claudeGlmKey(home = os.homedir()) {
  try {
    const { env } = JSON.parse(await read(path.join(home, '.claude/settings.json')));
    const url = new URL(env.ANTHROPIC_BASE_URL);
    if (!['https://open.bigmodel.cn', 'https://api.z.ai'].includes(url.origin)
      || !/^\/api\/anthropic\/?$/.test(url.pathname)) return '';
    const key = env.ANTHROPIC_AUTH_TOKEN;
    return typeof key === 'string' && !/[\s$]/.test(key.trim()) ? key.trim() : '';
  } catch { return ''; }
}

function keyFromConfig(text, id) {
  const valid = value => typeof value === 'string' && !/[\s$]/.test(value.trim()) ? value.trim() : '';
  try {
    const parsed = JSON.parse(text);
    const section = parsed[id] || parsed;
    if (!officialUrl(section.base_url || section.baseUrl, id)) return '';
    return valid(section.apiKey || section.api_key || section.oauth?.access_token);
  } catch {}
  // Never take a different provider's key from a multi-provider file.
  for (const block of text.split(/(?=^\s*\[)/m)) {
    const section = block.trim().match(/^\[([^\]]+)\]/)?.[1];
    if (section && !section.toLowerCase().includes(id)) continue;
    const host = block.match(/^\s*(?:base_url|baseUrl)\s*[:=]\s*["']?([^"'\s]+)/m)?.[1];
    if (!officialUrl(host, id)) continue;
    const key = valid(block.match(/^\s*(?:api_key|apiKey|access_token)\s*[:=]\s*["']?([^"'\s#]+)/m)?.[1]);
    if (key) return key;
  }
  return '';
}

async function discoverKey(id, home = os.homedir(), env = process.env) {
  const dsh = env.DSH_HOME || path.join(home, '.dsh');
  const files = {
    kimi: [path.join(env.KIMI_CODE_HOME || path.join(home, '.kimi-code'), 'config.toml'), path.join(env.KIMI_DATA_DIR || path.join(home, '.kimi'), 'config.toml')],
    deepseek: [path.join(dsh, 'config.json'), path.join(dsh, 'config.yaml')],
    minimax: ['config.json', 'config.toml', 'config.yaml'].map(name => path.join(home, '.mmx', name))
  };
  if (id === 'deepseek') {
    const key = await read(path.join(home, '.config/deepseek/api_key'));
    if (key && !/\s/.test(key)) return key;
  }
  for (const file of files[id] || []) {
    const key = keyFromConfig(await read(file), id);
    if (key) return key;
  }
  return PROVIDER_BY_ID[id]?.envKeys?.map(name => env[name]?.trim()).find(Boolean) || '';
}

async function detectLocal(home = os.homedir(), env = process.env) {
  const status = {};
  for (const [id, , dir] of roots(home, env)) {
    if (!id || status[id]?.logs) continue;
    const logs = (await fs.stat(dir).catch(() => null))?.isDirectory();
    status[id] = { logs: logs ? dir.replace(home, '~') : null };
  }
  for (const id of ['kimi', 'deepseek', 'glm', 'minimax', 'qwen']) {
    status[id] ||= {};
    status[id].configured = Boolean(PROVIDER_BY_ID[id].envKeys.some(k => env[k]));
    const files = { kimi: [env.KIMI_CODE_HOME || path.join(home, '.kimi-code'), 'config.toml'],
      deepseek: [home, '.config/deepseek/api_key'], qwen: [home, '.qwen/settings.json'], minimax: [home, '.mmx'] };
    if (files[id]) status[id].configured ||= Boolean(await fs.stat(path.join(...files[id])).catch(() => null));
  }
  return status;
}

module.exports = { claudeGlmKey, discoverKey, detectLocal, keyFromConfig };
