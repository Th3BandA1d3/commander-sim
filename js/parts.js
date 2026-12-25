// The sentence-parts reader (v1.158).
//
// Most rules in cards.js read a whole sentence at once. Card text is really a few standard parts put together:
//
//     Whenever one or more cards leave your graveyard,  |  if you control a Zombie,  |  draw X cards, where X is …
//     ----------------- WHEN -------------------------     --------- IF -----------     ------ WHAT + HOW MANY ------
//
// This file reads the WHEN, IF and HOW MANY parts on their own, so one new entry works with every effect the game
// already knows. cards.js asks here only after its own rules didn't recognise a part.
//   • whenPart(clause)  → [{ event, … }] for Game.trigMatches, or null
//   • ifPart(clause)    → { k, … } for Game.condMet, or null
//   • amountPart(words) → { xCount, xAdd?, xTimes? } for Game.runEffect, or null
// The rule that keeps this safe: every word has to be understood. If any word is left over the answer is null, and the
// sentence stays a Manual step instead of quietly doing something else.
import { parseTrigger, parseCond, parseSubject } from './cards.js';
import { countable, filterOk, isSubtype } from './counts.js';
import { wordToNum } from './util.js';

const N = '(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fifteen|twenty|\\d+)';
const CARD_TYPES = ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'permanent', 'battle'];
const CARD_WORDS = ['creature', 'artifact', 'enchantment', 'land', 'instant', 'sorcery', 'planeswalker', 'permanent', 'noncreature', 'nonland', 'nonartifact'];
const COLORS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const SUBS = { has: isSubtype };

// ---------- WHO: "another nontoken Elf you control with power 4 or greater" ----------
export function whoPart(phrase) {
  if (phrase === '~') return { self: true };
  if (/^(?:equipped|enchanted) (?:creature|permanent|artifact|land)$/.test(phrase)) return { attached: true };
  let p = phrase; const x = {}; let m;
  if ((m = /^(.+?) with (toughness|mana value) (\d+) or (greater|less)$/.exec(p))) { x[`${m[2] === 'toughness' ? 'Tough' : 'Mv'}${m[4] === 'greater' ? 'Min' : 'Max'}`] = +m[3]; p = m[1]; }
  if ((m = /^(.+?) that's (enchanted|equipped|enchanted or equipped|modified)$/.exec(p))) { x.isState = m[2].split(' or '); p = m[1]; }
  if ((m = /^((?:a|an|another|one or more|one or more other) )(nontoken )?(white|blue|black|red|green|colorless) (.+)$/.exec(p))) { if (m[3] === 'colorless') x.colorless = true; else x.color = COLORS[m[3]]; p = `${m[1]}${m[2] || ''}${m[4]}`; }
  if (!/^(?:~ or another|a|an|another|one or more) /.test(p)) return null;
  const s = parseSubject(p); if (!s) return null;
  if (s.subtype && !s.subtype.split('|').every((w) => SUBS.has(w))) return null; // "tapped creature", "chosen creature": not a creature type
  return { ...s, types: s.types.length ? s.types : ['permanent'], ...x };
}

// ---------- WHEN ----------
// What a permanent can do: "<who> <does this>". [words, the event(s), only for creatures?]
const DOES = [
  ['enters?(?: the battlefield)?', [{ event: 'etb' }]],
  ['dies?', [{ event: 'dies' }]],
  ['leaves? the battlefield', [{ event: 'leaves' }]],
  ['(?:is|are) put into a graveyard from the battlefield', [{ event: 'toGy' }]],
  ['attacks? alone', [{ event: 'attacks', alone: true }]],
  ['attacks?', [{ event: 'attacks' }]],
  ['blocks?', [{ event: 'blocks' }]],
  ['becomes? blocked', [{ event: 'blocked' }]],
  ['blocks? or becomes? blocked', [{ event: 'blocks' }, { event: 'blocked' }]],
  ['becomes? tapped', [{ event: 'tapped' }]],
  ['(?:is|are) turned face up', [{ event: 'turnedFaceUp' }]],
  ['deals? combat damage to a player', [{ event: 'combatDamage' }]],
  ['deals? damage to a player', [{ event: 'dealsDamagePlayer' }]],
  ['deals? combat damage to a creature', [{ event: 'combatDamageCreature' }]],
  ['deals? damage to a creature', [{ event: 'damageToCreature' }]],
  ['(?:is|are) dealt damage', [{ event: 'dealtDamage' }]],
  ['(?:is|are) dealt combat damage', [{ event: 'dealtDamage', combatOnly: true }]],
  ['becomes? the target of a spell or ability', [{ event: 'becameTargetAny' }]],
  ['becomes? the target of a spell', [{ event: 'becameTargetSpell' }]],
  ['becomes? monstrous', [{ event: 'becameMonstrous' }]],
  ['exploits a creature', [{ event: 'exploited' }]],
  ['explores?', [{ event: 'explored' }]],
  ['connives?', [{ event: 'connived' }]],
  ['mutates?', [{ event: 'mutated' }]], // v1.162
].map(([re, on]) => [new RegExp(`^(.+?) ${re}$`), on]);

// What a player can do. Each returns the event(s), or null if a word isn't understood.
const who3 = (w) => (/^you/.test(w) ? 'you' : /opponent/.test(w) ? 'opponent' : 'any');
const cardIs = (w) => { const f = (w || '').trim(); if (!f) return {}; return CARD_WORDS.includes(f) ? { cardIs: [f] } : null; };
const withCards = (base, w) => { const c = cardIs(w); return c && [{ ...base, ...c }]; };
const PLAYER = [
  [/^you activate ~'s outlast ability$/, () => [{ event: 'outlasted', self: true }]], // v1.161: Herald of Anafenza
  [/^you sacrifice ~ while casting a spell with emerge$/, () => [{ event: 'emergeSac', self: true }]], // Foul Emissary
  [/^you scry$/, () => [{ event: 'scried', scope: 'you' }]],
  [/^you surveil$/, () => [{ event: 'surveil', scope: 'you' }]],
  [/^you scry or surveil$/, () => [{ event: 'scried', scope: 'you' }, { event: 'surveil', scope: 'you' }]],
  [/^you proliferate$/, () => [{ event: 'proliferated', scope: 'you' }]],
  [/^(you|an opponent|a player) commits? a crime$/, (m) => [{ event: 'crime', scope: who3(m[1]) }]],
  [/^you expend (\d+)$/, (m) => [{ event: 'expend', scope: 'you', n: +m[1] }]],
  [/^you become the monarch$/, () => [{ event: 'becameMonarch', scope: 'you' }]],
  [/^you complete a dungeon$/, () => [{ event: 'dungeonDone', scope: 'you' }]],
  [/^you clash$/, () => [{ event: 'clashed', scope: 'you' }]],
  [/^(you|an opponent|a player) cycles? a card$/, (m) => [{ event: 'cycled', scope: who3(m[1]) }]],
  [/^(you|an opponent|a player) gains? life$/, (m) => [{ event: 'gainLife', scope: who3(m[1]) }]],
  [/^you gain or lose life$/, () => [{ event: 'gainLife', scope: 'you' }, { event: 'loseLife', scope: 'you' }]],
  [/^a player wins a coin flip$/, () => [{ event: 'coinWon', scope: 'any' }]],
  [/^you roll an? (\d+) or higher on a die$/, (m) => [{ event: 'dieRolled', scope: 'you', minRoll: +m[1] }]],
  [/^(you|an opponent|a player) plays? a land$/, (m) => [{ event: 'landPlayed', scope: who3(m[1]) }]],
  [/^you play a card$|^you play a land or cast a spell$/, () => [{ event: 'landPlayed', scope: 'you' }, { event: 'cast', scope: 'you', castFilter: null }]],
  [/^you cast or cycle ~$/, () => [{ event: 'cast', self: true }, { event: 'cycled', self: true }]],
  [/^you (cycle|discard|sacrifice) ~$/, (m) => [{ event: { cycle: 'cycled', discard: 'discarded', sacrifice: 'sacrificed' }[m[1]], self: true }]],
  [/^a spell or ability an opponent controls causes you to discard ~$/, () => [{ event: 'discarded', self: true, byOpp: true }]],
  // Cards moving: "one or more …" happens once for a whole group (batch), "a … card" once for each card.
  [/^(one or more|an?) ([a-z]+ )?cards? leaves? your graveyard$/, (m) => withCards({ event: 'cardLeftGy', scope: 'you', ...(/more/.test(m[1]) ? { batch: true } : {}) }, m[2])],
  [/^(one or more|an?) ([a-z]+ )?cards? (?:is|are) put into your graveyard from (anywhere|your library)$/, (m) => withCards({ event: 'cardToGy', scope: 'you', ...(/more/.test(m[1]) ? { batch: true } : {}), ...(m[3] === 'anywhere' ? {} : { fromZone: 'library' }) }, m[2])],
  [/^(you|an opponent|a player) discards? one or more ([a-z]+ )?cards$/, (m) => withCards({ event: 'discarded', scope: who3(m[1]), batch: true }, m[2])],
  // Damage to players: who is hit, and who controls the source.
  [/^you're dealt (combat |noncombat )?damage$/, (m) => [{ event: 'playerDamaged', scope: 'you', ...dmg(m[1]) }]],
  [/^an opponent is dealt (combat |noncombat )?damage$/, (m) => [{ event: 'playerDamaged', scope: 'opponent', ...dmg(m[1]) }]],
  [/^a source (you control|an opponent controls) deals (combat |noncombat )?damage to (you|an opponent)$/, (m) => [{ event: 'playerDamaged', scope: who3(m[3]), srcCtl: who3(m[1]), ...dmg(m[2]) }]],
  [/^a creature deals (combat |noncombat )?damage to you$/, (m) => [{ event: 'playerDamaged', scope: 'you', srcCreature: true, ...dmg(m[1]) }]],
  // Attacking with some creatures: "you attack with two or more Elves", "one or more creatures with flying".
  [new RegExp(`^you attack with ${N} or more (.+)$`), (m) => {
    const w = m[2] === 'creatures' ? { types: ['creature'] } : whoPart(`one or more ${m[2]}`);
    return w && !w.self ? [{ event: 'youAttack', scope: 'you', atkWith: { ...w, scope: 'you' }, atkMin: wordToNum(m[1], 1) }] : null;
  }],
  [/^you attack$/, () => [{ event: 'youAttack', scope: 'you' }]],
  // Counters.
  [/^you put (?:one or more|an?) (\+1\/\+1|-1\/-1) counters? on (a|another) creature( you control| an opponent controls| you don't control)?$/, (m) => [{ event: 'counterAny', scope: 'you', types: ['creature'], counterKind: m[1] === '+1/+1' ? 'p1p1' : 'm1m1', ...(m[2] === 'another' ? { other: true } : {}), ...(m[3] ? { subjCtl: /^ you control/.test(m[3]) ? 'you' : 'opponent' } : {}) }]],
];
function dmg(w) { return /^combat/.test(w || '') ? { combatOnly: true } : /^noncombat/.test(w || '') ? { noncombat: true } : {}; }

// Things only a creature does: "a permanent …" would never match them.
const CREATURE_EVENTS = new Set(['dies', 'attacks', 'blocks', 'blocked', 'explored', 'connived', 'exploited', 'combatDamageCreature', 'combatDamage']);

export function whenPart(clause, depth = 0) {
  let c = clause.replace(/^(?:when|whenever) /, ''); if (c === clause || depth > 2) return null;
  let m;
  // Endings that narrow the trigger: "… during your turn", "… while you control an artifact".
  if ((m = /^(.+?) during your turn$/.exec(c))) { const on = whenPart(`whenever ${m[1]}`, depth + 1) || oldWhen(`whenever ${m[1]}`); return on && on.map((o) => ({ ...o, yourTurn: true })); }
  if ((m = /^(.+?) while (.+)$/.exec(c))) { let cond = parseCond(m[2]); if (cond?.k === 'count' && !countable(`${cond.what} you control`)) cond = null; const on = cond && (whenPart(`whenever ${m[1]}`, depth + 1) || oldWhen(`whenever ${m[1]}`)); return on ? on.map((o) => ({ ...o, while: cond })) : null; }
  for (const [re, fn] of PLAYER) if ((m = re.exec(c))) { const r = fn(m); if (r) return r; }
  for (const [re, on] of DOES) if ((m = re.exec(c))) {
    if (/^~ or (?:equipped|enchanted) creature$/.test(m[1])) return on.flatMap((o) => [{ ...o, self: true }, { ...o, attached: true }]); // v1.160: Chainflail Centipede, Simian Sling
    const w = whoPart(m[1]);
    if (!w) { // v1.159: two different creatures: "an attacking creature you control or a blocking creature an opponent controls dies", "enchanted creature or another modified creature you control dies"
      const i = m[1].indexOf(' or '); if (i < 0) continue; let a = m[1].slice(0, i); let b = m[1].slice(i + 4);
      if (!/^(?:an?|another|enchanted|equipped|one or more) /.test(b)) { b = `a ${b}`; if (/ you control$/.test(b) && !/ controls?$/.test(a)) a += ' you control'; } // "an enchanted creature or enchantment creature you control"
      const A = whoPart(a); const B = A && whoPart(b); if (!A || !B || A.includeSelf || B.includeSelf || A.self || B.self) continue;
      return on.flatMap((o) => [{ ...o, ...A }, { ...o, ...B }]);
    }
    if (/^one or more /.test(m[1])) w.batch = true;
    const cr = CREATURE_EVENTS.has(on[0].event);
    if (cr && w.types && !w.types.includes('creature') && !w.types.every((t) => CARD_TYPES.includes(t) && t !== 'permanent')) return null;
    return on.map((o) => ({ ...o, ...w })).concat(w.includeSelf ? on.map((o) => ({ ...o, self: true })) : []);
  }
  // Two triggers in one ability: "When ~ enters and whenever you gain life", "Whenever ~ enters or attacks", "When you cycle ~ or it dies".
  const read = (t) => whenPart(t, depth + 1) || oldWhen(t);
  for (const sep of [' and whenever ', ' and when ', ' or whenever ', ' or when ']) {
    const i = c.indexOf(sep); if (i < 0) continue;
    const a = read(`whenever ${c.slice(0, i)}`); const b = a && read(`whenever ${c.slice(i + sep.length).replace(/^it /, '~ ')}`);
    return b ? [...a, ...b] : null;
  }
  for (let i = c.indexOf(' or '); i > 0; i = c.indexOf(' or ', i + 4)) {
    const left = c.slice(0, i); const right = c.slice(i + 4); let b = null;
    const vm = /^(~|(?:a|an|another|one or more|enchanted|equipped) .+?) (?:enters|dies|attacks|blocks|becomes|leaves|deals|is|explores)\b/.exec(left);
    if (/^it /.test(right) && /~/.test(left)) b = read(`whenever ~ ${right.slice(3)}`);
    else if (vm && /^(?:enters|dies|attacks|blocks|becomes|leaves|deals|is|explores)\b/.test(right)) b = read(`whenever ${vm[1]} ${right}`);
    else if (/^(?:you|an opponent|a player) /.test(right) || /^(?:a|an|another) .+ (?:enters|dies|attacks)$/.test(right)) b = read(`whenever ${right}`);
    const a = b && read(`whenever ${left}`);
    if (a && b) return [...a, ...b];
  }
  return null;
}
// A trigger the older rules know: read it with a plain effect behind it and keep only the "when".
function oldWhen(clause) {
  const t = parseTrigger(`${clause}, draw a card`, true) || parseTrigger(`${clause.replace(/^whenever /, 'when ')}, draw a card`, true);
  return t && !t.unhandled.length && t.effects.length === 1 && t.effects[0].type === 'draw' && !t.effects[0].cond && !t.oncePerTurn && !t.duringAttackers ? t.on : null;
}
// Words in the effect that mean something the event can't give: the effect would be about the wrong thing, so leave it Manual.
export function whenFits(on, body) {
  const group = on.some((o) => o.batch);
  if (group && /\b(?:them|they|those|that (?:card|creature|permanent|many|much)|its?)\b/.test(body)) return false;
  if (on.some((o) => o.event === 'youAttack') && /\b(?:those creatures|that many|that creature|they|them)\b/.test(body)) return false;
  if (/\bthat (?:much|many)\b|\bx\b/.test(body) && !/\bwhere x is\b|\bpay \{x\}/.test(body) && !on.every((o) => ['playerDamaged', 'dealtDamage', 'gainLife', 'loseLife', 'combatDamage', 'dealsDamagePlayer', 'combatDamageCreature', 'damageToCreature', 'counterAny', 'becameMonstrous', 'dieRolled'].includes(o.event))) return false;
  if (/^it deals \d+ damage to defending player$/.test(body.replace(/\.$/, ''))) return true; // v1.160: the creature that triggered it deals it
  if (!on.every((o) => o.self) && /\bit (?:deals?|fights?|connives?|explores?|endures?)\b/.test(body)) return false; // "it" is the other creature, not this card
  if (on.some((o) => ['playerDamaged', 'discarded', 'cycled', 'cardLeftGy', 'cardToGy', 'sacrificed'].includes(o.event) && !o.self) && /\b(?:that (?:creature|permanent|card|source|spell)|it|its)\b/.test(body)) return false;
  if (on.some((o) => ['crime', 'becameTargetAny', 'becameTargetSpell'].includes(o.event)) && /\bthat (?:spell|player|ability)\b/.test(body)) return false;
  return true;
}

// ---------- IF ----------
const IFS = [
  // v1.161: what Cases ask for
  [/^three or more creatures attacked this turn$/, () => ({ k: 'attackedN', min: 3 })],
  [/^there are five colors among permanents you control$/, () => ({ k: 'count', what: 'colors among permanents', min: 5 })],
  [/^three or more creature cards were put into graveyards from anywhere this turn$/, () => ({ k: 'creatureCardsToGy', min: 3 })],
  [/^three or more sources you controlled dealt damage this turn$/, () => ({ k: 'sourcesDealt', min: 3 })],
  [/^tribute wasn't paid$/, () => ({ k: 'not', c: { k: 'tributePaid' } })],
  [/^you attacked with creatures with total power (\d+) or greater this combat$/, (m) => ({ k: 'attackPower', min: +m[1] })],
  [/^this is the (second|third|fourth) time this ability has resolved this turn$/, (m) => ({ k: 'resolvedNth', n: { second: 2, third: 3, fourth: 4 }[m[1]] })],
  [/^an? (permanent|creature|artifact|land|enchantment|nonland permanent) left the battlefield under your control this turn$/, (m) => ({ k: 'leftBf', what: m[1] })],
  [/^a nonland permanent left the battlefield this turn or a spell was warped this turn$/, () => ({ k: 'void' })],
  [new RegExp(`^at least ${N} mana was spent to cast (?:it|~)$`), (m) => ({ k: 'spentTotal', min: wordToNum(m[1], 1) })],
  [new RegExp(`^${N} or more mana was spent to cast (?:it|~)$`), (m) => ({ k: 'spentTotal', min: wordToNum(m[1], 1) })],
  [new RegExp(`^${N} or more mana was spent to cast that spell$`), (m) => ({ k: 'spellSpent', min: wordToNum(m[1], 1) })],
  [/^(?:it|~|that creature) had an? (\+1\/\+1|-1\/-1) counter on it$/, (m) => ({ k: 'subjectHad', kind: m[1] === '+1/+1' ? 'p1p1' : 'm1m1', min: 1 })],
  [/^you haven't cast a spell from your hand this turn$/, () => ({ k: 'not', c: { k: 'castFromHandTurn' } })],
  [/^you didn't cast a spell this turn$|^you haven't cast a spell this turn$/, () => ({ k: 'not', c: { k: 'castCount', min: 1 } })],
  [/^you didn't attack with a creature this turn$|^you didn't attack this turn$/, () => ({ k: 'not', c: { k: 'attacked' } })],
  [/^(?:~|it) didn't attack this turn$/, () => ({ k: 'not', c: { k: 'selfAttacked' } })],
  [/^an? (creature|land|artifact|enchantment|instant or sorcery|nonland) card (?:was|is) exiled this way$/, (m) => ({ k: 'exiledWas', what: m[1] })],
  [/^you have more cards in hand than each opponent$/, () => ({ k: 'handVs', most: true })],
  [/^an opponent has more cards in hand than you$/, () => ({ k: 'handVs' })],
  [/^that player has (\w+) or more cards in hand$/, (m) => (wordToNum(m[1], 0) ? { k: 'thatHand', min: wordToNum(m[1], 0) } : null)],
  [/^(?:its|that (?:permanent|creature|card)'s) mana value was (\d+) or (less|greater)$/, (m) => ({ k: 'itsMv', [m[2] === 'less' ? 'max' : 'min']: +m[1] })],
  [/^the sacrificed (?:creature|permanent|artifact) was an? ([a-z]+)$/, (m) => (SUBS.has(m[1]) || CARD_TYPES.includes(m[1]) || COLORS[m[1]] ? { k: 'sacWas', what: m[1] } : null)],
  [/^(?:enchanted|equipped) creature's power is (\d+) or (greater|less)$/, (m) => ({ k: 'attachedPower', [m[2] === 'less' ? 'max' : 'min']: +m[1] })],
  [/^you(?:'ve)? discarded an? ([a-z]+ )?card this turn$/, (m) => (cardIs(m[1]) ? { k: 'discardedTurn', what: (m[1] || '').trim() } : null)],
  [/^you(?:'ve)? sacrificed an? ([a-z]+) this turn$/, (m) => (filterOk(m[1]) ? { k: 'sacrificed', what: m[1] } : null)],
  [/^there(?:'s| is) an? ([a-z ]+?) card in your graveyard$/, (m) => (filterOk(m[1]) ? { k: 'gy', what: `${m[1]} card`, min: 1 } : null)],
  [/^you control exactly one creature$/, () => ({ k: 'countPhrase', phrase: 'creature you control', min: 1, max: 1 })],
  [/^another creature died this turn$/, () => ({ k: 'diedThisTurn', what: 'creature', any: true, other: true })],
  [/^there is no monarch$/, () => ({ k: 'noMonarch' })],
  [/^each player has (\d+) or less life$/, (m) => ({ k: 'allLife', max: +m[1] })],
  [/^~ dealt damage to an opponent this turn$/, () => ({ k: 'selfDmgOpp' })],
  [/^you've cast another (instant or sorcery|instant|sorcery|creature|noncreature|artifact|enchantment|white|blue|black|red|green) spell this turn$/, (m) => ({ k: 'castCount', min: 2, filter: m[1] })],
  [/^you've cast another spell this turn$/, () => ({ k: 'castCount', min: 2 })],
  [/^you've cast both a creature spell and a noncreature spell this turn$/, () => ({ k: 'all', of: [{ k: 'castCount', min: 1, filter: 'creature' }, { k: 'castCount', min: 1, filter: 'noncreature' }] })],
  [/^you put (?:a|one or more) counters? on a creature this turn$/, () => ({ k: 'putCounterTurn' })],
  [/^you weren't the starting player$/, () => ({ k: 'notFirst' })],
];
export function ifPart(c) {
  let m;
  for (const [re, fn] of IFS) if ((m = re.exec(c))) { const r = fn(m); if (r) return r; }
  return null;
}

// ---------- HOW MANY ----------
const AMOUNTS = {
  "that creature's toughness": '@itsToughness', 'its toughness': '@itsToughness', "~'s toughness": '@selfToughness', "~'s power": '@selfPower',
  "that creature's power": '@itsPower',
  "that card's mana value": '@prevMv', "that spell's mana value": '@spellMv', 'the result': '@dieRoll',
  "the sacrificed creature's toughness": '@sacToughness', "the sacrificed creature's mana value": '@sacMv', "the sacrificed artifact's mana value": '@sacMv', "the sacrificed permanent's mana value": '@sacMv', 'the mana value of the sacrificed permanent': '@sacMv',
  'the amount of mana spent to cast that spell': '@spellSpent', 'the amount of mana spent to cast ~': '@selfSpent',
  'the number of counters on ~': '@lastCountersAll', 'the life lost this way': '@lifeLost', 'the amount of life lost this way': '@lifeLost',
  'the number of times ~ was kicked': '@kicks', 'time it was kicked': '@kicks', 'time ~ was kicked': '@kicks',
  'the number of creatures exiled this way': '@exiledCreatures', 'the number of creature cards exiled this way': '@exiledCreatures', 'creature card exiled this way': '@exiledCreatures', 'creature exiled this way': '@exiledCreatures',
  'the number of cards exiled this way': '@exiledN',
  'permanent destroyed this way': '@destroyedAll', 'creature destroyed this way': '@destroyedCreatures',
  'the number of cards discarded this way': '@discarded',
  // v1.160: counts that were always 0
  'permanent exiled this way': '@exiledN', 'card exiled this way': '@exiledN', 'creature sacrificed this way': '@sacThisWay', 'creature tapped this way': '@tappedN',
  'nontoken creature you controlled that was destroyed this way': '@destroyedMine', 'card type among cards discarded this way': '@discardedTypes', "permanent returned to its owner's hand this way": '@bounced',
  'counter on ~': '@lastCountersAll', 'counter on it': '@lastCountersAll', 'the amount of {e} you have': '@energy',
};
export function amountPart(words) {
  const w = words.trim(); let m;
  if (Object.hasOwn(AMOUNTS, w)) return { xCount: AMOUNTS[w] };
  if ((m = /^your devotion to (white|blue|black|red|green)$/.exec(w))) return { xCount: `@devotion:${COLORS[m[1]]}` };
  if ((m = /^twice (.+)$/.exec(w))) { const a = amountPart(m[1]); return a && !a.xTimes && !a.xAdd ? { ...a, xTimes: 2 } : null; }
  if ((m = new RegExp(`^${N} plus (.+)$`).exec(w))) { const a = amountPart(m[2]); return a && !a.xTimes && !a.xAdd ? { ...a, xAdd: wordToNum(m[1], 1) } : null; }
  if (/^the (?:number|greatest|highest|total)\b/.test(w) && countable(w)) return { xCount: w };
  return null;
}
