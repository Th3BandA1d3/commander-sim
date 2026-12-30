// Planechase mode (casual Magic variant, Comprehensive Rules 901), switched on per game with settings.planechase.
// One shared planar deck (the "single planar deck" option): the starter planes in js/data/planes.js.
// The whole state lives in game.planechase (plain JSON, saved with the game):
//   deck: plane ids still face down (the end of the array is the top), cur: the face-up plane or phenomenon,
//   rolls: planar die rolls this turn, rollTurn: the turn they were counted on, last: the last roll { face, p, turn },
//   seen: every plane walked to, in order, walks: how many times someone planeswalked.
// The planar controller is always the player whose turn it is (901.6). Plane abilities work from the command zone through a
// small stand-in card (like an emblem's), so "your upkeep" and "you" mean the player whose turn it is.
// The engine calls planechaseTurnStart() as each turn begins, lists the die roll in legalActions (a special action: your
// main phase, empty stack, no stack use) and calls rollPlanarDie() when someone rolls.
import { PLANES, planeById } from './data/planes.js';
import { makeDef, emblemDef, parseCost } from './cards.js';
import { planPayment, executePayment } from './mana.js';
import { shuffle } from './util.js';

export const planechaseOn = (g) => !!g.settings?.planechase;
export const currentPlane = (g) => (g.planechase?.cur ? planeById(g.planechase.cur) : null);
export const DIE_FACES = ['planeswalk', 'chaos', 'blank', 'blank', 'blank', 'blank']; // a six-sided planar die (901.3)

// ---------- reading a plane's text ----------
// Each line of a plane is one of: a chaos ability ("Whenever chaos ensues, …"), an arrival ability ("When you planeswalk to this plane
// [and at the beginning of your upkeep], …"; a phenomenon's "When you encounter …"), an always-on ability that the app knows for
// planes ("All creatures get +2/+2", "All creatures have vigilance"), or an ordinary triggered ability that the card reader
// already understands on emblems ("At the beginning of your upkeep, …", "Whenever a creature dies, …").
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
// Read "X" as a triggered ability on one event, by reading it as an upkeep trigger and changing the event (the effect part is what matters).
function trigOn(effectText, event, name) {
  const d = emblemDef(`At the beginning of your upkeep, ${effectText}`, name);
  const t = d?.triggers?.length === 1 ? d.triggers[0] : null;
  return t ? { ...t, on: [{ event, scope: 'you' }], text: event === 'planarChaos' ? `Whenever chaos ensues, ${effectText}` : `When you planeswalk here, ${effectText}` } : null;
}
function anthemOf(line) {
  const d = makeDef({ name: 'Plane', oracle_text: line, type_line: 'Enchantment', mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], legalities: {} }, { noOverride: true });
  const st = d.statics.length === 1 && !(d.unhandledStatic || []).length && !d.triggers.length && !d.activated.length ? d.statics[0] : null;
  // Only "All creatures get +X/+Y [and have …]" / "All creatures have …": every creature on the battlefield, nothing else to check.
  if (!st || st.kind !== 'anthem' || !st.filter || Object.keys(st.filter).join() !== 'types' || st.filter.types.join() !== 'creature' || st.cond || st.ward || st.wardAlt || st.perEach) return null;
  return { p: st.p || 0, t: st.t || 0, keywords: st.keywords || [], text: line };
}
const defCache = new Map();
export function readPlane(name, text) {
  const key = `${name}|${text}`; if (defCache.has(key)) return defCache.get(key);
  const triggers = []; const anthems = []; const unread = [];
  const lines = text.replace(/\s*\([^)]*\)/g, '').split('\n').map((s) => s.trim()).filter(Boolean);
  for (const raw of lines) {
    const L = raw.replace(new RegExp(esc(name), 'g'), 'this plane').replace(/\.$/, '') + '.';
    let m;
    if ((m = L.match(/^whenever chaos ensues, (.+)$/i))) { const t = trigOn(m[1], 'planarChaos', name); if (t) triggers.push(t); else unread.push(raw); continue; }
    if ((m = L.match(/^when you (?:planeswalk to this plane|planeswalk here|encounter this plane)( (?:and|or) at the beginning of your upkeep)?, (.+)$/i))) {
      const t = trigOn(m[2], 'planeswalkTo', name); const u = m[1] ? emblemDef(`At the beginning of your upkeep, ${m[2]}`, name)?.triggers : [];
      if (t && u && (!m[1] || u.length === 1)) { triggers.push(t, ...u); } else unread.push(raw); continue;
    }
    const a = anthemOf(L); if (a) { anthems.push(a); continue; }
    const d = emblemDef(cap(L), name); if (d) triggers.push(...d.triggers); else unread.push(raw);
  }
  const base = makeDef({ name, oracle_text: '', type_line: 'Plane', mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], legalities: {} }, { noOverride: true });
  const r = { def: { ...base, name, oracle: text, triggers }, anthems, unread };
  defCache.set(key, r); return r;
}
export const planeRead = (p) => readPlane(p.name, p.text);

// ---------- the game hooks ----------
function setup(g) {
  const pc = { deck: shuffle(PLANES.map((p) => p.id), g.rng), cur: null, rolls: 0, rollTurn: null, last: null, seen: [], walks: 0 };
  // 901.5: the starting player turns over the top card; a phenomenon goes to the bottom and they try again. Nothing triggers.
  for (let i = 0; i < pc.deck.length; i++) { const id = pc.deck.pop(); if (planeById(id).kind === 'plane') { pc.cur = id; break; } pc.deck.unshift(id); }
  if (pc.cur) pc.seen.push(pc.cur);
  return pc;
}

// As each turn begins: the first time, the game starts on the first plane. Rolls are counted again each turn.
export function planechaseTurnStart(g) {
  if (!planechaseOn(g)) return;
  if (!g.planechase) { g.planechase = setup(g); const p = currentPlane(g); if (p) { g.log(`Planechase: the game begins on ${p.name}.`, 'big'); g.io.fx?.('plane', { kind: 'walk', id: p.id }); } }
}

// The plane's abilities, as a stand-in card controlled by the player whose turn it is (the emblem trigger list asks for it).
const standIns = new WeakMap(); // game -> Map, so a stand-in never points at another game's player
export function planeCards(g) {
  const p = planechaseOn(g) && currentPlane(g); if (!p) return [];
  const ctl = g.activePlayer?.(); if (!ctl || ctl.lost) return [];
  const { def } = planeRead(p); if (!def.triggers.length) return [];
  let m = standIns.get(g); if (!m) standIns.set(g, (m = new Map()));
  const k = `${p.id}:${ctl.index}`; let c = m.get(k);
  if (!c || c.def !== def || c.controller !== ctl) { c = { id: `plane-${k}`, def, owner: ctl, controller: ctl, zone: 'emblem', flags: {}, counters: {}, temp: [], ts: 0, isPlane: true }; m.set(k, c); }
  return [c];
}
// "All creatures get +2/+2" and the like, while that plane is face up.
export const planeAnthems = (g) => { const p = planechaseOn(g) && currentPlane(g); return p ? planeRead(p).anthems : []; };

// The planar die: the player whose turn it is, in a main phase, with an empty stack. The first roll each turn is free; each roll after
// that costs {1} more than the one before (901.9).
export const rollCost = (g) => (g.planechase?.rollTurn === g.turn ? g.planechase.rolls : 0);
export function canRoll(g, pl) {
  return planechaseOn(g) && !!g.planechase?.cur && g.activePlayer() === pl && !pl.lost && (g.phase === 'main1' || g.phase === 'main2') && !g.stack.length;
}
export function rollAction(g, pl) {
  if (!canRoll(g, pl)) return null;
  const n = rollCost(g); if (n && !g.canAfford(pl, costOf(n))) return null;
  return { type: 'planarDie', cost: n, label: n ? `Roll the planar die ({${n}})` : 'Roll the planar die (free)' };
}
const costOf = (n) => parseCost(`{${n}}`);

// `free`: a card that says "roll the planar die" (Fractured Powerstone) rolls without paying and without counting toward the cost.
export async function rollPlanarDie(g, pl, { face = null, free = false } = {}) {
  const pc = g.planechase; if (!pc?.cur || pl.lost) return false;
  let n = 0;
  if (!free) {
    if (!canRoll(g, pl)) return false;
    n = rollCost(g); if (n) { const plan = planPayment(g, pl, costOf(n)); if (!plan) return false; await executePayment(g, pl, plan); }
    if (pc.rollTurn !== g.turn) { pc.rollTurn = g.turn; pc.rolls = 0; }
    pc.rolls++;
  }
  face ||= DIE_FACES[Math.floor(g.rng() * 6)];
  pc.last = { face, p: pl.index, turn: g.turn };
  g.log(`${pl.name} rolls the planar die${n ? ` (paying {${n}})` : ''}: ${face === 'planeswalk' ? 'Planeswalk!' : face === 'chaos' ? 'Chaos!' : 'blank.'}`, face === 'blank' ? undefined : 'big');
  await g.io.fx?.('plane', { kind: 'roll', face });
  if (face === 'chaos') await chaosEnsues(g, pl);
  if (face === 'planeswalk') await planeswalk(g, pl);
  return true;
}

// Chaos ensues: the face-up plane's chaos ability triggers (its controller is the player whose turn it is).
export async function chaosEnsues(g, pl) {
  const p = currentPlane(g); if (!p) return;
  g.log(`Chaos ensues on ${p.name}.`);
  await g.fireTriggers('planarChaos', { player: g.activePlayer() || pl });
}

// Planeswalk: the face-up card goes to the bottom of the planar deck and the top card is turned face up (901.7). A phenomenon does
// its thing and then the planar controller planeswalks away from it.
export async function planeswalk(g, pl, depth = 0) {
  const pc = g.planechase; if (!pc?.cur || depth > 8) return;
  const from = currentPlane(g);
  pc.deck.unshift(pc.cur); pc.cur = pc.deck.pop(); pc.walks++; pc.seen.push(pc.cur);
  const to = currentPlane(g); const ctl = g.activePlayer?.() || pl; // the planar controller planeswalks (901.6)
  g.log(to.kind === 'phenomenon' ? `${ctl.name} planeswalks away from ${from.name} and encounters ${to.name}!` : `${ctl.name} planeswalks from ${from.name} to ${to.name}.`, 'big');
  await g.io.fx?.('plane', { kind: 'walk', id: to.id });
  await g.fireTriggers('planeswalkTo', { player: ctl });
  if (to.kind === 'phenomenon' && !g.over && g.planechase.cur === to.id) await planeswalk(g, ctl, depth + 1);
}
