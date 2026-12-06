// Flip-book view (v1.93): binders and decks open like a real card binder.
//   • A binder book: a leather cover (its cover style, js/binderstyles.js), then 9-pocket pages, one deck per pocket
//     showing its commander. Tapping a deck opens its deck book.
//   • A deck book: the commander on the cover, then 9-card pages of the other cards, one card type per section.
//     Tap a card to see it full size (the usual card preview).
// Turn a page by tapping the left or right page edge, swiping, or the arrow keys. Settings → Flip-book view turns
// the 📖 buttons off. With Animations off, pages change without the turning animation.
import { h, sym } from './dom.js';
import { coverVars, styleColors, pageVars } from '../binderstyles.js';

const PER_PAGE = 9;
// v1.95: a card's picture. Double-faced cards (e.g. Nicol Bolas, the Ravager) keep theirs on the faces, not the card.
// face 1 = the back face (v1.96: a deck can show either side of a double-faced card).
export const cardImg = (c, face = 0) => (face ? c?.imageBack?.normal || c?.card_faces?.[1]?.image?.normal : null) || c?.image?.normal || c?.card_faces?.[0]?.image?.normal || null;
const OPEN = new Set();
// Close every open book (the app calls this when it changes screen).
export function closeBooks() { for (const b of [...OPEN]) b.close(); }

// An original emblem for the covers: an eight-point star in a ring (drawn in the trim colour).
function star(n, r1, r2, rot = 0) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) { const a = (i * Math.PI) / n + rot - Math.PI / 2; const r = i % 2 ? r2 : r1; pts.push(`${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`); }
  return pts.join(' ');
}
const EMBLEM = `<svg class="fb-emblem" viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke="currentColor">
  <circle cx="50" cy="50" r="47" stroke-width="1.6"/><circle cx="50" cy="50" r="42.5" stroke-width=".8" stroke-dasharray="1.4 2.6"/>
  <polygon points="${star(4, 47, 9, Math.PI / 4)}" stroke-width=".8" opacity=".75"/>
  <polygon points="${star(8, 39, 17)}" stroke-width="1.5"/>
  <circle cx="50" cy="50" r="15" stroke-width="1.3"/><circle cx="50" cy="50" r="11" stroke-width=".6"/>
  <polygon points="${star(5, 9.5, 3.8)}" fill="currentColor" stroke="none"/></svg>`;
const CORNERS = '<i class="fb-corner tl"></i><i class="fb-corner tr"></i><i class="fb-corner bl"></i><i class="fb-corner br"></i>';

// The cover shared by binder and deck books. inner = what sits in the middle (the emblem, or the commander).
export function coverHtml({ style = 'theme', title = '', sub = '', inner = EMBLEM, colors }) {
  const cols = colors || styleColors(style);
  return { cls: 'fb-cover', style: coverVars(style), html: `<div class="fb-spine"></div><div class="fb-frame">${CORNERS}
    <h2 class="fb-ctitle">${h(title)}</h2><div class="fb-cmid">${inner}</div>
    ${cols.length ? `<div class="fb-gems">${cols.map((c) => sym(c)).join('')}</div>` : ''}
    ${sub ? `<p class="fb-csub">${h(sub)}</p>` : ''}</div>` };
}
// A mini cover for the style picker and the binder rows.
// A mini page for the page colour picker.
export function miniPage(key, cover) { return `<span class="fb-minipage" style="${pageVars(key, cover)}"><i></i></span>`; }
export function miniCover(style) { return `<span class="fb-mini" style="${coverVars(style)}"><i></i></span>`; }

// Split items into 9-pocket pages; empty pockets are drawn as empty sleeves.
function pocketPages(items, pocket, head = '', style = '') {
  const pages = [];
  for (let i = 0; i < Math.max(items.length, 1); i += PER_PAGE) {
    const slice = items.slice(i, i + PER_PAGE);
    pages.push({ cls: 'fb-sheet', style, html: `${head ? `<div class="fb-head">${head}</div>` : ''}<div class="fb-grid">${slice.map(pocket).join('')}${'<div class="fb-pocket empty"></div>'.repeat(PER_PAGE - slice.length)}</div>` });
  }
  return pages;
}

// ---------- the book ----------
// pages: [{ cls, style, html }] or functions returning one (built when the page is shown, so late images appear).
// onClick(e, book) gets every click inside the pages; foot is extra HTML under the book (buttons).
export function openBook({ title, pages, startAt = 0, animate = true, foot = '', onClick, onClose }) {
  const wrap = document.createElement('div');
  wrap.className = 'fbook';
  wrap.innerHTML = `<div class="fb-top"><button class="fb-x" type="button" aria-label="Close">✕</button><b class="fb-title">${h(title)}</b><span class="fb-count"></span></div>
    <div class="fb-stage"><button class="fb-edge l" type="button" aria-label="Previous page"><span>‹</span></button><div class="fb-book"></div><button class="fb-edge r" type="button" aria-label="Next page"><span>›</span></button></div>
    <div class="fb-foot">${foot}<p class="fb-tip">Tap a page edge or swipe to turn the page</p></div>`;
  document.body.appendChild(wrap);
  const book = wrap.querySelector('.fb-book'); const count = wrap.querySelector('.fb-count');
  const edgeL = wrap.querySelector('.fb-edge.l'); const edgeR = wrap.querySelector('.fb-edge.r');
  let i = Math.max(0, Math.min(startAt, pages.length - 1)); let busy = false; let closed = false;
  const pageEl = (n) => {
    const p = typeof pages[n] === 'function' ? pages[n]() : pages[n];
    const d = document.createElement('div'); d.className = `fb-page ${p.cls || ''}`;
    if (p.style) d.setAttribute('style', p.style);
    d.innerHTML = p.html; return d;
  };
  const update = () => {
    count.textContent = `${i + 1} / ${pages.length}`;
    edgeL.disabled = i === 0; edgeR.disabled = i === pages.length - 1;
    wrap.classList.toggle('atstart', i === 0);
  };
  const show = () => { book.replaceChildren(pageEl(i)); update(); };
  // Turning: going forward, the current page swings left off the top and shows the next page underneath;
  // going back, the previous page swings in from the left on top.
  async function turn(d) {
    const j = i + d; if (busy || closed || j < 0 || j >= pages.length) return;
    const old = book.firstElementChild;
    if (!animate || !old || typeof old.animate !== 'function') { i = j; show(); return; }
    busy = true; const nw = pageEl(j);
    const out = [{ transform: 'perspective(1600px) rotateY(0deg)', filter: 'brightness(1)' }, { transform: 'perspective(1600px) rotateY(-92deg)', filter: 'brightness(.5)' }];
    const opts = { duration: 430, easing: 'cubic-bezier(.45,.05,.35,1)' };
    try {
      if (d > 0) {
        book.insertBefore(nw, old); old.classList.add('leaf');
        nw.animate([{ filter: 'brightness(.55)' }, { filter: 'brightness(1)' }], opts);
        await old.animate(out, opts).finished;
      } else {
        book.appendChild(nw); nw.classList.add('leaf');
        await nw.animate([...out].reverse(), opts).finished;
        nw.classList.remove('leaf');
      }
    } catch { /* animation interrupted: just show the page */ }
    old.remove(); i = j; update(); busy = false;
  }
  // Swipes (a quick sideways drag) turn pages; the click a swipe produces is ignored.
  let sx = null; let sy = 0; let swiped = 0;
  book.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; });
  const end = (e) => {
    if (sx == null) return; const dx = e.clientX - sx; const dy = e.clientY - sy; sx = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { swiped = Date.now(); turn(dx < 0 ? 1 : -1); }
  };
  book.addEventListener('pointerup', end); book.addEventListener('pointercancel', () => { sx = null; });
  edgeL.onclick = () => turn(-1); edgeR.onclick = () => turn(1);
  const api = { el: wrap, close, turn, setPages: (p) => { pages = p; i = Math.min(i, p.length - 1); show(); }, go: (n) => { i = Math.max(0, Math.min(n, pages.length - 1)); show(); }, get page() { return i; } };
  book.addEventListener('click', (e) => { if (Date.now() - swiped < 400) { e.stopPropagation(); e.preventDefault(); return; } onClick?.(e, api); });
  wrap.querySelector('.fb-foot').addEventListener('click', (e) => onClick?.(e, api));
  const key = (e) => {
    if (document.querySelector('.peek') || wrap.nextElementSibling?.classList.contains('fbook')) return; // a card preview or another book is on top
    if (e.key === 'ArrowRight') { e.preventDefault(); turn(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); turn(-1); } else if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', key);
  wrap.querySelector('.fb-x').onclick = () => close();
  function close() { if (closed) return; closed = true; OPEN.delete(api); document.removeEventListener('keydown', key); wrap.remove(); onClose?.(); }
  OPEN.add(api); show(); requestAnimationFrame(() => wrap.classList.add('open'));
  return api;
}

// ---------- binder book ----------
// decks: the binder's decks in list order. art(deck) → { img, name } for its commander picture (may be null at first).
export function binderPages({ name, style, pageStyle, decks, art, showArt = true }) {
  const pv = pageVars(pageStyle, style);
  const n = decks.length;
  const cover = coverHtml({ style, title: name, sub: `${n} deck${n === 1 ? '' : 's'}` });
  const pocket = (d) => {
    const a = showArt ? art(d) : null; const cols = d.ci?.length ? d.ci : ['C'];
    const grad = `linear-gradient(160deg, ${cols.map((c) => `var(--ms-${c.toLowerCase()})`).join(', ')}${cols.length === 1 ? `, var(--ms-${cols[0].toLowerCase()})` : ''})`;
    return `<button type="button" class="fb-pocket deck" data-deck="${h(d.id)}">${a?.img ? `<img src="${h(a.img)}" alt="" loading="lazy">` : `<span class="fb-noart" style="background:${grad}"></span>`}
      <span class="fb-dlabel"><b>${h(d.title || 'Untitled deck')}</b><small>${h((d.commanders || []).map((c) => c.name.split(',')[0]).join(' + ') || 'No commander')}</small></span></button>`;
  };
  if (!n) return [cover, { cls: 'fb-sheet', style: pv, html: '<p class="fb-empty">This binder is empty.<br>Move decks into it from My decks.</p>' }];
  // Each page is built when it's shown, so commander pictures that finish loading later still appear.
  const sheets = Array.from({ length: Math.ceil(n / PER_PAGE) }, (_, k) => () => pocketPages(decks.slice(k * PER_PAGE, (k + 1) * PER_PAGE), pocket, '', pv)[0]);
  return [cover, ...sheets];
}

// ---------- deck book ----------
// defs: loadDefs() result (commanders and cards with .image and .types). style: the deck's binder cover style.
const ORDER = ['creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'battle', 'land'];
const LABEL = { creature: 'Creatures', planeswalker: 'Planeswalkers', instant: 'Instants', sorcery: 'Sorceries', artifact: 'Artifacts', enchantment: 'Enchantments', battle: 'Battles', land: 'Lands', other: 'Other' };
export function deckPages({ deck, defs, style = 'theme', pageStyle, showArt = true }) {
  const pv = pageVars(pageStyle, style);
  const cmds = defs.commanders;
  const faceMap = new Map([...(deck.commanders || []), ...(deck.cards || [])].map((e) => [e.name, e.face || 0]));
  const fc = (n) => faceMap.get(n) || 0; const fattr = (n) => (fc(n) ? ' data-hold-face="1"' : '');
  const cmdImg = (c) => (showArt && cardImg(c, fc(c.name)) ? `<img src="${h(cardImg(c, fc(c.name)))}" alt="${h(c.name)}">` : `<span class="fb-cardname">${h(c.name)}</span>`);
  const inner = cmds.length ? `<div class="fb-cmdrs n${cmds.length}" data-hold-deck="${h(deck.id)}">${cmds.map((c) => `<div class="fb-cmdcard" data-hold data-hold-name="${h(c.name)}"${fattr(c.name)}${cardImg(c, fc(c.name)) ? ` data-hold-img="${h(cardImg(c, fc(c.name)))}"` : ''}>${cmdImg(c)}</div>`).join('')}</div>` : EMBLEM;
  const ci = [...new Set(cmds.flatMap((c) => c.ci || []))];
  const total = cmds.length + defs.cards.length;
  const cover = coverHtml({ style, title: deck.title || 'Untitled deck', sub: `${cmds.map((c) => c.name).join(' + ') || 'No commander'} · ${total} cards`, inner, colors: ci.length ? ci : ['C'] });
  // Group by type (same order as the deck page), one pocket per card name with a ×N badge for copies.
  const groups = new Map();
  for (const d of defs.cards) { const t = ORDER.find((o) => d.types?.includes(o)) || 'other'; const g = groups.get(t) || new Map(); groups.set(t, g); const e = g.get(d.name); if (e) e.n++; else g.set(d.name, { d, n: 1 }); }
  const pocket = ({ d, n }) => `<div class="fb-pocket card" data-hold data-hold-name="${h(d.name)}"${fattr(d.name)}${cardImg(d, fc(d.name)) ? ` data-hold-img="${h(cardImg(d, fc(d.name)))}"` : ''}>${showArt && cardImg(d, fc(d.name)) ? `<img src="${h(cardImg(d, fc(d.name)))}" alt="${h(d.name)}" loading="lazy">` : `<span class="fb-cardname">${h(d.name)}</span>`}${n > 1 ? `<b class="fb-qty">×${n}</b>` : ''}</div>`;
  const pages = [cover];
  for (const t of [...ORDER, 'other']) {
    const g = groups.get(t); if (!g) continue;
    const items = [...g.values()].sort((a, b) => (a.d.cmc || 0) - (b.d.cmc || 0) || a.d.name.localeCompare(b.d.name));
    const cnt = items.reduce((s, x) => s + x.n, 0);
    const ps = pocketPages(items, pocket, '', pv);
    ps.forEach((p, k) => pages.push({ ...p, html: `<div class="fb-head">${LABEL[t]} <small>${cnt}${ps.length > 1 ? ` · page ${k + 1} of ${ps.length}` : ''}</small></div>${p.html.replace('<div class="fb-grid">', `<div class="fb-grid" data-hold-deck="${h(deck.id)}">`)}` }));
  }
  return pages;
}

// Pull a card out of its pocket (v1.93): the card slides up out of the sleeve, then grows to the middle of the screen,
// where the card preview takes over. When the preview closes, the card slips back into its pocket.
export function pullOut(pocket, open, { animate = true } = {}) {
  const img = pocket.querySelector('img');
  if (!animate || !img || typeof img.animate !== 'function') return open();
  const r = img.getBoundingClientRect();
  const fly = img.cloneNode(); fly.className = 'fb-fly';
  Object.assign(fly.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  document.body.appendChild(fly); pocket.classList.add('out');
  // Where the preview shows the card: centred, about the preview's size.
  const w = Math.min(innerWidth * 0.78, 360); const s = w / r.width;
  const dx = innerWidth / 2 - (r.left + r.width / 2); const dy = innerHeight / 2 - (r.top + r.height / 2);
  const a = fly.animate([
    { transform: 'translate(0, 0) scale(1) rotate(0deg)', boxShadow: '0 0 0 #0000' },
    { transform: `translate(0, ${-r.height * 0.42}px) scale(1.04) rotate(-2deg)`, boxShadow: '0 10px 18px #000a', offset: 0.35 },
    { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(0deg)`, boxShadow: '0 20px 50px #000' },
  ], { duration: 520, easing: 'cubic-bezier(.3,.1,.25,1)', fill: 'forwards' });
  const done = () => {
    open();
    setTimeout(() => fly.remove(), 60);
    // Put the card back when the preview closes.
    const t = setInterval(() => {
      if (document.querySelector('.peek')) return;
      clearInterval(t); pocket.classList.remove('out');
      img.animate([{ transform: `translateY(${-r.height * 0.35}px)`, opacity: 0.6 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,.6,.3,1)' });
    }, 120);
  };
  a.finished.then(done, done);
}
