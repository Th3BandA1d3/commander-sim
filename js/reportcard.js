// Deck Report Card (v1.134): grades a deck from a batch of AI games (js/sim.js runBatch with rotatePersonality).
// Pure module: no DOM, no storage. Used by the Deck Lab (js/ui/lab.js), tools/reportcard.mjs and tests/run.mjs.
//
// Input: the per-game results from runBatch (summary.results), each with
//   { error, won, persona, cmdrRound, cast: [names], seen: [names drawn or in the kept hand],
//     lands: [lands on the battlefield at the end of turn k], handSpells: [non-land cards in hand at the end of turn k] }
// and the deck: { cards: [{ name, land }], commanders: [{ name, cmc }] }.
import { PERSONALITIES, PERSONALITY_KEYS } from './ai.js';

export const GRADES = ['F', 'D', 'C', 'B', 'A'];
const POINTS = { A: 4, B: 3, C: 2, D: 1, F: 0 };

// grade(value, cuts, lowerIsBetter): cuts are the A/B/C/D limits, best first.
// Lower is better: value <= cuts[0] → A, <= cuts[1] → B … else F. Higher is better: value >= cuts[0] → A, …
export function grade(value, cuts, lowerIsBetter = false) {
  if (value == null || Number.isNaN(value)) return null;
  for (let i = 0; i < 4; i++) if (lowerIsBetter ? value <= cuts[i] : value >= cuts[i]) return 'ABCD'[i];
  return 'F';
}
const lower = (g, steps = 1) => (g ? GRADES[Math.max(0, GRADES.indexOf(g) - steps)] : g);

// Mana problems in one game (from the deck's own turns).
// Screw: 2 or fewer lands at the start of its 4th turn (= end of turn 3), or 2+ missed land drops in turns 1–5.
// Flood: 7+ lands and 2 or fewer spells left in hand at the end of turn 6.
export function manaFacts(r) {
  const L = r.lands || [];
  const at = (k) => (k === 0 ? 0 : L[k]);
  let missed = 0; let turns = 0;
  for (let k = 1; k <= 5; k++) {
    if (at(k) == null) break;
    turns++;
    if (at(k) <= (at(k - 1) ?? 0)) missed++;
  }
  const screw = (L[3] != null && L[3] <= 2) || missed >= 2;
  const flood = L[6] != null && L[6] >= 7 && (r.handSpells?.[6] ?? 99) <= 2;
  return { screw, flood, missed, turns };
}

const PERSONA_TIPS = {
  aggro: 'Add cheap blockers, early removal or lifegain to survive fast starts.',
  control: 'Add card draw and threats that are hard to answer (hexproof, recursion, protection).',
  politician: 'The table gangs up on the leader: add protection and a way to finish the game in one big turn.',
  balanced: 'Tighten your mana curve and add a little more interaction.',
};

export function reportCard(results, deck = {}) {
  const games = (results || []).filter((r) => r && !r.error);
  const n = games.length;
  const pct = (k) => (n ? (100 * k) / n : null);
  const rows = [];

  // 1. Mana
  const facts = games.map(manaFacts);
  const screwRate = pct(facts.filter((f) => f.screw).length);
  const floodRate = pct(facts.filter((f) => f.flood).length);
  let manaG = grade(screwRate, [10, 18, 26, 35], true);
  if (manaG && floodRate >= 25) manaG = lower(manaG);
  rows.push({
    key: 'mana', label: 'Mana', grade: manaG,
    value: n ? `Short on lands in ${Math.round(screwRate)}% of games · flooded in ${Math.round(floodRate)}%` : '—',
    tip: screwRate > 18 ? 'Add 2–3 lands or cheap ramp (2-mana rocks, land search).'
      : floodRate >= 25 ? 'Too many lands late: cut a land or add card draw and mana sinks.'
        : 'Your mana is steady. Keep the land count where it is.',
    screwRate, floodRate,
  });

  // 2. Commander
  const cast = games.map((r) => r.cmdrRound).filter((x) => x != null);
  const avgTurn = cast.length ? cast.reduce((a, b) => a + b, 0) / cast.length : null;
  const neverRate = pct(n - cast.length);
  const cmc = Math.max(0, ...(deck.commanders || []).map((c) => c.cmc || 0));
  let cmdG = avgTurn == null ? (n ? 'F' : null) : grade(avgTurn - Math.max(cmc, 1), [0.5, 1.5, 2.5, 4], true);
  if (cmdG && neverRate > 60) cmdG = 'F'; else if (cmdG && neverRate > 25) cmdG = lower(cmdG);
  rows.push({
    key: 'commander', label: 'Commander', grade: cmdG,
    value: n ? (avgTurn == null ? 'Never cast' : `Cast on turn ${avgTurn.toFixed(1)} on average · never cast in ${Math.round(neverRate)}% of games`) : '—',
    tip: cmdG === 'A' || cmdG === 'B' ? 'Your commander comes down on time.'
      : 'Add ramp (mana rocks, land search, mana creatures) so your commander comes down sooner.',
    avgTurn, neverRate,
  });

  // 3. Dead cards: drawn in several games but never cast. Lands are played, not cast, so they're left out.
  const landNames = new Set((deck.cards || []).filter((c) => c.land).map((c) => c.name));
  const drawn = new Map(); const castIn = new Map();
  for (const r of games) {
    for (const nm of new Set(r.seen || [])) drawn.set(nm, (drawn.get(nm) || 0) + 1);
    for (const nm of new Set(r.cast || [])) castIn.set(nm, (castIn.get(nm) || 0) + 1);
  }
  const cmdNames = new Set((deck.commanders || []).map((c) => c.name));
  const minDrawn = Math.max(2, Math.round(n * 0.08));
  const dead = [...drawn].filter(([nm, k]) => k >= minDrawn && !castIn.get(nm) && !landNames.has(nm) && !cmdNames.has(nm))
    .sort((a, b) => b[1] - a[1]).map(([name, k]) => ({ name, drawn: k }));
  const deckSpells = [...new Set((deck.cards || []).filter((c) => !c.land).map((c) => c.name))];
  const neverDrawn = n >= 20 ? deckSpells.filter((nm) => !drawn.has(nm)) : [];
  const deadG = n ? grade(dead.length, [0, 2, 4, 7], true) : null;
  rows.push({
    key: 'dead', label: 'Dead cards', grade: deadG,
    value: n ? `${dead.length} card${dead.length === 1 ? '' : 's'} drawn but never cast` : '—',
    tip: dead.length ? `Swap ${dead.slice(0, 2).map((d) => d.name).join(' and ')} for cheaper or more useful cards.` : 'Every card you drew got cast at some point.',
    dead, neverDrawn,
  });

  // 4. Win rate, overall and per AI personality (4-player games: 25% is an even share).
  const winRate = pct(games.filter((r) => r.won).length);
  const per = PERSONALITY_KEYS.map((k) => {
    const gs = games.filter((r) => r.persona === k);
    const w = gs.filter((r) => r.won).length;
    const rate = gs.length ? (100 * w) / gs.length : null;
    return { key: k, label: PERSONALITIES[k].label, games: gs.length, wins: w, rate, grade: gs.length >= 3 ? grade(rate, [40, 30, 20, 12]) : null };
  }).filter((p) => p.games);
  const worst = per.filter((p) => p.grade).sort((a, b) => a.rate - b.rate)[0];
  const winG = grade(winRate, [40, 30, 20, 12]);
  rows.push({
    key: 'wins', label: 'Win rate', grade: winG,
    value: n ? `Won ${Math.round(winRate)}% of 4-player games (an even share is 25%)` : '—',
    tip: worst && worst.grade !== 'A' && worst.grade !== 'B' ? `Weakest against ${worst.label} AI. ${PERSONA_TIPS[worst.key]}`
      : winG === 'A' || winG === 'B' ? 'Strong results. Try the hard AI or stronger opponents next.' : PERSONA_TIPS.balanced,
    winRate, perPersonality: per,
  });

  // Overall: win rate counts double.
  const graded = rows.filter((r) => r.grade);
  const wsum = graded.reduce((s, r) => s + (r.key === 'wins' ? 2 : 1), 0);
  const gpa = wsum ? graded.reduce((s, r) => s + POINTS[r.grade] * (r.key === 'wins' ? 2 : 1), 0) / wsum : null;
  const overall = gpa == null ? null : grade(gpa, [3.5, 2.5, 1.5, 0.75]);
  const weakest = [...graded].sort((a, b) => POINTS[a.grade] - POINTS[b.grade])[0];
  return {
    games: n, skipped: (results || []).length - n, gpa, overall,
    tip: !weakest ? 'Play some games first.' : POINTS[weakest.grade] >= 3 ? 'A solid deck. Fine-tune with the tips below.' : `Start with ${weakest.label.toLowerCase()}: ${weakest.tip}`,
    rows,
  };
}
