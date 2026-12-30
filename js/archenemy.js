// Archenemy mode (casual Magic variant, Comprehensive Rules 904), switched on per game with settings.archenemy = the archenemy's player index.
// Version 1 is a 1-vs-1 boss fight: one archenemy with the starter scheme deck in js/data/schemes.js, against one hero. No ongoing schemes yet.
// The whole state lives in game.archenemy (plain JSON, saved with the game):
//   p: the archenemy's player index, deck: scheme ids still face down (the end of the array is the top), cur: the scheme set in motion last,
//   seen: every scheme set in motion, in order.
// A scheme's abilities work from the command zone through a small stand-in card (like a plane's or an emblem's), always controlled by the
// archenemy. The engine calls archenemyTurnStart() as each turn begins and setSchemeInMotion() right after the archenemy's first main phase begins.
import { schemeById, SCHEMES } from './data/schemes.js';
import { makeDef, emblemDef } from './cards.js';
import { shuffle } from './util.js';

export const archenemyOn = (g) => Number.isInteger(g.settings?.archenemy) && !!g.players?.[g.settings.archenemy];
export const archenemyOf = (g) => (archenemyOn(g) ? g.players[g.settings.archenemy] : null);
export const currentScheme = (g) => (g.archenemy?.cur ? schemeById(g.archenemy.cur) : null);

// ---------- reading a scheme's text ----------
// Each line of a scheme is a "When you set this scheme in motion, …" ability, read as a trigger on the new event setInMotion (the effect part
// is read the way an emblem's "At the beginning of your upkeep, …" is), or an ordinary triggered ability the card reader understands on emblems.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
function inMotion(effectText, name) {
  const d = emblemDef(`At the beginning of your upkeep, ${effectText}`, name);
  const t = d?.triggers?.length === 1 ? d.triggers[0] : null;
  return t ? { ...t, on: [{ event: 'setInMotion', scope: 'you' }], text: `When you set this scheme in motion, ${effectText}` } : null;
}
const defCache = new Map();
export function readScheme(name, text) {
  const key = `${name}|${text}`; if (defCache.has(key)) return defCache.get(key);
  const triggers = []; const unread = [];
  const lines = text.replace(/\s*\([^)]*\)/g, '').split('\n').map((s) => s.trim()).filter(Boolean);
  for (const raw of lines) {
    const L = raw.replace(new RegExp(esc(name), 'g'), 'this scheme').replace(/\.$/, '') + '.';
    const m = L.match(/^when you set this scheme in motion, (.+)$/i);
    if (m) { const t = inMotion(m[1], name); if (t) triggers.push(t); else unread.push(raw); continue; }
    const d = emblemDef(cap(L), name); if (d) triggers.push(...d.triggers); else unread.push(raw);
  }
  const base = makeDef({ name, oracle_text: '', type_line: 'Scheme', mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], legalities: {} }, { noOverride: true });
  const r = { def: { ...base, name, oracle: text, triggers }, unread };
  defCache.set(key, r); return r;
}
export const schemeRead = (s) => readScheme(s.name, s.text);

// ---------- the game hooks ----------
// As each turn begins: the first time, the scheme deck is shuffled (once for the whole game, rule 904.4).
export function archenemyTurnStart(g) {
  const pl = archenemyOf(g); if (!pl || g.archenemy) return;
  g.archenemy = { p: pl.index, deck: shuffle(SCHEMES.map((s) => s.id), g.rng), cur: null, seen: [] };
  g.log(`Archenemy: ${pl.name} is the archenemy, with ${SCHEMES.length} schemes in the scheme deck.`, 'big');
}

// Right after the archenemy's precombat main phase begins (904.9): the top scheme turns face up and is set in motion. That doesn't use the
// stack; its "When you set this scheme in motion" abilities trigger. A scheme that isn't ongoing goes to the bottom of the deck (904.10).
export async function setSchemeInMotion(g, pl) {
  const ae = g.archenemy; if (!ae?.deck.length || pl.lost || g.players[ae.p] !== pl) return false;
  const id = ae.deck.pop(); ae.deck.unshift(id); ae.cur = id; ae.seen.push(id);
  const s = schemeById(id);
  g.log(`${pl.name} sets a scheme in motion: ${s.name}${s.name.endsWith('!') ? '' : '!'}`, 'big');
  await g.io.fx?.('scheme', { kind: 'reveal', id });
  await g.fireTriggers('setInMotion', { player: pl });
  return true;
}

// The face-up scheme's abilities, as a stand-in card controlled by the archenemy (the emblem trigger list asks for it).
const standIns = new WeakMap(); // game -> Map, so a stand-in never points at another game's player
export function schemeCards(g) {
  const s = currentScheme(g); const ae = g.archenemy; if (!s) return [];
  const ctl = g.players[ae.p]; if (!ctl || ctl.lost) return [];
  const { def } = schemeRead(s); if (!def.triggers.length) return [];
  let m = standIns.get(g); if (!m) standIns.set(g, (m = new Map()));
  let c = m.get(s.id);
  if (!c || c.def !== def || c.controller !== ctl) { c = { id: `scheme-${s.id}`, def, owner: ctl, controller: ctl, zone: 'emblem', flags: {}, counters: {}, temp: [], ts: 0, isScheme: true }; m.set(s.id, c); }
  return [c];
}

// The AI's {X} for a scheme's "you may pay {X}" (My Genius Knows No Bounds): the mana it won't need for its best spell this turn, and at least 1.
export function aiSchemeX(g, pl, mx) {
  const keep = Math.max(0, ...pl.hand.filter((c) => !c.def.isLand && (c.def.cmc || 0) <= mx).map((c) => c.def.cmc || 0));
  return Math.max(1, mx - keep);
}
