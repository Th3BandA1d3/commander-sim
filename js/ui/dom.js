import { escapeHtml } from '../util.js';
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const h = escapeHtml;

export function toast(msg, ms = 2600) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}

// Bottom sheet modal. Returns { el, close }. content is an HTML string.
export function sheet(content, { onClose, tall = false, dismissable = true } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet ${tall ? 'tall' : ''}" role="dialog" aria-modal="true"><div class="grab"></div>${content}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  const close = () => { wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 200); onClose?.(); };
  if (dismissable) wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  return { el: wrap.querySelector('.sheet'), close };
}

const PIP = { W: '#f3ecd2', U: '#3d8fd6', B: '#5b4a5e', R: '#d9533b', G: '#3f9a5a', C: '#a9a59c' };
export function pips(colors = []) {
  if (!colors.length) colors = ['C'];
  return `<span class="pips">${colors.map((c) => `<i style="background:${PIP[c] || PIP.C}" title="${c}"></i>`).join('')}</span>`;
}
export function manaSymbols(str = '') {
  return String(str).replace(/\{([^}]+)\}/g, (_, s) => `<b class="ms ms-${s.replace('/', '').toLowerCase()}">${h(s.replace('/', ''))}</b>`);
}
export function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
