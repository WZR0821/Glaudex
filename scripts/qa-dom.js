'use strict';

function healthCheck() {
  const visible = (el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const parseRgba = (str) => {
    const m = String(str || '').match(/rgba?\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)(?:,\s*(\d+(?:\.\d+)?))?/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null;
  };
  const blend = (fg, bg) => {
    const a = fg[3];
    return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
  };
  const lum = (c) => {
    const ch = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
  };
  const contrastRatio = (fg, bg) => {
    const l1 = lum(fg);
    const l2 = lum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const effectiveBg = (el) => {
    const stack = [];
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const c = parseRgba(getComputedStyle(cur).backgroundColor);
      if (c && c[3] > 0) stack.push(c);
    }
    let col = document.documentElement.classList.contains('dark') ? [26, 26, 28, 1] : [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i -= 1) col = blend(stack[i], col);
    return col;
  };

  const errors = [];
  for (const node of document.querySelectorAll('[hidden]')) {
    if (getComputedStyle(node).display !== 'none' && visible(node)) errors.push('hidden ' + (node.id || node.className));
  }
  for (const img of document.images) {
    if (visible(img) && (!img.complete || !img.naturalWidth)) errors.push('image ' + img.id);
  }
  if (/\b(?:undefined|NaN)\b|\[object Object\]/.test(document.body.innerText)) errors.push('invalid text');
  if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('horizontal overflow');
  const title = document.querySelector('#tokenTitle, .token-heading h2');
  if (title && visible(title) && title.offsetHeight > 1.8 * parseFloat(getComputedStyle(title).fontSize)) errors.push('wrapped token title');
  // 新底栏激活项（.nav button.on）保持透明底，只靠主色字区分
  const tab = document.querySelector('.nav button.on');
  if (tab && visible(tab) && getComputedStyle(tab).backgroundColor !== 'rgba(0, 0, 0, 0)') errors.push('opaque tab');
  // 新设置页二维码占位文字可读性校验：浅色 --ink2 (#5c5c66 = rgb(92, 92, 102))、深色 rgba(235, 235, 245, 0.7)，均需对比度 >= 4.5
  const qr = document.querySelector('.qr-box span');
  if (qr && visible(qr)) {
    const bg = effectiveBg(qr);
    const fgRaw = parseRgba(getComputedStyle(qr).color);
    const fg = fgRaw && fgRaw[3] < 1 ? blend(fgRaw, bg) : fgRaw;
    const ratio = fg ? contrastRatio(fg, bg) : 0;
    if (ratio < 4.5) errors.push(`QR label contrast (${ratio.toFixed(2)} < 4.5, color=${getComputedStyle(qr).color})`);
  }
  if (errors.length) throw new Error(errors.join(', '));
  return true;
}

module.exports = (contents) => contents.executeJavaScript('(' + healthCheck.toString() + ')()');
