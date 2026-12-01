// Press-and-hold card preview, shared by every screen that says "press and hold to read a card".
// Hold a finger still on a card for HOLD_MS and the card opens full size. It stays open after you let go
// and closes with its ✕ (a tap anywhere on it closes it too).
//
// Any element with a data-hold attribute gets this, app-wide (installed once in app.js):
//   data-hold-img="https://…"  show that image
//   data-hold-name="Sol Ring"  look the card up (cache first, then Scryfall) and show it
// Anything else with data-hold gets a bubbling 'cardhold' event instead, for screens that know the card
// themselves (the game's choose-cards and opening-hand sheets).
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

export function hidePreview() { document.querySelectorAll('.peek').forEach((x) => x.remove()); }

// Full-size card with a close ✕. Pass { img } or { def } (a card definition from cards.js or a trimmed Scryfall card).
export function showPreview({ img, def, showArt = true } = {}) {
  hidePreview();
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
  el.innerHTML = `<button class="peek-x" type="button" aria-label="Close">✕</button><div class="peek-body">${body}</div><span class="peek-hint">Tap ✕ to close</span>`;
  // The finger that opened the preview is still down: only a new touch can close it, so letting go never does.
  let downHere = false;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); downHere = true; });
  el.addEventListener('pointerup', (e) => {
    e.stopPropagation(); if (!downHere) return; downHere = false;
    el.remove(); swallowClick();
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
  return showPreview({ def: c, showArt: opts.showArt });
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
export function installHold(getSettings = () => ({})) {
  if (installed) return; installed = true;
  bindHold(document, '[data-hold]', (el) => {
    const showArt = getSettings().showArt !== false;
    if (el.dataset.holdImg && showArt) showPreview({ img: el.dataset.holdImg });
    else if (el.dataset.holdName) previewByName(el.dataset.holdName, { showArt });
    else el.dispatchEvent(new CustomEvent('cardhold', { bubbles: true }));
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.querySelector('.peek')) { e.stopPropagation(); hidePreview(); } }, true);
}
