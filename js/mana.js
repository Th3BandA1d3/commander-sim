// Mana sources and automatic cost payment.
// Each untapped mana source becomes one or more "units" (one per mana it makes). Colored pips are
// matched to units with a bipartite matching so colour fixing is solved correctly, then generic
// costs are filled from what is left, preferring basic lands and keeping Treasures for last.
import { costTotal } from './cards.js';

const COLORS = ['W', 'U', 'B', 'R', 'G'];

function commanderColors(player) {
  const ci = new Set();
  for (const c of [...player.command, ...player.battlefield, ...player.graveyard, ...player.exile, ...player.hand]) if (c.isCommander) c.def.ci.forEach((x) => ci.add(x));
  return ci.size ? [...ci] : ['C'];
}

// "As much as you like": the payment planner treats an infinite mana loop as this many {C}.
export const INF_MANA = 99;
// A tap-for-{C} ability whose output (with Forsaken Monument-style extras) is more than the generic cost of the
// permanent's own "{N}: Untap ~" ability is an infinite loop.
function isInfiniteEngine(p, best) {
  if (!best?.a.cost.tap || best.a.cost.mana || best.a.cost.sacSelf || best.a.cost.life) return false;
  if (!best.units.length || !best.units.every((u) => u.length === 1 && u[0] === 'C')) return false;
  for (const ab of p.def.activated || []) {
    if (ab.cost?.unhandled || ab.cost?.more || ab.cost?.tap || ab.cost?.sacSelf || ab.cost?.life || ab.cost?.discard || !ab.cost?.mana) continue;
    const m = ab.cost.mana; if (m.X || m.hybrid?.length || m.phyrexian?.length || ['W', 'U', 'B', 'R', 'G'].some((k) => m[k])) continue;
    if (!(ab.effects || []).length || !ab.effects.every((e) => e.type === 'untap' && e.who === 'self')) continue;
    if (best.units.length > (m.generic || 0) + (m.C || 0)) return true;
  }
  return false;
}

export function manaSources(game, player, opts = {}) {
  const out = [];
  const ci = commanderColors(player);
  const landCount = player.battlefield.filter((c) => game.isLand(c)).length;
  const anyColor = player.battlefield.some((c) => c.def.statics.some((s) => s.kind === 'landsAnyColor' && (!s.minLands || landCount >= s.minLands)));
  const times = player.battlefield.flatMap((c) => c.def.statics.filter((s) => s.kind === 'manaTimes')); // v1.178 (fixer B)
  const auras = game.allPerms().filter((a) => a.attachedTo && a.def.statics.some((s) => s.kind === 'attachedMana'));
  const grant = player.battlefield.flatMap((c) => c.def.statics.filter((s) => s.kind === 'grantMana'));
  const monuments0 = player.battlefield.reduce((n, c) => n + c.def.statics.filter((s) => s.kind === 'extraColorless' && !s.land).length, 0);
  const landMonuments = player.battlefield.reduce((n, c) => n + c.def.statics.filter((s) => s.kind === 'extraColorless' && s.land).length, 0); // Ultima (#158)
  // Crypt Ghast / Nirkana Revenant: "Whenever you tap a Swamp for mana, add an additional {B}."
  // Bubbling Muck (v1.71): the same, for every player, until end of turn.
  const extraLand = player.battlefield.flatMap((c) => c.def.statics.filter((s) => s.kind === 'extraLandMana')).concat((player.extraManaEot || []).filter((z) => z.turn === game.turn));
  // Emblems (v1.71): Liliana of the Dark Realms — "Swamps you control have '{T}: Add {B}{B}{B}{B}.'"
  const emblemMana = (player.emblems || []).filter((z) => z.kind === 'landMana');
  // Urborg, Tomb of Yawgmoth: every land is also a Swamp (so it can tap for {B}).
  const allType = game.allPerms().flatMap((c) => c.def.statics.filter((s) => s.kind === 'allLandsType'));
  const allType0 = allType;
  const landAuras = game.allPerms().filter((c) => c.attachedTo && c.def.statics.some((s) => s.kind === 'attached' && s.addSub?.some((z) => /^(?:plains|island|swamp|mountain|forest)$/.test(z)))); // v1.175
  const abo = game.abolisherOver?.(player); // v1.172 (fixer A)
  for (const p of player.battlefield) {
    let allType = p.flags?.flooded && p.counters?.flood > 0 ? [...allType0, { sub: 'island' }] : allType0; // v1.171: Xolatoyac
    if (landAuras.length) for (const au of landAuras) if (au.attachedTo === p) allType = [...allType, ...au.def.statics.flatMap((s) => (s.kind === 'attached' && s.addSub ? s.addSub.filter((z) => /^(?:plains|island|swamp|mountain|forest)$/.test(z)).map((sub) => ({ sub })) : []))]; // v1.175 (fixer A): Nylea's Presence
    if (opts.only && !opts.only.has(p)) continue;
    if (opts.not === p) continue; // v1.179 (fixer B): "{1}{S}, {T}:" — the permanent itself can't make the mana
    if (game.karnLocked?.(player, p)) continue;
    if (abo && game.abolished(p)) continue; // v1.172 (fixer A): Grand Abolisher
    if (game.hasKw?.(p, 'noactivate')) continue; // v1.127: Arrest — no activated abilities, mana abilities included // v1.122: Karn — opponents' artifact mana abilities can't be activated
    let abilities = p.def.mana || [];
    { const gg = game.grantsFor ? game.grantsFor(p) : []; if (gg.length) abilities = abilities.concat(gg.flatMap((x) => x.mana)); }
    // Ramos, Dragon Engine: "Remove five +1/+1 counters from Ramos: Add {W}{W}{U}{U}{B}{B}{R}{R}{G}{G}. Activate only once each turn."
    // A counter-cost mana ability is a mana source like any other, so the planner (and the AI) can pay with it.
    (p.def.activated || []).forEach((ab, idx) => {
      const c = ab.cost || {}; const ef = ab.effects || [];
      if (!c.removeCounter || c.tap || c.mana || c.sacSelf || c.life || c.discard || c.unhandled || c.more) return;
      if (ef.length !== 1 || ef[0].type !== 'addMana' || !ef[0].symbols?.length) return;
      if (ab.oncePerTurn && p.flags?.usedTurn?.[idx] === game.turn) return;
      if ((p.counters?.[c.removeCounter.kind] || 0) < Math.max(1, c.removeCounter.n)) return;
      abilities = [...abilities, { cost: { removeCounter: c.removeCounter }, produce: ef[0].symbols.map((k) => [k]), actIdx: idx, oncePerTurn: ab.oncePerTurn }];
    });
    // ---- v1.178 (fixer A, part 2) ---- Wall of Roots: "Put a -0/-1 counter on ~: Add {G}." (never used up automatically when that would kill it)
    (p.def.activated || []).forEach((ab, idx) => { if (!ab.cost?.selfCtr || ab.effects?.length !== 1 || ab.effects[0].type !== 'addMana' || !ab.effects[0].symbols?.length || (ab.oncePerTurn && p.flags?.usedTurn?.[idx] === game.turn) || game.toughness(p) - (p.damage || 0) <= 1) return; abilities = [...abilities, { cost: { selfCtr: ab.cost.selfCtr }, produce: ab.effects[0].symbols.map((k) => [k]), actIdx: idx, oncePerTurn: ab.oncePerTurn }]; });
    if (p.flags?.ccFrom?.length && game.isLand(p)) abilities = [...abilities, { cost: { tap: true }, produce: [['C'], ['C']] }]; // v1.161: Emrakul, the Exigent Doom
    if (player.rainTurn === game.turn && game.isLand(p)) abilities = [...abilities, { cost: { sacSelf: true }, produce: [['B']] }]; // v1.122: Rain of Filth
    if (emblemMana.length && game.isLand(p)) for (const z of emblemMana) if (z.sub === 'land' || game.hasSubtype(p, z.sub)) abilities = [...abilities, { cost: { tap: true }, produce: z.symbols.map((k) => [k]) }];
    if (grant.length && game.isCreature(p) && Object.values(p.counters).some((v) => v > 0)) abilities = [...abilities, ...grant.map((g) => ({ cost: { tap: true }, produce: [g.color ? [g.color] : COLORS] }))];
    if (!abilities.length && allType.length && game.isLand(p)) abilities = [{ cost: { tap: true }, produce: [[]] }];
    if (!abilities.length) continue;
    // Choose the best usable ability (most units, then most colours).
    let best = null;
    for (const a of abilities) {
      if (a.restrict === 'artifact' && !opts.artifact) continue;
      if (a.restrict === 'fromGy' && !(opts.types && game._ccZone === 'graveyard')) continue; // v1.171: Lord of the Forsaken
      if (a.restrict === 'monoChosen' && !(opts.colors?.length === 1 && opts.colors[0] === p.flags?.chosenColor)) continue; // v1.168: Throne of Eldraine
      if (a.restrictSub && !(opts.subtypes || []).includes(a.restrictSub) && !(a.restrictSub === 'legendary' && (opts.supertypes || []).includes('legendary'))) continue;
      if (a.restrictChosen && (opts.types || a.restrictChosen === 'cast') && !(opts.types && opts.creature && p.flags?.chosenType && ((opts.subtypes || []).includes(p.flags.chosenType) || (opts.subtypes || []).includes('shapeshifter')))) continue; // v1.175: Cavern of Souls, Unclaimed Territory
      if (a.restrictSubs && !a.restrictSubs.some((k) => (opts.subtypes || []).includes(k) || (opts.types || []).includes(k) || (k === '@ninjutsu' && opts.ninjutsu))) continue; // v1.153: either type (Moon Palace, Command Center)
      if (a.cost.tap && (p.tapped || (p.sick && game.isCreature(p) && !game.hasKw(p, 'haste') && !game.abilityHaste?.(p)))) continue;
      if (a.cost.life && player.life <= a.cost.life) continue;
      if (a.cost.tap && a.cost.removeCounter && !a.removeAll && (opts.noCtr || (p.counters?.[a.cost.removeCounter.kind] || 0) < Math.max(1, +a.cost.removeCounter.n || 1))) continue; // v1.179 (fixer B): Vivid Crag, Peat Bog — no counter left, no mana
      // Bloom Tender: one mana of each colour among permanents you control.
      const colOf = (q) => (game.colorsOf ? game.colorsOf(q) : q.def.colors || []);
      const legCols = (cp) => COLORS.filter((k) => player.battlefield.some((q) => q.def.isLegendary && (!cp || game.isCreature(q) || q.def.types.includes('planeswalker')) && colOf(q).includes(k)));
      const impCols = a.dynamic === '@imprintColors' ? [...new Set((game.exiledWith ? game.exiledWith(p) : []).flatMap((c) => c.def.colors || []))] : null; // v1.122: Chrome Mox
      const produce = a.dynamic === '@ownColors' ? (colOf(p).length ? [colOf(p)] : []) /* v1.180: Katilda */ : a.dynamic === '@luck' ? (p.counters?.luck ? [COLORS] : [['C']]) : impCols ? (impCols.length ? [impCols] : []) : a.dynamic === '@basicColors' ? ((bc) => (bc.length ? [bc] : []))(COLORS.filter((k, i) => player.battlefield.some((q) => (q.def.supertypes || []).includes('basic') && game.hasSubtype(q, ['plains', 'island', 'swamp', 'mountain', 'forest'][['W', 'U', 'B', 'R', 'G'].indexOf(k)])))) /* v1.178: Star Compass */ : a.dynamic === '@colorsAmong' ? COLORS.filter((k) => player.battlefield.some((q) => colOf(q).includes(k))).map((k) => [k])
        : a.dynamic === '@amongLegendaryCP' || a.dynamic === '@amongLegendary' ? (legCols(a.dynamic === '@amongLegendaryCP').length ? [legCols(a.dynamic === '@amongLegendaryCP')] : [])
        : a.dynamic === '@greatestPower' ? Array.from({ length: Math.max(0, ...player.battlefield.filter((q) => game.isCreature(q)).map((q) => game.power(q))) }, () => COLORS)
        : String(a.dynamic || '').startsWith('count:') ? Array.from({ length: Math.max(0, game.countFor ? game.countFor(player, a.dynamic.slice(6), p) : 0) }, () => a.produce[0]) // v1.113
        
        : /^\{t\}: add \{c\}\. if a card is exiled with ~, add \{c\}\{c\} instead/i.test(a.text || '') && game.exiledWith?.(p).length ? [['C'], ['C']] // v1.154: Ugin's Labyrinth
        : a.dynamic ? Array.from({ length: (a.dynamic === '@power' ? Math.max(0, game.power(p)) : p.counters[a.dynamic] || 0) + (a.plus || 0) }, () => a.produce[0]) : a.produce;
      const net = produce.length - (a.cost.mana ? costTotal(a.cost.mana) : 0);
      if (net <= 0) continue;
      const units = produce.slice(produce.length - net).map((u) => (u.includes('CI') ? (p.flags?.chosenColor && /of the chosen colou?r/i.test(a.text || '') ? [...new Set([...u.filter((k) => k !== 'CI'), p.flags.chosenColor])] : ci) : u)); // v1.155: the chosen colour
      const score = units.length * 10 + new Set(units.flat()).size;
      // v1.166: "three mana of any one color" — these units must all be the same color (planPayment1 picks which).
      const same = units.length > 1 && /\bany one colou?r\b|choose a colou?r\. add/i.test(a.text || '') ? units.length : 0;
      if (!best || score > best.score) best = { a, units, score, same };
    }
    if (!best) continue;
    if (times.length && best.a.cost.tap && best.units.length) { const f = times.reduce((n, st) => (st.basic && !(game.isLand(p) && p.def.supertypes?.includes('basic')) ? n : n * st.k), 1); if (f > 1) { const add = (best.units.length + (best.a.cost.mana ? costTotal(best.a.cost.mana) : 0)) * (f - 1); const units = [...best.units, ...Array.from({ length: Math.min(add, 400) }, (_, i) => best.units[i % best.units.length])]; best = { ...best, units, same: best.same ? units.length : best.same }; } } // v1.178 (fixer B): Mana Reflection, Nyxbloom Ancient, Virtue of Strength
    const snowN = p.def.supertypes?.includes('snow') ? best.units.length : 0; // v1.179 (fixer B): the first units are made by this permanent itself; what Auras and other cards add below isn't snow mana
    // Forsaken Monument: "Whenever you tap a permanent for {C}, add an additional {C}."
    const monuments = monuments0 + (landMonuments && game.isLand(p) ? landMonuments : 0);
    if (best.a.cost.tap && monuments && best.units.some((u) => u.length === 1 && u[0] === 'C')) best = { ...best, units: [...best.units, ...Array.from({ length: monuments }, () => ['C'])] };
    if (anyColor && game.isLand(p)) best = { ...best, units: best.units.map(() => COLORS) };
    if (allType.length && game.isLand(p) && best.a.cost.tap && best.units.length === 1) { const add = allType.map((t) => ({ swamp: 'B', forest: 'G', island: 'U', mountain: 'R', plains: 'W' })[t.sub]); best = { ...best, units: [[...new Set([...best.units[0], ...add])]] }; }
    if (best.a.cost.tap && game.isLand(p)) for (const q of player.battlefield) if (q.flags?.chosenColor && q.def.statics.some((s) => s.kind === 'cagedSun') && best.units.length && best.units.some((u) => u.length === 1 && u[0] === q.flags.chosenColor)) best = { ...best, units: [...best.units, [q.flags.chosenColor]] }; // v1.171: Caged Sun
    if (extraLand.length && best.a.cost.tap && game.isLand(p)) for (const x of extraLand) if (x.sub === 'land' || game.hasSubtype(p, x.sub)) best = { ...best, units: [...best.units, [x.color]] };
    if (best.a.cost.tap && game.isLand(p)) for (const a of auras) if (a.attachedTo === p) for (const s of a.def.statics) if (s.kind === 'attachedMana') best = { ...best, units: [...best.units, ...Array.from({ length: s.n }, () => (s.color === 'chosen' ? (a.flags?.chosenColor ? [a.flags.chosenColor] : COLORS) : s.color ? [s.color] : COLORS))] };
    // Infinite colorless mana: a permanent that taps for more {C} than it costs to untap itself
    // (Basalt Monolith + Forsaken Monument: tap for 4, untap for 3). Its owner can loop it as often as they like.
    if (isInfiniteEngine(p, best)) {
      out.push({ perm: p, ability: best.a, units: Array.from({ length: INF_MANA }, () => ['C']), pref: 9, flex: 1, infinite: true });
      if (game.infiniteNoted !== `${p.id}:${game.turn}`) { game.infiniteNoted = `${p.id}:${game.turn}`; game.log?.(`${p.def.name} makes more {C} than it costs to untap: ${player.name} has infinite colorless mana.`, 'big'); }
      continue;
    }
    let flex = new Set(best.units.flat()).size;
    let pref = 0;
    if (game.isLand(p)) pref = flex === 1 ? 0 : 1;
    else if (game.isCreature(p)) pref = 3;
    // v1.102: a rock that only makes {C} (Sol Ring, Mind Stone) pays generic costs before your coloured lands,
    // so coloured mana stays open (e.g. {U}{U} for Counterspell). Treasures etc. stay last (sacSelf below).
    else if (!best.a.cost.mana && best.units.every((u) => u.length === 1 && u[0] === 'C')) pref = -0.5;
    else pref = 2;
    if (best.a.cost.sacSelf) pref = 5;
    if (best.a.cost.selfCtr) pref = 5; // v1.178
    if (best.a.cost.removeCounter) pref = 6; // spend Ramos's counters last
    if (best.a.cost.life) pref += 1;
    // Sunglasses of Urza (v1.122): white mana can be spent as though it were red. Mana Flare: one more mana of a type the land made.
    // Gauntlet of Might: a Mountain tapped for mana adds an additional {R}.
    if (player.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'whiteAsRed'))) best = { ...best, units: best.units.map((u) => (u.includes('W') && !u.includes('R') ? [...u, 'R'] : u)) };
    if (best.a.cost.tap && game.isLand(p)) { const all = game.allPerms().flatMap((q) => q.def.statics);
      if (all.some((st) => st.kind === 'manaFlare') && best.units.length) best = { ...best, same: best.same && best.same + all.filter((st) => st.kind === 'manaFlare').length, units: [...best.units, ...all.filter((st) => st.kind === 'manaFlare').map(() => best.units[0])] };
      // v1.154: Mirari's Wake, Zendikar Resurgent — your lands only, one more mana of any type the land made.
      for (const q of player.battlefield) for (const st of q.def.statics) if (st.kind === 'yourManaFlare' && best.units.length) best = { ...best, same: best.same === best.units.length && best.same ? best.same + 1 : best.same, units: [...best.units, [...new Set(best.units.flat())]] };
      if (all.some((st) => st.kind === 'lensFlare') && best.units.length) for (const q of game.allPerms()) if (q.def.statics.some((st) => st.kind === 'lensFlare') && game.exiledWith(q).some((c) => game.sameName(p.def, c.def.name))) best = { ...best, same: best.same === best.units.length && best.same ? best.same + 1 : best.same, units: [...best.units, [...new Set(best.units.flat())]] }; // v1.178 (fixer B): Extraplanar Lens
      for (const st of all) if (st.kind === 'extraLandManaAll' && game.hasSubtype(p, st.sub)) best = { ...best, units: [...best.units, [st.color]] }; }
    if (best.a.cost.tap && best.units.length && !game.isLand(p)) for (const q of player.battlefield) for (const st of q.def.statics) if (st.kind === 'nonlandFlare') best = { ...best, units: [...best.units, [...new Set(best.units.flat())]] }; // v1.174: Kinnan
    if (best.a.cost.tap && best.units.length && player.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'creatureMana')) && game.isCreature(p)) for (const q of player.battlefield) for (const st of q.def.statics) if (st.kind === 'creatureMana') best = { ...best, units: [...best.units, [st.color]] }; // v1.174: Badgermole Cub
    // Conversion / Evil Presence-style (v1.122): "All Mountains are Plains" — those lands tap for the new type's color instead.
    if (best.a.cost.tap && game.isLand(p)) for (const q of game.allPerms()) for (const st of q.def.statics) if (st.kind === 'landBecomes' && game.hasSubtype(p, st.from)) best = { ...best, units: best.units.map(() => [st.color]) };
    // Evil Presence / Phantasmal Terrain (v1.123): the enchanted land taps for its new type's color.
    if (best.a.cost.tap && game.isLand(p)) for (const au of game.allPerms()) if (au.attachedTo === p) for (const st of au.def.statics) if (st.kind === 'attachedLandType') { const sub = st.sub === '@chosen' ? au.flags.chosenType : st.sub; const col = { forest: 'G', swamp: 'B', island: 'U', mountain: 'R', plains: 'W' }[sub]; if (col) best = { ...best, units: best.units.map(() => [col]) }; }
    // v1.129: Jinx / Reef Shaman — until end of turn the land is the chosen basic type and taps for that color.
    if (best.a.cost.tap && game.isLand(p) && p.flags?.landTypeEot?.turn === game.turn) best = { ...best, units: best.units.map(() => [p.flags.landTypeEot.color]) };
    // Regal Behemoth (v1.128): while you're the monarch, a land tapped for mana adds one more mana of any color.
    if (best.a.cost.tap && game.isLand(p) && game.monarch === player) for (const q of player.battlefield) for (const st of q.def.statics) if (st.kind === 'monarchMana') best = { ...best, units: [...best.units, COLORS] };
    // Infernal Darkness (v1.122): "If a land is tapped for mana, it produces {B} instead of any other type."
    if (best.a.cost.tap && game.isLand(p) && game.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'landsMakeB'))) { best.units = best.units.map(() => ['B']); flex = 1; }
    out.push({ perm: p, ability: best.a, units: best.units, pref, flex, ...(snowN ? { snowN } : {}), ...(best.same > 1 ? { same: best.same } : {}) });
  }
  // Channel (v1.122): until end of turn, pay 1 life for {C} any time (kept to 20 and to your life minus 1; used last).
  if (player.channelTurn === game.turn) { const k = Math.min(20, Math.max(0, player.life - 1)); const ch = { def: { name: 'Channel', statics: [], activated: [], types: [] }, counters: {}, flags: {}, zone: 'channel' };
    for (let i = 0; i < k; i++) out.push({ perm: ch, ability: { cost: { life: 1 } }, units: [['C']], pref: 8, flex: 1, channel: true }); }
  // Convoke: each untapped creature can pay for one mana of its colour or one generic mana.
  // Improvise (v1.43): each untapped artifact can pay for one generic mana.
  if (opts.convoke === 'improvise') {
    const used = new Set(out.map((o) => o.perm));
    for (const p of player.battlefield) {
      if (!p.def.types.includes('artifact') || p.tapped || used.has(p) || (opts.only && !opts.only.has(p))) continue;
      out.push({ perm: p, ability: { cost: { tap: true } }, units: [['C']], pref: 4, flex: 1, convoke: true });
    }
  } else if (opts.convoke) {
    const used = new Set(out.map((o) => o.perm));
    for (const p of player.battlefield) {
      if (!game.isCreature(p) || p.tapped || used.has(p) || (opts.only && !opts.only.has(p))) continue;
      const cols = p.def.colors.length ? p.def.colors : ['C'];
      out.push({ perm: p, ability: { cost: { tap: true } }, units: [cols], pref: 4, flex: cols.length, convoke: true });
    }
  }
  out.sort((a, b) => a.pref - b.pref || a.flex - b.flex);
  return out;
}

export function totalAvailable(game, player) {
  return player.pool.length + (player.poolR || []).length + manaSources(game, player).reduce((s, x) => s + x.units.length, 0);
}
export function colorsAvailable(game, player) {
  const s = new Set(player.pool);
  for (const src of manaSources(game, player)) for (const u of src.units) u.forEach((c) => s.add(c));
  return s;
}

// Returns a payment plan or null. cost: parsed cost object. x: value chosen for X.
export function planPayment(game, player, cost, x = 0, extraGeneric = 0, opts = {}) {
  // With Phyrexian mana, try paying as much as possible with mana, then fall back to more life.
  if (opts.types && !opts.snowWish && game._ccCard && /\{s\} (?:spent|was spent)|amount of \{s\}/i.test(game._ccCard.def?.sf?.oracle_text || '')) opts = { ...opts, snowWish: true }; // v1.179 (fixer B): "for each {S} spent to cast this spell"
  const req = { cost, x, extraGeneric, opts };
  // v1.179 (fixer B): the counters of Vivid Crag, Peat Bog are spent only when nothing else pays.
  if (!opts.noCtr && player.battlefield.some((c) => !c.tapped && c.def.mana?.some((m) => m.cost?.tap && m.cost.removeCounter && !m.removeAll))) { const p0 = planPayment1(game, player, cost, x, extraGeneric, { ...opts, noCtr: true }); if (p0) return { ...p0, req }; }
  const plan = planPayment1(game, player, cost, x, extraGeneric, opts);
  if (plan || opts.phyMax !== undefined) return plan && { ...plan, req };
  const k = (cost.phyrexian || []).length + (cost.B && player.battlefield.some((c) => c.def.statics.some((s) => s.kind === 'blackForLife')) ? cost.B : 0);
  for (let m = k - 1; m >= 0; m--) { const p2 = planPayment1(game, player, cost, x, extraGeneric, { ...opts, phyMax: m }); if (p2) return { ...p2, req }; }
  return null;
}

// Re-plan the same payment using only the chosen permanents (plus the mana pool). Used when a person picks what to tap.
export function planWith(game, player, req, only) {
  return planPayment(game, player, req.cost, req.x, req.extraGeneric, { ...req.opts, only: new Set(only) });
}
// Every permanent that could help pay this cost (for the "choose what to tap" sheet).
export function paySources(game, player, req) {
  return manaSources(game, player, { ...(req?.opts || {}), only: undefined });
}
// The cost as {2}{G}{G} text.
export function costLabel(req) {
  const c = req?.cost || {}; let out = '';
  const gen = (c.generic || 0) + (c.X || 0) * (req?.x || 0) - Math.min(c.xLess || 0, (c.X || 0) * (req?.x || 0)) + (req?.extraGeneric || 0);
  if (gen) out += `{${gen}}`;
  for (let i = 0; i < (c.snow || 0); i++) out += '{S}'; // v1.179
  for (const h of c.hybrid || []) out += `{${h.join('/')}}`;
  for (const p of c.phyrexian || []) out += `{${p}/P}`;
  for (const k of [...COLORS, 'C']) for (let i = 0; i < (c[k] || 0); i++) out += `{${k}}`;
  return out || '{0}';
}
// v1.166: a source that makes several mana "of any one color" (Gilded Lotus, Coveted Jewel) gives every unit the same color.
// Try a color for each such source, starting with the colors this cost needs most, until the cost can be paid.
const oneColor = (s, c) => ({ ...s, same: 0, units: s.units.map((u, i) => (i < s.same && u.includes(c) ? [c] : u)) });
function planPayment1(game, player, cost, x = 0, extraGeneric = 0, opts = {}) {
  const sources = manaSources(game, player, opts);
  const free = planOnce(game, player, cost, x, extraGeneric, opts, sources);
  if (!free || !sources.some((s) => s.same > 1)) return free; // not payable even with every color free: no need to try each color
  const need = {}; for (const c of COLORS) need[c] = (cost[c] || 0) + (cost.hybrid || []).filter((h) => h.includes(c)).length + (cost.phyrexian || []).filter((h) => h === c).length;
  const wanted = COLORS.filter((c) => need[c]).sort((a, b) => need[b] - need[a]); if (!wanted.length) { const pips = (c) => player.hand.reduce((n, h) => n + (String(h.def?.manaCostStr || '').toUpperCase().split(c).length - 1), 0); wanted.push([...COLORS].sort((a, b) => pips(b) - pips(a))[0]); } // what is left over is the color the hand needs most
  const at = sources.map((s, i) => i).filter((i) => sources[i].same > 1); const tryAt = at.slice(0, 4); // enough combinations for any real board
  const base = sources.map((s, i) => (at.includes(i) ? oneColor(s, wanted[0]) : s));
  const walk = (k, list) => {
    if (k === tryAt.length) return planOnce(game, player, cost, x, extraGeneric, opts, list);
    for (const c of wanted) { const l2 = [...list]; l2[tryAt[k]] = oneColor(sources[tryAt[k]], c); const p = walk(k + 1, l2); if (p) return p; }
    return null;
  };
  return walk(0, base);
}
// ---- v1.179 (fixer B, part 1) ---- {S}: one mana from a snow source. Does this player have a card with {S} (in play, in hand or in the command zone)?
const SNOW = ['S'];
const snowCard = new WeakMap();
const usesSnow = (d) => { if (!d) return false; let v = snowCard.get(d); if (v === undefined) { v = !!(d.cost?.snow || /\{s\}/i.test(d.sf?.oracle_text || '')); snowCard.set(d, v); } return v; };
const wantsSnow = (player) => player.battlefield.some((c) => usesSnow(c.def)) || player.hand.some((c) => usesSnow(c.def)) || player.command.some((c) => usesSnow(c.def));
function planOnce(game, player, cost, x, extraGeneric, opts, sources) {
  const units = [];
  const ps = player.poolSnow?.length ? [...player.poolSnow] : null; // v1.179 (fixer B): which floating mana came from a snow source
  player.pool.forEach((c, i) => { const k = ps ? ps.indexOf(c) : -1; if (k >= 0) ps.splice(k, 1); units.push({ opts: [c], src: null, poolIdx: i, pref: -1, snow: k >= 0 }); });
  // Restricted mana (Klauth: spells only; Sarkhan, Fireblood: Dragon spells only). opts.types is set only when casting a spell.
  (player.poolR || []).forEach((m, i) => { if ((m.only === null && !m.haste) || (m.only === '@abilities' && !opts.types) /* v1.197: Cryptic Trilobite */ || (opts.types && (m.only === null || (m.only === 'foretell' && (opts.types.includes('foretell') || typeof game._ccCard?.def?.kw?.foretell === 'string')) || m.only === 'spell' || (m.only === 'noncreature' && !opts.types.includes('creature')) || (Array.isArray(m.only) && m.only.some((k) => opts.types.includes(k) || (opts.subtypes || []).includes(k))) /* v1.197 */ || (opts.subtypes || []).includes(m.only) || (opts.types || []).includes(m.only)))) units.push({ opts: [m.c], src: null, poolRIdx: i, pref: -2, snow: !!m.snow }); });
  sources.forEach((s, si) => s.units.forEach((u, k) => units.push({ opts: u, src: si, pref: s.pref, snow: k < (s.snowN || 0) })));
  // ---- v1.179 (fixer B, part 1) ---- Snow mana: a spell that counts {S} takes it first; anything else leaves it for the {S} costs you still have.
  if (units.some((u) => u.snow)) {
    if (opts.snowWish) { for (const u of units) if (u.snow && u.pref < 5) u.pref -= 10; } else if (units.some((u) => !u.snow) && wantsSnow(player)) for (const u of units) if (u.snow) u.pref += 0.4;
  } else if (cost.snow) return null;
  units.sort((a, b) => a.pref - b.pref || a.opts.length - b.opts.length);
  // Chromatic Orrery ("as though it were mana of any color"), Vizier of the Menagerie ("… of any type to cast creature spells").
  const spendSt = player.battlefield.flatMap((c) => c.def.statics.filter((s) => s.kind === 'spendAny' && (!s.spells || (s.spells === 'creature' ? opts.creature : (opts.types || []).includes(s.spells)))));
  if (spendSt.length) {
    const anyType = spendSt.some((s) => s.anyType);
    for (const u of units) if (u.opts.every((o) => typeof o === 'string' && /^[WUBRGC]$/.test(o))) u.opts = [...new Set([...u.opts, ...COLORS, ...(anyType ? ['C'] : [])])];
  }

  // ---- v1.178 (fixer A, part 2) ---- "Spend only black mana on X."
  if (cost.xColor && cost.X) cost = { ...cost, [cost.xColor]: (cost[cost.xColor] || 0) + cost.X * x, X: 0 };
  // Requirements that need a specific colour.
  // K'rrik: each {B} may be paid with 2 life instead.
  if (cost.B && player.battlefield.some((c) => c.def.statics.some((s) => s.kind === 'blackForLife'))) cost = { ...cost, phyrexian: [...(cost.phyrexian || []), ...Array.from({ length: cost.B }, () => 'B')], B: 0 };
  const reqs = [];
  for (const c of [...COLORS, 'C']) for (let i = 0; i < (cost[c] || 0); i++) reqs.push([c]);
  for (let i = 0; i < (cost.snow || 0); i++) reqs.push(SNOW);
  let generic = (cost.generic || 0) + (cost.X || 0) * x - Math.min(cost.xLess || 0, (cost.X || 0) * x) /* v1.172 (fixer A): harmonize */ + extraGeneric;
  let lifePaid = 0;
  // Phyrexian mana: pay with mana while there is enough of that colour (beyond the coloured costs), the rest with 2 life each.
  const spare = {};
  for (const p of cost.phyrexian || []) {
    if (spare[p] === undefined) spare[p] = units.filter((u) => u.opts.includes(p)).length - reqs.filter((r) => r.includes(p)).length;
    if (spare[p] > 0 && (opts.phyMax === undefined || opts.phyMax > 0)) { reqs.push([p]); spare[p]--; if (opts.phyMax !== undefined) opts = { ...opts, phyMax: opts.phyMax - 1 }; } else lifePaid += 2;
  }
  const hybridReqs = [];
  for (const h of cost.hybrid || []) hybridReqs.push(h);
  // Hybrid: pay with either colour; "2/W" can also be two generic.
  for (const h of hybridReqs) {
    if (h[0] === '2') { if (units.some((u) => u.opts.includes(h[1]))) reqs.push([h[1]]); else generic += 2; }
    else reqs.push(h);
  }
  if (lifePaid && player.life <= lifePaid) return null;

  // Kuhn's matching: reqs -> units.
  const match = new Array(units.length).fill(-1);
  const tryReq = (ri, seen) => {
    for (let ui = 0; ui < units.length; ui++) {
      if (seen[ui] || !(reqs[ri] === SNOW ? units[ui].snow : units[ui].opts.some((c) => reqs[ri].includes(c)))) continue;
      seen[ui] = true;
      if (match[ui] === -1 || tryReq(match[ui], seen)) { match[ui] = ri; return true; }
    }
    return false;
  };
  // Hardest requirements first.
  const order = reqs.map((r, i) => [i, units.filter((u) => (r === SNOW ? u.snow : u.opts.some((c) => r.includes(c)))).length]).sort((a, b) => a[1] - b[1]).map((a) => a[0]);
  for (const ri of order) if (!tryReq(ri, new Array(units.length).fill(false))) return null;

  const used = new Set(match.map((m, i) => (m >= 0 ? i : -1)).filter((i) => i >= 0));
  // Generic: prefer units from sources already being tapped, then cheapest.
  const tappedSrc = new Set([...used].map((i) => units[i].src).filter((s) => s !== null));
  const free = units.map((u, i) => i).filter((i) => !used.has(i));
  free.sort((a, b) => {
    const ua = units[a]; const ub = units[b];
    const ta = ua.src === null || tappedSrc.has(ua.src) ? 0 : 1;
    const tb = ub.src === null || tappedSrc.has(ub.src) ? 0 : 1;
    return ta - tb || ua.pref - ub.pref || ua.opts.length - ub.opts.length;
  });
  for (let k = 0; k < generic; k++) {
    // Re-evaluate so sources tapped for generic also become "already tapped".
    const i = free.shift();
    if (i === undefined) return null;
    used.add(i); if (units[i].src !== null) tappedSrc.add(units[i].src);
    free.sort((a, b) => {
      const ua = units[a]; const ub = units[b];
      const ta = ua.src === null || tappedSrc.has(ua.src) ? 0 : 1;
      const tb = ub.src === null || tappedSrc.has(ub.src) ? 0 : 1;
      return ta - tb || ua.pref - ub.pref;
    });
  }
  // Which mana was spent (Adamant, Sunburst, "colorless mana spent"): the colour each used unit paid with.
  const spent = [];
  for (const i of used) { const r = match[i] >= 0 ? reqs[match[i]] : null; const o = units[i].opts; spent.push(r ? (o.find((c) => r.includes(c)) || o[0]) : (o.includes('C') ? 'C' : o[0])); }
  const srcIdx = [...new Set([...used].map((i) => units[i].src).filter((s) => s !== null))];
  const poolUsed = [...used].filter((i) => units[i].src === null && units[i].poolIdx != null).map((i) => units[i].poolIdx);
  const poolRUsed = [...used].filter((i) => units[i].poolRIdx != null).map((i) => units[i].poolRIdx);
  // Units of tapped sources that were not needed float in the mana pool.
  const floating = []; const snowUsed = [...used].filter((i) => units[i].snow); const snowCols = [...used].map((i, k) => (units[i].snow ? spent[k] : null)).filter(Boolean); const poolSnowUsed = snowUsed.filter((i) => units[i].poolIdx != null).map((i) => player.pool[units[i].poolIdx]); const floatingSnow = []; // v1.179
  for (const si of srcIdx) if (!sources[si].infinite) sources[si].units.forEach((u, k) => {
    const idx = units.findIndex((x, j) => x.src === si && !used.has(j) && x.opts === u);
    if (idx >= 0) { floating.push(u[0]); if (units[idx].snow) floatingSnow.push(u[0]); used.add(idx); }
  });
  return { sources: srcIdx.map((i) => sources[i]), poolUsed, poolRUsed, floating, lifePaid, spent, snowCols, poolSnowUsed, floatingSnow };
}

export async function executePayment(game, player, plan) {
  if (!plan) return false;
  // A person may choose which permanents to tap (v1.52): their controller decides when to ask (e.g. only when a creature would tap).
  if (plan.req && plan.sources.length && !player.isAI && typeof player.ctrl?.choosePayment === 'function') {
    try { const p2 = await player.ctrl.choosePayment(game, player, plan); if (p2) plan = p2; } catch (e) { console.error(e); }
  }
  player.pool = player.pool.filter((_, i) => !plan.poolUsed.includes(i));
  if (plan.poolRUsed?.length) player.poolR = (player.poolR || []).filter((_, i) => !plan.poolRUsed.includes(i));
  for (const s of plan.sources) {
    const c = s.ability.cost;
    if (s.infinite) continue; // looped as often as needed and left untapped
    if (c.tap) { s.perm.tapped = true; game.queueEvent?.('tapped', { subject: s.perm, player }); if (!s.convoke) game.tappedForMana?.(player, s.perm); if (!s.convoke && game.isLand(s.perm)) game.landTappedForMana?.(player, s.perm); if (!s.convoke && s.perm.def.types.includes('artifact')) game.queueEvent?.('artifactMana', { subject: s.perm, player }); }
    if (!s.convoke && !s.channel) game.abilityActivated?.(player, s.perm, true); // v1.115: a mana ability was activated (Elrond, Moon-Reader)
    if (c.life) game.loseLife(player, c.life, null, true);
    payCounterCost(game, s.perm, s.ability);
    if (afterMana(game, s.perm, s.ability)) await game.sacrifice(s.perm);
    if (c.sacSelf) await game.sacrifice(s.perm);
  }
  if (plan.lifePaid) game.loseLife(player, plan.lifePaid, null, true);
  player.lastSpent = plan.spent || []; player.lastDesert = (plan.sources || []).filter((s) => s.perm && game.hasSubtype?.(s.perm, 'desert')).length; player.lastSnow = (plan.snowCols || []).length; player.lastSnowCols = plan.snowCols || []; /* v1.179: each snow mana spent */ player.lastTreasure = (plan.sources || []).some((s) => s.perm?.def?.subtypes?.includes('treasure')); // v1.170: Rain of Riches
  // v1.158: expend (700.14) — "when you spend your Nth total mana in a turn".
  if (player.lastSpent.length) { const was = player.spentTurn?.turn === game.turn ? player.spentTurn.n : 0; const now = was + player.lastSpent.length; player.spentTurn = { turn: game.turn, n: now }; for (let i = was + 1; i <= Math.min(now, 20); i++) game.queueEvent?.('expend', { player, n: i }); }
  player.pool.push(...plan.floating);
  if (plan.poolSnowUsed?.length) for (const c of plan.poolSnowUsed) { const i = (player.poolSnow || []).indexOf(c); if (i >= 0) player.poolSnow.splice(i, 1); }
  if (plan.floatingSnow?.length) (player.poolSnow ||= []).push(...plan.floatingSnow); // v1.179
  // Coin of Mastery: remember how much of this payment came from artifact sources.
  player.lastConvoked = plan.sources.filter((s) => s.convoke).map((s) => s.perm.id); // v1.163: "each creature that convoked ~"
  player.lastArtifactMana = plan.sources.filter((s) => !s.convoke && s.perm.def.types.includes('artifact')).reduce((n, s) => n + s.units.length, 0)
    + Math.min(plan.poolUsed.length, player.poolArtifact || 0);
  player.poolArtifact = Math.max(0, (player.poolArtifact || 0) - plan.poolUsed.length);
  await game.flushEvents?.();
  return true;
}

// Largest X the player could pay for a cost.
export function maxX(game, player, cost, opts = {}) { // v1.179: opts as in planPayment
  if (!cost.X) return 0;
  let lo = 0; let hi = totalAvailable(game, player) + (cost.xLess || 0);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (planPayment(game, player, cost, mid, 0, opts)) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// Tap a single source manually for mana (from the UI).
export async function tapForMana(game, player, perm, color) {
  const src = (color && manaSources(game, player, { noCtr: true }).find((s) => s.perm === perm && s.units.some((u) => u.includes(color)))) || manaSources(game, player).find((s) => s.perm === perm); // v1.179: Vivid Crag's own color costs no counter
  if (!src) return false;
  const c = src.ability.cost;
  if (c.tap) { perm.tapped = true; game.queueEvent?.('tapped', { subject: perm, player }); game.tappedForMana?.(player, perm); }
  game.abilityActivated?.(player, perm, true); // v1.115
  if (c.life) game.loseLife(player, c.life, null, true);
  payCounterCost(game, perm, src.ability);
  // Mana from artifacts sits at the front of the pool count so Coin of Mastery can see it.
  if (perm.def.types.includes('artifact')) player.poolArtifact = (player.poolArtifact || 0) + src.units.length;
  src.units.forEach((u, i) => { const k = color && u.includes(color) ? color : u[0]; player.pool.push(k); if (i < (src.snowN || 0)) (player.poolSnow ||= []).push(k); }); // v1.179: snow
  if (afterMana(game, perm, src.ability)) await game.sacrifice(perm);
  if (c.sacSelf) await game.sacrifice(perm);
  await game.flushEvents?.();
  return true;
}

// Remove the counters a counter-cost mana ability needs, and mark a once-each-turn ability used (Ramos).
function payCounterCost(game, perm, ability) {
  if (ability?.cost?.selfCtr) { game.addCounters(perm, ability.cost.selfCtr, 1, { quiet: true }); if (ability.oncePerTurn && ability.actIdx != null) perm.flags.usedTurn = { ...(perm.flags.usedTurn || {}), [ability.actIdx]: game.turn }; return; } // v1.178
  const rc = ability?.cost?.removeCounter; if (!rc) return;
  perm.counters[rc.kind] = Math.max(0, (perm.counters[rc.kind] || 0) - Math.max(1, rc.n));
  if (ability.oncePerTurn && ability.actIdx != null) perm.flags.usedTurn = { ...(perm.flags.usedTurn || {}), [ability.actIdx]: game.turn };
}

// "{T}: Add one mana of any color. Put a pressure counter on this artifact." (Exploding Barrel)
function afterMana(game, perm, ability) {
  if (ability?.text?.length > 70 && /if you control a god, a demigod, or a legendary enchantment, you gain 1 life/i.test(ability.text)) { const pl = perm.controller; if (pl?.battlefield.some((q) => game.hasSubtype(q, 'god') || game.hasSubtype(q, 'demigod') || (game.isLegend(q) && game.isType(q, 'enchantment')))) game.gainLife(pl, 1); } // v1.179 (fixer B): Altar of the Pantheon
  if (ability?.afterCounter && perm.zone === 'battlefield') game.addCounters(perm, ability.afterCounter, 1, { quiet: true });
  // Mage-Ring Network: "Remove any number of storage counters" — all of them are removed (the extra mana floats).
  if (ability?.removeAll && perm.zone === 'battlefield') perm.counters[ability.dynamic] = 0;
  const dep = ability?.cost?.removeCounter?.kind; return !!dep && perm.zone === 'battlefield' && !(perm.counters[dep] > 0) && /if there are no [a-z]+ counters on ~, sacrifice it/i.test(ability.text || ''); // v1.179 (fixer B): Peat Bog
}
