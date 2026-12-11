// Friends: find other Commander Realms players, see who's active and invite them to an online game (v1.83).
// There's no server of our own: players meet on free public Nostr relays (like PeerJS introduces phones for games).
// - Each phone makes a key pair the first time (kept in localStorage, so it goes into backups) — that's the player's id.
// - Presence: a replaceable event (kind 30078, d = APP + ':presence') with { name, status, v }. While the app is open
//   it's re-sent every minute; a player is "active" when their latest one says online/playing and is under 2.5 min old.
// - Search: the newest presence of every player seen in the last 60 days, filtered by name on the phone.
// - Invites and answers are end-to-end encrypted (NIP-44) to the other player, carry the existing 5-letter game code,
//   and expire after 15 minutes. Joining still goes through the normal Play with a friend lobby (PeerJS / WebRTC).
// The network part takes `tools` (nostr-tools) and a `pool`, so tests run it against an in-memory relay.

const NOSTR_SRC = 'https://unpkg.com/nostr-tools@2.26.1/lib/nostr.bundle.js';
export const RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.nostr.band'];
export const APP = 'commander-realms';
export const KIND = 30078; // NIP-78 application data (parameterized replaceable)
const KEY = 'edhsim.friends.v1';
export const ACTIVE_MS = 150_000; // presence younger than this = active
const BEAT_MS = 60_000;
const INVITE_TTL = 15 * 60; // seconds
const SEARCH_DAYS = 60;

const now = () => Math.floor(Date.now() / 1000);
export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (s) => new Uint8Array((s.match(/../g) || []).map((x) => parseInt(x, 16)));
export const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24);

let loading = null;
export function loadNostr() {
  if (globalThis.NostrTools) return Promise.resolve(globalThis.NostrTools);
  loading ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = NOSTR_SRC; s.async = true;
    s.onload = () => (globalThis.NostrTools ? res(globalThis.NostrTools) : rej(new Error("Couldn't load the Friends service")));
    s.onerror = () => { loading = null; rej(new Error("Couldn't reach the Friends service. Check your connection.")); };
    document.head.appendChild(s);
  });
  return loading;
}

// ---------- saved state: { sk, name, visible, friends: [{ pk, name, added }] } ----------
const ls = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
export function readFriends() { try { return { visible: true, friends: [], ...JSON.parse(ls()?.getItem(KEY) || '{}') }; } catch { return { visible: true, friends: [] }; } }
export function writeFriends(s) { try { ls()?.setItem(KEY, JSON.stringify(s)); } catch { /* full */ } }
export const isFriend = (pk) => readFriends().friends.some((f) => f.pk === pk);
export function addFriend(pk, name) { const s = readFriends(); if (!s.friends.some((f) => f.pk === pk)) s.friends.push({ pk, name: cleanName(name), added: Date.now() }); writeFriends(s); }
export function removeFriend(pk) { const s = readFriends(); s.friends = s.friends.filter((f) => f.pk !== pk); writeFriends(s); }

// Presence → a player row. `seenAt` in ms.
export function playerOf(ev) {
  let c = {}; try { c = JSON.parse(ev.content || '{}'); } catch { /* bad */ }
  const name = cleanName(c.name); if (!name) return null;
  const status = ['online', 'playing', 'offline'].includes(c.status) ? c.status : 'offline';
  return { pk: ev.pubkey, name, status, v: String(c.v || ''), seenAt: ev.created_at * 1000 };
}
export const isActive = (p, at = Date.now()) => !!p && p.status !== 'offline' && at - p.seenAt < ACTIVE_MS;
export function agoText(ms, at = Date.now()) {
  const s = Math.max(0, Math.round((at - ms) / 1000));
  if (s < 90) return 'just now'; const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60); if (hr < 36) return `${hr} h ago`; return `${Math.round(hr / 24)} days ago`;
}
// Newest presence per player; drop ourselves.
export function mergePlayers(events, me) {
  const by = new Map();
  for (const ev of events) {
    if (ev.pubkey === me) continue;
    const p = playerOf(ev); if (!p) continue;
    const old = by.get(p.pk); if (!old || old.seenAt < p.seenAt) by.set(p.pk, p);
  }
  return [...by.values()];
}
// Active first, then most recently seen; a query filters by name (any word start or substring).
export function sortPlayers(list, q = '', at = Date.now()) {
  const t = q.trim().toLowerCase();
  return list.filter((p) => !t || p.name.toLowerCase().includes(t))
    .sort((a, b) => (isActive(b, at) - isActive(a, at)) || (t && (b.name.toLowerCase().startsWith(t) - a.name.toLowerCase().startsWith(t))) || b.seenAt - a.seenAt);
}

export class FriendsNet {
  constructor({ tools, pool, relays = RELAYS, state } = {}) {
    this.T = tools; this.pool = pool || new tools.SimplePool(); this.relays = relays;
    const s = state || readFriends();
    if (!s.sk) { s.sk = toHex(tools.generateSecretKey()); if (!state) writeFriends(s); }
    this.sk = fromHex(s.sk); this.pk = tools.getPublicKey(this.sk);
    this.status = 'online'; this.handlers = { invite: [], answer: [] };
    this.seenInvites = new Set(); this.ck = new Map(); this.subs = []; this.timer = null;
  }
  on(t, fn) { (this.handlers[t] ||= []).push(fn); return () => { this.handlers[t] = this.handlers[t].filter((f) => f !== fn); }; }
  emit(t, m) { for (const f of this.handlers[t] || []) { try { f(m); } catch (e) { console.error(e); } } }
  sign(tmpl) { return this.T.finalizeEvent({ created_at: now(), ...tmpl }, this.sk); }
  async publish(ev) { const r = await Promise.allSettled(this.pool.publish(this.relays, ev)); if (!r.some((x) => x.status === 'fulfilled')) throw new Error("Couldn't reach the Friends service."); return ev; }
  convKey(pk) { if (!this.ck.has(pk)) this.ck.set(pk, this.T.nip44.getConversationKey(this.sk, pk)); return this.ck.get(pk); }
  seal(pk, obj) { return this.T.nip44.encrypt(JSON.stringify(obj), this.convKey(pk)); }
  open(pk, text) { try { return JSON.parse(this.T.nip44.decrypt(text, this.convKey(pk))); } catch { return null; } }

  // Presence. Hidden players send "offline" (and aren't searchable as active); name is always required.
  async announce(status = this.status) {
    const s = readFriends(); this.status = status;
    const name = cleanName(s.name); if (!name) return null;
    const st = s.visible === false ? 'offline' : status;
    return this.publish(this.sign({ kind: KIND, tags: [['d', `${APP}:presence`], ['t', APP]], content: JSON.stringify({ name, status: st, v: this.version || '' }) }));
  }
  start(version) {
    this.version = version; this.stop(false);
    this.since = now() - 60; // never look further back than this launch
    this.announce().catch(() => {});
    this.listen();
    // Heartbeat: re-send presence and pick up any invite a dropped connection missed (v1.119).
    this.timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      this.announce().catch(() => {}); if (this.dead) this.listen(); this.catchUp();
    }, BEAT_MS);
    // Phones cut the connection when the app goes to the background or the network changes, and the
    // relay pool doesn't re-subscribe on its own. Coming back: reconnect and catch up straight away.
    this.wakeFn = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') this.wake(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.wakeFn);
    if (typeof window !== 'undefined') window.addEventListener('online', this.wakeFn);
  }
  // (Re)open the live subscriptions for invites and answers addressed to us.
  listen() {
    for (const s of this.subs) { try { s.close(); } catch { /* ignore */ } } this.subs = []; this.dead = false; const gen = this.gen = (this.gen || 0) + 1;
    const since = Math.max(this.since, now() - INVITE_TTL);
    const sub = (t, fn) => {
      const f = { kinds: [KIND], '#p': [this.pk], '#t': [t], since };
      const p = { onevent: fn, onclose: () => { if (gen === this.gen) this.dead = true; } };
      this.subs.push(this.pool.subscribe ? this.pool.subscribe(this.relays, f, p) : this.pool.subscribeMany(this.relays, [f], p));
    };
    sub(`${APP}-invite`, (ev) => this.gotInvite(ev));
    sub(`${APP}-answer`, (ev) => this.gotAnswer(ev));
  }
  // Ask the relays directly for recent invites/answers to us. Ones already seen are skipped by id.
  async catchUp() {
    try {
      const since = Math.max(this.since, now() - INVITE_TTL);
      const evs = await this.pool.querySync(this.relays, { kinds: [KIND], '#p': [this.pk], since, limit: 50 });
      for (const ev of evs.sort((a, b) => a.created_at - b.created_at)) {
        const t = ((ev.tags || []).find((x) => x[0] === 't') || [])[1];
        if (t === `${APP}-invite`) this.gotInvite(ev); else if (t === `${APP}-answer`) this.gotAnswer(ev);
      }
    } catch { /* offline; the next heartbeat tries again */ }
  }
  wake() { this.announce().catch(() => {}); this.listen(); return this.catchUp(); }
  stop(offline = true) {
    clearInterval(this.timer); this.timer = null;
    if (this.wakeFn) { if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.wakeFn); if (typeof window !== 'undefined') window.removeEventListener('online', this.wakeFn); this.wakeFn = null; }
    for (const s of this.subs) { try { s.close(); } catch { /* ignore */ } } this.subs = [];
    if (offline) this.announce('offline').catch(() => {});
  }
  setStatus(st) { if (st !== this.status) { this.status = st; this.announce().catch(() => {}); } }

  async players() {
    const evs = await this.pool.querySync(this.relays, { kinds: [KIND], '#t': [APP], since: now() - SEARCH_DAYS * 86400, limit: 500 });
    return mergePlayers(evs.filter((e) => (e.tags || []).some((t) => t[0] === 'd' && t[1] === `${APP}:presence`)), this.pk);
  }

  // Invite: `code` is a hosted game's room code. Answer: 'yes' | 'no' | 'busy'.
  async invite(pk, code, extra = {}) {
    const s = readFriends();
    const body = { code, name: cleanName(s.name), v: this.version || '', ...extra };
    return this.publish(this.sign({ kind: KIND, tags: [['d', `${APP}:invite:${pk}`], ['p', pk], ['t', `${APP}-invite`], ['expiration', String(now() + INVITE_TTL)]], content: this.seal(pk, body) }));
  }
  async cancelInvite(pk) { return this.invite(pk, '', { cancel: true }); }
  async answer(inv, ans) {
    const s = readFriends();
    return this.publish(this.sign({ kind: KIND, tags: [['d', `${APP}:answer:${inv.from}`], ['p', inv.from], ['t', `${APP}-answer`], ['expiration', String(now() + INVITE_TTL)]], content: this.seal(inv.from, { code: inv.code, answer: ans, name: cleanName(s.name) }) }));
  }
  fresh(ev) { const exp = +((ev.tags || []).find((t) => t[0] === 'expiration') || [])[1]; return !(exp && exp < now()) && now() - ev.created_at < INVITE_TTL; }
  gotInvite(ev) {
    if (this.seenInvites.has(ev.id) || ev.pubkey === this.pk || !this.fresh(ev)) return; this.seenInvites.add(ev.id);
    const m = this.open(ev.pubkey, ev.content); if (!m) return;
    if (m.cancel) { this.emit('cancel', { from: ev.pubkey }); return; }
    if (!/^[A-Z0-9]{4,8}$/.test(m.code || '')) return;
    this.emit('invite', { from: ev.pubkey, name: cleanName(m.name) || 'A player', code: m.code, v: String(m.v || ''), at: ev.created_at * 1000 });
  }
  gotAnswer(ev) {
    if (this.seenInvites.has(ev.id) || !this.fresh(ev)) return; this.seenInvites.add(ev.id);
    const m = this.open(ev.pubkey, ev.content); if (!m || !['yes', 'no', 'busy'].includes(m.answer)) return;
    this.emit('answer', { from: ev.pubkey, name: cleanName(m.name) || 'A player', code: m.code, answer: m.answer });
  }
}

// One shared connection for the app. Started only once the player has picked a name on the Friends screen.
let net = null; let starting = null;
export const friendsNet = () => net;
export async function startFriends(version) {
  if (net) return net;
  if (!readFriends().name) return null;
  starting ||= loadNostr().then((T) => { net = new FriendsNet({ tools: T }); net.start(version); return net; }).finally(() => { starting = null; });
  return starting;
}
