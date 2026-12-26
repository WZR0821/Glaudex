'use strict';

// 返工防回归测试：覆盖周报分母、全工程文案键存在性（含三元表达式）、真实 preload 面板握手、桌面/手机/设置第 1 & 第 2 轮全部修复项。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

// 单元测试在没装 Electron 的 Linux CI 上也要能跑：拿不到可执行文件、或不是 macOS 时跳过真窗口那一项（macOS CI 会单独跑它）。
function resolveElectron() {
  if (process.platform !== 'darwin') return null;
  try {
    const file = require('electron');
    return typeof file === 'string' && fs.existsSync(file) ? file : null;
  } catch {
    return null;
  }
}
const electronPath = resolveElectron();

const CHARTS = require('../src/mobile/charts');
const CARDS = require('../src/mobile/cards');

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

// 解析调用参数表达式（支持直接字符串、嵌套三元表达式、逻辑或），返回其中出现的所有静态文案键。
function extractKeyLiterals(expr) {
  const keys = [];
  const trimmed = expr.trim();
  if (!trimmed) return keys;
  // 去掉外层括号
  let s = trimmed;
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < s.length - 1; i += 1) {
      if (s[i] === '(') depth += 1;
      else if (s[i] === ')') depth -= 1;
      if (depth === 0) { wrapsWhole = false; break; }
    }
    if (!wrapsWhole) break;
    s = s.slice(1, -1).trim();
  }
  // 顶层三元运算符 cond ? a : b（只提取真/假分支，跳过条件部分）
  let depth = 0;
  let inStr = null;
  let qPos = -1;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inStr) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (depth === 0 && ch === '?' && s[i + 1] !== '.' && s[i + 1] !== '?') {
      qPos = i;
      break;
    }
  }
  if (qPos >= 0) {
    let ternaryDepth = 0;
    let bDepth = 0;
    inStr = null;
    let cPos = -1;
    for (let i = qPos + 1; i < s.length; i += 1) {
      const ch = s[i];
      if (inStr) {
        if (ch === '\\') { i += 1; continue; }
        if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') bDepth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') bDepth -= 1;
      else if (bDepth === 0) {
        if (ch === '?' && s[i + 1] !== '.' && s[i + 1] !== '?') ternaryDepth += 1;
        else if (ch === ':') {
          if (ternaryDepth === 0) { cPos = i; break; }
          ternaryDepth -= 1;
        }
      }
    }
    if (cPos > qPos) {
      return [
        ...extractKeyLiterals(s.slice(qPos + 1, cPos)),
        ...extractKeyLiterals(s.slice(cPos + 1))
      ];
    }
  }
  // 顶层 || 或 ??
  depth = 0;
  inStr = null;
  for (let i = 0; i < s.length - 1; i += 1) {
    const ch = s[i];
    if (inStr) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (depth === 0 && ((ch === '|' && s[i + 1] === '|') || (ch === '?' && s[i + 1] === '?'))) {
      return [
        ...extractKeyLiterals(s.slice(0, i)),
        ...extractKeyLiterals(s.slice(i + 2))
      ];
    }
  }
  // 直接字符串字面量
  const lit = /^['"]([A-Za-z0-9_.-]+)['"]$/.exec(s);
  if (lit) keys.push(lit[1]);
  return keys;
}

function collectCallArgAt(code, callRegex, argIndex) {
  const results = [];
  for (const m of code.matchAll(callRegex)) {
    const start = m.index + m[0].length;
    let depth = 1;
    let inStr = null;
    let argStart = start;
    let curArg = 0;
    for (let i = start; i < code.length; i += 1) {
      const ch = code[i];
      if (inStr) {
        if (ch === '\\') { i += 1; continue; }
        if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1;
        if (depth === 0) {
          if (curArg === argIndex) results.push(code.slice(argStart, i));
          break;
        }
      } else if (depth === 1 && ch === ',') {
        if (curArg === argIndex) {
          results.push(code.slice(argStart, i));
          break;
        }
        curArg += 1;
        argStart = i + 1;
      }
    }
  }
  return results;
}

// 只运行手机端格式化函数，不启动页面或连接任何服务。
test('mobile splitAmount keeps integer zeros after rounding and localizes 亿 / 億 / B', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'mobile', 'mobile.js'), 'utf8');
  const fn = src.match(/function splitAmount\(tokens\) \{[\s\S]*?\n\}/)[0];
  const cases = [
    [99.5, '99.5', '9.95'], [100, '100', '10'], [110, '110', '11'], [200, '200', '20'],
    [319.8, '320', '31.98'], [321, '321', '32.1'], [1000, '1000', '100']
  ];
  for (const [lang, unit] of [['zh-CN', '亿'], ['ja-JP', '億'], ['en-US', 'B']]) {
    const split = vm.runInNewContext(`(${fn})`, { lang });
    for (const [value, asian, english] of cases) {
      assert.deepEqual([...split(value * 1e8)], [lang === 'en-US' ? english : asian, unit], lang + ' ' + value);
    }
  }
});

test('every i18n and cards/mobile copy key referenced in code (including ternaries) exists in all 3 locales', () => {
  const root = path.join(__dirname, '..');
  const i18nSrc = fs.readFileSync(path.join(root, 'src', 'i18n.js'), 'utf8');
  const dictStart = i18nSrc.indexOf('const dict = {');
  const dictEnd = i18nSrc.indexOf('\n  function normalizeLanguage', dictStart);
  assert.ok(dictStart >= 0 && dictEnd > dictStart, 'dict not found in src/i18n.js');
  const i18nDict = vm.runInNewContext(`(${i18nSrc.slice(dictStart + 'const dict = '.length, dictEnd).replace(/;\s*$/, '')})`);
  const i18nKeys = new Set(Object.keys(i18nDict));
  const cardsKeys = new Set(Object.keys(CARDS.TEXT));

  // 读取 mobile.js 的 TEXT 三语字典
  const mobileSrc = fs.readFileSync(path.join(root, 'src', 'mobile', 'mobile.js'), 'utf8');
  const textStart = mobileSrc.indexOf('const TEXT = {');
  const textEnd = mobileSrc.indexOf('const EN_MONTHS =', textStart);
  assert.ok(textStart >= 0 && textEnd > textStart, 'TEXT dictionary not found in src/mobile/mobile.js');
  const mobileText = vm.runInNewContext(`(${mobileSrc.slice(textStart + 'const TEXT = '.length, textEnd).replace(/;\s*$/, '')})`);

  // 1) 验证 i18n dict 和 CARDS.TEXT 每个键都有 3 种语言
  for (const [k, v] of Object.entries(i18nDict)) {
    assert.ok(Array.isArray(v) && v.length === 3 && v.every((s) => typeof s === 'string'), `i18n key ${k} must have 3 locale strings`);
  }
  for (const [k, v] of Object.entries(CARDS.TEXT)) {
    assert.ok(Array.isArray(v) && v.length === 3 && v.every((s) => typeof s === 'string'), `CARDS.TEXT key ${k} must have 3 locale strings`);
  }
  for (const k of Object.keys(mobileText['zh-CN'])) {
    if (Array.isArray(mobileText['zh-CN'][k])) {
      assert.ok(Array.isArray(mobileText['en-US'][k]) && mobileText['en-US'][k].length === 7, `mobile TEXT en-US missing array key: ${k}`);
      assert.ok(Array.isArray(mobileText['ja-JP'][k]) && mobileText['ja-JP'][k].length === 7, `mobile TEXT ja-JP missing array key: ${k}`);
      continue;
    }
    assert.equal(typeof mobileText['en-US'][k], 'string', `mobile TEXT en-US missing key: ${k}`);
    assert.equal(typeof mobileText['ja-JP'][k], 'string', `mobile TEXT ja-JP missing key: ${k}`);
  }

  // 2) 检查 renderer.js / settings.js 中的 T(...)、I18N.t(...) 与 CARDS.text(...)
  for (const rel of ['src/renderer.js', 'src/settings.js']) {
    const code = stripComments(fs.readFileSync(path.join(root, rel), 'utf8'));
    for (const expr of collectCallArgAt(code, /\bT\s*\(/g, 0)) {
      for (const key of extractKeyLiterals(expr)) {
        assert.ok(i18nKeys.has(key), `${rel}: T(${expr.trim()}) references missing i18n key "${key}"`);
      }
    }
    for (const expr of collectCallArgAt(code, /\bI18N\.t\s*\(/g, 1)) {
      for (const key of extractKeyLiterals(expr)) {
        assert.ok(i18nKeys.has(key), `${rel}: I18N.t(..., ${expr.trim()}) references missing i18n key "${key}"`);
      }
    }
    for (const expr of collectCallArgAt(code, /\bCARDS\.text\s*\(/g, 1)) {
      for (const key of extractKeyLiterals(expr)) {
        assert.ok(cardsKeys.has(key), `${rel}: CARDS.text(..., ${expr.trim()}) references missing CARDS.TEXT key "${key}"`);
      }
    }
  }

  // 3) 检查 mobile.js 中的 T(...) 与 CARDS.text(...)
  const mobileCode = stripComments(mobileSrc);
  for (const expr of collectCallArgAt(mobileCode, /\bT\s*\(/g, 0)) {
    for (const key of extractKeyLiterals(expr)) {
      assert.ok(Object.prototype.hasOwnProperty.call(mobileText['zh-CN'], key), `src/mobile/mobile.js: T(${expr.trim()}) references missing key "${key}"`);
    }
  }
  for (const expr of collectCallArgAt(mobileCode, /\bCARDS\.text\s*\(/g, 1)) {
    for (const key of extractKeyLiterals(expr)) {
      assert.ok(cardsKeys.has(key), `src/mobile/mobile.js: CARDS.text(..., ${expr.trim()}) references missing CARDS.TEXT key "${key}"`);
    }
  }

  // 4) 检查 cards.js 内部 text(lang, ...)
  const cardsCode = stripComments(fs.readFileSync(path.join(root, 'src', 'mobile', 'cards.js'), 'utf8'));
  for (const expr of collectCallArgAt(cardsCode, /\btext\s*\(/g, 1)) {
    for (const key of extractKeyLiterals(expr)) {
      assert.ok(cardsKeys.has(key), `src/mobile/cards.js: text(..., ${expr.trim()}) references missing CARDS.TEXT key "${key}"`);
    }
  }
});

test('weekly recap chart divides model shares by week total tokens (not truncated model sum)', () => {
  const html = CHARTS.recapChart({
    tokens: 50_000_000,
    models: [
      { model: 'gemini-3-pro', label: 'Google Hydrogen', tokens: 22_000_000 },
      { model: 'claude-sonnet', label: 'Claude Sonnet', tokens: 19_000_000 }
    ]
  }, { lang: 'zh', dark: false });
  assert.match(html, /44%/, `expected 22M / 50M = 44%, got: ${html}`);
  assert.doesNotMatch(html, /54%|53%/, `must not divide by 41M model sum: ${html}`);

  const recapView = CARDS.buildView('recap', {
    weeklyReport: {
      start: '2026-12-14',
      end: '2026-12-20',
      tokens: 50_000_000,
      previousTokens: 45_000_000,
      activeDays: 5,
      sessions: 10,
      costUsd: 12.5,
      models: [
        { model: 'gemini-3-pro', tokens: 22_000_000 },
        { model: 'claude-sonnet', tokens: 19_000_000 }
      ],
      projects: []
    }
  });
  const cardHtml = CARDS.recapHtml(recapView, { lang: 'zh-CN', dark: false });
  assert.match(cardHtml, /44%/, `CARDS.recapHtml must pass report.tokens to recapChart: ${cardHtml}`);
});

test('real Electron windows verify preload ready handshake, desktop/mobile rework fixes, and settings update state', {
  skip: electronPath ? false : 'needs Electron on macOS'
}, () => {
  const helper = path.join(__dirname, 'helpers', 'rework-electron-check.js');
  const out = execFileSync(electronPath, [helper], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: process.env.CI ? 240_000 : 60_000
  });
  assert.match(out, /ALL_REWORK_ELECTRON_CHECKS_PASSED/);
});
