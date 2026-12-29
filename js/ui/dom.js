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
// Dismissable sheets get a pinned ✕ button, close on a tap outside, and can be swiped down by the handle.
export function sheet(content, { onClose, tall = false, dismissable = true } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet ${tall ? 'tall' : ''}" role="dialog" aria-modal="true"><div class="sheet-top"><div class="grab"></div>${dismissable ? '<button class="sheet-x" type="button" aria-label="Close">✕</button>' : ''}</div>${content}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  let closed = false;
  const el = wrap.querySelector('.sheet');
  const close = () => { if (closed) return; closed = true; wrap.style.pointerEvents = 'none'; wrap.classList.remove('open'); el.style.transform = ''; setTimeout(() => wrap.remove(), 200); onClose?.(); };
  if (dismissable) {
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('.sheet-x').addEventListener('click', (e) => { e.stopPropagation(); close(); });
    // Swipe down on the top bar to close.
    const top = wrap.querySelector('.sheet-top');
    let y0 = null;
    top.addEventListener('pointerdown', (e) => { if (e.target.closest('.sheet-x')) return; y0 = e.clientY; top.setPointerCapture?.(e.pointerId); el.style.transition = 'none'; });
    top.addEventListener('pointermove', (e) => { if (y0 == null) return; const dy = Math.max(0, e.clientY - y0); el.style.transform = `translateY(${dy}px)`; });
    const end = (e) => { if (y0 == null) return; const dy = e.clientY - y0; y0 = null; el.style.transition = ''; if (dy > 80) close(); else el.style.transform = ''; };
    top.addEventListener('pointerup', end); top.addEventListener('pointercancel', end);
  }
  return { el, close };
}

const PIP = { W: '#f3ecd2', U: '#3d8fd6', B: '#5b4a5e', R: '#d9533b', G: '#3f9a5a', C: '#a9a59c' };
export function pips(colors = []) {
  if (!colors.length) colors = ['C'];
  return `<span class="pips">${colors.map((c) => `<i style="background:${PIP[c] || PIP.C}" title="${c}"></i>`).join('')}</span>`;
}
// ---------- mana symbols (drawn as SVG, so they work with or without card art) ----------
const ICON = {
  W: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/>',
  U: '<path d="M12 2.5C9.2 7 5.6 10.4 5.6 14.6a6.4 6.4 0 0 0 12.8 0C18.4 10.4 14.8 7 12 2.5z"/>',
  B: '<path fill-rule="evenodd" d="M12 3a8 8 0 0 0-8 8c0 2.6 1.2 4.4 3 5.4V20.5h2.2v-2h1.7v2h2.2v-2h1.7v2H17v-4.1c1.8-1 3-2.8 3-5.4a8 8 0 0 0-8-8zM8.9 10.2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6.2 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>',
  R: '<path d="M12.2 2c.8 3.6 5.3 5.8 5.3 11.3a5.5 5.5 0 0 1-11 0c0-2.8 1.3-4.5 2.8-5.8.2 2 1 3.1 2.1 3.7-.6-3.8 1.4-6.4.8-9.2z"/>',
  G: '<path d="M12 2 6.2 10h3.1L5 16.3h6v5.2h2v-5.2h6L14.7 10h3.1z"/>',
  C: '<path fill-rule="evenodd" d="M12 2.8 20.2 12 12 21.2 3.8 12zm0 4.8L16.1 12 12 16.4 7.9 12z"/>',
  T: '<path d="M7 7.5a7 7 0 0 1 11.3 2.3l1.9-.9-.8 5.2-4.4-2.8 1.6-.8A4.8 4.8 0 0 0 8.6 9zM7 11h2.3v8H7z"/>',
  Q: '<path d="M17 7.5A7 7 0 0 0 5.7 9.8l-1.9-.9.8 5.2L9 11.3l-1.6-.8A4.8 4.8 0 0 1 15.4 9zM14.7 11H17v8h-2.3z"/>',
  S: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17l17.4-10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  P: '<path fill-rule="evenodd" d="M11 3h2v3.1a6 6 0 0 1 0 11.8V21h-2v-3.1a6 6 0 0 1 0-11.8zm0 5.1a4 4 0 0 0 0 7.8zm2 0v7.8a4 4 0 0 0 0-7.8z"/>',
};
const svg = (k, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${ICON[k]}</svg>`;
const COLOR_NAME = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };

// One symbol, e.g. "B", "3", "X", "R/G", "2/W", "U/P", "T".
export function sym(raw) {
  const s = String(raw).toUpperCase();
  const parts = s.split('/');
  if (parts.length === 2) {
    const [a, b] = parts;
    if (b === 'P') return `<span class="ms ms-${a.toLowerCase()}" title="Phyrexian ${COLOR_NAME[a] || a}">${svg('P')}</span>`;
    const half = (x, side) => (/^\d+$/.test(x) ? `<b class="${side}">${x}</b>` : svg(x, side));
    return `<span class="ms hy" style="--a:var(--ms-${/^\d+$/.test(a) ? 'c' : a.toLowerCase()});--b:var(--ms-${b.toLowerCase()})" title="${h(s)}">${half(a, 'h1')}${half(b, 'h2')}</span>`;
  }
  if (ICON[s] && s !== 'P') return `<span class="ms ms-${s.toLowerCase()}" title="${COLOR_NAME[s] || (s === 'T' ? 'tap' : s === 'Q' ? 'untap' : 'snow')}">${svg(s)}</span>`;
  return `<span class="ms ms-n" title="${h(s)}"><b>${h(s)}</b></span>`;
}
// Replace every {X} in a (possibly already escaped) string with symbols.
export function manaSymbols(str = '') {
  return String(str).replace(/\{([^}]+)\}/g, (_, s) => sym(s));
}
export const manaCost = (str = '') => (str ? `<span class="cost">${manaSymbols(str)}</span>` : '');
export function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// iOS doesn't shrink dvh for the on-screen keyboard: pad bottom sheets by the keyboard height.
if (typeof window !== 'undefined' && window.visualViewport) {
  const vv = window.visualViewport;
  const upd = () => {
    const st = document.documentElement.style; const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    st.setProperty('--kb', `${kb}px`);
    // v1.203: iOS also slides the page up under the keyboard. --vt is how far, so a sheet's top stays on the screen (not while pinch-zoomed).
    st.setProperty('--vt', `${Math.abs(vv.scale - 1) < 0.01 ? Math.max(0, vv.offsetTop) : 0}px`);
  };
  vv.addEventListener('resize', upd); vv.addEventListener('scroll', upd);
  document.addEventListener('focusin', (e) => { if (e.target.closest?.('.sheet') && !e.target.closest('.dicthead')) setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300); });
}
