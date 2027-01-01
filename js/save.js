// Game snapshots: used for autosave/resume and for undo.
// A snapshot is plain JSON: every distinct card definition once (as its Scryfall data), then every
// card with its zone and state, every player, and the turn/phase/RNG position.
import { makeDef, roomDef } from './cards.js';
import { bumpIds } from './util.js';
import { Game } from './engine.js';

const ZONES = ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield', 'merged']; // v1.162: cards merged by Mutate
const PLAYER_FIELDS = ['lifeTax', 'noAtkTurn', 'copyLoyNext', 'name', 'isAI', 'deckName', 'color', 'life', 'poison', 'lost', 'lostReason', 'commanderDamage', 'commanderCasts', 'landsPlayed', 'landLimit', 'drewEmpty', 'mulligans', 'kardurOn', 'comeTurn', 'hitTt', 'inkTurn', 'inkN', 'nextSub', 'pool', 'poolSnow', 'sanct', 'protColor', 'dblFoes', 'poolR', 'turnsTaken', 'sleeve', 'mat', 'extraTurns', 'skipUntapSteps', 'energy', 'experience', 'goldfish', 'sparring', 'spar', 'ringLevel', 'ringTempts', 'dungeon', 'dungeonsDone', 'emblems', 'extraManaEot', 'noMaxHand', 'cityBlessing', 'story', 'hawkEnd', 'noAttackOn', 'noCastTurn', 'palms', 'sorcFlash', 'searchedTurn', 'noNames', 'mustAttackTurn', 'preventAllTurn', 'shields', 'pacts', 'nextMana', 'exhaust', 'castLock', 'gyTypes', 'rad', 'flashNext', 'gyOnceTurn', 'milledLand', 'milledCast', 'nextLess', 'hexTurn', 'hexNext', 'gyMany', 'lure', 'creatureUncounter', 'copyNext', 'invTurn', 'noCast', 'noGainTurn', 'plusTurn', 'plusCreTurn', 'enterPlus', 'speed', 'speedTurn', 'skipCombats', 'extraNo', 'lateUntaps', 'nextCascade', 'gyPass'];
const clone = (o) => JSON.parse(JSON.stringify(o ?? null));
// Card flags and temp effects can hold live players or cards (e.g. "may play it" exile sets flags.playBy to a
// player). Those are cyclic, so they're written as {$p: index} / {$c: id} and turned back into objects on load.
const isPlayer = (v) => v && typeof v === 'object' && Array.isArray(v.library) && Array.isArray(v.battlefield) && typeof v.index === 'number';
const isCard = (v) => v && typeof v === 'object' && v.def && typeof v.id !== 'undefined' && 'zone' in v;
export function encodeRefs(v, seen = new Set()) {
  if (v == null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
  if (isPlayer(v)) return { $p: v.index };
  if (isCard(v)) return { $c: v.id };
  if (seen.has(v)) return undefined;
  seen.add(v);
  const out = Array.isArray(v) ? v.map((x) => encodeRefs(x, seen)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encodeRefs(x, seen)]));
  seen.delete(v);
  return out;
}
export function decodeRefs(v, players, byId) {
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => decodeRefs(x, players, byId));
  const ks = Object.keys(v);
  if (ks.length === 1 && ks[0] === '$p') return players[v.$p] || null;
  if (ks.length === 1 && ks[0] === '$c') return byId.get(v.$c) || null;
  for (const k of ks) v[k] = decodeRefs(v[k], players, byId);
  return v;
}

// opts.known (online play): a Set of def keys the other side already has — those defs are sent without their
// Scryfall data, and the keys sent are added to it.
export function defKey(def) { return (def.sf?.oracle_id || def.name) + "|" + def.name + "|" + (def.isTokenDef ? "t" : "") + (def.sf?.artId ? "|" + def.sf.artId : ""); }
export function snapshot(game, extra = {}, opts = {}) {
  const defs = []; const defIdx = new Map();
  const defRef = (def) => {
    if (!defIdx.has(def)) {
      // Copies of the same card share one entry.
      const key = defKey(def);
      let i = defs.findIndex((d) => d.key === key);
      if (i < 0) { i = defs.length; defs.push({ key, sf: def.sf, token: !!def.isTokenDef }); }
      defIdx.set(def, i);
    }
    return defIdx.get(def);
  };
  const pIdx = (p) => (p ? p.index : null);
  const cards = [];
  for (const pl of game.players) {
    for (const z of ZONES) {
      for (const c of pl[z]) {
        cards.push({
          id: c.id, d: defRef(c.def), pd: c.permDef ? defRef(c.permDef) : undefined, fd: c.frontDef ? defRef(c.frontDef) : undefined /* v1.175: a card with its back face up keeps its front */, // v1.156: a face-down, bestowed or changed card's real definition
          o: pIdx(c.owner), c: pIdx(c.controller), z, zo: pl.index,
          t: c.tapped || undefined, s: c.sick || undefined, n: Object.keys(c.counters).length ? c.counters : undefined,
          dm: c.damage || undefined, dt: c.deathtouched || undefined, at: c.attachedTo?.id, tok: c.isToken || undefined,
          cmd: c.isCommander || undefined, sig: c.isSignature || undefined, tmp: c.temp.length ? encodeRefs(c.temp) : undefined, ts: c.ts, f: Object.keys(c.flags).length ? encodeRefs(c.flags) : undefined, gd: c.goadedBy || undefined,
        });
      }
    }
  }
  return clone({
    v: 1, savedAt: Date.now(), defs: defs.map((d) => { if (!opts.known) return { key: d.key, sf: d.sf, token: d.token }; const has = opts.known.has(d.key); opts.known.add(d.key); return has ? { key: d.key, token: d.token } : { key: d.key, sf: d.sf, token: d.token }; }), cards,
    players: game.players.map((p) => ({
      ...Object.fromEntries(PLAYER_FIELDS.map((k) => [k, p[k]])),
      diff: p.isAI ? p.ctrl?.difficulty : undefined, style: p.isAI ? p.ctrl?.personality : undefined, grudge: p.isAI ? p.ctrl?.grudge : undefined,
    })),
    game: {
      turn: game.turn, active: game.active, phase: game.phase, resumePoint: game.resumePoint, ts: game.ts, ...(game.upkeepDraws?.length ? { upkeepDraws: clone(game.upkeepDraws) } : {}),
      rng: game.rng.getState(), settings: game.settings, over: game.over, winner: game.winner ? game.winner.index : null, monarch: game.monarch ? game.monarch.index : null,
      log: game.logLines.slice(-(opts.logN || 200)), stats: game.stats, hist: game.hist, ghist: game.ghist, lastHist: game.lastHist, lastActiveIndex: game.lastActiveIndex, dayNight: game.dayNight || null, ...(game.bounty ? { bounty: game.bounty } : {}), ...(game.planechase ? { planechase: game.planechase } : {}), ...(game.archenemy ? { archenemy: game.archenemy } : {}), // v1.115: turn history; Bounty mode; Planechase mode
    },
    ...extra,
  });
}

// Write a snapshot into a Game. With an existing game (undo) the player objects are kept, so the
// running engine loop, which holds references to them, carries on with the restored state.
// defCache (online play): Map of def key → def, reused between snapshots so cards aren't parsed again.
export function restoreInto(game, snap, makeCtrl, defCache) {
  const defs = snap.defs.map((d) => {
    const hit = defCache && d.key && defCache.get(d.key); if (hit) return hit;
    if (!d.sf) throw new Error('Missing card data for ' + d.key);
    const def = makeDef(d.sf); if (d.token) def.isTokenDef = true;
    if (defCache && d.key) defCache.set(d.key, def);
    return def;
  });
  if (!game.players.length) {
    game.players = snap.players.map((sp, i) => ({ id: 'p' + i, index: i, library: [], hand: [], graveyard: [], exile: [], command: [], battlefield: [] }));
    game.players.forEach((pl) => game.bindHist?.(pl));
  }
  game.players.forEach((pl, i) => {
    const sp = snap.players[i];
    for (const k of PLAYER_FIELDS) pl[k] = clone(sp[k]);
    for (const z of ZONES) pl[z] = [];
    if (makeCtrl && !pl.ctrl) pl.ctrl = makeCtrl(sp, i);
    if (pl.isAI && pl.ctrl && sp.grudge) pl.ctrl.grudge = clone(sp.grudge);
  });
  const byId = new Map();
  for (const r of snap.cards) {
    const pl = game.players[r.zo];
    const c = game.makeCard(defs[r.d], game.players[r.o]);
    Object.assign(c, {
      id: r.id, controller: game.players[r.c] || c.owner, zone: r.z, zoneOwner: pl, tapped: !!r.t, sick: !!r.s,
      counters: clone(r.n) || {}, goadedBy: r.gd || null, damage: r.dm || 0, deathtouched: !!r.dt, isToken: !!r.tok, isCommander: !!r.cmd, isSignature: !!r.sig,
      temp: clone(r.tmp) || [], ts: r.ts || 0, flags: clone(r.f) || {},
    });
    if (r.pd != null) c.permDef = defs[r.pd]; if (r.fd != null) c.frontDef = defs[r.fd];
    if (r.z === 'battlefield' && c.def.bfDef) c.def = c.def.bfDef; // v1.172: Grist is only a planeswalker here
    if (r.z === 'battlefield' && c.def.room) c.def = roomDef(c.def.sf, c.flags.doors || ''); // v1.172: which doors are open
    c._at = r.at;
    pl[r.z].push(c);
    byId.set(r.id, c);
  }
  for (const c of byId.values()) if (c.flags?.mfId) c.manifestOf = byId.get(c.flags.mfId) || null; // #170: a manifested card is still known after loading
  for (const c of byId.values()) { c.attachedTo = c._at ? byId.get(c._at) || null : null; delete c._at; c.flags = decodeRefs(c.flags, game.players, byId); c.temp = decodeRefs(c.temp, game.players, byId); }
  // Commander damage is keyed by commander card id, which is kept, so no remapping is needed.
  const g = snap.game;
  Object.assign(game, { turn: g.turn, active: g.active, phase: g.phase, resumePoint: g.resumePoint, ts: g.ts, over: g.over, stack: [], combat: null }); game.upkeepDraws = clone(g.upkeepDraws) || []; // v1.180: Urza's Bauble
  game.settings = { ...game.settings, ...g.settings };
  game.rng.setState(g.rng);
  game.winner = g.winner != null ? game.players[g.winner] : null;
  game.monarch = g.monarch != null ? game.players[g.monarch] : null;
  game.logLines = clone(g.log) || [];
  if (g.stats) game.stats = clone(g.stats);
  game.hist = g.hist ? clone(g.hist) : game.newHist(); game.ghist = clone(g.ghist) || { combatDmg: [] }; if (g.lastHist) game.lastHist = clone(g.lastHist); game.lastActiveIndex = g.lastActiveIndex; game.dayNight = g.dayNight || null; // v1.125
  game.bounty = g.bounty ? clone(g.bounty) : null; // Bounty mode
  game.planechase = g.planechase ? clone(g.planechase) : null; // Planechase mode
  game.archenemy = g.archenemy ? clone(g.archenemy) : null; // Archenemy mode
  game.syncSpeed?.(); // v1.175: Max speed abilities, also for online guests
  bumpIds(snap.cards.map((c) => c.id));
  return game;
}

// Failsafe "Unstick game" (v1.117): save a game whose engine has stopped moving so a fresh engine can carry on.
// The board is kept as it is. Spells still on the stack go back to their owner's hand (a commander to the command
// zone); copies and abilities just end. A main phase restarts its actions; any other step moves on to the next one.
export function unstickSnapshot(game, extra = {}) {
  for (const it of [...game.stack]) {
    const c = it.card;
    if (it.kind !== 'spell' || it.isCopy || !c || c.zone !== 'stack' || c.isToken) continue;
    game.put(c, c.owner, c.isCommander || c.isSignature ? 'command' : 'hand');
  }
  game.stack = [];
  const order = ['untap', 'upkeep', 'draw', 'main1', 'combat', 'main2', 'end', 'cleanup'];
  const i = order.indexOf(game.phase);
  const resumePoint = ['main1', 'main2'].includes(game.phase) ? { phase: game.phase, started: true } : { phase: order[Math.min(i + 1, order.length - 1)] || 'main1', started: false };
  const rp = game.resumePoint; game.resumePoint = resumePoint;
  try { return { snap: snapshot(game, extra), resumePoint }; } finally { game.resumePoint = rp; }
}

export function gameFromSnapshot(snap, { io, makeCtrl, defCache }) {
  const g = new Game({ players: [], io, settings: snap.game.settings });
  return restoreInto(g, snap, makeCtrl, defCache);
}

// ---------- autosave storage ----------
const KEY = 'edhsim.save.v1';
export function writeSave(snap) { try { localStorage.setItem(KEY, JSON.stringify(snap)); return true; } catch { return false; } }
export function readSave() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
export function clearSave() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }

// ---------- saved duels you can resume later (v1.120) ----------
// Two slots: the vs-AI slot above (edhsim.save.v1) and one online (PvP) slot. A new game of the same kind replaces it.
// The PvP slot holds, on the host's phone, { role: 'host', code, seat, guestName, snap } (the host's phone runs the game,
// so it keeps the whole board); on the guest's phone, { role: 'guest', code, seat, name, hostName, meta } (just enough to
// find the host again and show the duel on Home).
const PVP_KEY = 'edhsim.save.pvp.v1';
export function writePvp(rec) { try { localStorage.setItem(PVP_KEY, JSON.stringify({ ...rec, at: Date.now() })); return true; } catch { return false; } }
export function readPvp() { try { const r = JSON.parse(localStorage.getItem(PVP_KEY)); return r && r.code ? r : null; } catch { return null; } }
export function clearPvp() { try { localStorage.removeItem(PVP_KEY); } catch { /* ignore */ } }
// A one-line summary for Home and the "replace it?" questions.
export function duelLine(meta) { return `Round ${meta?.round || '?'} · ${(meta?.players || []).map((p) => `${p.name} ${p.lost ? '✕' : p.life}`).join(' · ')}`; }
