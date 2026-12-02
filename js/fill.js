// "Fill the rest" (v1.62): top a half-built deck up to 100 with cards that fit its commander.
// Pure planning, no network: app.js fetches EDHREC's average deck and top cards plus each card's type line,
// then planFill() decides what to add. Kept separate so tests/fill.mjs can check it.
//
// How it chooses:
//  1. Lands: aim for the average deck's land count (clamped 30–42; 37 if unknown), counting lands already in the deck.
//  2. Spells: the average deck's non-land cards you don't have, most played first; then EDHREC's other top cards.
//     If there still aren't enough spells, the gap becomes extra lands so the deck is always playable.
//  3. Lands to add: non-basic lands from the average deck (then top cards) in the average deck's basic/non-basic
//     ratio, then basics split like the average deck's basics (or evenly across the commander's colours; Wastes if colourless).

export const BASICS = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
const front = (t) => String(t || '').split(' // ')[0];
// "Birds of Paradise // Birds of Paradise" (a reversible Secret Lair printing) is just "Birds of Paradise".
export const cleanName = (n) => { const p = String(n || '').split(' // '); return p.length === 2 && p[0] === p[1] ? p[0] : String(n || ''); };
// One key per card whatever the spelling: front face, no case, accents or punctuation.
export const nameKey = (n) => front(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Cards a deck may run more than one of (their text says so); their entries are merged, never trimmed.
const ANY_NUMBER = /^(relentless rats|rat colony|persistent petitioners|shadowborn apostle|dragon's approach|slime against humanity|hare apparent|templar knight|tempest hawk|cid, timeless artificer|seven dwarves|nazg[uû]l)$/i;
const BASIC_NAMES = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes', 'snowcoveredplains', 'snowcoveredisland', 'snowcoveredswamp', 'snowcoveredmountain', 'snowcoveredforest', 'snowcoveredwastes']);

// Repair a deck's card list (v1.63): "X // X" names become "X", and entries that are the same card under two
// spellings are merged. A non-basic card that ended up in two entries this way (added by hand and again by
// Fill the rest before v1.63) keeps one copy. Returns how many extra copies were removed.
export function mergeNameVariants(deck) {
  let removed = 0;
  const cmd = new Set((deck.commanders || []).map((c) => nameKey(c.name)));
  for (const c of deck.commanders || []) c.name = cleanName(c.name);
  const byKey = new Map(); const out = [];
  for (const c of deck.cards || []) {
    const name = cleanName(c.name); const k = nameKey(name);
    if (cmd.has(k)) { removed += c.qty || 1; continue; } // the commander can't also be in the 99
    const prev = byKey.get(k);
    if (!prev) { const e = { ...c, name }; byKey.set(k, e); out.push(e); continue; }
    if (BASIC_NAMES.has(k) || ANY_NUMBER.test(name)) prev.qty += c.qty || 1;
    else removed += c.qty || 1;
    // Keep the better spelling: no "X // X", and proper capitals ("Command Tower", not "Command tower").
    const caps = (x) => (x.match(/[A-Z]/g) || []).length;
    if ((prev.name.includes(' // ') && !name.includes(' // ')) || caps(name) > caps(prev.name)) prev.name = name;
  }
  deck.cards = out;
  return removed;
}
export const isLand = (type) => /\bLand\b/.test(front(type));
export const isBasic = (type) => /\bBasic\b/.test(front(type)) && isLand(type);

// have: Map(name → qty) of what's in the deck (commanders included); need: cards to add;
// avg: [{ name, qty }] EDHREC average deck (commander excluded); top: [{ name, inclusion }] EDHREC top cards;
// typeOf: (name) → type line or undefined; ci: colour identity letters like 'RG' ('' = colourless).
export function planFill({ have, need, avg = [], top = [], typeOf, ci = '' }) {
  const out = { spells: [], lands: [], basics: {}, total: 0 };
  if (need <= 0) return out;
  const rank = new Map(top.map((t, i) => [t.name, t.inclusion ?? (top.length - i)]));
  const byRank = (a, b) => (rank.get(b) ?? -1) - (rank.get(a) ?? -1);
  const haveKeys = new Set([...have.keys()].map(nameKey));
  const owned = (n) => haveKeys.has(nameKey(n));
  const uniq = (list) => { const seen = new Set(); return list.filter((n) => { const k = nameKey(n); if (seen.has(k)) return false; seen.add(k); return true; }); };
  const known = (n) => typeOf(n) !== undefined;

  // Land target from the average deck.
  const avgCount = avg.reduce((s, c) => s + (c.qty || 1), 0);
  const avgLandQty = avg.filter((c) => isLand(typeOf(c.name))).reduce((s, c) => s + (c.qty || 1), 0);
  const avgBasics = avg.filter((c) => isBasic(typeOf(c.name)));
  const avgBasicQty = avgBasics.reduce((s, c) => s + (c.qty || 1), 0);
  const L = avgCount >= 90 && avgLandQty ? Math.max(30, Math.min(42, avgLandQty)) : 37;
  let curLands = 0; for (const [n, q] of have) if (isLand(typeOf(n))) curLands += q;
  let landNeed = Math.max(0, Math.min(need, L - curLands));
  const spellSlots = need - landNeed;

  // Spells: average deck first (a coherent list), then EDHREC's other popular cards.
  const avgNames = new Set(avg.map((c) => nameKey(c.name)));
  const spellPool = [
    ...avg.filter((c) => known(c.name) && !isLand(typeOf(c.name)) && !owned(c.name)).map((c) => c.name).sort(byRank),
    ...top.map((t) => t.name).filter((n) => !avgNames.has(nameKey(n)) && known(n) && !isLand(typeOf(n)) && !owned(n)),
  ];
  out.spells = uniq(spellPool).map(cleanName).slice(0, spellSlots);
  landNeed += spellSlots - out.spells.length; // not enough spells: more lands keeps it playable

  // Non-basic lands, in the average deck's proportion.
  const nonbasicShare = avgLandQty ? (avgLandQty - avgBasicQty) / avgLandQty : 0.35;
  const nbWanted = Math.round(landNeed * nonbasicShare);
  const landPool = [
    ...avg.filter((c) => isLand(typeOf(c.name)) && !isBasic(typeOf(c.name)) && !owned(c.name)).map((c) => c.name).sort(byRank),
    ...top.map((t) => t.name).filter((n) => !avgNames.has(nameKey(n)) && known(n) && isLand(typeOf(n)) && !isBasic(typeOf(n)) && !owned(n)),
  ];
  out.lands = uniq(landPool).map(cleanName).slice(0, nbWanted);

  // Basics for the rest.
  let nBasic = landNeed - out.lands.length;
  if (nBasic > 0) {
    const letters = String(ci || '').toUpperCase().split('').filter((k) => BASICS[k]);
    let weights = avgBasics.filter((c) => letters.length ? Object.entries(BASICS).some(([k, v]) => v === c.name && letters.includes(k)) : c.name === 'Wastes')
      .map((c) => [c.name, c.qty || 1]);
    if (!weights.length) weights = letters.length ? letters.map((k) => [BASICS[k], 1]) : [['Wastes', 1]];
    const sum = weights.reduce((s, [, w]) => s + w, 0);
    const shares = weights.map(([n, w]) => { const x = (nBasic * w) / sum; return { n, k: Math.floor(x), r: x - Math.floor(x) }; });
    let left = nBasic - shares.reduce((s, x) => s + x.k, 0);
    for (const x of [...shares].sort((a, b) => b.r - a.r)) { if (left <= 0) break; x.k++; left--; }
    for (const x of shares) if (x.k) out.basics[x.n] = x.k;
  }
  out.total = out.spells.length + out.lands.length + Object.values(out.basics).reduce((s, k) => s + k, 0);
  return out;
}
