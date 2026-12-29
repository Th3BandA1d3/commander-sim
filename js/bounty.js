// Bounty mode (Outlaws of Thunder Junction Commander mini-game), switched on per game with settings.bounties.
// The whole state lives in game.bounty (plain JSON, saved with the game):
//   pile: Bounty ids still face down (the end of the array is the top), cur: the Bounty on offer (or null),
//   level: its reward level 1-4, out: claimed Bounties set aside, caught: every capture { id, p, round, level },
//   started: true once the starting player's third turn began, claimedTurn: the turn a reward was last claimed,
//   snap: what the "as the turn began" Bounties need, taken as each turn begins.
// The engine calls bountyTurnStart() as each turn begins and bountyEndStep() at the beginning of each end step.
import { BOUNTIES, BOUNTY_REWARDS, bountyById } from './data/bounties.js';
import { shuffle } from './util.js';

export const bountyOn = (g) => !!g.settings?.bounties;
export const currentBounty = (g) => (g.bounty?.cur ? bountyById(g.bounty.cur) : null);

const CARD_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'instant', 'kindred', 'tribal', 'land', 'planeswalker', 'sorcery'];
const isInstantOrSorcery = (types) => (types || []).some((t) => t === 'instant' || t === 'sorcery');

function setup(g) {
  return { pile: shuffle(BOUNTIES.map((b) => b.id), g.rng), cur: null, level: 0, out: [], caught: [], started: false, claimedTurn: null, snap: null };
}

// The nearest player still in the game, going left (the next player in turn order) or right (the one before).
function nearest(g, pl, step, alive) {
  const n = g.players.length;
  for (let k = 1; k < n; k++) { const i = (((pl.index + step * k) % n) + n) % n; if (alive.includes(i)) return i; }
  return null;
}
const mostOf = (g, alive, val) => { const best = Math.max(...alive.map((i) => val(g.players[i]))); return alive.filter((i) => val(g.players[i]) === best); };

// As each turn begins.
export async function bountyTurnStart(g, pl) {
  if (!bountyOn(g)) return;
  const b = (g.bounty ||= setup(g));
  if (!b.started) {
    const first = g.players[g.stats?.firstPlayer ?? 0];
    const third = pl === first ? pl.turnsTaken >= 3 : !!first?.lost && g.turn >= 2 * g.players.length + 1; // the starting player left early: start on the turn theirs would have been
    if (!third) return;
    b.started = true;
  }
  if (b.cur) { // it went unclaimed last turn
    if (b.level < 4) { b.level++; g.log(`The Bounty on ${bountyById(b.cur).name} goes up to level ${b.level}.`); }
  } else {
    if (!b.pile.length) { b.pile = shuffle(b.out.splice(0), g.rng); g.log('Jailbreak! Every Bounty is back in the pile.', 'big'); g.io.fx?.('bounty', { kind: 'jailbreak' }); }
    if (b.pile.length) { b.cur = b.pile.pop(); b.level = 1; g.log(`WANTED: ${bountyById(b.cur).name}. ${bountyById(b.cur).short}.`, 'big'); g.io.fx?.('bounty', { kind: 'reveal', id: b.cur }); }
  }
  const alive = g.players.filter((q) => !q.lost).map((q) => q.index);
  b.snap = { turn: g.turn, p: pl.index, alive, left: nearest(g, pl, 1, alive), mostCards: mostOf(g, alive, (q) => q.hand.length), mostLife: mostOf(g, alive, (q) => q.life) };
}

// Each check answers one question about the turn so far, from the turn record (g.th) and the turn-start notes (b.snap).
const hitThisTurn = (g, i) => i != null && g.th.damage.some((d) => d.combat && d.toP === i);
const snapOk = (g, pl, b) => b.snap?.turn === g.turn && b.snap.p === pl.index;
export const CHECKS = {
  castNotHand: (g, pl) => g.th.casts.some((r) => r.p === pl.index && r.from !== 'hand'),
  noSpells: (g, pl) => !g.th.casts.some((r) => r.p === pl.index),
  spellWithGy: (g, pl) => g.th.casts.some((r) => r.p === pl.index && isInstantOrSorcery(r.c?.types) && (r.gyIS || 0) >= 2),
  gyFourTypes: (g, pl) => new Set(pl.graveyard.flatMap((c) => (c.def?.types || []).filter((t) => CARD_TYPES.includes(t)))).size >= 4,
  landToGy: (g, pl) => g.th.toGy.some((r) => r.owner === pl.index && r.c?.isLand),
  crime: (g, pl) => (g.th.crimes || []).includes(pl.index),
  legendAlone: (g, pl) => g.th.attacks.some((a) => a.p === pl.index && a.ids.length === 1 && a.cs?.[0]?.isLegendary && a.cs[0].isCreature),
  hitAll: (g, pl) => { const os = g.opponents(pl).filter((o) => !o.lost); return os.length > 0 && os.every((o) => hitThisTurn(g, o.index)); },
  hitLeft: (g, pl, b) => snapOk(g, pl, b) && hitThisTurn(g, b.snap.left),
  hitRight: (g, pl, b) => snapOk(g, pl, b) && hitThisTurn(g, nearest(g, pl, -1, b.snap.alive)),
  hitMostCards: (g, pl, b) => snapOk(g, pl, b) && b.snap.mostCards.some((i) => i !== pl.index && hitThisTurn(g, i)),
  hitMostLife: (g, pl, b) => snapOk(g, pl, b) && b.snap.mostLife.some((i) => i !== pl.index && hitThisTurn(g, i)),
};

// Would the active player capture the current Bounty if their end step began now? (The AI and the poster use this.)
export function bountyMet(g, pl) {
  const b = g.bounty; const def = currentBounty(g);
  return !!(def && b.started && b.claimedTurn !== g.turn && CHECKS[def.check]?.(g, pl, b));
}

// At the beginning of the active player's end step.
export async function bountyEndStep(g, pl) {
  if (!bountyOn(g) || pl.lost || !bountyMet(g, pl)) return;
  const b = g.bounty; const def = currentBounty(g); const level = b.level;
  b.claimedTurn = g.turn; b.out.push(b.cur); b.cur = null; b.level = 0;
  b.caught.push({ id: def.id, p: pl.index, round: pl.turnsTaken || 0, level });
  g.log(`${pl.name} captures ${def.name}! (level ${level} reward)`, 'big');
  g.io.fx?.('bounty', { kind: 'caught', id: def.id, p: pl.index, level });
  const r = BOUNTY_REWARDS[level];
  let treasures = r.treasures; let draw = r.draw || 0;
  if (r.choose) {
    const wantDraw = pl.isAI ? pl.hand.length <= 2 : (await pl.ctrl.chooseModes(g, pl, [{ text: `Bounty reward: create two Treasure tokens`, effects: [], z: 'treasure' }, { text: 'Bounty reward: draw a card', effects: [], z: 'draw' }], 1, null))?.[0]?.z === 'draw';
    if (wantDraw) treasures = 0; else draw = 0;
  }
  if (treasures) await g.runEffect({ type: 'token', n: treasures, kind: 'treasure', name: 'Treasure' }, { source: null, controller: pl, targets: [], t: [], memo: {} });
  if (draw) await g.draw(pl, draw);
}

// The AI's small nudge: which opponents a combat hit would help capture the current Bounty from (empty when no such Bounty).
export function bountyTargets(g, pl) {
  const b = g.bounty; const def = currentBounty(g);
  if (!bountyOn(g) || !def || !b.started || b.claimedTurn === g.turn || !snapOk(g, pl, b) || bountyMet(g, pl)) return [];
  const s = b.snap;
  switch (def.check) {
    case 'hitLeft': return s.left != null ? [s.left] : [];
    case 'hitRight': { const r = nearest(g, pl, -1, s.alive); return r != null ? [r] : []; }
    case 'hitMostCards': return s.mostCards.filter((i) => i !== pl.index);
    case 'hitMostLife': return s.mostLife.filter((i) => i !== pl.index);
    case 'hitAll': return g.opponents(pl).filter((o) => !o.lost && !hitThisTurn(g, o.index)).map((o) => o.index);
    default: return [];
  }
}

// How many Bounties each player captured (the recap and the poster sheet use it).
export function bountyTally(g) {
  const t = {}; for (const c of g.bounty?.caught || []) t[c.p] = (t[c.p] || 0) + 1; return t;
}
