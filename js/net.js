// Online play between 2 to 4 phones (v1.190). The host's phone runs the game; each guest's phone shows a mirror of it.
// Guests are never connected to each other: everything goes through the host, with one RemoteController per guest.
// - Connection: WebRTC through PeerJS (its free public broker only introduces the two phones; game data goes
//   directly between them). A room code names the host.
// - Host → guest: compact snapshots (card data sent once, then only ids and state), plus "ask" messages whenever
//   the engine needs a decision from the guest (RemoteController).
// - Guest → host: answers, and "diffs" when the guest changes the board by hand (tap, move, counters, tokens…).
import { snapshot, restoreInto, defKey, encodeRefs, decodeRefs } from './save.js';
import { makeDef } from './cards.js';
import { bumpIds } from './util.js';
import { AIController } from './ai.js';

const PEER_SRC = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'cmdrsim-v1-';
const CHUNK = 15000;

let peerLib = null;
export function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  return (peerLib ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = PEER_SRC; s.async = true;
    s.onload = () => (window.Peer ? res(window.Peer) : rej(new Error('Online play could not load')));
    s.onerror = () => { peerLib = null; rej(new Error('Online play needs an internet connection')); };
    document.head.appendChild(s);
  }));
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

// A message link over a PeerJS data connection: JSON messages, split into chunks so big snapshots get through.
export class Link {
  constructor(conn) {
    this.conn = conn; this.handlers = {}; this.parts = new Map(); this.open = conn.open; this.closed = false; this.seq = 0;
    conn.on('open', () => { this.open = true; this.emit('open'); });
    conn.on('data', (d) => this.onData(d));
    const bye = () => { if (this.closed) return; this.closed = true; this.open = false; this.emit('close'); };
    conn.on('close', bye); conn.on('error', (e) => { this.emit('error', e); bye(); });
    // Phones drop WebRTC quietly when the screen locks: a heartbeat notices.
    this.lastSeen = Date.now();
    this.hb = setInterval(() => { if (this.closed) return clearInterval(this.hb); if (this.open) this.raw({ t: 'ping' }); if (Date.now() - this.lastSeen > 45000) { try { conn.close(); } catch { /* ignore */ } bye(); } }, 5000);
  }
  on(t, fn) { (this.handlers[t] ||= []).push(fn); return this; }
  emit(t, m) { for (const fn of this.handlers[t] || []) { try { fn(m); } catch (e) { console.error(e); } } }
  raw(o) { try { this.conn.send(JSON.stringify(o)); } catch (e) { console.warn('send failed', e); } }
  send(obj) {
    if (!this.open) return false;
    const s = JSON.stringify(obj);
    if (s.length <= CHUNK) { this.conn.send(s); return true; }
    const id = ++this.seq; const n = Math.ceil(s.length / CHUNK);
    for (let i = 0; i < n; i++) this.raw({ t: 'chunk', id, i, n, s: s.slice(i * CHUNK, (i + 1) * CHUNK) });
    return true;
  }
  onData(d) {
    this.lastSeen = Date.now();
    let m; try { m = typeof d === 'string' ? JSON.parse(d) : d; } catch { return; }
    if (m.t === 'ping') return;
    if (m.t === 'chunk') {
      const p = this.parts.get(m.id) || { n: m.n, got: 0, s: [] };
      if (p.s[m.i] == null) { p.s[m.i] = m.s; p.got++; }
      this.parts.set(m.id, p);
      if (p.got < p.n) return;
      this.parts.delete(m.id);
      try { m = JSON.parse(p.s.join('')); } catch { return; }
    }
    this.emit(m.t, m); this.emit('*', m);
  }
  close() { this.closed = true; clearInterval(this.hb); try { this.conn.close(); } catch { /* ignore */ } }
}

// Host a room: resolves once the broker has registered the code. onGuest(link) runs for each guest.
export async function hostRoom(code, onGuest) {
  const Peer = await loadPeer();
  return new Promise((res, rej) => {
    const peer = new Peer(PREFIX + code, { debug: 0 });
    let done = false;
    peer.on('open', () => { done = true; res(peer); });
    peer.on('connection', (conn) => { const l = new Link(conn); conn.on('open', () => onGuest(l)); });
    peer.on('error', (e) => { if (!done) { done = true; rej(new Error(e.type === 'unavailable-id' ? 'That code is taken — try again' : e.type === 'network' || e.type === 'server-error' ? 'Couldn\'t reach the online service' : 'Online error: ' + e.type)); } else console.warn('peer', e.type); });
    peer.on('disconnected', () => { if (!peer.destroyed) try { peer.reconnect(); } catch { /* ignore */ } });
  });
}

export async function joinRoom(code) {
  const Peer = await loadPeer();
  return new Promise((res, rej) => {
    const peer = new Peer({ debug: 0 });
    let done = false;
    const fail = (msg) => { if (done) return; done = true; try { peer.destroy(); } catch { /* ignore */ } rej(new Error(msg)); };
    const tm = setTimeout(() => fail('No game found with that code. Check it, and that the host is still on the waiting screen.'), 20000);
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'raw' });
      const l = new Link(conn); l.peer = peer;
      conn.on('open', () => { if (done) return; done = true; clearTimeout(tm); res(l); });
    });
    peer.on('error', (e) => fail(e.type === 'peer-unavailable' ? 'No game found with that code. Check it, and that the host is still on the waiting screen.' : e.type === 'network' || e.type === 'server-error' ? 'Couldn\'t reach the online service' : 'Online error: ' + e.type));
  });
}

// ---------- references between the two copies of the game ----------
const findCard = (g, id) => {
  for (const p of g.players) for (const z of ['battlefield', 'hand', 'graveyard', 'exile', 'command', 'library']) { const c = p[z].find((x) => x.id === id); if (c) return c; }
  return g.stack.find((s) => s.card.id === id)?.card || null;
};
const isCard = (v) => v && typeof v === 'object' && typeof v.id === 'string' && v.def && 'zone' in v && 'owner' in v;
const isDef = (v) => v && typeof v === 'object' && typeof v.name === 'string' && Array.isArray(v.types) && 'oracle' in v && !('zone' in v);

export function ser(v, g, seen = new WeakSet()) {
  if (v == null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
  if (v === g) return { $g: 1 };
  if (Array.isArray(v)) return v.map((x) => ser(x, g, seen));
  if (v instanceof Map) return { $m: [...v].map(([k, x]) => [ser(k, g, seen), ser(x, g, seen)]) };
  if (v instanceof Set) return { $set: [...v].map((x) => ser(x, g, seen)) };
  if (g.players.includes(v)) return { $p: v.index };
  if (g.stack.includes(v)) return { $s: v.id };
  if (isCard(v)) return { $c: v.id, $k: defKey(v.def), $o: v.owner?.index };
  if (isDef(v)) return { $d: v.name };
  if (seen.has(v)) return null;
  seen.add(v);
  const o = {};
  for (const k of Object.keys(v)) { if (k === 'resolve' || k === 'ctrl') continue; const x = ser(v[k], g, seen); if (x !== undefined) o[k] = x; }
  return o;
}
const actKey = (x) => (x && typeof x === 'object' && typeof x.type === 'string' && (x.card || x.perm) ? JSON.stringify([x.type, x.card?.$c, x.perm?.$c, x.index, x.back, x.flashback, x.kind, x.n]) : null);
export function deser(v, g, pool) {
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => deser(x, g, pool));
  if (pool) { const j = JSON.stringify(v); if (pool.exact.has(j)) return pool.exact.get(j); const ak = actKey(v); if (ak && pool.act.has(ak)) return pool.act.get(ak); }
  if (v.$g) return g;
  if (v.$p != null) return g.players[v.$p];
  if (v.$s != null) return g.stack.find((s) => s.id === v.$s) || null;
  if (v.$c != null) {
    const c = findCard(g, v.$c); if (c) return c;
    // A card between zones (a spell that is resolving): rebuild it from its card data.
    let def = g.defCache?.get(v.$k);
    if (!def) for (const p of g.players) for (const z of ['battlefield', 'hand', 'graveyard', 'exile', 'command', 'library']) { const x = p[z].find((y) => defKey(y.def) === v.$k); if (x) { def = x.def; break; } }
    if (!def) return null;
    const st = g.makeCard(def, g.players[v.$o] || g.players[0]); st.id = v.$c; return st;
  }
  if (v.$d != null) { for (const p of g.players) for (const z of ['battlefield', 'hand', 'graveyard', 'exile', 'command', 'library']) { const c = p[z].find((x) => x.def.name === v.$d); if (c) return c.def; } return null; }
  if (v.$m) return new Map(v.$m.map(([k, x]) => [deser(k, g, pool), deser(x, g, pool)]));
  if (v.$set) return new Set(v.$set.map((x) => deser(x, g, pool)));
  const o = {}; for (const k of Object.keys(v)) o[k] = deser(v[k], g, pool); return o;
}
function makePool(args, g) {
  const pool = { exact: new Map(), act: new Map() };
  const add = (x) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return; const s = ser(x, g); const j = JSON.stringify(s); if (!pool.exact.has(j)) pool.exact.set(j, x); const ak = actKey(s); if (ak && !pool.act.has(ak)) pool.act.set(ak, x); };
  for (const a of args) { if (Array.isArray(a)) a.forEach(add); else if (a && typeof a === 'object' && a !== g) { add(a); for (const k of Object.keys(a)) if (Array.isArray(a[k])) a[k].forEach(add); } }
  return pool;
}

// ---------- snapshots for the guest ----------
export function netSnapshot(g, known) {
  const snap = snapshot(g, {}, { known, logN: 80 });
  snap.net = {
    stack: g.stack.map((s) => { const k = defKey(s.card.def); const has = known.has(k); known.add(k); return { id: s.id, kind: s.kind, cid: s.card.id, k, sf: has ? undefined : s.card.def.sf, tok: s.card.def.isTokenDef, own: s.card.owner?.index ?? s.controller.index, ctl: s.controller.index, copy: s.isCopy || undefined }; }),
    combat: g.combat ? { attackers: g.combat.attackers.map((a) => ({ a: a.attacker.id, d: ser(a.defender, g), b: (a.blockers || []).map((x) => x.id) })) } : null,
  };
  return snap;
}
export function applyNetSnapshot(game, snap, defCache) {
  restoreInto(game, snap, null, defCache);
  game.defCache = defCache;
  const n = snap.net || {};
  game.stack = (n.stack || []).map((s) => {
    let def = defCache.get(s.k);
    if (!def && s.sf) { def = makeDef(s.sf); if (s.tok) def.isTokenDef = true; defCache.set(s.k, def); }
    if (!def) return null;
    const c = game.makeCard(def, game.players[s.own]); c.id = s.cid; c.zone = 'stack'; c.controller = game.players[s.ctl];
    return { id: s.id, kind: s.kind, card: c, controller: game.players[s.ctl], isCopy: s.copy, chosen: {} };
  }).filter(Boolean);
  game.combat = n.combat ? { attackers: n.combat.attackers.map((a) => ({ attacker: findCard(game, a.a), defender: deser(a.d, game), blockers: a.b.map((id) => findCard(game, id)).filter(Boolean) })).filter((a) => a.attacker) } : null;
  bumpIds(['c900000000']); // cards the guest creates by hand get ids the host never uses
  return game;
}

// ---------- the guest's hand-made changes ----------
const ZONES = ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield', 'merged']; // v1.162: cards merged by Mutate
const PFIELDS = ['life', 'poison', 'commanderDamage', 'landsPlayed', 'pool', 'energy', 'lost'];
export function boardRows(g) {
  const cards = {}; const zones = {}; const players = {};
  for (const p of g.players) {
    for (const z of ZONES) {
      zones[p.index + ':' + z] = p[z].map((c) => c.id).join(',');
      for (const c of p[z]) cards[c.id] = JSON.stringify([c.owner?.index, c.controller?.index, c.tapped, c.sick, c.counters, c.damage, c.attachedTo?.id || null, c.isToken, encodeRefs(c.temp), encodeRefs(c.flags), defKey(c.def)]); // v1.189: "may play it" flags hold a player, which can't be sent as it is
    }
    players[p.index] = JSON.stringify(PFIELDS.map((k) => p[k] ?? null));
  }
  return { cards, zones, players };
}
export function boardDiff(g, base) {
  const cur = boardRows(g); const d = { zones: {}, cards: {}, players: {}, defs: {} }; let any = false;
  for (const k of Object.keys(cur.zones)) if (cur.zones[k] !== base.zones[k]) { d.zones[k] = cur.zones[k]; any = true; }
  const byId = new Map(); for (const p of g.players) for (const z of ZONES) for (const c of p[z]) byId.set(c.id, c);
  for (const [id, r] of Object.entries(cur.cards)) {
    if (r === base.cards[id]) continue;
    any = true; const c = byId.get(id); d.cards[id] = JSON.parse(r);
    if (!base.cards[id]) { const k = defKey(c.def); d.defs[k] = { sf: c.def.sf, tok: !!c.def.isTokenDef, token: c.def.isTokenDef ? c.def.tokenSpec || null : null }; }
  }
  for (const [i, r] of Object.entries(cur.players)) if (r !== base.players[i]) { d.players[i] = JSON.parse(r); any = true; }
  return { diff: any ? d : null, rows: cur };
}
// Host: apply a guest's hand-made changes.
export function applyBoardDiff(g, d) {
  const byId = new Map(); for (const p of g.players) for (const z of ZONES) for (const c of p[z]) byId.set(c.id, c);
  const defByKey = new Map(); for (const c of byId.values()) defByKey.set(defKey(c.def), c.def);
  for (const [id, r] of Object.entries(d.cards)) {
    const [o, ctl, tapped, sick, counters, damage, att, tok, temp, flags, k] = r;
    let c = byId.get(id);
    if (!c) {
      let def = defByKey.get(k);
      if (!def && d.defs[k]?.sf) { def = makeDef(d.defs[k].sf); if (d.defs[k].tok) def.isTokenDef = true; defByKey.set(k, def); }
      if (!def) continue;
      c = g.makeCard(def, g.players[o]); c.id = id; byId.set(id, c);
    }
    Object.assign(c, { controller: g.players[ctl] || c.owner, tapped: !!tapped, sick: !!sick, counters: counters || {}, damage: damage || 0, isToken: !!tok, temp: temp || [], flags: flags || {} });
    c._att = att;
  }
  for (const [k, ids] of Object.entries(d.zones)) {
    const [pi, z] = k.split(':'); const p = g.players[+pi];
    p[z] = ids ? ids.split(',').map((id) => byId.get(id)).filter(Boolean) : [];
    for (const c of p[z]) { c.zone = z; c.zoneOwner = p; }
  }
  for (const id of Object.keys(d.cards)) { const c = byId.get(id); if (c) { c.flags = decodeRefs(c.flags, g.players, byId); c.temp = decodeRefs(c.temp, g.players, byId); } }
  for (const c of byId.values()) if ('_att' in c) { c.attachedTo = c._att ? byId.get(c._att) || null : null; delete c._att; }
  for (const [i, r] of Object.entries(d.players)) { const p = g.players[+i]; PFIELDS.forEach((k, j) => { p[k] = r[j]; }); }
}

// ---------- the guest's seat on the host: forwards every decision to the guest's phone ----------
// v1.120: when the guest's connection drops, their seat waits for them instead of going to an AI straight away. The
// questions it was asking stay pending and are asked again when they rejoin (setLink). letAI() hands the seat to an AI.
const METHODS = ['keepHand', 'chooseCards', 'chooseTargets', 'chooseModes', 'choosePile', 'chooseX', 'divideUp', 'yesNo', 'chooseColor', 'chooseCreatureType', 'commanderToCommandZone', 'mainAction', 'instantAction', 'respond', 'declareAttackers', 'declareBlockers', 'assist', 'pickPlayer']; // v1.189: pickPlayer (it used to be random, or an error, for a guest)
// A stand-in for "no connection yet" (a duel reopened from a save, before the guest is back).
export function deadLink() { return { open: false, closed: true, handlers: {}, on() { return this; }, send() { return false; }, raw() {}, close() {} }; }
export class RemoteController {
  // onSnap(controller): a snapshot for this guest. `known` is the card data this guest's phone already has.
  constructor(link, { game, onSnap, onLeave, onChange }) {
    this.known = new Set();
    this.onChange = onChange; this.onLeave = onLeave; this.remote = true; this.difficulty = 'online'; this.getGame = game; this.onSnap = onSnap; this.waiting = new Map(); this.n = 0; this.ai = null;
    this.link = null; this.away = true;
    for (const m of METHODS) this[m] = (...args) => this.call(m, args);
    if (link && !link.closed) this.setLink(link);
  }
  // A (new) connection to the guest: ask again whatever is still waiting for an answer.
  setLink(link) {
    const old = this.link; this.link = link; this.away = false; this.ai = null;
    if (old && old !== link) { try { old.close(); } catch { /* ignore */ } }
    link.on('answer', (m) => { if (this.link !== link) return; const w = this.waiting.get(m.id); if (w) { this.waiting.delete(m.id); w.res(m.v); } });
    link.on('close', () => { if (this.link !== link) return; this.away = true; this.onLeave?.(); this.onChange?.(); });
    for (const [id, w] of this.waiting) this.send(id, w);
  }
  send(id, w) { const g = this.getGame(); this.link.send({ t: 'ask', id, m: w.m, a: ser(w.args, g), snap: this.onSnap(this) }); }
  // Stop waiting: an AI plays the seat from now on (until the guest rejoins).
  letAI() {
    this.ai ||= new AIController('normal');
    for (const [id, w] of this.waiting) { this.waiting.delete(id); w.res({ $ai: 1 }); }
    this.onChange?.();
  }
  async call(m, args) {
    const g = this.getGame();
    if (this.ai) return this.fallback(m, args);
    const id = ++this.n;
    const v = await new Promise((res) => { const w = { res, m, args }; this.waiting.set(id, w); if (!this.away && this.link?.open) this.send(id, w); this.onChange?.(); });
    this.onChange?.();
    if (v && v.$ai) return this.fallback(m, args);
    if (m === 'assist') return true;
    return deser(v, g, makePool(args, g));
  }
  fallback(m, args) {
    this.ai ||= new AIController('normal');
    if (m === 'assist') return true;
    if (m === 'commanderToCommandZone') return true;
    if (m === 'divideUp') return 1; // v1.172
    if (m === 'pickPlayer') return [...(args[1] || [])].sort((x, y) => y.life - x.life)[0] || null; // [title, players, card]
    return this.ai[m](...args);
  }
}
