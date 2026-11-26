// Deck analysis: roles, curve, colour sources, bracket estimate and opening-hand statistics.
// Pure functions over card definitions (no DOM), so they run in tests and in the browser.
import { shuffle, makeRng } from './util.js';

const COLORS = ['W', 'U', 'B', 'R', 'G'];

// Guideline ranges for a casual 100-card deck, drawn from common deckbuilding templates
// (about 37 lands with 10 ramp, 10 draw, 10 removal and a few wipes).
export const TEMPLATE = {
  lands: { min: 35, max: 39, label: 'Lands' },
  ramp: { min: 10, max: 14, label: 'Ramp' },
  draw: { min: 10, max: 14, label: 'Card draw' },
  removal: { min: 8, max: 12, label: 'Targeted removal' },
  wipes: { min: 2, max: 4, label: 'Board wipes' },
  counters: { min: 0, max: 99, label: 'Counterspells' },
  tutors: { min: 0, max: 99, label: 'Tutors' },
};

function allEffects(def) {
  const out = [];
  const add = (list) => { for (const e of list || []) { if (e.type === 'modal') e.modes.forEach((m) => add(m.effects)); else out.push(e); } };
  add(def.spell?.effects);
  for (const t of def.triggers || []) add(t.effects);
  for (const a of def.activated || []) add(a.effects);
  for (const a of def.loyaltyAbilities || []) add(a.effects);
  return out;
}

export function roles(def) {
  const r = new Set();
  if (def.isLand) { r.add('lands'); return r; }
  const fx = allEffects(def);
  const text = (def.oracle || '').toLowerCase();
  if ((def.mana?.length && !def.isLand) || fx.some((e) => ['ramp', 'putLand', 'extraLand'].includes(e.type) || (e.type === 'token' && e.kind === 'treasure'))) r.add('ramp');
  if (fx.some((e) => (e.type === 'draw' && e.who !== 'target' && e.who !== 'prev') || e.type === 'dig' || e.type === 'impulse' || (e.type === 'loot' && +e.draw > 0)) || /\bdraw (a|two|three|\d+) cards?\b/.test(text)) r.add('draw');
  if (fx.some((e) => ['destroy', 'exile', 'bounce', 'fight', 'bite', 'chaosWarp', 'edict'].includes(e.type) || (e.type === 'damage' && e.target && !e.target.playersOnly)) && !fx.some((e) => ['destroyAll', 'exileAll', 'bounceAll'].includes(e.type))) r.add('removal');
  if (fx.some((e) => ['destroyAll', 'exileAll', 'bounceAll'].includes(e.type) || (e.type === 'damage' && e.who === 'all')) || /destroy all|exile all|deals \d+ damage to each creature/.test(text)) r.add('wipes');
  if (fx.some((e) => e.type === 'counter')) r.add('counters');
  if (fx.some((e) => e.type === 'tutor')) r.add('tutors');
  return r;
}

export function producedColors(def) {
  const s = new Set();
  for (const m of def.mana || []) for (const u of m.produce) for (const c of u) s.add(c === 'CI' ? '*' : c);
  if (/search your library for (a|up to \w+) basic land/i.test(def.oracle || '') && def.isLand) s.add('*');
  return s;
}

export function analyzeDeck(commanders, cards) {
  const all = [...commanders, ...cards];
  const ci = [...new Set(commanders.flatMap((c) => c.ci))];
  const nonland = cards.filter((d) => !d.isLand);
  const curve = Array(8).fill(0);
  for (const d of nonland) curve[Math.min(7, Math.floor(d.cmc))]++;
  const avgMV = nonland.length ? nonland.reduce((s, d) => s + d.cmc, 0) / nonland.length : 0;
  const byRole = {}; for (const k of Object.keys(TEMPLATE)) byRole[k] = [];
  for (const d of cards) for (const r of roles(d)) byRole[r]?.push(d.name);
  // Colour requirements vs sources.
  const pips = {}; const heavy = {}; const sources = {};
  for (const c of COLORS) { pips[c] = 0; heavy[c] = 0; sources[c] = 0; }
  for (const d of all) {
    if (d.isLand) continue;
    for (const c of COLORS) {
      const n = (d.cost?.[c] || 0) + (d.cost?.hybrid || []).filter((h) => h.includes(c)).length;
      pips[c] += n; if (n >= 2) heavy[c]++;
    }
  }
  for (const d of cards) {
    if (!d.isLand && !(d.mana?.length && d.cmc <= 3)) continue;
    const pc = producedColors(d);
    for (const c of COLORS) if (pc.has(c) || (pc.has('*') && ci.includes(c))) sources[c]++;
  }
  const colorRows = ci.filter((c) => COLORS.includes(c)).map((c) => {
    // Rule of thumb for 99 cards: a colour with double pips wants ~20 sources, a main colour ~16, a light splash ~10.
    const want = heavy[c] >= 3 ? 20 : pips[c] >= 10 ? 16 : 10;
    return { color: c, pips: pips[c], heavy: heavy[c], sources: sources[c], want };
  });
  const gameChangers = all.filter((d) => d.sf?.game_changer).map((d) => d.name);
  const text = (d) => (d.oracle || '').toLowerCase();
  const extraTurns = all.filter((d) => /take an extra turn|takes an extra turn/.test(text(d))).map((d) => d.name);
  const mld = all.filter((d) => /destroy all lands|each player sacrifices (all|\w+) lands|destroy all nonbasic lands|lands don't untap/.test(text(d))).map((d) => d.name);
  let bracket; const why = [];
  if (gameChangers.length >= 4) { bracket = '4'; why.push(`${gameChangers.length} Game Changers (more than 3 means Bracket 4+)`); }
  else if (gameChangers.length) { bracket = '3'; why.push(`${gameChangers.length} Game Changer${gameChangers.length > 1 ? 's' : ''} (Bracket 3 allows up to 3)`); }
  else { bracket = '1–2'; why.push('No Game Changers (Brackets 1–2)'); }
  if (mld.length) { bracket = '4'; why.push(`Mass land denial: ${mld.join(', ')}`); }
  if (extraTurns.length >= 2) why.push(`Extra-turn cards: ${extraTurns.join(', ')} (chaining them is Bracket 4)`);
  const gcKnown = all.some((d) => d.sf && 'game_changer' in d.sf);
  return {
    count: all.length, ci, avgMV, curve, byRole, colorRows, lands: byRole.lands.length,
    bracket: { bracket, why, gameChangers, extraTurns, mld, known: gcKnown },
    types: countTypes(cards),
  };
}

function countTypes(cards) {
  const out = {};
  for (const d of cards) { const t = ['creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'battle', 'land'].find((x) => d.types.includes(x)) || 'other'; out[t] = (out[t] || 0) + 1; }
  return out;
}

// Monte Carlo opening hands: London mulligan with a free first mulligan, then draw a card each turn.
export function handStats(cards, { trials = 10000, commanderCmc = 4, seed = 1 } = {}) {
  const rng = makeRng(seed);
  const deck = cards.map((d) => ({ land: d.isLand, rock: !d.isLand && d.mana?.length > 0 && d.cmc <= 3, cmc: d.cmc, ramp: roles(d).has('ramp') && !d.isLand }));
  let keep7 = 0; let mulls = 0; const landsIn7 = Array(8).fill(0);
  const onCurve = { 2: 0, 3: 0, 4: 0, 5: 0 }; let cmdrOnTime = 0; let screw = 0; let flood = 0;
  for (let t = 0; t < trials; t++) {
    let lib; let hand; let n = 0;
    for (;;) {
      lib = shuffle([...deck], rng); hand = lib.splice(0, 7);
      const l = hand.filter((c) => c.land).length;
      if ((l >= 2 && l <= 5) || n >= 2) break;
      n++;
    }
    if (n === 0) keep7++; mulls += n;
    // Bottom extra cards after the free mulligan (prefer bottoming excess lands or expensive spells).
    for (let b = 0; b < Math.max(0, n - 1); b++) {
      const l = hand.filter((c) => c.land).length;
      const idx = l > 3 ? hand.findIndex((c) => c.land) : hand.reduce((bi, c, i) => (!c.land && c.cmc > (hand[bi]?.cmc ?? -1) ? i : bi), 0);
      lib.push(hand.splice(Math.max(0, idx), 1)[0]);
    }
    landsIn7[Math.min(7, hand.filter((c) => c.land).length)]++;
    // Play it out: one land a turn, cheap mana rocks/ramp add one mana from the next turn.
    let lands = 0; let extra = 0; let gotCmdr = false;
    const inHand = [...hand];
    for (let turn = 1; turn <= 7; turn++) {
      inHand.push(lib.shift());
      const li = inHand.findIndex((c) => c.land);
      if (li >= 0) { inHand.splice(li, 1); lands++; }
      const mana = lands + extra;
      if (onCurve[turn] !== undefined && lands >= turn) onCurve[turn]++;
      if (!gotCmdr && mana >= commanderCmc && turn <= commanderCmc) { gotCmdr = true; cmdrOnTime++; }
      const ri = inHand.findIndex((c) => c.ramp && c.cmc <= mana);
      if (ri >= 0) { inHand.splice(ri, 1); extra++; }
      if (turn === 4 && lands < 3) screw++;
      if (turn === 7 && inHand.filter((c) => c.land).length >= 3 && lands >= 7) flood++;
    }
  }
  const pct = (x) => (100 * x) / trials;
  return {
    trials, keep7: pct(keep7), avgMulligans: mulls / trials,
    landsIn7: landsIn7.map(pct),
    landDrops: Object.fromEntries(Object.entries(onCurve).map(([k, v]) => [k, pct(v)])),
    commanderOnCurve: pct(cmdrOnTime), screw: pct(screw), flood: pct(flood),
  };
}
