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
  const owned = (n) => have.has(n);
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
  const avgNames = new Set(avg.map((c) => c.name));
  const spellPool = [
    ...avg.filter((c) => known(c.name) && !isLand(typeOf(c.name)) && !owned(c.name)).map((c) => c.name).sort(byRank),
    ...top.map((t) => t.name).filter((n) => !avgNames.has(n) && known(n) && !isLand(typeOf(n)) && !owned(n)),
  ];
  out.spells = [...new Set(spellPool)].slice(0, spellSlots);
  landNeed += spellSlots - out.spells.length; // not enough spells: more lands keeps it playable

  // Non-basic lands, in the average deck's proportion.
  const nonbasicShare = avgLandQty ? (avgLandQty - avgBasicQty) / avgLandQty : 0.35;
  const nbWanted = Math.round(landNeed * nonbasicShare);
  const landPool = [
    ...avg.filter((c) => isLand(typeOf(c.name)) && !isBasic(typeOf(c.name)) && !owned(c.name)).map((c) => c.name).sort(byRank),
    ...top.map((t) => t.name).filter((n) => !avgNames.has(n) && known(n) && isLand(typeOf(n)) && !isBasic(typeOf(n)) && !owned(n)),
  ];
  out.lands = [...new Set(landPool)].slice(0, nbWanted);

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
