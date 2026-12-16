'use strict';

function healthCheck() {
  const visible = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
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
  const tab = document.querySelector('.tabs .tab-button.active');
  if (tab && getComputedStyle(tab).backgroundColor !== 'rgba(0, 0, 0, 0)') errors.push('opaque tab');
  const qr = document.querySelector('.mobile-qr-wrap span');
  if (qr && getComputedStyle(qr).color !== 'rgb(84, 84, 91)') errors.push('QR label contrast');
  if (errors.length) throw new Error(errors.join(', '));
  return true;
}

module.exports = contents => contents.executeJavaScript('(' + healthCheck.toString() + ')()');
