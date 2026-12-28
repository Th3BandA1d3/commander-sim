// Online test lab (v1.196): "virtual phones" for trying online play by yourself. Opened from the Dev menu.
// - Each phone is a full copy of the app in a frame, with its own player name.
// - A phone's storage is a Map in this file, not the real one, so your decks, saves and settings are never touched
//   and everything a phone saved is gone when the lab closes.
// - The phones talk through a pretend connection (below), or through the real online service if you choose it.
// index.html calls __onlineLab.boot(window) in every frame before any app code runs.
import { h, toast } from './dom.js';
import { AIController } from '../ai.js';
import { listDecks } from '../storage.js';
import { deckCount } from '../deckparse.js';

export const LAB_NAMES = ['Host', 'Bob', 'Cy', 'Dee'];
export const LAGS = [0, 300, 1000, 3000];
// What a phone starts with. Never tokens, the Dev unlock, saved games or your Friends identity.
const COPY = ['edhsim.decks.v1', 'edhsim.settings.v1', 'edhsim.custom.seeded.v1', 'edhsim.pubfixes.v1'];

// ---------- each phone's own storage ----------
export function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, String(v)]));
  return { getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: (k) => { m.delete(String(k)); }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
export function seedFor(i, real) {
  const out = { 'edhsim.tips.v1': '1' };
  for (const k of COPY) { const v = real?.getItem(k); if (v != null) out[k] = v; }
  let s = {}; try { s = JSON.parse(out['edhsim.settings.v1'] || '{}') || {}; } catch { /* start fresh */ }
  out['edhsim.settings.v1'] = JSON.stringify({ ...s, name: LAB_NAMES[i] });
  return out;
}

// ---------- the pretend connection ----------
// Behaves like PeerJS as js/net.js uses it. `phones` have { offline, lag }; messages arrive in order, later when a phone is slow.
export function fakeNet(later = (f, ms) => setTimeout(f, ms)) {
  const rooms = new Map(); const wires = new Set(); let n = 0;
  class Em { constructor() { this.h = {}; } on(t, f) { (this.h[t] ||= []).push(f); return this; } fire(t, v) { for (const f of this.h[t] || []) try { f(v); } catch (e) { console.error(e); } } }
  class Conn extends Em {
    constructor(phone) { super(); this.phone = phone; this.open = false; this.dead = false; this.at = 0; }
    send(s) {
      const o = this.other; if (this.dead || !o) return;
      this.at = Math.max(this.at, Date.now() + (this.phone.lag || 0) + (o.phone.lag || 0));
      later(() => { if (!o.dead) o.fire('data', s); }, this.at - Date.now());
    }
    close() { if (this.dead) return; const o = this.other; wires.delete(this); wires.delete(o); for (const c of [this, o]) if (c && !c.dead) { c.dead = true; c.open = false; later(() => c.fire('close'), 0); } }
  }
  const peerFor = (phone) => class extends Em {
    constructor(id) {
      super(); this.id = typeof id === 'string' ? id : `guest${++n}`; this.phone = phone; this.destroyed = false; phone.peers.add(this);
      later(() => {
        if (this.destroyed) return;
        if (phone.offline) return this.fire('error', { type: 'network' });
        if (rooms.has(this.id)) return this.fire('error', { type: 'unavailable-id' });
        rooms.set(this.id, this); this.fire('open', this.id);
      }, 0);
    }
    connect(to) {
      const a = new Conn(phone);
      later(() => {
        const host = rooms.get(to); if (this.destroyed) return;
        if (phone.offline) return this.fire('error', { type: 'network' });
        if (!host || host.phone.offline) return this.fire('error', { type: 'peer-unavailable' });
        const b = new Conn(host.phone); a.other = b; b.other = a; wires.add(a); wires.add(b);
        host.fire('connection', b); a.open = b.open = true; b.fire('open'); a.fire('open');
      }, phone.lag || 0);
      return a;
    }
    reconnect() {}
    destroy() { if (this.destroyed) return; this.destroyed = true; phone.peers.delete(this); if (rooms.get(this.id) === this) rooms.delete(this.id); }
  };
  const cut = (phone) => { for (const c of [...wires]) if (c.phone === phone) c.close(); };
  const forget = (phone) => { cut(phone); for (const p of [...phone.peers]) p.destroy(); }; // the app was closed or reloaded
  return { peerFor, cut, forget, wires, rooms };
}

// ---------- a phone that plays by itself ----------
const ASKS = ['keepHand', 'chooseCards', 'chooseTargets', 'chooseModes', 'choosePile', 'chooseX', 'yesNo', 'chooseColor', 'chooseCreatureType', 'mainAction', 'instantAction', 'respond', 'declareAttackers', 'declareBlockers'];
const FIXED = { divideUp: 1, commanderToCommandZone: true, assist: true, choosePayment: null, chooseLoop: 3 };
export function autopilot(human, AI = AIController) {
  const ai = new AI('normal');
  for (const m of ASKS) human[m] = async (...a) => ai[m](...a);
  for (const [m, v] of Object.entries(FIXED)) human[m] = async () => v;
  human.pickPlayer = async (t, ps) => ps[0];
  human.labAuto = true;
}
export function manual(human) { for (const m of [...ASKS, ...Object.keys(FIXED), 'pickPlayer', 'labAuto']) delete human[m]; } // the real methods live on the class

// ---------- the lab screen ----------
let lab = null;
export const labOpen = () => lab;
const q = (p, sel) => p.win?.document?.querySelector(sel) || null;
const view = (p) => { const v = p.win?.__activeView; return v && !v.dead ? v : null; }; // the app keeps a closed table around: ignore it
const sheets = (p) => [...(p.win?.document?.querySelectorAll('.sheet-wrap') || [])].filter((w) => w.style.pointerEvents !== 'none');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 20000) { const t = Date.now(); for (;;) { if (!lab) throw new Error('closed'); const v = fn(); if (v) return v; if (Date.now() - t > ms) throw new Error(what); await wait(80); } }
function setSelect(el, v) { if (el && [...el.options].some((o) => o.value === v)) { el.value = v; el.dispatchEvent(new el.ownerDocument.defaultView.Event('change')); } }

// Called from index.html inside a phone, before the app loads.
function boot(win) {
  const p = lab?.phones.find((x) => x.frame === win.frameElement); if (!p) return;
  try {
    Object.defineProperty(win, 'localStorage', { configurable: true, value: p.store });
    Object.defineProperty(win, 'sessionStorage', { configurable: true, value: p.session });
    if (win.localStorage !== p.store) throw new Error('storage');
  } catch { win.stop(); win.location.replace('about:blank'); p.bad = true; return; } // never run a phone on the real storage
  lab.net.forget(p); p.win = win; p.session.clear(); win.__labPhone = p.i + 1;
  if (!lab.real) win.Peer = lab.net.peerFor(p);
}

export function openLab({ phones = 2, ais = 0, auto = true, real = false, start = true } = {}) {
  if (lab) closeLab();
  const el = document.createElement('div'); el.className = 'olab';
  el.innerHTML = '<div class="olab-bar"><div class="olab-tabs"></div><button class="olab-x" aria-label="Close the lab">✕</button></div><div class="olab-tools"></div><p class="olab-note" hidden></p><div class="olab-stage"></div>';
  lab = { el, real, net: fakeNet(), cur: 0, phones: [], ais: Math.min(ais, 4 - phones), start };
  globalThis.__onlineLab = { boot };
  for (let i = 0; i < phones; i++) {
    const frame = document.createElement('iframe'); frame.title = `${LAB_NAMES[i]}'s phone`; frame.dataset.phone = i;
    lab.phones.push({ i, frame, name: LAB_NAMES[i], store: memStorage(seedFor(i, localStorage)), session: memStorage(), peers: new Set(), lag: 0, offline: false, auto: i > 0 && auto });
  }
  const url = new URL('./', document.baseURI).pathname;
  for (const p of lab.phones) { p.frame.src = `${url}?lab=${p.i + 1}`; /* its own address: Safari can refuse a frame with the same address as the page around it */ el.querySelector('.olab-stage').append(p.frame); }
  document.body.append(el);
  el.querySelector('.olab-x').onclick = () => { if (!lab.phones.some((p) => view(p)?.game && !view(p).game.over) || confirm('Close the lab? The test game will be lost.')) closeLab(); };
  el.querySelector('.olab-tabs').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { lab.cur = +b.dataset.p; draw(); } };
  el.querySelector('.olab-tools').onclick = (e) => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) act(b.dataset.do); };
  lab.timer = setInterval(tick, 250); draw();
  if (start) quickStart().catch((e) => { if (lab) note(e.message === 'closed' ? '' : `The lab couldn't start the game: ${e.message}`); });
  return lab;
}
export function closeLab() {
  if (!lab) return; clearInterval(lab.timer);
  for (const p of lab.phones) { lab.net.forget(p); p.frame.remove(); }
  lab.el.remove(); lab = null; delete globalThis.__onlineLab;
}
function note(t) { const n = lab?.el.querySelector('.olab-note'); if (n) { n.hidden = !t; n.textContent = t || ''; } }

function status(p) {
  if (p.bad) return ['bad', "can't open here"];
  if (p.offline) return ['off', 'offline'];
  const v = view(p); if (!v?.game) return ['', 'in the menus'];
  if (v.game.over) return ['', 'game over'];
  if (v.online?.role === 'guest' && v.online.link?.closed) return ['off', 'lost the host'];
  if (!p.auto && (v.mode || q(p, '.roll-wrap') || sheets(p).length)) return ['you', 'needs you'];
  return ['on', p.auto ? 'playing itself' : 'waiting'];
}
function draw() {
  if (!lab) return; const p = lab.phones[lab.cur];
  const tabs = lab.phones.map((x, i) => { const [c, t] = status(x); return `<button data-p="${i}" class="${i === lab.cur ? 'on' : ''}"><b><i class="${c}"></i>${h(x.name)}</b><small>${h(t)}</small></button>`; }).join('');
  const tool = (k, icon, label, on, off) => `<button data-do="${k}" class="${on ? 'on' : ''}" ${off ? 'disabled' : ''}><span>${icon}</span>${label}</button>`;
  const tools = tool('auto', '🤖', p.auto ? 'Plays itself' : 'You play', p.auto) + tool('cut', p.offline ? '📶' : '📴', p.offline ? 'Reconnect' : 'Go offline', p.offline, lab.real) + tool('lag', '🐢', p.lag ? `${p.lag / 1000}s delay` : 'No delay', p.lag, lab.real) + tool('reload', '🔁', 'Reopen app');
  const T = lab.el.querySelector('.olab-tabs'); const U = lab.el.querySelector('.olab-tools');
  if (lab.t1 !== tabs) T.innerHTML = lab.t1 = tabs; if (lab.t2 !== tools) U.innerHTML = lab.t2 = tools;
  lab.phones.forEach((x, i) => x.frame.classList.toggle('on', i === lab.cur));
}
function act(k) {
  const p = lab.phones[lab.cur];
  if (k === 'auto') { p.auto = !p.auto; const hu = view(p)?.human; if (!p.auto && hu?.labAuto) manual(hu); toast(p.auto ? `${p.name} now plays by itself` : `You now play ${p.name}. Your turn comes at its next choice.`); }
  if (k === 'cut') { p.offline = !p.offline; if (p.offline) lab.net.cut(p); toast(p.offline ? `${p.name} lost the internet` : `${p.name} is back online${p.auto ? ' and will rejoin' : '. Tap Rejoin on its screen'}`); }
  if (k === 'lag') p.lag = LAGS[(LAGS.indexOf(p.lag) + 1) % LAGS.length];
  if (k === 'reload') { lab.net.forget(p); p.win = null; p.frame.contentWindow.location.reload(); }
  draw();
}

// Four times a second: keep "plays by itself" phones going, and refresh the bar.
function tick() {
  for (const p of lab.phones) { try { if (p.auto && p.win && !p.offline) drive(p); } catch (e) { console.warn('lab', e); } }
  draw();
}
function drive(p) {
  const v = view(p); const roll = q(p, '.roll-wrap');
  if (roll) { [...roll.querySelectorAll('button')].find((b) => !b.hidden && !b.disabled && b.offsetParent)?.click(); return; }
  if (!v?.game) { const b = q(p, '[data-k=duel]'); if (b && Date.now() - (p.tried || 0) > 4000) { p.tried = Date.now(); b.click(); } return; }
  if (v.game.over) return;
  if (v.online?.role === 'guest' && v.online.link?.closed) { const b = q(p, '[data-ui=duelrejoin]'); if (b && Date.now() - (p.tried || 0) > 4000) { p.tried = Date.now(); b.click(); } return; }
  if (!v.human) return;
  if (!v.human.labAuto) { autopilot(v.human); p.asked = sheets(p); }
  // A question that was already on the screen when the autopilot took over: give a plain answer.
  const m = v.mode; if (m) { v.mode = null; m.resolve(m.kind === 'main' || m.kind === 'instant' ? { type: 'pass' } : m.kind === 'assist' ? true : []); v.queueRender?.(); return; }
  const s = (p.asked || []).filter((w) => w.isConnected && w.style.pointerEvents !== 'none').at(-1);
  if (s) { const can = [...s.querySelectorAll('button')].filter((b) => !b.disabled && b.offsetParent); (can.find((b) => b.matches('.btn.go')) || can.find((b) => !b.matches('.ghost')) || can[0] || s.querySelector('.card'))?.click(); }
}

// Host a game, join with every other phone and start it, by pressing the same buttons a person would.
async function quickStart() {
  const L = lab; const [host, ...guests] = L.phones;
  const decks = listDecks().filter((d) => d.commanders?.length && deckCount(d) === 100); const deck = (i) => (decks.length ? decks[i % decks.length].id : 'random');
  const online = async (p) => { (await until(() => q(p, '[data-go=online]'), `${p.name}'s phone didn't open`)).click(); await until(() => q(p, '[data-k=host]'), 'no online screen'); setSelect(q(p, '[name=deck]'), deck(p.i)); };
  note('Hosting a game…'); await online(host); q(host, '[data-k=host]').click();
  const code = (await until(() => q(host, '.joincode b') || (q(host, '.online-body .status')?.textContent.match(/reach|error|could not|needs/i) && { bad: 1 }), 'no game code'));
  if (code.bad) throw new Error(q(host, '.online-body .status').textContent);
  for (const p of guests) {
    note(`${p.name} is joining…`); await online(p); q(p, '[data-k=join]').click(); q(p, '[name=code]').value = code.textContent; q(p, '[data-k=connect]').click();
    await until(() => /Connected/.test(q(p, '.online-body .status')?.textContent || ''), `${p.name} couldn't join`, 30000);
  }
  if (L.ais) { await until(() => q(host, `[data-ais="${L.ais}"]`), 'no AI seats'); q(host, `[data-ais="${L.ais}"]`).click(); setSelect(q(host, '[name=aideck]'), deck(L.phones.length)); }
  await wait(150); q(host, '[data-k=start]').click(); note('Loading the decks…');
  const t0 = Date.now();
  await until(() => {
    if (L.phones.every((p) => view(p)?.game)) return true;
    if (!view(host) && Date.now() - t0 > 1500 && !q(host, '.busy')) throw new Error(q(host, '#toast')?.textContent || "the decks didn't load"); // the host's app gave up: show its reason
    return false;
  }, "the decks didn't load", 90000); note('');
}

// ---------- the Dev menu page ----------
const opts = { phones: 2, ais: 0, auto: true, real: false };
export function labPageHtml() {
  const seg = (k, list) => `<div class="seg">${list.map(([v, l]) => `<button data-lab="${k}" data-v="${v}" class="${opts[k] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const left = 4 - opts.phones; opts.ais = Math.min(opts.ais, left);
  return `<p class="hint">Test online play by yourself. The lab opens <b>virtual phones</b>: each one is a full copy of the app with its own player. Switch between them at the top of the screen.</p>
    <div class="field">Phones${seg('phones', [[2, '2'], [3, '3'], [4, '4']])}</div>
    ${left ? `<div class="field">AI players in the empty seats${seg('ais', Array.from({ length: left + 1 }, (_, i) => [i, i ? String(i) : 'None']))}</div>` : ''}
    <div class="field">Who plays the other phones?${seg('auto', [[true, 'They play themselves'], [false, 'I play them all']])}</div>
    <div class="field">Connection${seg('real', [[false, 'Pretend'], [true, 'Real internet']])}</div>
    <p class="hint">${opts.real ? '<b>Real internet</b> uses the same online service your players use. A virtual phone can also join a game on another real phone with its code. Going offline and delays are switched off.' : '<b>Pretend</b> keeps everything on this device, so you can cut a phone off or slow it down whenever you like.'}</p>
    <div class="acts col"><button class="btn go big" data-lab="start">Start a test game</button><button class="btn ghost" data-lab="open">Just open the phones</button></div>
    <h3 class="sub">Things to try</h3>
    <ul class="tips"><li><b>Go offline</b> on Bob mid-game, watch what the Host sees, then <b>Reconnect</b>.</li><li><b>Reopen app</b> on the Host, then tap <b>Resume duel</b>.</li><li>Set a <b>3s delay</b> and check that nothing gets stuck.</li></ul>
    <p class="hint">The phones use copies of your decks. Your real decks, saved games and settings are never changed, and test games don't count in your visitor numbers. Everything in the lab is erased when you close it.</p>`;
}
export function wireLabPage(root, render) {
  root.querySelectorAll('[data-lab]').forEach((b) => (b.onclick = () => {
    const k = b.dataset.lab; if (k === 'start' || k === 'open') { openLab({ ...opts, start: k === 'start' }); return; }
    const v = b.dataset.v; opts[k] = v === 'true' ? true : v === 'false' ? false : +v; render();
  }));
}
