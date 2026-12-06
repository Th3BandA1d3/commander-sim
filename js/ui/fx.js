// Table animations. Everything runs on an overlay layer above the board so it survives the board
// redrawing underneath. Each function returns a promise that resolves when the motion is done,
// so the engine can wait for a beat (e.g. combat) before moving on. All motion is skipped when
// animations are off or the device asks for reduced motion.
const reduce = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
let enabled = true;
export function setFx(on) { enabled = on; }
export const fxOn = () => enabled && !reduce();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function layer() {
  let l = document.getElementById('fx');
  if (!l) { l = document.createElement('div'); l.id = 'fx'; document.body.appendChild(l); }
  return l;
}
const center = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const visible = (r) => r && r.width > 0 && r.bottom > 0 && r.top < innerHeight;

// A copy of a card element (or any html) placed exactly over a rectangle.
function ghostAt(rect, html) {
  const g = document.createElement('div');
  g.className = 'fx-ghost';
  g.innerHTML = html;
  Object.assign(g.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  layer().appendChild(g);
  return g;
}
function cardHtmlFrom(el) { const c = el.cloneNode(true); c.classList.remove('tapped', 'cand', 'picked', 'can', 'attacking', 'blocking'); c.style.cssText = 'width:100%;height:100%;margin:0'; return c.outerHTML; }

export function spark(x, y, { color = '#ffd27a', size = 70 } = {}) {
  if (!fxOn()) return;
  const s = document.createElement('div');
  s.className = 'fx-spark';
  Object.assign(s.style, { left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px`, '--c': color });
  for (let i = 0; i < 8; i++) { const b = document.createElement('i'); b.style.setProperty('--a', `${i * 45 + Math.random() * 20}deg`); s.appendChild(b); }
  layer().appendChild(s);
  setTimeout(() => s.remove(), 650);
}

export function floatText(el, text, cls = 'neg') {
  if (!fxOn() || !el) return;
  const r = el.getBoundingClientRect(); if (!visible(r)) return;
  const t = document.createElement('div');
  t.className = `fx-float ${cls}`; t.textContent = text;
  Object.assign(t.style, { left: `${r.left + r.width / 2}px`, top: `${r.top}px` });
  layer().appendChild(t);
  setTimeout(() => t.remove(), 1200);
}

export function shake(el, px = 5) {
  if (!fxOn() || !el?.animate) return;
  el.animate([{ transform: 'translateX(0)' }, { transform: `translateX(-${px}px)` }, { transform: `translateX(${px}px)` }, { transform: `translateX(-${px / 2}px)` }, { transform: 'translateX(0)' }], { duration: 260, easing: 'ease-out' });
}

// Attackers lean in toward who they're attacking.
export async function lunge(pairs) {
  if (!fxOn()) return;
  const anims = [];
  for (const { el, target } of pairs) {
    if (!el || !target) continue;
    const r = el.getBoundingClientRect(); const t = target.getBoundingClientRect();
    if (!visible(r)) continue;
    const a = center(r); const b = center(t);
    const dx = (b.x - a.x) * 0.18; const dy = (b.y - a.y) * 0.18;
    anims.push(el.animate([{ transform: el.style.transform || 'none', filter: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(1.12)`, filter: 'drop-shadow(0 0 8px #ff6b5a)' }, { transform: el.style.transform || 'none', filter: 'none' }], { duration: 460, easing: 'cubic-bezier(.3,.7,.3,1)' }).finished.catch(() => {}));
  }
  await Promise.all(anims);
}

// A card copy flies from one element to another, bumps it, and returns.
export async function bump(fromEl, toEl, { back = true, sparkColor } = {}) {
  if (!fxOn() || !fromEl || !toEl) return;
  const r = fromEl.getBoundingClientRect(); const t = toEl.getBoundingClientRect();
  if (!visible(r) && !visible(t)) return;
  const g = ghostAt(r, cardHtmlFrom(fromEl));
  const a = center(r); const b = center(t);
  const dx = b.x - a.x; const dy = b.y - a.y;
  const hitAt = 0.55;
  const frames = [{ transform: 'translate(0,0) scale(1)' }, { transform: `translate(${dx * 0.85}px, ${dy * 0.85}px) scale(1.15) rotate(${dx > 0 ? 6 : -6}deg)`, offset: hitAt }];
  if (back) frames.push({ transform: 'translate(0,0) scale(1)' }); else frames.push({ transform: `translate(${dx}px, ${dy}px) scale(.3)`, opacity: 0 });
  const anim = g.animate(frames, { duration: 620, easing: 'cubic-bezier(.4,0,.2,1)' });
  setTimeout(() => { spark(b.x, b.y, { color: sparkColor }); shake(toEl, 6); }, 620 * hitAt);
  await anim.finished.catch(() => {});
  g.remove();
}

// A spell being cast: the card zooms to the middle of the table, holds, then shrinks away.
export async function castReveal(imgUrl, html, fromEl, hold = 650) {
  if (!fxOn()) return;
  const w = Math.min(innerWidth * 0.56, 250); const hgt = w * 88 / 63;
  const rect = { left: innerWidth / 2 - w / 2, top: innerHeight * 0.42 - hgt / 2, width: w, height: hgt };
  const g = ghostAt(rect, imgUrl ? `<img src="${imgUrl}" alt="">` : `<div class="fx-cardtxt">${html}</div>`);
  g.classList.add('fx-reveal');
  const fr = fromEl?.getBoundingClientRect();
  const from = fr && visible(fr) ? `translate(${center(fr).x - innerWidth / 2}px, ${center(fr).y - (rect.top + hgt / 2)}px) scale(.25)` : 'translateY(30px) scale(.6)';
  await g.animate([{ transform: from, opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' }).finished.catch(() => {});
  await wait(hold);
  await g.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-20px) scale(.5)', opacity: 0 }], { duration: 220, easing: 'ease-in' }).finished.catch(() => {});
  g.remove();
}

// Deck shuffle (v1.84): a small pile of card backs over the library splits in two, riffles and squares up again.
// Doesn't return a promise to wait on: the game never waits for a shuffle.
export function shuffle(el, { ms = 760, sleeve } = {}) {
  if (!fxOn() || !el) return;
  const r = el.getBoundingClientRect(); if (!visible(r)) return;
  const w = 30; const hgt = 42; const c = center(r);
  const box = document.createElement('div'); box.className = 'fx-shuffle';
  Object.assign(box.style, { left: `${c.x - w / 2}px`, top: `${c.y - hgt / 2}px`, width: `${w}px`, height: `${hgt}px` });
  if (sleeve) box.style.setProperty('--sl', sleeve);
  const N = 6; const cards = [];
  for (let i = 0; i < N; i++) { const b = document.createElement('i'); b.style.zIndex = String(i); box.appendChild(b); cards.push(b); }
  layer().appendChild(box);
  const t = ms; const ease = 'cubic-bezier(.4,0,.2,1)';
  cards.forEach((b, i) => {
    const left = i % 2 === 0; const dx = (left ? -1 : 1) * 17; const rot = (left ? -1 : 1) * 12;
    b.animate([
      { transform: `translateY(${-i}px)`, offset: 0 },
      { transform: `translate(${dx}px, ${-i - 4}px) rotate(${rot}deg)`, offset: 0.35 },
      { transform: `translate(${dx * 0.4}px, ${-((i * 3) % N) - 6}px) rotate(${rot / 3}deg)`, offset: 0.65 },
      { transform: `translateY(${-((i * 3) % N)}px)`, offset: 1 },
    ], { duration: t, easing: ease, delay: i * 18 });
  });
  box.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: t + N * 18, easing: 'linear' }).finished.catch(() => {}).then(() => box.remove());
}

// A card leaving the battlefield flies from where it was to its new zone.
export function leave(rect, html, toEl, kind = 'graveyard') {
  if (!fxOn() || !visible(rect)) return;
  const g = ghostAt(rect, html);
  const t = toEl?.getBoundingClientRect();
  const a = center(rect);
  const end = t && visible(t) ? `translate(${center(t).x - a.x}px, ${center(t).y - a.y}px) scale(.3) rotate(-25deg)` : 'translateY(40px) scale(.6) rotate(-12deg)';
  const filt = kind === 'exile' ? 'brightness(2.5) saturate(0)' : 'grayscale(1) brightness(.6)';
  g.animate([{ transform: 'none', opacity: 1, filter: 'none' }, { transform: 'scale(1.08)', opacity: 1, filter: filt, offset: 0.25 }, { transform: end, opacity: 0, filter: filt }], { duration: 650, easing: 'ease-in' }).finished.catch(() => {}).then(() => g.remove());
}

// Small zap for direct damage (burn spells, pings).
export async function zap(fromEl, toEl, color = '#ff8a4d') {
  if (!fxOn() || !toEl) return;
  const t = toEl.getBoundingClientRect(); if (!visible(t)) return;
  const b = center(t);
  const f = fromEl?.getBoundingClientRect();
  if (f && visible(f)) {
    const a = center(f);
    const bolt = document.createElement('div'); bolt.className = 'fx-bolt';
    const len = Math.hypot(b.x - a.x, b.y - a.y); const ang = Math.atan2(b.y - a.y, b.x - a.x);
    Object.assign(bolt.style, { left: `${a.x}px`, top: `${a.y}px`, width: `${len}px`, transform: `rotate(${ang}rad)`, '--c': color });
    layer().appendChild(bolt);
    await bolt.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)', offset: 0.6 }, { clipPath: 'inset(0 0 0 100%)' }], { duration: 360, easing: 'ease-out' }).finished.catch(() => {});
    bolt.remove();
  }
  spark(b.x, b.y, { color }); shake(toEl, 4);
}
