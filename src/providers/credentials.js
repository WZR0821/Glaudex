'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PROVIDER_BY_ID } = require('../provider-config');
const { roots, qwenRoots } = require('./local-activity');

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

const valid = value => typeof value === 'string' && !/[\s$]/.test(value.trim()) ? value.trim() : '';

async function claudeGlmKey(home = os.homedir(), env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  for (const name of ['settings.local.json','settings.json']) {
    try {
      const config = JSON.parse(await read(path.join(dir, name))).env;
      const url = new URL(config.ANTHROPIC_BASE_URL);
      if (!['https://open.bigmodel.cn','https://api.z.ai'].includes(url.origin)
        || !/^\/api\/anthropic\/?$/.test(url.pathname)) continue;
      const key = valid(config.ANTHROPIC_AUTH_TOKEN) || valid(config.ANTHROPIC_API_KEY);
      if (key) return key;
    } catch {}
  }
  return '';
}

// Only direct fields from the same provider block can be paired. Do not
// interpret YAML anchors, interpolations or arrays as credentials.
function configCandidates(text, id) {
  const aliases = id === 'kimi' ? ['kimi','kimi-code','kimi_code','moonshot','moonshotai'] : [id];
  const blocks = [];
  try {
    const json = JSON.parse(text);
    if (json && typeof json === 'object') {
      for (const name of aliases) blocks.push(json.providers?.[name], json[name]);
      if (!json.providers && (!json.provider || aliases.includes(json.provider))) blocks.push(json);
    }
  } catch {
    const stack = [];
    let section = '';
    const root = {};
    for (const line of text.split(/\r?\n/)) {
      const header = line.match(/^\s*\[([^\]]+)\]/);
      if (header) {
        section = header[1].toLowerCase().replace(/["']/g,'');
        stack.length = 0;
        stack.push({ level: -1, path: section, block: {} });
        if (aliases.includes(section.replace(/^providers?\./,''))) blocks.push(stack[0].block);
        continue;
      }
      const m = line.match(/^( *)["']?([\w-]+)["']?\s*[:=]\s*(.*?)\s*(?:#.*)?$/);
      if (!m) continue;
      const [, indent, key, raw] = m;
      while (stack.length && stack.at(-1).level >= indent.length) stack.pop();
      const parent = stack.at(-1);
      if (!raw) {
        const name = (parent ? parent.path + '.' : '') + key.toLowerCase();
        const block = {};
        stack.push({ level: indent.length, path: name, block });
        if (aliases.includes(name.replace(/^providers?\./,''))) blocks.push(block);
      } else if (parent || (!section && !indent)) {
        (parent?.block || root)[key] = raw.replace(/^["']|["']$/g,'');
      }
    }
    if (!blocks.length && (!root.provider || aliases.includes(root.provider))) blocks.push(root);
  }
  const candidates = [];
  for (const section of blocks) {
    if (!section) continue;
    const url = section.base_url || section.baseUrl;
    const key = valid(section.apiKey || section.api_key || section.access_token || section.oauth?.access_token);
    if (!key || !officialUrl(url, id)) continue;
    candidates.push({ key, coding: id === 'kimi' && url && new URL(url).origin === 'https://api.kimi.com' });
  }
  return candidates;
}

function keyFromConfig(text, id) {
  const keys = configCandidates(text, id);
  return (keys.find(k => k.coding) || keys[0])?.key || '';
}

function configFiles(home, env) {
  const dsh = env.DSH_HOME || path.join(home, '.dsh');
  return {
    kimi: [path.join(env.KIMI_CODE_HOME || path.join(home, '.kimi-code'), 'config.toml'), path.join(env.KIMI_DATA_DIR || path.join(home, '.kimi'), 'config.toml')],
    deepseek: [path.join(dsh, 'config.json'), path.join(dsh, 'config.yaml'), path.join(home, '.config/deepseek/api_key')],
    qwen: qwenRoots(home, env).map(dir => path.join(dir, 'settings.json')),
    minimax: ['config.json', 'config.toml', 'config.yaml'].map(name => path.join(home, '.mmx', name))
  };
}

async function discoverKey(id, home = os.homedir(), env = process.env) {
  if (id === 'kimi' && valid(env.KIMI_CODING_API_KEY)) return valid(env.KIMI_CODING_API_KEY);
  const candidates = [];
  for (const file of configFiles(home, env)[id] || []) {
    const content = await read(file);
    if (id === 'deepseek' && path.basename(file) === 'api_key') {
      if (valid(content)) return valid(content);
    } else candidates.push(...configCandidates(content, id));
  }
  return (candidates.find(k => k.coding) || candidates[0])?.key
    || PROVIDER_BY_ID[id]?.envKeys?.map(name => valid(env[name])).find(Boolean) || '';
}

async function detectLocal(home = os.homedir(), env = process.env, custom = {}) {
  const status = {};
  for (const [id, , dir] of roots(home, env, custom)) {
    if (!id) continue;
    const logs = (await fs.stat(dir).catch(() => null))?.isDirectory();
    status[id] ||= { logs: null };
    if (logs && (!status[id].logs || custom[id])) status[id].logs = dir.replace(home, '~');
  }
  const files = configFiles(home, env);
  for (const id of ['kimi','deepseek','glm','minimax','qwen']) {
    status[id] ||= {};
    status[id].configured = PROVIDER_BY_ID[id].envKeys.some(k => Boolean(valid(env[k])));
    if (id === 'glm') status[id].configured ||= Boolean(await claudeGlmKey(home, env));
    for (const file of files[id] || []) status[id].configured ||= Boolean((await fs.stat(file).catch(() => null))?.isFile());
  }
  return status;
}

module.exports = { claudeGlmKey, discoverKey, detectLocal, keyFromConfig };
