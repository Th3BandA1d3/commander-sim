// Press-and-hold card preview, shared by every screen that says "press and hold to read a card".
// Hold a finger still on a card for HOLD_MS and the card opens full size. It stays open after you let go
// and closes with its ✕ (a tap anywhere on it closes it too). Opened from a list, ‹ › or a swipe steps through it.
//
// Any element with a data-hold attribute gets this, app-wide (installed once in app.js):
//   data-hold-img="https://…"  show that image
//   data-hold-name="Sol Ring"  look the card up (cache first, then Scryfall) and show it
// Anything else with data-hold gets a bubbling 'cardhold' event instead, for screens that know the card
// themselves (the game's choose-cards and opening-hand sheets).
//   data-hold-act="Remove from deck"  adds that button to the preview; tapping it closes the preview and fires a
//   bubbling 'holdaction' event on the element (v1.52: take a card out of a deck without finding it again).
//   data-hold-group on a container keeps ‹ › inside it (v1.61: card search results don't step into the deck list).
import { h, manaCost, manaSymbols } from './dom.js';
import { getCached, fuzzy } from '../scryfall.js';

export const HOLD_MS = 1000;
const MOVE_PX = 10;

// Eat the click that a finger lift produces right after a hold or a close, so it doesn't also tap whatever is underneath.
export function swallowClick(ms = 450) {
  const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener('click', eat, true);
  setTimeout(() => window.removeEventListener('click', eat, true), ms);
}

// Next / previous: a preview opened from a list (any [data-hold] element) can step through the other [data-hold]
// cards on the same screen or sheet with the side arrows, a left/right swipe, or the arrow keys.
let nav = null; // { els, i }
let navOpening = false;
let curEl = null; // the [data-hold] element the preview is showing (for its data-hold-act button)
export function hidePreview() { nav = null; curEl = null; document.querySelectorAll('.peek').forEach((x) => x.remove()); }
function listFor(el) {
  const scope = el.closest('[data-hold-group]') || el.closest('.sheet') || document.getElementById('app') || document;
  return [...scope.querySelectorAll('[data-hold]')];
}
// Open the preview for a [data-hold] element, with next/previous through its list.
export function openHold(el) {
  const els = listFor(el); const i = els.indexOf(el);
  nav = els.length > 1 && i >= 0 ? { els, i } : null;
  openEl(el);
}
function openEl(el) {
  curEl = el;
  navOpening = true;
  try {
    const showArt = settingsFn().showArt !== false;
    if (el.dataset.holdImg && showArt) showPreview({ img: el.dataset.holdImg });
    else if (el.dataset.holdName) previewByName(el.dataset.holdName, { showArt });
    else el.dispatchEvent(new CustomEvent('cardhold', { bubbles: true }));
  } finally { navOpening = false; }
}
function step(d) {
  if (!nav) return;
  const n = nav.els.length; nav.i = (nav.i + d + n) % n;
  const el = nav.els[nav.i];
  if (!el.isConnected) { hidePreview(); return; }
  el.scrollIntoView?.({ block: 'nearest' });
  openEl(el);
}

// Full-size card with a close ✕. Pass { img } or { def } (a card definition from cards.js or a trimmed Scryfall card).
export function showPreview({ img, def, showArt = true, _keepNav = false } = {}) {
  if (!navOpening && !_keepNav) { nav = null; curEl = null; }
  navOpening = false;
  document.querySelectorAll('.peek').forEach((x) => x.remove());
  const el = document.createElement('div');
  el.className = 'peek';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  const pic = showArt === false ? null : img || def?.image?.normal || def?.card_faces?.[0]?.image?.normal;
  const name = def?.name || '';
  let body;
  if (pic) body = `<img src="${h(pic)}" alt="${h(name)}">`;
  else if (def) {
    const cost = def.manaCostStr ?? def.mana_cost ?? ''; const type = def.typeLine ?? def.type_line ?? ''; const text = def.oracle ?? def.oracle_text ?? '';
    body = `<div class="peektxt"><h3>${h(name)} ${manaCost(cost)}</h3><p class="type">${h(type)}</p><p>${manaSymbols(h(text)).replace(/\n/g, '<br>')}</p>${def.power != null ? `<b>${h(def.power)}/${h(def.toughness)}</b>` : ''}</div>`;
  } else body = '<div class="peektxt"><p>Loading…</p></div>';
  const arrows = nav ? `<button class="peek-nav prev" type="button" data-step="-1" aria-label="Previous card">‹</button><button class="peek-nav next" type="button" data-step="1" aria-label="Next card">›</button>` : '';
  el.innerHTML = `<button class="peek-x" type="button" aria-label="Close">✕</button>${arrows}<div class="peek-body">${body}</div>${curEl?.dataset.holdAct ? `<button class="btn peek-act ${h(curEl.dataset.holdActCls || '')}" type="button" data-act>${h(curEl.dataset.holdAct)}</button>` : ''}<span class="peek-hint">${nav ? `${nav.i + 1} of ${nav.els.length} · swipe or tap ‹ › · ✕ closes` : 'Tap ✕ to close'}</span>`;
  // The finger that opened the preview is still down: only a new touch can close it, so letting go never does.
  let down = null;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); down = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', (e) => {
    e.stopPropagation(); if (!down) return;
    const dx = e.clientX - down.x; const dy = e.clientY - down.y; down = null;
    swallowClick();
    if (e.target.closest?.('[data-act]')) { const src = curEl; hidePreview(); src?.dispatchEvent(new CustomEvent('holdaction', { bubbles: true })); return; }
    const arrow = e.target.closest?.('[data-step]');
    if (arrow) { step(+arrow.dataset.step); return; }
    if (nav && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) { step(dx < 0 ? 1 : -1); return; } // swipe left = next
    if (Math.hypot(dx, dy) > 15) return; // some other drag: leave it open
    hidePreview();
  });
  el.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
  document.body.appendChild(el);
  if (navigator.vibrate) navigator.vibrate(15);
  return el;
}

// Preview a card by name: show what's cached straight away, otherwise ask Scryfall.
export async function previewByName(name, opts = {}) {
  const el = showPreview(opts);
  let c = await getCached(name).catch(() => null);
  if (!c) c = await fuzzy(name).catch(() => null);
  if (!el.isConnected) return; // closed while loading
  const body = el.querySelector('.peek-body');
  if (!c) { body.innerHTML = `<div class="peektxt"><h3>${h(name)}</h3><p class="type">Couldn't load this card — check your connection.</p></div>`; return; }
  return showPreview({ def: c, showArt: opts.showArt, _keepNav: true });
}

// Watch a root (or the whole document) for holds on elements matching selector. onHold(el) runs after HOLD_MS
// of a still finger. Moving, lifting, scrolling or a second finger cancels. Returns a function that unbinds.
export function bindHold(root, selector, onHold, { ms = HOLD_MS } = {}) {
  let st = null;
  const clear = () => { if (!st) return; clearTimeout(st.t); st.el.classList.remove('holding'); st = null; };
  const down = (e) => {
    if (e.button > 0) { clear(); return; }
    if (st) { clear(); return; } // second finger
    const el = e.target.closest?.(selector);
    if (!el || (root !== document && !root.contains(el))) return;
    if (e.target.closest('button, input, textarea, select, a, label')) return; // the row's own controls
    st = { el, x: e.clientX, y: e.clientY, id: e.pointerId };
    el.classList.add('holding');
    st.t = setTimeout(() => {
      const s = st; st = null; s.el.classList.remove('holding');
      // The lift that ends this hold isn't a tap.
      const lift = () => { swallowClick(); window.removeEventListener('pointerup', lift, true); window.removeEventListener('pointercancel', lift, true); };
      window.addEventListener('pointerup', lift, true); window.addEventListener('pointercancel', lift, true);
      onHold(s.el);
    }, ms);
  };
  const move = (e) => { if (st && e.pointerId === st.id && Math.hypot(e.clientX - st.x, e.clientY - st.y) > MOVE_PX) clear(); };
  const up = (e) => { if (st && e.pointerId === st.id) clear(); };
  const scroll = () => clear();
  const ctx = (e) => { if (e.target.closest?.(selector)) e.preventDefault(); }; // Android's long-press menu
  const vis = () => { if (document.hidden) clear(); };
  const pairs = [[root, 'pointerdown', down], [window, 'pointermove', move], [window, 'pointerup', up], [window, 'pointercancel', up], [window, 'scroll', scroll, true], [root, 'contextmenu', ctx], [document, 'visibilitychange', vis]];
  for (const [t, ev, fn, cap] of pairs) t.addEventListener(ev, fn, cap ? { capture: true, passive: true } : undefined);
  return () => { clear(); for (const [t, ev, fn, cap] of pairs) t.removeEventListener(ev, fn, cap ? { capture: true, passive: true } : undefined); };
}

// App-wide: every [data-hold] element.
let installed = false;
let settingsFn = () => ({});
export function installHold(getSettings = () => ({})) {
  if (installed) return; installed = true; settingsFn = getSettings;
  bindHold(document, '[data-hold]', openHold);
  document.addEventListener('keydown', (e) => {
    if (!document.querySelector('.peek')) return;
    if (e.key === 'Escape') { e.stopPropagation(); hidePreview(); }
    else if (nav && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.stopPropagation(); e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
  }, true);
}
