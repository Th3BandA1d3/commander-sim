// Game snapshots: used for autosave/resume and for undo.
// A snapshot is plain JSON: every distinct card definition once (as its Scryfall data), then every
// card with its zone and state, every player, and the turn/phase/RNG position.
import { makeDef } from './cards.js';
import { bumpIds } from './util.js';
import { Game } from './engine.js';

const ZONES = ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield'];
const PLAYER_FIELDS = ['name', 'isAI', 'deckName', 'color', 'life', 'poison', 'lost', 'lostReason', 'commanderDamage', 'commanderCasts', 'landsPlayed', 'landLimit', 'drewEmpty', 'mulligans', 'pool', 'turnsTaken', 'sleeve', 'energy', 'goldfish', 'sparring', 'spar'];
const clone = (o) => JSON.parse(JSON.stringify(o ?? null));

// opts.known (online play): a Set of def keys the other side already has — those defs are sent without their
// Scryfall data, and the keys sent are added to it.
export function defKey(def) { return (def.sf?.oracle_id || def.name) + '|' + def.name + '|' + (def.isTokenDef ? 't' : ''); }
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
          id: c.id, d: defRef(c.def), o: pIdx(c.owner), c: pIdx(c.controller), z, zo: pl.index,
          t: c.tapped || undefined, s: c.sick || undefined, n: Object.keys(c.counters).length ? c.counters : undefined,
          dm: c.damage || undefined, dt: c.deathtouched || undefined, at: c.attachedTo?.id, tok: c.isToken || undefined,
          cmd: c.isCommander || undefined, tmp: c.temp.length ? c.temp : undefined, ts: c.ts, f: Object.keys(c.flags).length ? c.flags : undefined, gd: c.goadedBy || undefined,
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
      turn: game.turn, active: game.active, phase: game.phase, resumePoint: game.resumePoint, ts: game.ts,
      rng: game.rng.getState(), settings: game.settings, over: game.over, winner: game.winner ? game.winner.index : null, monarch: game.monarch ? game.monarch.index : null,
      log: game.logLines.slice(-(opts.logN || 200)), stats: game.stats,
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
      counters: clone(r.n) || {}, goadedBy: r.gd || null, damage: r.dm || 0, deathtouched: !!r.dt, isToken: !!r.tok, isCommander: !!r.cmd,
      temp: clone(r.tmp) || [], ts: r.ts || 0, flags: clone(r.f) || {},
    });
    c._at = r.at;
    pl[r.z].push(c);
    byId.set(r.id, c);
  }
  for (const c of byId.values()) { c.attachedTo = c._at ? byId.get(c._at) || null : null; delete c._at; }
  // Commander damage is keyed by commander card id, which is kept, so no remapping is needed.
  const g = snap.game;
  Object.assign(game, { turn: g.turn, active: g.active, phase: g.phase, resumePoint: g.resumePoint, ts: g.ts, over: g.over, stack: [], combat: null });
  game.settings = { ...game.settings, ...g.settings };
  game.rng.setState(g.rng);
  game.winner = g.winner != null ? game.players[g.winner] : null;
  game.monarch = g.monarch != null ? game.players[g.monarch] : null;
  game.logLines = clone(g.log) || [];
  if (g.stats) game.stats = clone(g.stats);
  bumpIds(snap.cards.map((c) => c.id));
  return game;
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
