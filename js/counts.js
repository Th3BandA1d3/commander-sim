// Everything the game can count — "gets +1/+1 for each …", "draw cards equal to the number of …", "… for each …".
// One list (v1.65) used by both sides, so they can't disagree:
//   • the card reader (countable): a line whose count isn't in this list is "not automated" (a Manual step),
//     instead of looking automated and quietly counting 0 — which is how Faeburrow Elder died as a 0/0 (v1.64).
//   • the game (Game.countFor): works the number out with the matching rule's count().
// Dev → Counts shows this list, tests any wording, and lists the counts in your decks that aren't covered.
//
// Each rule: { id, label (plain words), example (a real wording), re (on the normalised phrase), ok?(m) (extra
// check, e.g. every word of a filter is understood), count(g, pl, m, self) }.
import { CREATURE_TYPES } from './data/creature-types.js';
import { CUSTOM_CARDS } from './custom.js';

// "the number of Dragons you control." → "dragons you control"
export const normCount = (text) => String(text || '').toLowerCase().replace(/\.$/, '').replace(/^(the number of|twice the number of|each|a|an) /, '').trim()
  // v1.113: "creature you control with flying" (Aven Gagglemaster, Skycat Sovereign) = "creature with flying you control".
  .replace(/^(.+?) you control with (flying|defender|reach|trample|deathtouch|lifelink|vigilance|haste|menace|first strike|double strike|hexproof|indestructible)$/, '$1 with $2 you control');

// Words a card filter may use ("legendary Dragon creatures", "nonland permanents", "artifacts or enchantments").
const TYPES = ['creature', 'land', 'artifact', 'enchantment', 'instant', 'sorcery', 'planeswalker', 'battle', 'kindred', 'tribal'];
const OTHER_SUBTYPES = `plains island swamp mountain forest desert gate lair locus mine power-plant tower urza's cave sphere town
equipment vehicle treasure food clue blood map powerstone vibranium junk gold fortification contraption attraction spacecraft
aura saga shrine curse cartouche class rune room case role background shard
ajani chandra garruk jace liliana nissa sorin teferi ugin vraska elspeth gideon karn chandra nahiri sarkhan tamiyo tezzeret`;
// v1.142: creature types that only exist on custom cards (Zord) count too: "for each Zord you control".
const CUSTOM_SUBTYPES = CUSTOM_CARDS.flatMap((c) => (c.type_line || '').split(' // ').map((t) => (t.split(' — ')[1] || '').toLowerCase().split(/\s+/))).flat();
const SUBTYPES = new Set([...CREATURE_TYPES, ...OTHER_SUBTYPES.split(/\s+/), ...CUSTOM_SUBTYPES].filter(Boolean));
export const isSubtype = (w) => SUBTYPES.has(w); // creature types (custom ones too), land, artifact and enchantment types
const IRREGULAR = { colorless: 'colorless', elves: 'elf', dwarves: 'dwarf', wolves: 'wolf', mice: 'mouse', men: 'man', oxen: 'ox', leaves: 'leaf', thieves: 'thief', fungi: 'fungus', octopi: 'octopus' };
// "zombies" → "zombie" (not "zomby"): a known type with just the s dropped wins (v1.88).
const known = (w) => SUBTYPES.has(w) || TYPES.includes(w);
export const singular = (w) => IRREGULAR[w] || (known(w) ? w : /s$/.test(w) && known(w.slice(0, -1)) ? w.slice(0, -1) : w.replace(/ies$/, 'y').replace(/(ch|sh|x|ss)es$/, '$1').replace(/s$/, ''));
const wordOk = (w) => {
  if (!w) return true;
  const s = singular(w);
  if (['permanent', 'card', 'legendary', 'basic', 'other', 'or', 'and', 'and/or', 'token', 'white', 'blue', 'black', 'red', 'green', 'multicolored', 'colorless', 'snow', 'historic'].includes(s)) return true; // colours: v1.112; snow, historic: v1.159
  if (s.startsWith('non')) return wordOk(s.slice(3).replace(/^-/, ''));
  return TYPES.includes(s) || SUBTYPES.has(s);
};
// Is every word of a filter one the game understands? ("color among permanent" → no: "color", "among")
export const filterOk = (f) => String(f || '').replace(/,/g, ' ').split(/\s+/).every(wordOk);

const isLand = (c) => (c.def.types || []).includes('land');
const WORDN = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const wordN = (w) => (/^\d+$/.test(w) ? +w : WORDN[w] ?? null);
// "tapped land", "untapped creature", "creature with defender" → the plain filter plus the extra words (v1.112).
const KW_WITH = ['flying', 'defender', 'reach', 'trample', 'deathtouch', 'lifelink', 'vigilance', 'haste', 'menace', 'first strike', 'double strike', 'hexproof', 'indestructible'];
function permExtras(text) {
  let f = String(text || ''); const out = {};
  let m = /^(tapped|untapped) (.+)$/.exec(f); if (m) { out.tapped = m[1] === 'tapped'; f = m[2]; }
  m = /^(.+?) with (.+)$/.exec(f); if (m && KW_WITH.includes(m[2])) { out.kw = m[2]; f = m[1]; }
  out.f = f.split(/\s+/).map(singular).join(' ');
  return out;
}
export const COUNT_RULES = [
  // Two counts added together (v1.88): Soulless One "Zombies on the battlefield plus the number of Zombie cards in all
  // graveyards", Unbreathing Horde "other Zombie you control and each Zombie card in your graveyard".
  { id: 'sum', label: 'two counts added together ("… plus the number of …", "… and each …")', example: 'zombies on the battlefield plus the number of zombie cards in all graveyards',
    re: /^(.+?) (?:plus (?:the number of )?|and each )(.+)$/, ok: (m) => !!countRule(m[1]) && !!countRule(m[2]),
    count: (g, pl, m, self) => [m[1], m[2]].reduce((s, part) => { const h = countRule(part); return s + (h ? h.rule.count(g, pl, h.m, self, h.t) : 0); }, 0) },
  // v1.129: Kor Spiritdancer, Rabid Wombat "~ gets +2/+2 for each Aura attached to it"; "Equipment attached to it".
  { id: 'attachedToSelf', label: 'Auras (or Equipment) attached to it', example: 'aura attached to it',
    re: /^(auras?|equipment|auras? and equipment|auras? or equipment) attached to (?:it|~)$/, count: (g, pl, m, self) => g.allPerms().filter((a) => a.attachedTo === self && ((/aura/.test(m[1]) && (a.def.subtypes || []).includes('aura')) || (/equipment/.test(m[1]) && (a.def.subtypes || []).includes('equipment')))).length },
  // v1.114: Barret Wallace "equipped creatures you control"; Tangleweave Armor "the greatest mana value among your commanders".
  { id: 'attachedCreatures', label: 'equipped (or enchanted) creatures you control', example: 'equipped creatures you control',
    re: /^(equipped|enchanted) creatures? you control$/, count: (g, pl, m) => pl.battlefield.filter((c) => g.isCreature(c) && g.allPerms().some((a) => a.attachedTo === c && (a.def.subtypes || []).includes(m[1] === 'equipped' ? 'equipment' : 'aura'))).length },
  { id: 'commanderMv', label: 'the greatest mana value among your commanders', example: 'the greatest mana value among your commanders',
    re: /^(?:the )?greatest mana value among your commanders$/, count: (g, pl) => Math.max(0, ...[...pl.command, ...pl.battlefield, ...pl.graveyard, ...pl.exile, ...pl.hand, ...pl.library].filter((c) => c.isCommander && c.owner === pl).map((c) => c.def.cmc || 0)) },
  { id: 'greatestPower', label: 'the greatest power among your creatures (or all creatures)', example: 'the greatest power among creatures you control',
    re: /^(?:the )?greatest power among (.+)$/, ok: (m) => !/^creature cards? in your graveyard$/.test(m[1]), count: (g, pl, m) => {
      const pool = /you control/.test(m[1]) ? pl.battlefield : g.allPerms();
      // "non-Human creatures you control" (Return of the Wildspeaker, v1.73)
      const ex = /\bnon-?([a-z]+) creatures?\b/.exec(m[1]); const skip = ex && !['token', 'legendary'].includes(ex[1]) ? ex[1] : null;
      return Math.max(0, ...pool.filter((p) => g.isCreature(p) && !(skip && g.hasSubtype(p, skip))).map((p) => g.power(p)));
    } },
  // v1.158: Party (700.8) — up to one each of Cleric, Rogue, Warrior and Wizard, each creature counted once.
  { id: 'party', label: 'creatures in your party', example: 'creature in your party', re: /^creatures? in your party$/, count: (g, pl) => g.partySize(pl) },
  { id: 'countersAmongAll', label: 'counters of every kind among your permanents', example: 'counters among permanents you control', re: /^counters? among (permanents|creatures|artifacts) you control$/, // v1.158: Dimension X Pizzasaur
    count: (g, pl, m) => pl.battlefield.filter((c) => m[1] === 'permanents' || (m[1] === 'creatures' ? g.isCreature(c) : g.isType(c, 'artifact'))).reduce((s, c) => s + Object.values(c.counters || {}).reduce((a, v) => a + (v > 0 ? v : 0), 0), 0) },
  { id: 'namedSelfGy', label: 'cards with this card\'s name in your graveyard (or all graveyards)', example: 'cards named ~ in all graveyards',
    re: /^cards? named ~ in (your graveyard|all graveyards|each graveyard)$/, count: (g, pl, m, self) => (m[1] === 'your graveyard' ? [pl] : g.players).flatMap((q) => q.graveyard).filter((c) => c.def.name === self?.def?.name).length },
  { id: 'greatestMv', label: 'the greatest mana value among your permanents of a type', example: 'the greatest mana value among permanents you control',
    re: /^(?:the )?greatest mana value among (.+?) you control$/, ok: (m) => filterOk(m[1]), count: (g, pl, m, self) => { const h = countRule(`the highest mana value among ${m[1]} you control`); return h ? h.rule.count(g, pl, h.m, self, h.t) : 0; } },
  // Inspiring Call (v1.73)
  { id: 'withP1P1', label: 'your creatures with a +1/+1 counter on them', example: 'creature you control with a +1/+1 counter on it',
    re: /^(other )?creatures? you control with (?:a |one or more )?\+1\/\+1 counters? on (?:it|them)$/, count: (g, pl, m, self) => pl.battlefield.filter((p) => g.isCreature(p) && (p.counters?.p1p1 || 0) > 0 && !(m[1] && p === self)).length },
  { id: 'experience', label: 'experience counters you have', example: 'experience counter you have', re: /^experience counters? you have$/, count: (g, pl) => pl.experience || 0 },
  // v1.113: Wolfcaller's Howl "your opponents with four or more cards in hand"; Heidegger "opponents who control more creatures than you";
  // Carrion Grub "the greatest power among creature cards in your graveyard"; Prophet of the Scarab "A or B, whichever is greater".
  { id: 'oppsWithHand', label: 'opponents with N or more cards in hand', example: 'your opponents with four or more cards in hand',
    re: /^(?:your )?opponents with (\w+) or more cards in hand$/, ok: (m) => wordN(m[1]) != null, count: (g, pl, m) => g.opponents(pl).filter((o) => o.hand.length >= wordN(m[1])).length },
  { id: 'oppsAhead', label: 'opponents who control more creatures (or lands) than you', example: 'opponents who control more creatures than you',
    re: /^opponents who control more (creatures|lands|artifacts) than you$/, count: (g, pl, m) => { const k = (q) => q.battlefield.filter((c) => (m[1] === 'creatures' ? g.isCreature(c) : (c.def.types || []).includes(m[1].slice(0, -1)))).length; return g.opponents(pl).filter((o) => k(o) > k(pl)).length; } },
  { id: 'greatestPowerGy', label: 'the greatest power among creature cards in your graveyard', example: 'the greatest power among creature cards in your graveyard',
    re: /^(?:the )?greatest power among creature cards in your graveyard$/, count: (g, pl) => Math.max(0, ...pl.graveyard.filter((c) => c.def.isCreature).map((c) => parseInt(c.def.power, 10) || 0)) },
  { id: 'greater', label: 'the greater of two counts ("… or …, whichever is greater")', example: 'zombies you control or the number of zombie cards in your graveyard, whichever is greater',
    re: /^(.+?) or (?:the number of )?(.+), whichever is greater$/, ok: (m) => !!countRule(m[1]) && !!countRule(m[2]),
    count: (g, pl, m, self) => Math.max(...[m[1], m[2]].map((part) => { const h = countRule(part); return h ? h.rule.count(g, pl, h.m, self, h.t) : 0; })) },
  // v1.113: Mycosynth Fiend "for each poison counter your opponents have".
  { id: 'oppPoison', label: 'poison counters your opponents have', example: 'poison counter your opponents have',
    re: /^poison counters? (?:your opponents have|each opponent has|among your opponents)$/, count: (g, pl) => g.opponents(pl).reduce((s, o) => s + (o.poison || 0), 0) },
  // v1.113: Bighorner Rancher "the greatest toughness among other creatures you control".
  { id: 'greatestToughness', label: 'the greatest toughness among your creatures', example: 'the greatest toughness among creatures you control',
    re: /^(?:the )?greatest toughness among (other )?creatures (you control|on the battlefield)$/,
    count: (g, pl, m, self) => Math.max(0, ...(m[2] === 'you control' ? pl.battlefield : g.allPerms()).filter((p) => g.isCreature(p) && !(m[1] && p === self)).map((p) => g.toughness(p))) },
  { id: 'totalPower', label: 'the total power of your creatures', example: 'the total power of creatures you control',
    re: /^(?:the )?total power of (.+)$/, ok: (m) => !/\bgoaded\b/.test(m[1]), count: (g, pl) => pl.battlefield.filter((p) => g.isCreature(p)).reduce((s, p) => s + Math.max(0, g.power(p)), 0) },
  // Aetherflux Reservoir (v1.71): the spell being cast counts too.
  // v1.115: the turn record (Game.th) — every "this turn" count reads it.
  { id: 'spellsCastTurn', label: 'spells you\'ve cast this turn (of a type, or from anywhere other than your hand)', example: "spell you've cast this turn",
    re: /^(other )?((?:[a-z]+ (?:and |or )?)*?)spells? you've cast (this turn|this turn from anywhere other than your hand|from anywhere other than your hand this turn)$/, ok: (m) => filterOk(m[2].trim().replace(/ (and|or) /g, ' ')),
    count: (g, pl, m, self) => g.histList('casts', { ctl: pl, what: m[2].trim().replace(/ and /g, ' or ') || null, notFrom: /other than/.test(m[3]) ? 'hand' : null }).filter((r) => !m[1] || r.c.id !== self?.id).length },
  { id: 'diedTurn', label: 'creatures that died this turn (under your control)', example: 'creature that died this turn',
    re: /^(?:([a-z]+) )?creatures? (?:cards? )?that died (under your control |under your opponents' control )?this turn$/, ok: (m) => !m[1] || filterOk(m[1]),
    count: (g, pl, m) => (m[2] && /opponents/.test(m[2]) ? g.opponents(pl).reduce((a, q) => a + g.histCount('died', { ctl: q, what: m[1] || null }), 0) : g.histCount('died', { ctl: m[2] ? pl : null, what: m[1] || null })) },
  { id: 'lifeGainedTurn', label: 'life you gained this turn', example: 'amount of life you gained this turn',
    re: /^(?:the )?(?:total )?(?:amount of )?life you(?:'ve)? gained this turn$/, count: (g, pl) => pl.lifeGainedTurn || 0 },
  { id: 'lifeLostTurn', label: 'life you (or your opponents) lost this turn', example: 'amount of life your opponents have lost this turn',
    re: /^(?:the )?(?:total )?(?:amount of |1 )?life (you|your opponents)(?: have|'ve)? lost this turn$/, count: (g, pl, m) => (m[1] === 'you' ? [pl] : g.opponents(pl)).reduce((a, q) => a + (q.lifeLostTurn || 0), 0) },
  { id: 'drawnTurn', label: "cards you've drawn this turn", example: "card you've drawn this turn",
    re: /^cards? you've drawn this turn$/, count: (g, pl) => pl.drawsThisTurn || 0 },
  { id: 'oppMostDrawn', label: 'the greatest number of cards an opponent has drawn this turn', example: 'the greatest number of cards an opponent has drawn this turn',
    re: /^(?:the )?greatest number of cards an opponent has drawn this turn$/, count: (g, pl) => Math.max(0, ...g.opponents(pl).map((q) => q.drawsThisTurn || 0)) },
  { id: 'crewedTurn', label: 'creatures that crewed this Vehicle this turn', example: 'creature that crewed it this turn',
    re: /^creatures? that crewed (?:it|~) this turn$/, count: (g, pl, m, self) => new Set(g.th.crews.filter((r) => r.v === self?.id).flatMap((r) => r.ids)).size },
  { id: 'playersAttacked', label: 'players being attacked (this combat)', example: 'player being attacked',
    re: /^players? being attacked$/, count: (g) => new Set((g.combat?.attackers || []).filter((a) => a.defender && !a.pw).map((a) => a.defender.index)).size },
  { id: 'oppsAttackedTurn', label: 'opponents you attacked this turn', example: 'opponent you attacked this turn',
    re: /^opponents? you attacked this turn$/, count: (g, pl) => g.oppsAttackedThisTurn(pl).length },
  { id: 'playersLostLife', label: 'players (or opponents) who lost life this turn', example: 'player who lost life this turn',
    re: /^(players?|opponents?) who lost life this turn$/, count: (g, pl, m) => (/^p/.test(m[1]) ? g.alive : g.opponents(pl)).filter((q) => (q.lifeLostTurn || 0) > 0).length },
  { id: 'oppsDrewTwo', label: 'opponents who drew two or more cards this turn', example: 'opponent who drew two or more cards this turn',
    re: /^opponents? who drew (two|three) or more cards this turn$/, count: (g, pl, m) => g.opponents(pl).filter((q) => (q.drawsThisTurn || 0) >= (m[1] === 'two' ? 2 : 3)).length },
  { id: 'oppsTwoLands', label: 'opponents who had two or more lands enter this turn', example: 'opponent who had two or more lands enter the battlefield under their control this turn',
    re: /^opponents? who had (two|three) or more lands enter the battlefield under their control this turn$/, count: (g, pl, m) => g.opponents(pl).filter((q) => g.histCount('entered', { ctl: q, what: 'land' }) >= (m[1] === 'two' ? 2 : 3)).length },
  { id: 'oppsCombatDmgBy', label: 'opponents dealt combat damage this turn (by ~ or a creature type)', example: 'your opponents who were dealt combat damage by ~ or a dragon this turn',
    re: /^(?:your )?opponents who were dealt combat damage (?:by (~|an? [a-z]+|~ or an? [a-z]+) )?this turn$/,
    count: (g, pl, m, self) => g.opponents(pl).filter((q) => g.histList('damage', { combat: true, toP: q }).some((r) => !m[1] || (/~/.test(m[1]) && r.src === self?.id) || ((/an? ([a-z]+)$/.exec(m[1]) || [])[1] && r.s && g.histMatch(r.s, /an? ([a-z]+)$/.exec(m[1])[1])))).length },
  { id: 'gyFromHandLib', label: 'cards put into your graveyard from your hand or library this turn', example: 'card that were put into your graveyard from your hand or library this turn',
    re: /^cards? (?:that (?:were|was) )?put into your graveyard from your (hand or library|library or hand|hand|library) this turn$/, count: (g, pl, m) => g.histCount('toGy', { owner: pl, from: m[1].split(' or ') }) },
  { id: 'discardedTurn', label: "cards you've discarded this turn", example: "card you've discarded this turn",
    re: /^cards? you've discarded this turn$/, count: (g, pl) => g.histCount('toGy', { owner: pl, from: ['hand'] }) },
  { id: 'milledTurn', label: "cards you've milled this turn", example: "card you've milled this turn",
    re: /^cards? you've milled this turn$/, count: (g, pl) => g.histCount('toGy', { owner: pl, from: ['library'] }) },
  { id: 'gyAnywhereTurn', label: 'cards put into your graveyard from anywhere this turn', example: 'card put into your graveyard from anywhere this turn',
    re: /^cards? (?:that (?:were|was) )?put into your graveyard (?:from anywhere )?this turn$/, count: (g, pl) => g.histCount('toGy', { owner: pl }) },
  { id: 'opponents', label: 'opponents you have', example: 'opponent you have', re: /^opponents?( you have)?$/, count: (g, pl) => g.opponents(pl).length },
  { id: 'players', label: 'players still in the game', example: 'player', re: /^players?$/, count: (g) => g.alive.length },
  // v1.112: "charge counter on ~", "verse counters on ~", "-1/-1 counter on it" (Black Market, Vile Requiem, Dusk Urchins).
  // v1.112: Lhurgoyf's cousins and Deluge of Doom: "card types among cards in all graveyards / your graveyard".
  { id: 'cardTypesAmong', label: 'card types among cards in your graveyard (or all graveyards)', example: 'card type among cards in all graveyards',
    re: /^card types? among cards in (your graveyard|all graveyards)$/, count: (g, pl, m) => { const cards = m[1] === 'your graveyard' ? pl.graveyard : g.players.flatMap((q) => q.graveyard); const ts = new Set(); for (const c of cards) for (const ty of c.def.types || []) if (['artifact', 'battle', 'creature', 'enchantment', 'instant', 'kindred', 'tribal', 'land', 'planeswalker', 'sorcery'].includes(ty)) ts.add(ty === 'tribal' ? 'kindred' : ty); return ts.size; } },
  // v1.112: "the highest mana value among artifacts you control" (One with the Machine, Rush of Knowledge, Ugin's Insight).
  { id: 'highestMv', label: 'the highest mana value among your permanents of a type', example: 'the highest mana value among permanents you control',
    re: /^(?:the )?highest mana value among (.+?) you control$/, ok: (m) => filterOk(m[1]),
    count: (g, pl, m) => { const f = m[1].split(/\s+/).map(singular).join(' '); return Math.max(0, ...pl.battlefield.filter((c) => (f === 'permanent' || (f === 'creature' ? g.isCreature(c) : g.cardMatchesText(c.def, f)))).map((c) => c.def.cmc || 0)); } },
  // "creature cards in your opponents' graveyards" (Wight of Precinct Six)
  { id: 'oppGraveyards', label: "cards (of a type) in your opponents' graveyards", example: "creature card in your opponents' graveyards",
    re: /^(.*?)cards? in (?:your opponents'|an opponent's) graveyards?$/, ok: (m) => filterOk(m[1]), count: (g, pl, m) => g.opponents(pl).flatMap((q) => q.graveyard).filter((c) => g.cardMatchesText(c.def, m[1].trim())).length },
  { id: 'selfCounters', label: 'counters of one kind on this permanent (charge, verse, -1/-1…)', example: 'charge counter on ~',
    re: /^(-1\/-1|[a-z]+) counters? on (~|it)$/, count: (g, pl, m, self) => { const k = m[1] === '-1/-1' ? 'm1m1' : m[1]; const cs = self?.zone === 'battlefield' ? self.counters : self?.lastCounters || self?.counters || {}; return cs?.[k] || 0; } },
  { id: 'p1p1', label: '+1/+1 counters on this permanent', example: '+1/+1 counter on ~', re: /^\+1\/\+1 counters? on (~|it)$/, count: (g, pl, m, self) => self?.counters?.p1p1 || 0 },
  { id: 'commanderCasts', label: 'times you\'ve cast your commander from the command zone', example: "time you've cast your commander from the command zone this game",
    re: /^time you've cast your commander from the command zone this game$/, count: (g, pl) => Object.values(pl.commanderCasts || {}).reduce((a, b) => a + b, 0) },
  { id: 'spentColors', label: 'colors of mana spent to cast this card', example: 'color of mana spent to cast ~',
    re: /^colou?rs? of mana spent to cast ~$/, count: (g, pl, m, self) => (self?.flags?.spent ? new Set(self.flags.spent.filter((c) => 'WUBRG'.includes(c))).size : 3) },
  { id: 'colorsAmong', label: 'colors among your permanents (or creatures, nonland permanents…)', example: 'color among permanents you control',
    re: /^colou?rs? among (.+?) (you control|on the battlefield|your opponents control)$/, ok: (m) => filterOk(m[1]),
    count: (g, pl, m) => {
      const pool = m[2] === 'you control' ? pl.battlefield : m[2] === 'on the battlefield' ? g.allPerms() : g.opponents(pl).flatMap((q) => q.battlefield);
      const f = singular(m[1]);
      const ok = (c) => (f === 'permanent' ? true : f === 'creature' ? g.isCreature(c) : f === 'nonland permanent' ? !isLand(c) : g.cardMatchesText(c.def, f));
      const cols = new Set(); for (const c of pool) if (ok(c)) for (const k of g.colorsOf(c)) if ('WUBRG'.includes(k)) cols.add(k);
      return cols.size;
    } },
  { id: 'domain', label: 'basic land types among your lands (domain)', example: 'basic land type among lands you control',
    re: /^basic land types? among lands you control$/,
    count: (g, pl) => {
      if (!pl.battlefield.some(isLand)) return 0;
      if (pl.battlefield.some((c) => c.def.statics?.some((x) => x.kind === 'landsAnyColor'))) return 5;
      const st = new Set(); for (const c of pl.battlefield) if (isLand(c)) for (const s of c.def.subtypes || []) if (['plains', 'island', 'swamp', 'mountain', 'forest'].includes(s)) st.add(s);
      return st.size;
    } },
  // v1.159: wordings that were read but always counted 0 (Field of the Dead, The Necrobloom, Coven, Aven Heartstabber).
  { id: 'differentNames', label: 'permanents of a type you control, counting each name once', example: 'lands with different names you control',
    re: /^([a-z]+?)s? with different names you control$/, ok: (m) => filterOk(m[1]), count: (g, pl, m) => new Set(pl.battlefield.filter((c) => (m[1] === 'creature' ? g.isCreature(c) : m[1] === 'permanent' || g.cardMatchesText(c.def, singular(m[1])))).map((c) => c.def.name)).size },
  { id: 'differentPowers', label: 'different powers among your creatures (coven)', example: 'creatures with different powers you control',
    re: /^creatures? with different powers you control$/, count: (g, pl) => new Set(pl.battlefield.filter((c) => g.isCreature(c)).map((c) => g.power(c))).size },
  { id: 'mvAmongGy', label: 'different mana values among cards in your graveyard', example: 'mana values among cards in your graveyard',
    re: /^(?:different )?mana values? among cards in your graveyard$/, count: (g, pl) => new Set(pl.graveyard.map((c) => c.def.cmc || 0)).size },
  { id: 'withCounterAny', label: 'your creatures (or permanents) with a counter on them', example: 'creature with a counter on it you control',
    re: /^(creature|permanent)s? with an? (\+1\/\+1 )?counters? on (?:it|them) you control$/, count: (g, pl, m) => pl.battlefield.filter((c) => (m[1] === 'permanent' || g.isCreature(c)) && (m[2] ? c.counters?.p1p1 > 0 : Object.values(c.counters || {}).some((v) => v > 0))).length },
  { id: 'namedLands', label: 'differently named lands you control', example: 'differently named land you control', // v1.144 (nightly): Astute Terraformer
    re: /^differently named lands?(?: you control)?$/, count: (g, pl) => new Set(pl.battlefield.filter(isLand).map((c) => c.def.name)).size },
  { id: 'powerAtLeast', label: 'creatures with power N or greater', example: 'creature you control with power 4 or greater',
    re: /^(?:other )?creatures? (?:you control )?with power (\d+) or greater(?: you control| on the battlefield)?$/,
    count: (g, pl, m, self, t) => (/on the battlefield/.test(t) ? g.allPerms() : pl.battlefield).filter((p) => g.isCreature(p) && g.power(p) >= +m[1]).length },
  { id: 'attacking', label: 'attacking creatures', example: 'attacking creature you control',
    re: /^(other )?attacking creatures?(?: you control)?$/, count: (g, pl, m, self) => (g.combat?.attackers || []).filter((a) => a.attacker.controller === pl && (!m[1] || a.attacker !== self)).length },
  { id: 'hand', label: 'cards in your hand', example: 'card in your hand', re: /^cards? in (your|their controller's) hand$/, count: (g, pl) => pl.hand.length },
  { id: 'graveyard', label: 'cards (of a type) in your graveyard', example: 'creature card in your graveyard',
    re: /^(.*?)cards? in your graveyard$/, ok: (m) => filterOk(m[1]), count: (g, pl, m) => pl.graveyard.filter((c) => g.cardMatchesText(c.def, m[1].trim())).length },
  // v1.143: Ultrazord "for each Zord card you own in exile" (tokens don't count: they cease to exist there).
  { id: 'exile', label: 'cards (of a type) you own in exile', example: 'creature card you own in exile',
    re: /^(.*?)cards? (?:you own in exile|in exile you own|in your exile)$/, ok: (m) => filterOk(m[1]), count: (g, pl, m) => pl.exile.filter((c) => !c.isToken && (!c.owner || c.owner === pl) && g.cardMatchesText(c.def, m[1].trim())).length },
  { id: 'allGraveyards', label: 'cards (of a type) in all graveyards', example: 'creature card in all graveyards',
    re: /^(.*?)cards? in all graveyards$/, ok: (m) => filterOk(m[1]), count: (g, pl, m) => g.players.flatMap((q) => q.graveyard).filter((c) => g.cardMatchesText(c.def, m[1].trim())).length },
  // Terra Ravager (v1.110): "the number of lands defending player controls" — the player this creature is attacking.
  { id: 'defending', label: 'permanents of a type the defending player controls', example: 'land defending player controls',
    re: /^(.+?) defending player controls$/, ok: (m) => filterOk(m[1]),
    count: (g, pl, m, self) => {
      const d = (g.combat?.attackers || []).find((a) => a.attacker === self)?.defender || (g.combat?.attackers || []).find((a) => a.attacker.controller === pl)?.defender;
      if (!d?.battlefield) return 0;
      const f = m[1].split(/\s+/).map(singular).join(' ');
      return d.battlefield.filter((c) => (f === 'creature' ? g.isCreature(c) : f === 'permanent' || g.cardMatchesText(c.def, f))).length;
    } },
  { id: 'permanents', label: 'permanents of a type you control (or on the battlefield): creatures, Elves, artifacts, lands…', example: 'Elf you control',
    re: /^(other )?(.+?) (you control|on the battlefield|your opponents control)$/, ok: (m) => filterOk(permExtras(m[2]).f),
    count: (g, pl, m, self) => {
      const pool = m[3] === 'you control' ? pl.battlefield : m[3] === 'on the battlefield' ? g.allPerms() : g.opponents(pl).flatMap((q) => q.battlefield);
      // v1.112: "tapped lands your opponents control" (Mana Geyser), "creatures with defender you control" (Overgrown Battlement).
      const ex = permExtras(m[2]);
      if (ex.tapped != null || ex.kw) return pool.filter((c) => (ex.tapped == null || !!c.tapped === ex.tapped) && (!ex.kw || g.hasKw(c, ex.kw)) && (!m[1] || c !== self) && (ex.f === 'creature' ? g.isCreature(c) : ex.f === 'permanent' || g.cardMatchesText(c.def, ex.f))).length;
      let f = m[2].replace(/ and (?=[a-z-]+$)/, ' or ').split(/\s+/).map(singular).join(' '); // v1.158: "Mounts and Vehicles you control" = either one (it always counted 0)
      // "token you control", "creature token you control" (v1.73)
      const tok = /\btoken\b/.test(f) && !/\bnontoken\b/.test(f); if (tok) f = f.replace(/\s*\btoken\b/, '').trim() || 'permanent';
      return pool.filter((c) => (!m[1] || c !== self) && (!tok || c.isToken) && (f === 'creature' ? g.isCreature(c) : f === 'permanent' || g.cardMatchesText(c.def, f))).length;
    } },
];

// The rule that counts this phrase, or null if the game can't count it.
export function countRule(text) {
  const t = normCount(text);
  for (const r of COUNT_RULES) { const m = r.re.exec(t); if (m && (!r.ok || r.ok(m))) return { rule: r, m, t }; }
  return null;
}
export const countable = (text) => !!countRule(text);

// Every "count" phrase in a card's text ("for each X", "equal to the number of X", "where X is the number of X").
// Pass the card's name so "Faeburrow Elder" reads as "~", like the card reader sees it.
export function countPhrases(oracle, name = '') {
  let txt = String(oracle || '').replace(/\([^)]*\)/g, '').toLowerCase();
  if (name) { const n = String(name).toLowerCase().split(' // ')[0]; txt = txt.split(n).join('~'); const short = n.split(',')[0]; if (short.length > 2) txt = txt.split(short).join('~'); }
  const stop = '(?=[.;:\\n]|,? (?:and|then|until|plus|where|if|instead)\\b|, (?:add|create|draw|put|deal|you|target|each|return|gain|lose|sacrifice|exile|destroy|that|it|~|scry|mill|look|search)\\b|$)';
  const out = [];
  for (const re of [
    new RegExp(`(?:for each|equal to (?:the number of|twice the number of))\\s+([^.;:\\n]+?)${stop}`, 'g'),
    new RegExp(`where x is ((?:the number of|the greatest power among|the total power of)\\s+[^.;:\\n]+?)${stop}`, 'g'),
    new RegExp(`power and toughness are each equal to (?:the number of |twice the number of )?([^.;:\\n]+?)${stop}`, 'g'),
    new RegExp(`(?:power|toughness) is equal to (?:the number of )?([^.;:\\n]+?)${stop}`, 'g'),
  ]) { let m; while ((m = re.exec(txt))) { const p = m[1].trim(); if (p) out.push(p); } }
  return [...new Set(out)];
}

// Why a phrase can't be counted, in plain words (Dev → Counts).
export function whyNot(text) {
  const t = normCount(text);
  if (countRule(t)) return '';
  const m = /^(?:other )?(?:colou?rs? among )?(.+?) (?:you control|on the battlefield|your opponents control)$/.exec(t) || /^(.*?)cards? in (?:your graveyard|all graveyards)$/.exec(t);
  if (m) {
    const bad = String(m[1] || '').replace(/,/g, ' ').split(/\s+/).filter((w) => w && !wordOk(w));
    if (bad.length) return `The game doesn't know ${bad.map((w) => `"${w}"`).join(', ')} as a card type or creature type.`;
  }
  return 'No counting rule matches this wording.';
}
