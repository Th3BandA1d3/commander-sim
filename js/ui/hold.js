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
//   data-hold-for="id" (v1.70) opens the element with that id instead and isn't a step of its own (the deck
//   screen's commander picture opens the Commander row, so ‹ › doesn't show the commander twice).
// Double-faced cards (v1.70) get a ⟲ button on the card that flips the preview to the back face and back again.
// Other art (v1.84): "🎨 Other art" lists every printing of the card (Scryfall, cached) as a strip of thumbnails; tapping
// one shows that art. Inside a container with data-hold-deck="<deck id>" (or "edit" in the deck editor) the preview also
// offers "Use this art in my deck" and "Default art", which fire a bubbling 'artchoice' event
// ({ deckId, name, art | null }) on the row (js/app.js saves it on the deck entry; js/art.js).
// v1.94: the strip marks the art the deck uses now with ✓ (setArtLookup), and double-tapping another art uses it in
// the deck straight away (the ✓ moves; the preview stays open). Swiping the card down closes the preview.
// v1.192: the card's keywords, counters, tokens and creature types are buttons under the picture (and inside the text when
// pictures are off). Tapping one opens the Dictionary on top; closing that goes back to the card.
import { h, manaCost, manaSymbols } from './dom.js';
import { getCached, fuzzy, printsFor } from '../scryfall.js';
import { facesOf } from '../faces.js';
import { findWords, wordsOnCard } from '../dictionary.js';
import { openDictionary } from './dictionary.js';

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
// v1.94: which printing a deck uses for a card: fn(deckId, name) → { id?, set?, num? } or null (unknown). Set by app.js.
let artLookup = () => null;
export function setArtLookup(fn) { artLookup = fn || (() => null); }
export function hidePreview() { nav = null; curEl = null; document.querySelectorAll('.peek').forEach((x) => x.remove()); }
function listFor(el) {
  const group = el.closest('[data-hold-group]');
  const scope = group || el.closest('.sheet') || document.getElementById('app') || document;
  // Outside a group, leave out the cards inside groups (search results) and the stand-ins (data-hold-for).
  return [...scope.querySelectorAll('[data-hold]')].filter((x) => !x.dataset.holdFor && (group || !x.closest('[data-hold-group]') || x === el));
}
// Open the preview for a [data-hold] element, with next/previous through its list.
export function openHold(el) {
  if (el.dataset.holdFor) el = document.getElementById(el.dataset.holdFor) || el;
  const els = listFor(el); const i = els.indexOf(el);
  nav = els.length > 1 && i >= 0 ? { els, i } : null;
  openEl(el);
}
function openEl(el) {
  curEl = el;
  navOpening = true;
  try {
    const showArt = settingsFn().showArt !== false;
    if (el.dataset.holdImg && showArt) {
      showPreview({ img: el.dataset.holdImg });
      // A double-faced card: look it up so the preview gets its ⟲ flip button.
      if (el.dataset.holdName) addFaces(el, el.dataset.holdName, el.dataset.holdImg, +(el.dataset.holdFace || 0));
    } else if (el.dataset.holdName) previewByName(el.dataset.holdName, { showArt });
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

async function addFaces(src, name, img, face = 0) {
  const c = await getCached(name).catch(() => null) || await fuzzy(name).catch(() => null);
  const open = document.querySelector('.peek'); if (!c || curEl !== src || !open) return;
  if (!facesOf(c)) { const w = open.querySelector('.peek-words'); if (w) w.outerHTML = wordsHtml({ def: c }); return; } // one face: only its words were missing
  // v1.96: a deck can show a card's back face; the preview opens on the side the deck shows (img is that side).
  showPreview({ def: c, img: face ? null : img, face, _keepNav: true });
}

// The card itself: picture (or its text when pictures are off), with the ⟲ flip button for a double-faced card.
// What the shown side says: { name, text, subtypes }.
function shownText(st) {
  const f = st.faces ? st.faces[st.face] : st.def; if (!f || f.lazy) return null;
  const parts = f.card_faces && !f.oracle && !f.oracle_text ? f.card_faces.map((x) => x.oracle_text) : [f.oracle ?? f.oracle_text, f.omen?.oracle];
  return { name: st.def?.name || f.name || '', text: parts.filter(Boolean).join('\n'), subtypes: String(f.typeLine ?? f.type_line ?? '').split('//').flatMap((t) => (t.split('—')[1] || '').replace(/Time Lord/, 'Time-Lord').trim().split(/\s+/)).filter(Boolean).map((t) => t.replace('Time-Lord', 'Time Lord')) };
}
const MAX_WORDS = 10;
function wordsHtml(st) {
  const t = shownText(st); const list = t ? wordsOnCard(t).slice(0, MAX_WORDS) : [];
  return `<div class="peek-words"${list.length ? ' role="group" aria-label="Words on this card"' : ' hidden'}>${list.map((e) => `<button type="button" class="chip" data-word="${h(e.n)}">${h(e.n)}</button>`).join('')}</div>`;
}
// Rules text with its dictionary words as buttons.
function linkText(text, name) {
  let out = ''; let at = 0; const show = (x) => manaSymbols(h(x)).replace(/\n/g, '<br>');
  for (const w of findWords(text, name)) { out += show(text.slice(at, w.at)) + `<button type="button" class="wordlink" data-word="${h(w.e.n)}">${show(text.slice(w.at, w.at + w.len))}</button>`; at = w.at + w.len; }
  return out + show(text.slice(at));
}
function textCard({ name, cost, type, text, power, toughness, loyalty }) {
  return `<div class="peektxt"><h3>${h(name)} ${manaCost(cost || '')}</h3><p class="type">${h(type || '')}</p><p>${linkText(String(text || ''), name)}</p>${power != null ? `<b>${h(power)}/${h(toughness)}</b>` : loyalty != null ? `<b>Loyalty ${h(loyalty)}</b>` : ''}</div>`;
}
const cardHtml = (st) => faceHtml(st) + wordsHtml(st);
function faceHtml(st) {
  const { def, img, showArt, faces, face } = st;
  if (faces) {
    const f = faces[face]; const other = faces[1 - face];
    let inner;
    if (f.lazy) inner = '<div class="peektxt"><p>Loading the other side…</p></div>';
    else {
      const pic = showArt === false ? null : f.image?.normal || (face === 0 ? img : null);
      inner = pic ? `<img src="${h(pic)}" alt="${h(f.name)}"${f.rotate ? ' class="rot"' : ''}>`
        : textCard({ name: f.name, cost: f.mana_cost, type: f.type_line, text: f.oracle_text, power: f.power, toughness: f.toughness, loyalty: f.loyalty });
    }
    const side = st.deckId ? (st.deckFace === face ? '<button class="chip peek-side on" type="button" disabled>✓ Your deck shows this side</button>' : '<button class="chip peek-side" type="button" data-side>Show this side in my deck</button>') : '';
    return `<div class="peek-card dfc">${inner}<button class="peek-flip" type="button" data-flip aria-label="Flip to the ${face ? 'front' : 'back'} face: ${h(other.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9a8 8 0 0 1 14-3.5"/><path d="M19 2v4h-4"/><path d="M20 15a8 8 0 0 1-14 3.5"/><path d="M5 22v-4h4"/></svg></button></div><p class="peek-face">${face ? 'Back' : 'Front'} · ${h(f.name)}</p>${side}`;
  }
  const pic = showArt === false ? null : img || def?.image?.normal || def?.card_faces?.[0]?.image?.normal;
  const name = def?.name || '';
  if (pic) return `<div class="peek-card"><img src="${h(pic)}" alt="${h(name)}"></div>`;
  if (def) return textCard({ name, cost: def.manaCostStr ?? def.mana_cost, type: def.typeLine ?? def.type_line, text: def.oracle ?? def.oracle_text, power: def.power, toughness: def.toughness, loyalty: def.loyalty });
  return '<div class="peektxt"><p>Loading…</p></div>';
}
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
// Turn the card over: a short flip (none with reduced motion). A meld card's back loads the first time.
function flip(el, st) {
  st.face = 1 - st.face;
  const f = st.faces[st.face];
  const body = el.querySelector('.peek-body');
  const paint = () => { if (el.isConnected) { body.innerHTML = cardHtml(st); el.querySelector('.peek-flip')?.focus?.({ preventScroll: true }); } };
  if (f.lazy && !f.loading) {
    f.loading = true;
    (async () => {
      const c = await getCached(f.name).catch(() => null) || await fuzzy(f.name).catch(() => null);
      Object.assign(f, c ? { name: c.name, mana_cost: c.mana_cost, type_line: c.type_line, oracle_text: c.oracle_text, power: c.power, toughness: c.toughness, loyalty: c.loyalty, image: c.image } : { oracle_text: "Couldn't load this card — check your connection." }, { lazy: false });
      if (st.faces[st.face] === f) paint();
    })();
  }
  const card = body.querySelector('.peek-card');
  if (!card || reduceMotion()) return paint();
  card.classList.add('flip-out');
  setTimeout(() => { paint(); const c2 = body.querySelector('.peek-card'); if (!c2) return; c2.classList.add('flip-in'); requestAnimationFrame(() => requestAnimationFrame(() => c2.classList.remove('flip-in'))); }, 140);
}

// Full-size card with a close ✕. Pass { img } or { def } (a card definition from cards.js or a trimmed Scryfall card).
// face: 1 starts a double-faced card on its back (a transformed permanent).
export function showPreview({ img, def, showArt = true, face = 0, _keepNav = false } = {}) {
  if (!navOpening && !_keepNav) { nav = null; curEl = null; }
  navOpening = false;
  document.querySelectorAll('.peek').forEach((x) => x.remove());
  const el = document.createElement('div');
  el.className = 'peek';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  const faces = def ? facesOf(def) : null;
  const st = { def, img, showArt, faces, face: faces && face === 1 ? 1 : 0 };
  const artName = showArt === false ? null : (curEl?.dataset.holdName || def?.frontName || def?.name || '').split(' // ')[0] || null;
  const deckId = curEl?.closest?.('[data-hold-deck]')?.dataset.holdDeck || null;
  // v1.96: which side of a double-faced card the deck shows as its picture.
  const holdName = curEl?.dataset.holdName || def?.name || '';
  if (faces && deckId) { st.deckId = deckId; st.deckFace = artLookup(deckId, holdName)?.face || 0; }
  const body = cardHtml(st);
  const arrows = nav ? `<button class="peek-nav prev" type="button" data-step="-1" aria-label="Previous card">‹</button><button class="peek-nav next" type="button" data-step="1" aria-label="Next card">›</button>` : '';
  el.innerHTML = `<button class="peek-x" type="button" aria-label="Close">✕</button>${artName ? '<button class="peek-artbtn chip" type="button" data-arts>🎨 Other art</button>' : ''}${arrows}<div class="peek-body">${body}</div>${curEl?.dataset.holdAct ? `<button class="btn peek-act ${h(curEl.dataset.holdActCls || '')}" type="button" data-act>${h(curEl.dataset.holdAct)}</button>` : ''}<span class="peek-hint">${nav ? `${nav.i + 1} of ${nav.els.length} · swipe or tap ‹ › · swipe down or ✕ closes` : 'Swipe down or tap ✕ to close'}</span>`;
  // The finger that opened the preview is still down: only a new touch can close it, so letting go never does.
  let down = null;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); down = { x: e.clientX, y: e.clientY, strip: !!e.target.closest?.('.peek-arts') }; });
  // v1.94: the card follows a downward drag; let go far enough down and it drops away (back into its pocket).
  const bodyEl = () => el.querySelector('.peek-body');
  el.addEventListener('pointermove', (e) => {
    if (!down || down.strip) return; const dx = e.clientX - down.x; const dy = e.clientY - down.y; const b = bodyEl();
    if (b && dy > 0 && dy > Math.abs(dx)) { b.style.transition = 'none'; b.style.transform = `translateY(${dy}px) scale(${Math.max(0.85, 1 - dy / 1200)})`; b.style.opacity = String(Math.max(0.4, 1 - dy / 500)); }
  });
  el.addEventListener('pointerup', (e) => {
    if (!down) return; // the lift that ends the opening hold: the game board must see it too, or it eats the next click (v1.192)
    e.stopPropagation();
    const dx = e.clientX - down.x; const dy = e.clientY - down.y; const strip = down.strip; down = null;
    swallowClick();
    const b = bodyEl();
    if (!strip && dy > 80 && dy > Math.abs(dx) * 1.3) { // swipe down: put the card away
      if (b && typeof b.animate === 'function') b.animate([{ transform: b.style.transform || 'none', opacity: b.style.opacity || 1 }, { transform: `translateY(${innerHeight * 0.6}px) scale(.6)`, opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }).finished.then(hidePreview, hidePreview);
      else hidePreview();
      return;
    }
    if (b && b.style.transform) { b.style.transition = 'transform .18s, opacity .18s'; b.style.transform = ''; b.style.opacity = ''; }
    if (e.target.closest?.('[data-act]')) { const src = curEl; hidePreview(); src?.dispatchEvent(new CustomEvent('holdaction', { bubbles: true })); return; }
    if (e.target.closest?.('[data-flip]')) { flip(el, st); return; }
    const word = e.target.closest?.('[data-word]'); if (word && Math.hypot(dx, dy) < 12) { openDictionary({ query: word.dataset.word, over: true }); return; }
    if (e.target.closest?.('[data-side]')) { // v1.96: show this side of the card in the deck
      st.deckFace = st.face; paintBody(el, st);
      (curEl?.isConnected ? curEl : document).dispatchEvent(new CustomEvent('facechoice', { bubbles: true, detail: { deckId: st.deckId, name: holdName, face: st.face } }));
      return;
    }
    if (e.target.closest?.('[data-arts]')) { openArts(el, st, artName, deckId, holdName); return; }
    if (e.target.closest?.('[data-useart]')) { if (st.pick) chooseArt(st.pick, holdName || artName, deckId); return; }
    if (e.target.closest?.('[data-defart]')) { chooseArt(null, holdName || artName, deckId); return; }
    if (e.target.closest?.('.peek-arts')) {
      const a = e.target.closest('[data-art]'); if (!a || Math.hypot(dx, dy) >= 12) return;
      const i = +a.dataset.art; const now = Date.now();
      // v1.94: a double tap uses this art in the deck (the ✓ moves to it); a single tap just shows it.
      if (deckId && st.lastTap && st.lastTap.i === i && now - st.lastTap.t < 400) { st.lastTap = null; useArtHere(el, st, i, holdName || artName, deckId); return; }
      st.lastTap = { i, t: now }; pickArt(el, st, i); return;
    }
    const arrow = e.target.closest?.('[data-step]');
    if (arrow) { step(+arrow.dataset.step); return; }
    if (nav && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) { step(dx < 0 ? 1 : -1); return; } // swipe left = next
    if (Math.hypot(dx, dy) > 15) return; // some other drag: leave it open
    hidePreview();
  });
  el.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
  el.addEventListener('flipkey', () => flip(el, st));
  // Keyboard: Enter/Space on the focused ⟲ button flips too.
  el.addEventListener('keydown', (e) => { const w = (e.key === 'Enter' || e.key === ' ') && e.target.closest?.('[data-word]'); if (w) { e.preventDefault(); e.stopPropagation(); openDictionary({ query: w.dataset.word, over: true }); return; } if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('[data-flip]')) { e.preventDefault(); flip(el, st); } });
  document.body.appendChild(el);
  if (navigator.vibrate) navigator.vibrate(15);
  return el;
}

// ---------- other art (v1.84) ----------
function paintBody(el, st) { const body = el.querySelector('.peek-body'); if (body) body.innerHTML = cardHtml(st); }
// v1.104: name finds the printings (front face of a flip card); deckName is the deck's own name for the card
// ("Front // Back"), so the ✓ and the saved choice land on the right deck entry.
async function openArts(el, st, name, deckId, deckName = name) {
  let box = el.querySelector('.peek-arts');
  if (box) { box.remove(); el.classList.remove('arts-open'); return; }
  box = document.createElement('div'); box.className = 'peek-arts';
  box.innerHTML = '<p class="peek-arts-msg">Loading printings…</p>';
  el.appendChild(box); el.classList.add('arts-open');
  let list = [];
  try { list = await printsFor(name); } catch (e) { box.innerHTML = `<p class="peek-arts-msg">Couldn't load the printings — ${h(e.message)}</p>`; return; }
  if (!el.isConnected) return;
  st.prints = list;
  const cur = deckId ? artLookup(deckId, deckName || name) : null;
  const strip = list.map((p, i) => { const im = p.image?.small || p.faces?.[0]?.small; return `<button type="button" class="peek-art${isCur(p, cur) ? ' cur' : ''}" data-art="${i}" aria-label="${h(p.setName)} ${h(p.year)}">${im ? `<img src="${h(im)}" alt="" loading="lazy">` : ''}<small>${h(p.setName)}${p.year ? ` · ${h(p.year)}` : ''}</small></button>`; }).join('');
  const deckBtns = deckId ? '<div class="peek-artacts"><button type="button" class="btn go small" data-useart disabled>Use this art in my deck</button><button type="button" class="btn ghost small" data-defart>Default art</button></div>' : '';
  box.innerHTML = list.length ? `<p class="peek-arts-msg">${list.length} printing${list.length === 1 ? '' : 's'} — tap one to see it${deckId ? ' · double-tap to use it in your deck (✓ = in your deck now)' : ''}</p><div class="peek-strip">${strip}</div>${deckBtns}` : `<p class="peek-arts-msg">No other printings found.</p>${deckBtns}`;
}
function pickArt(el, st, i) {
  const p = st.prints?.[i]; if (!p) return;
  st.pick = p;
  if (st.faces) { st.faces = st.faces.map((f, k) => ({ ...f, image: p.faces?.[k] || (k === 0 ? p.image : null) || f.image })); st.img = p.faces?.[0]?.normal || p.image?.normal || st.img; }
  else st.img = p.image?.normal || p.faces?.[0]?.normal || st.img;
  paintBody(el, st);
  el.querySelectorAll('.peek-art').forEach((b) => b.classList.toggle('on', +b.dataset.art === i));
  const use = el.querySelector('[data-useart]'); if (use) use.disabled = false;
}
// The printing the deck uses now: its print id, or set + collector number.
function isCur(p, cur) { return !!cur && ((cur.id && cur.id === p.id) || (!cur.id && cur.set && String(cur.set).toLowerCase() === p.set && String(cur.num) === p.num)); }
// v1.94: double tap → save this art to the deck without closing the preview; the ✓ moves to it.
function useArtHere(el, st, i, name, deckId) {
  const p = st.prints?.[i]; if (!p) return;
  pickArt(el, st, i);
  const cur = artLookup(deckId, name);
  const isDefault = cur?.defaultId && cur.defaultId === p.id; // the card's default printing → back to default art
  (curEl?.isConnected ? curEl : document).dispatchEvent(new CustomEvent('artchoice', { bubbles: true, detail: { deckId, name, art: isDefault ? null : p } }));
  el.querySelectorAll('.peek-art').forEach((x) => x.classList.toggle('cur', +x.dataset.art === i));
  if (navigator.vibrate) navigator.vibrate(20);
}
function chooseArt(art, name, deckId) {
  const src = curEl || document;
  hidePreview();
  src.dispatchEvent(new CustomEvent('artchoice', { bubbles: true, detail: { deckId, name, art } }));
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
    const over = document.querySelector('.sheet-wrap.over.open'); // the Dictionary is on top: Escape closes that first, and its search box keeps its keys
    if (over) { if (e.key === 'Escape') { e.stopPropagation(); over.querySelector('.sheet-x').click(); } return; }
    if (e.key === 'Escape') { e.stopPropagation(); hidePreview(); }
    else if ((e.key === 'f' || e.key === 'F') && document.querySelector('.peek .peek-flip')) { e.stopPropagation(); document.querySelector('.peek').dispatchEvent(new CustomEvent('flipkey')); }
    else if (nav && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.stopPropagation(); e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
  }, true);
}
