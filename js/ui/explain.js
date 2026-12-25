// Plain-English descriptions of what the parser understood, so a fix can be checked for what it will actually do.
// Every effect type, condition, trigger event and always-on ability the parser can produce has a sentence here;
// tests/tokens.mjs checks that nothing falls through to the raw "type (key=value)" fallback.
const COLOR = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
const PROT = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', all: 'everything', creatures: 'creatures' };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const typeName = (s) => String(s || '').split('|').map(cap).join(' or ');

// v1.164: the limits of takeLimits (js/cards.js) in words.
const LIM = { non: (l) => `non${l.t}`, is: (l) => l.t, historic: () => 'historic', notAttacking: () => 'not attacking', notBlocking: () => 'not blocking', blocked: () => 'blocked', blockPair: () => 'blocking or blocked', alone: () => 'attacking alone', isnt: (l) => `not ${l.what}`,
  chosenType: (l) => `${l.not ? 'not ' : ''}of the chosen type`, dealt: (l) => `dealt damage${l.you ? ' to you' : ''} this turn`, attacked: (l) => `${l.not ? "didn't attack" : 'attacked'} this turn`, fought: (l) => (l.block ? 'blocked this turn' : 'blocked or was blocked this turn'), withSelf: (l) => (l.as === 'blocked' ? 'blocked by this' : l.as === 'blocking' ? 'blocking this' : 'blocking or blocked by this'),
  powOrTough: (l) => `power or toughness ${l.n} or ${l.less ? 'less' : 'greater'}`, powPlusTough: (l) => `power plus toughness ${l.n} or ${l.less ? 'less' : 'greater'}`, exactly: (l) => `${l.stat} exactly ${l.n}${l.n2 ? ` or ${l.n2}` : ''}`, greatest: (l) => `the greatest ${l.stat}`, kw: (l) => l.kw, pumped: () => 'power above its base power', vsCount: (l) => `${l.stat} ${l.op} ${l.text}`,
  notColors: (l) => `neither ${l.of.map((c) => COLOR[c]).join(' nor ')}`, capX: (l) => `${l.stat} X or ${l.less ? 'less' : 'greater'}`, notSub: (l) => `not a ${cap(l.sub)}`, except: (l) => `except ${l.what.join(' and ')}`, attackingYou: () => 'attacking you', secretCtl: () => 'controlled by the player you chose', notSpared: () => 'except the one you chose', noCounters: () => 'no counters', spellMv: () => "that spell's mana value", attachedPrev: () => 'attached to that creature', ownOrControl: () => 'you own or control', types: (l) => l.of.join(', '), overTarget: () => "more power than the target creature", ctlHit: () => 'its controller took combat damage from this', creatureOrOn: () => 'creatures and what is attached to them', dust: () => "except creatures sharing a type with a creature that convoked this" };
export const describeLimit = (l) => (LIM[l.k] ? LIM[l.k](l) : l.k);
export function describeFilter(f = {}) {
  const adj = [];
  for (const k of ['other', 'modified', 'equipped', 'enchanted', 'attacking', 'blocking', 'tapped', 'untapped', 'legendary', 'nontoken', 'nonland']) if (f[k]) adj.push(k);
  if (f.inCombat) adj.push('attacking or blocking');
  if (f.color) adj.push(COLOR[f.color]);
  if (f.notColor) adj.push('non' + COLOR[f.notColor]);
  if (f.colorless) adj.push('colorless');
  if (f.multicolored) adj.push('multicolored');
  if (f.subtype) adj.push(typeName(f.subtype));
  if (f.subtypeAny) adj.push(f.subtypeAny.map(cap).join(' or '));
  if (f.chosenType) adj.push('(of the chosen type)');
  if (f.lim) adj.push(`(${f.lim.map(describeLimit).join('; ')})`);
  const types = (f.types || []).filter((t) => t !== 'permanent');
  let noun = (types.length ? types.join(' or ') : 'permanent') + (f.token ? ' token' : '') + 's';
  const tail = [];
  if (f.controller === 'you') tail.push('you control'); else if (f.controller === 'opponent') tail.push('opponents control'); else if (f.controller === 'that') tail.push('that player controls');
  if (f.counters === 'p1p1' || f.noCounter === 'p1p1') tail.push(f.noCounter ? 'without +1/+1 counters' : 'with +1/+1 counters'); else if (f.counters === 'any' || f.withCounter) tail.push('with counters'); else if (f.counters) tail.push(`with a ${f.counters === 'm1m1' ? '-1/-1' : f.counters} counter`);
  if (f.minPower != null) tail.push(`with power ${f.minPower}+`);
  if (f.maxPower != null) tail.push(`with power ≤${f.maxPower}`);
  if (f.maxCmc != null) tail.push(`with mana value ≤${f.maxCmc}`);
  if (f.hasKw) tail.push(`with ${f.hasKw}`);
  if (f.noKw) tail.push(`without ${f.noKw}`);
  if (f.notSubtype) tail.push(`that aren't ${cap(f.notSubtype)}s`);
  if (f.commander) noun = 'commanders';
  return [adj.join(' '), noun, tail.join(', ')].filter(Boolean).join(' ');
}

export function describeTarget(t) {
  if (!t) return '?';
  if (t.any) return 'any target';
  if (t.playersOnly) return t.opponentOnly ? 'target opponent' : 'target player';
  if (t.maxTotalMv != null) return `any number of target ${describeFilter({ ...t, types: t.types })}s with total mana value ${t.maxTotalMv} or less`;
  const n = t.upTo ? `up to ${t.count} target` : t.count > 1 ? `${t.count} target` : 'target';
  const d = describeFilter({ ...t, types: t.types }).replace(/s( |$)/, (m, sp) => (t.count > 1 ? 's' + sp : sp));
  return `${n} ${d}${t.kwAny ? ` with ${t.kwAny.join(' or ')}` : t.kwNone ? ` without ${t.kwNone.join(' or ')}` : ''}`; // v1.154
}

// v1.127: words for the engine's combat keywords that aren't printed keywords.
const KW_WORDS = { aloneUnblock: "can't be blocked as long as it's attacking alone", 'evadeBy:flying': "can't be blocked by creatures with flying", mustbeblocked: 'must be blocked if able', extrablock: 'can block an additional creature each combat', blockany: 'can block any number of creatures',
  lure: 'all creatures able to block it do so', asunblocked: "may assign its combat damage as though it weren't blocked", noactivate: "its activated abilities can't be activated",
  noattack: "can't attack", mustblockany: 'blocks this turn if able', mustattack: 'attacks this turn if able', attacksDespiteDefender: "can attack as though it didn't have defender",
  nodmgto: 'all damage that would be dealt to it is prevented', fogbank: 'all combat damage that would be dealt to and dealt by it is prevented', cantattackalone: "can't attack alone", cantblockalone: "can't block alone" };
export const kwWords = (k) => KW_WORDS[k] || (/^evadeGE:/.test(k) ? `can't be blocked by creatures with power ${k.slice(8)} or greater` : /^evadeBy:/.test(k) ? `can't be blocked by ${k.slice(8)} creatures`
  : /^minblock:/.test(k) ? `can't be blocked except by ${k.slice(9)} or more creatures`
  : /^evadeOnly:/.test(k) ? `can't be blocked except by ${k.slice(10) === 'flyreach' ? 'creatures with flying or reach' : k.slice(10) === 'flying' ? 'creatures with flying' : k.slice(10) + ' creatures'}`
  : /^evadeExcept:/.test(k) ? `can't be blocked except by ${k.slice(12)}s`
  : /^unblockIfDef:/.test(k) ? `can't be blocked as long as the defending player controls a ${k.slice(13)}` : k);
const whoText = (e) => {
  if (e.target) return describeTarget(e.target);
  if (e.onSelf) return 'this card';
  if (e.onPrev) return 'the creature(s) chosen earlier';
  return {
    creatureOrVehicle: 'each creature and Vehicle you control', self: 'this card', subject: 'the creature that triggered it', allYours: `${e.other ? 'other ' : ''}creatures you control${e.subtype ? ` (${typeName(e.subtype)})` : ''}`,
    allPerms: 'permanents you control', attacking: 'your attacking creatures', attached: 'the creature it is attached to', group: describeFilter(e.filter),
    you: 'you', eachOpponent: 'each opponent', each: 'each player', player: 'each player', target: 'the target player', that: 'that player', defending: 'the defending player', defendingCreatures: 'each creature the defending player controls',
    eachOtherOpponent: 'each other opponent', itsCtl: 'its controller', thatPermCtl: "that creature's controller", thatPerm: 'that creature', attacker: 'the attacking opponent', subjectController: "that creature's controller", prev: 'their controller', prevPlayer: 'that player', sameTarget: 'the same player', all: describeFilter(e.filter),
  }[e.who] || e.who || '';
};
const num = (n) => (n == null || n === '' ? '' : n === 'a' || n === 'an' ? '1' : String(n));
const many = (e) => (e.xCount ? `X (${countText(e.xCount)})` : num(e.n));
// What X counts ("where X is …", "for each …").
export function countText(x) {
  if (/^@landHit:/.test(String(x || ''))) return `1, or 2 if that land is a ${x.slice(9)}`; // v1.170
  if (/^@devotion:/.test(String(x || ''))) return `your devotion to ${COLOR[x.slice(10)] || x.slice(10)}`;
  return {
    '@itsToughness': "that creature's toughness", '@itsPower': "that creature's power", '@doerPower': "that creature's power", '@doerToughness': "that creature's toughness", '@sacMv': "the sacrificed permanent's mana value", '@spellSpent': 'the mana spent on that spell', '@selfSpent': 'the mana spent to cast this', '@kicks': 'times it was kicked', '@exiledCreatures': 'creature cards exiled this way', '@destroyedCreatures': 'creatures destroyed this way', '@destroyedAll': 'permanents destroyed this way', '@lastCountersAll': 'the counters on this card', // v1.158
    '@dmgDealt': 'the damage dealt this way', '@excess': 'the excess damage', '@spellTargets': 'the number of targets of that spell', '@joined': 'the total mana paid', '@subjectMvLess': 'one less than its mana value', '@mostShared': 'the greatest number of creatures you control that share a creature type', '@oppsBelowHalf': 'opponents below half their starting life', '@playersTwoMoreLands': 'the number of players with at least two more lands than you', '@attackersAll': 'the number of attacking creatures', '@revealedMv': 'the mana value of the card you revealed', '@trampleHits': 'the combat damage your creatures with trample dealt to that player', '@gainedTurn': 'the life you gained this turn', '@library': 'the number of cards in your library', '@lifePaidIn': 'the life paid as it entered', '@lastPower': 'its power when it left the battlefield', '@beforeCmc': "that permanent's mana value", '@attackersSharing': 'the other attacking creatures that share a creature type with it', '@sacPower': "the sacrificed creature's power", '@sacToughness': "the sacrificed creature's toughness", '@hand': 'cards in your hand', '@life': 'your life total', '@amount': 'that much', '@prevCmc': "its mana value",
    '@emergeTough': "the toughness of the creature sacrificed for emerge", '@tappedN': 'creatures tapped this way', '@bounced': 'permanents returned to hand this way', '@energy': 'the energy you have', '@destroyedMine': 'nontoken creatures you controlled that were destroyed this way', '@discardedTypes': 'card types among cards discarded this way', // v1.160
    '@destroyed': 'creatures destroyed this way', '@selfP1P1': '+1/+1 counters on this card', '@damagedCount': 'creatures dealt damage this way',
    '@selfPowerToughness': 'its power plus its toughness', '@attackingSubtype': 'the attacking creatures of that type', '@spellColors': "that spell's colours", '@discardedMv': "the discarded card's mana value", '@prevMv': "its mana value", '@chosenTypeCount': 'your permanents of the chosen type', '@targetPower': "that creature's power", '@spellMv': "that spell's mana value", '@oppsAttacked': 'opponents you attacked this combat',
  }[x] || String(x || '').replace(/^the number of /, '');
}

// Conditions ("if …", "as long as …", "only if …").
export function explainCond(c) {
  if (!c) return '';
  const T = {
    powLeRevealed: "its power is no more than the revealed card's", // v1.159
    // v1.158: js/parts.js
    tributePaid: 'an opponent paid tribute', resolvedNth: `this is the ${{ 2: 'second', 3: 'third', 4: 'fourth' }[c.n] || c.n} time this ability has resolved this turn`, void: 'a nonland permanent left the battlefield this turn or a spell was warped this turn (void)',
    spentTotal: `at least ${c.min} mana was spent to cast it`, spellSpent: `at least ${c.min} mana was spent on that spell`, subjectHad: `it had ${c.min > 1 ? c.min : 'a'} ${c.kind === 'p1p1' ? '+1/+1' : c.kind === 'm1m1' ? '-1/-1' : c.kind} counter on it`,
    castFromHandTurn: "you've cast a spell from your hand this turn", exiledWas: `a ${c.what} card was exiled this way`, handVs: c.most ? 'you have more cards in hand than each opponent' : 'an opponent has more cards in hand than you',
    itsMv: c.max != null ? `its mana value was ${c.max} or less` : `its mana value was ${c.min} or more`, sacWas: `the sacrificed permanent was a ${c.what}`, attachedPower: c.max != null ? `the enchanted/equipped creature has power ${c.max} or less` : `the enchanted/equipped creature has power ${c.min} or more`,
    discardedTurn: `you discarded a ${c.what ? c.what + ' ' : ''}card this turn`, noMonarch: 'there is no monarch', allLife: `each player has ${c.max} or less life`, selfDmgOpp: 'this card dealt damage to an opponent this turn', putCounterTurn: 'you put a counter on a creature this turn', notFirst: "you weren't the starting player", subjectType: `it's ${/^[aeiou]/.test(c.what || '') ? 'an' : 'a'} ${c.what}`,
    subjectHadCounters: 'that creature had counters on it', selfHasCounters: 'this permanent has counters on it',
    completedDungeon: c.name ? `you've completed ${c.name.replace(/\b[a-z]/g, (z) => z.toUpperCase())}` : "you've completed a dungeon", lostLife: `you lost ${c.min} or more life this turn`,
    totalTough: `creatures you control have total toughness ${c.min} or greater`, wasCast: 'you cast it', escaped: 'it escaped (was cast with escape)', subjectStrictlyBiggest: "its power is greater than each other creature's power",
    highestArtifact: 'you control the artifact with the highest mana value (or tied for it)',
    anyLostLife: `${c.opp ? 'an opponent' : 'a player'} lost ${c.min} or more life this turn`, totalPower: `creatures you control have total power ${c.min} or greater`,
    countersAmong: `there are ${c.min} or more counters among artifacts and creatures you control`,
    topIs: `the top card of your library is ${/^[aeiou]/.test(c.what || '') ? 'an' : 'a'} ${c.what}${/^(white|blue|black|red|green|colorless|multicolored)$/.test(c.what || '') ? '' : ' card'}`,
    noneAttackedYou: 'none of those creatures attacked you', spellMutate: 'it has mutate', // v1.162
    story: 'you have an enduring story', subjectReal: "it isn't a token", myCombat: "it's your combat phase", spellAllColors: 'that spell was all five colors', thatNotCast: "it wasn't cast", thatNoCommander: "that player doesn't control a commander", firstCombat: "it's the first combat phase of the turn", fewerCounters: `this has fewer than ${c.n} ${c.kind} counters`, devotion2: `your devotion to those two colors is ${c.min} or more`, prevSub: `that creature is a ${c.sub}`, notFighting: "it isn't attacking or blocking", lostToOpp: "an opponent's spell or ability destroyed a noncreature permanent of yours this turn", colorAttacking: 'a creature of that color is attacking', oppBelowHalf: 'an opponent has less than half their starting life', milledWas: `at least one ${c.what} card was milled this way`, gyUsedTurn: "you've cast a spell from a graveyard or used an ability of a card in a graveyard this turn", anyHand: `a player has ${c.max} or fewer cards in hand`, thatOpp: 'that player is your opponent', subjStronger: 'it has more power than this', discardedNonland: 'you discarded a nonland card this way', myMain: "it's your main phase", enteredSelf: 'it entered this turn', attackedN: `${c.min} or more creatures attacked this turn`, creatureCardsToGy: `${c.min} or more creature cards went to graveyards this turn`, sourcesDealt: `${c.min} or more of your sources dealt damage this turn`, // v1.161
    anyOf: (c.of || []).map((q) => explainCond(q)).join(' or ') || 'either condition is true',
    attackedWithSub: `you attacked with a ${c.sub || 'creature'} this turn`, enteredSub: `${c.min > 1 ? c.min + ' or more' : c.other ? 'another' : 'a'} ${c.sub || 'creature'} entered the battlefield under ${c.opp ? "an opponent's" : 'your'} control this turn`,
    commander: 'you control your commander', myTurn: "it's your turn", notMyTurn: "it's not your turn", kicked: 'it was kicked', notKicked: "it wasn't kicked", kickedWith: `it was kicked with its ${String(c.cost || '').toUpperCase()} kicker`, kickedTwice: 'it was kicked twice', oppDamagedTurn: 'an opponent was dealt damage this turn', castFromGy: 'it was cast from a graveyard', greatestPowerYours: 'you control the creature with the greatest power (or tied)', altPaid: `its ${c.mode} cost was paid`,
    x: `X is ${c.min} or more`, life: c.max != null ? `you have ${c.max} or less life` : `you have ${c.min} or more life`, hand: c.max === 0 ? 'you have no cards in hand' : c.min != null ? `you have ${c.min} or more cards in hand` : `you have ${c.max} or fewer cards in hand`,
    count: c.max === 0 ? `you control no ${c.what}` : `you control ${c.min ?? 1} or more ${c.what}${c.other ? ' (other than this)' : ''}`, gy: `there are ${c.min} or more ${c.what} in your graveyard`,
    createdToken: "you've created a token this turn", castMain: 'you cast it during your main phase', selfTapped: 'this permanent is tapped', noSpellsLastTurn: 'no spells were cast last turn', twoSpellsLastTurn: 'a player cast two or more spells last turn', castNoncreature: "you've cast a noncreature spell this turn", castCount: `you've cast ${c.min} or more spells this turn`, selfUntapped: 'this card is untapped',
    declareAttackersStep: "it's the declare attackers step",
    attacked: c.min > 1 ? `you attacked with ${c.min} or more creatures this turn` : 'you attacked this turn', monarch: "you're the monarch", notMonarch: "you're not the monarch", fullParty: 'you have a full party', gainedLife: `you gained ${c.min} or more life this turn`,
    behind: `an opponent controls more ${c.what} than you`, didIt: 'you did the step before', notDid: "the step before couldn't be done", level: `it's at level ${c.is}`,
    controlledPrev: 'you controlled that permanent', wonClash: 'you won the clash',
    greatestPower: 'you control the creature with the greatest power', selfPower: `this creature has power ${c.min} or more`, lastExiledType: `the exiled card was a ${c.what}`,
    oppPoison: `an opponent has ${c.min} or more poison counters`, castFromHand: 'you cast it from your hand', // v1.133
    castFromHandCrowd: `you cast it from your hand and there are ${c.min}+ other creatures on the battlefield`, thatAttackedYou: 'that player attacked you during their last turn',
    gift: 'the gift was promised', oppLife: `an opponent has ${c.max} or less life`, spentAtLeast: `at least ${c.n} ${c.color === 'C' ? 'colorless' : COLOR[c.color]} mana was spent to cast it`, attackPower: `you attacked with total power ${c.min} or more`, oppCount: `an opponent controls ${c.min} or more ${c.what}s`,
    lifeAboveStart: `you have at least ${c.n} life more than your starting life total`,
    uniqueName: "it doesn't share a name with another creature you control or a creature card in your graveyard",
    diedThisTurn: c.min > 1 ? `${c.min} or more creatures died this turn` : `${c.other ? 'another' : 'a'} ${c.what} died under ${c.any ? 'anyone\'s' : 'your'} control this turn`,
    // v1.115: the turn record
    dmgTaken: `${c.opp ? 'an opponent' : 'a player'} was dealt ${c.min} or more damage this turn`, combatDmgBy: `a player was dealt combat damage by a ${c.what} this turn`,
    leftBf: `a ${c.what} you controlled left the battlefield this turn`, oppCast: 'an opponent has cast a spell this turn', descended: 'you descended this turn (a permanent card was put into your graveyard)',
    sacrificed: `you've sacrificed a ${c.what} this turn`, selfCombatDmgPlayer: 'it dealt combat damage to a player this turn', ringBearer: 'this creature is your Ring-bearer', ringTempted: `the Ring has tempted you ${c.min} or more times this game`,
    oppExcess: "a creature or planeswalker an opponent controlled was dealt excess damage this turn", selfDealt: `this card has dealt ${c.min} or more damage this turn`,
    increment: 'the mana you spent on the spell is more than this creature\'s power or toughness (increment)', // v1.150 (nightly)
    evolve: 'the entering creature has more power or more toughness than this card (evolve)', training: 'it attacks with another creature with greater power (training)',
    dethrone: 'it attacks the player with the most life or tied for most (dethrone)',
    vote: `${c.opt} gets more votes${c.orTie ? ' (or the vote is tied)' : ''}`, not: `not (${explainCond(c.c)})`, all: (c.of || []).map(explainCond).join(' and ') || 'all of these hold', cityBlessing: "you have the city's blessing (ascend)",
    leftGy: `a ${c.what ? c.what + ' ' : ''}card left your graveyard this turn`, crewedByName: `${c.name || 'a named creature'} crewed this Vehicle this turn`, controlNames: `you control ${(c.names || []).join(' and ')}`, exiledThisWay: `${c.min} or more permanents were exiled this way`, namedSelf: `you control ${c.min} or more ${c.what}s with this card's name`,
    countPhrase: c.max === 0 ? `there are no ${String(c.phrase).replace(/ on the battlefield$/, ' on the battlefield')}` : `there are ${c.min} or more ${c.phrase}`,
    oppMoreLife: 'an opponent has more life than you', subjectPT: `that creature is ${c.p}/${c.t}`, thatHand: c.min ? `that player has ${c.min} or more cards in hand` : c.max ? `that player has ${c.max} or fewer cards in hand` : 'that player has no cards in hand',
    selfAttacking: 'this card is attacking', selfCounters: `this card has ${c.min} or more ${c.kind} counters`,
    // v1.114: coin flips, dice, the state of a permanent
    flip: c.won ? 'you won the coin flip' : 'you lost the coin flip', flipsWon: `you won ${c.min} or more of the flips`,
    dieRange: c.max >= 999 ? `the die result is ${c.min} or more` : c.min === c.max ? `the die result is ${c.min}` : `the die result is ${c.min}–${c.max}`,
    state: `${c.of === 'attached' ? 'the equipped/enchanted creature' : c.of === 'it' ? 'it' : 'this card'} is ${{ text: c.what, named: `named ${c.what}`, auraCount: `enchanted by ${c.min === c.max ? 'exactly ' + c.min : c.min + ' or more'} Aura(s)`, equipCount: `equipped by ${c.min} or more Equipment`, attachedToCreature: 'attached to a creature', attackingOrBlocking: 'attacking or blocking', all: (c.list || []).join(', ') }[c.is] || c.is}`,
    selfCountersAny: `this card has ${c.min} or more counters of any kind`, selfInGy: 'this card is in your graveyard',
    kindredAtCast: `you control a ${cap(c.subtype)} or have one in hand (counts as revealing it)`, selfAttacked: 'this card attacked this turn',
  };
  return T[c.k] || c.k;
}

const E = {
  // v1.159
  mayPlay: (e) => `you may play the exiled card${e.next ? ' until the end of your next turn' : ' this turn'}`,
  // v1.162
  xCapMark: () => 'with a limit on X', predation: () => 'create a 4/4 Beast for each creature your opponents control; each Beast fights a different one', payRedDamage: () => 'you may pay any amount of red mana to deal that much damage to any target', dragonhawk: (e) => `exile the top ${many(e)} cards; play them until your next end step, then 2 damage to each opponent for each one still exiled`,
  exileUntilPut: (e) => `exile cards from the top of your library until you find ${e.n === 1 ? 'a' : many(e)} ${e.filter} card${e.n === 1 ? '' : 's'}; put ${e.n === 1 ? 'it' : 'them'} onto the battlefield${e.orHand ? ' or into your hand' : ''}`, exileTopEachPlay: () => "exile the top card of each opponent's library face down; you may play those cards", reanimateTotalPower: (e) => `return creature cards with total power ${e.max} or less from your graveyard to the battlefield`,
  castGyFree: (e) => `you may cast a ${e.filter} card with mana value ${e.maxCmc} or less from your graveyard for free`, regrowBalemurk: () => 'you may return a non-Avatar creature or a planeswalker card from your graveyard to your hand', everywhereToken: () => 'create a tapped land token that is every basic land type', featherToken: () => 'create a Feather token that can return a Phoenix from your graveyard',
  // v1.161
  copyAllMine: () => 'copy all spells you control, then all your other abilities waiting to resolve', benthicToken: () => "choose a creature of each opponent; create a colorless Eldrazi copy of one of them with all their power and toughness added together", exileCastForLife: () => 'that player exiles cards from the top of their library until a nonland card; you may cast it by paying life equal to its mana value',
  makeKaldra: () => 'if you control the Helm, Sword and Shield of Kaldra, create Kaldra (legendary 4/4 Avatar) and attach all three', manifestHands: (e) => `each target player manifests ${e.n} cards from their hand; draw a card for each`, exileHandDraw: (e) => `you may exile your hand to draw ${e.n} cards`,
  mindbend: () => 'target opponent reveals their hand; you choose a nonland card with mana value 3 or less and a card with mana value 4 or greater; they discard them', gyCastCreatures: () => 'you may cast the creature cards in your graveyard this turn', blitzGrant: () => 'it gains haste and "When this creature dies, draw a card"',
  // v1.160
  returnAllExiledWith: (e) => `each player returns to ${e.dest === 'hand' ? 'their hand' : 'the battlefield'} all cards they own exiled with this`, fadeAll: () => 'put a fade counter on each permanent with fading you control', tapTheirs: (e) => `that player taps ${many(e)} untapped artifacts, creatures or lands they control`,
  burstToken: () => 'create a green Saproling token whose size is the number of fade counters on this', destroyMade: () => 'destroy all tokens made by this', millHalf: (e) => `${whoText(e) || 'you'} mills half their library, rounded ${e.up ? 'up' : 'down'}`, dmgDefending: (e) => `that creature deals ${e.n} damage to the player it's attacking`,
  exileOwnUntil: () => 'exile any number of your other nonland permanents until this leaves the battlefield', tapOwnAny: () => 'tap any number of untapped creatures you control', zadaCopy: () => 'copy that spell for each other creature you control it could target, one for each', grislySigil: () => 'deal 1 damage to target creature or planeswalker and gain 1 life; 3 and 3 instead if it was dealt noncombat damage this turn',
  squadTokens: () => 'create a token copy of this for each time its squad cost was paid', oppChoice: (e) => (e.act === 'destroy' ? `an opponent chooses another ${describeTarget(e.spec).replace(/^target /, '')} to destroy` : `an opponent chooses another ${describeTarget(e.spec).replace(/^target /, '')} to be dealt ${e.n} damage`),
  unlessDamage: (e) => `${explainEffect({ ...e.effect, target: e.target })}, unless its controller takes ${e.n === 'x' ? 'that much' : e.n} damage instead`, flipAgain: (e) => `destroy ${describeTarget(e.target)}, unless you pay ${e.cost.toUpperCase()} and flip again`, tuckAll: (e) => `put all ${e.what} on the bottom of their owners' libraries`,
  // v1.158
  exploited: () => 'it exploits that creature', damagePlayerAndBoard: (e) => `deals ${num(e.n)} damage to ${describeTarget(e.target)} and each creature${e.pw ? ' and planeswalker' : ''} they control`,
  spreadLike: (e) => `${explainEffect({ ...e.effect, target: e.target })}, and the same for every other one that ${e.by === 'color' ? 'shares a color with it' : 'has the same name'}`,
  // v1.110 (Captain America deck)
  returnSelfAttacking: () => 'return this card from your graveyard to the battlefield tapped and attacking',
  copyCountersToSelf: () => 'put the same number and kind of counters on this card',
  enterBonus: (e) => `if a ${e.subtype} enters this way, it gets ${e.n} extra +1/+1 counter${e.n === 1 ? '' : 's'}`,
  destroyChosen: () => 'destroy the chosen permanents',
  scarletWitch: (e) => `exile the top ${e.n} cards of your library face down, then you may cast a ${e.filter} spell from among the cards exiled with this card for free`,
  returnDiedToHand: () => 'return the card that died to its owner\'s hand',
  returnDiedToBf: () => 'return the creature that died to the battlefield under its owner\'s control',
  auraBackAtEnd: () => 'at the next end step, this Aura returns to the battlefield attached to that creature',
  heroicSacrifice: () => 'until end of turn, all damage that would be dealt to you and your creatures is dealt to the chosen creature instead; when it dies this turn, its counters move to a creature you control and you draw a card',
  tutorMany: (e) => `search your library for ${e.max >= 99 ? 'any number of' : 'up to ' + e.max} ${e.filter} cards${e.notSelf ? ' (not named this card)' : ''}${e.distinct ? ' with different names' : ''} and put them ${e.dest === 'battlefield' ? 'onto the battlefield' : 'into your hand'}, then shuffle`,
  regrowMany: (e) => `return up to ${e.max} ${e.filter.split('|').join(' and/or ')} cards from your graveyard to your hand`,
  bounceTotalMv: (e) => `return any number of nonland permanents with total mana value ${e.max} or less to their owners' hands`,
  skipUntapPlayer: () => 'the target player skips their next untap step',
  popAttack: () => 'copy one of your creature tokens; the copy enters tapped and attacking', sculpture: () => 'create a Sculpture as big as the number of Sculptures you control', flamerush: () => 'copy another attacking creature; the copy attacks and is exiled at end of combat', tahngarth: () => 'if it is tapped, you may let that opponent attack someone with it until end of combat', fireflux: () => 'you may exile another attacker to put the next creature card from your library onto the battlefield attacking', protOpps: () => 'it gains protection from your opponents until end of turn', fogMe: () => 'prevent all combat damage to you this turn',
  onDieAct: (e) => (e.act === 'xp' ? 'if it dies this turn, you get an experience counter' : 'if one of them dies this turn, populate'), tectonic: () => 'each player with the most lands sacrifices two', odric: () => 'you choose how creatures block this combat', alesha: (e) => `return a creature card with power ${e.n} or less, tapped and attacking`, garna: () => 'return the creature cards that went to your graveyard this turn to your hand', warmonger: () => 'the creatures attacking your opponents gain menace',
  elixir: () => 'shuffle this and your graveyard into your library', lifeCast: () => 'you may pay life instead of mana for your next spell this turn', revival: (e) => `return up to one card of each permanent type from your graveyard; lose ${e.n} life for each`, colfenor: () => 'reveal the top card; a creature goes to your hand, you gain its toughness and lose its power in life', tivash: () => 'you may pay the life you gained this turn to create a flying Demon that big', yedora: () => 'you may return it face down as a Forest', trudge: () => 'if you gained life this turn, you may cast this from your graveyard', rmSelfMay: (e) => `remove a ${e.what} counter from this`,
  cowl: () => 'reveal the top card; a permanent may enter the battlefield, anything else may go to the bottom', rashmi: () => "exile the top card of the target's library and create a Treasure; you may cast that card, for free if it is cheap enough", masterCopy: () => 'your other artifacts become copies of it until end of turn', sahCopy: () => 'it becomes a copy of another artifact or creature of yours until end of turn', nightRing: () => 'put a night counter on this; at eight, remove them and create eight Replicated Rings', riseShine: () => 'it becomes an artifact creature with four +1/+1 counters', calamity: (e) => `exile cards from your library one by one; if their total mana value is ${e.n} or less, cast them for free`,
  celebrant: () => 'you may exert it: your other creatures untap and there is another combat phase', cultivator: () => 'you may discard any number of land cards; it gets that many +1/+1 counters and you draw that many cards', windingWay: () => 'choose creature or land; from your top four cards, those go to your hand and the rest to your graveyard', cactus: () => "it becomes a green Plant creature with reach, as big as your commander's mana value, until end of turn", broodmoth: () => 'it returns to the battlefield with a flying counter', roseRoom: () => 'the first two times each turn, create a Treasure; after that you may pay {X} to deal X damage to any target', stormSouls: () => 'return all your creature cards; each is a 1/1 Spirit with flying',
  echoAssault: () => 'for each player you attack, make a 1/1 copy of one of the attackers that also attacks them', preventDivide: (e) => `prevent the next ${e.n} damage, divided among the targets`, chant: () => 'prevent all damage from creatures this turn and gain that much life', cleansing: () => 'its owner puts it second from the top or on the bottom of their library', dragster: () => "you may cast an instant or sorcery from that player's graveyard for free", traft: () => 'the first time each turn a Human, the second time a flying Spirit, the third time a flying Angel', shieldSteal: () => 'you control it while it has a shield counter', nextConvoke: () => 'your next spell this turn has convoke',
  zurgo: (e) => `draw a card if it was attacking; otherwise each opponent loses ${e.n} life`, neriv: () => 'exile a card for each different token you control; you may play them in turns you attacked with a commander', redouble: () => 'copy each of your creature tokens that entered this turn; the copies attack and are sacrificed at the end', gixPay: () => 'its controller may pay 1 life to draw a card', gixExile: () => "exile the top X cards of the target's library; you may play them for free this turn", withinRange: () => 'each opponent loses life equal to the number of creatures attacking them', doubleTokensTurn: () => 'you create twice as many tokens this turn',
  graveReaver: () => 'put one of those creature cards onto the battlefield', tasigur: () => 'an opponent chooses a nonland card in your graveyard; it returns to your hand', meren: () => 'return a creature card: onto the battlefield if its mana value is at most your experience counters, otherwise to your hand', afterLoam: () => "take up to one creature card from each player's graveyard; they are also Zombies", conduit: () => 'you may cast a permanent card from your graveyard as your only spell this turn',
  kardur: () => "until your next turn, opponents' creatures must attack, and not you if able", riches: (e) => `draw a card; each other player may draw one; every card drawn deals ${e.n} damage to a random opponent of yours`, tormentor: (e) => `draw a card unless the target opponent sacrifices a creature or pays ${e.n} life`, debase: () => "put a creature card from the defending player's graveyard onto the battlefield under your control", scythe: () => 'each opponent discards a card; whoever discarded the highest mana value loses that much life', soulShatter: () => 'each opponent sacrifices their creature or planeswalker with the highest mana value',
  wildfire: () => 'a random player exiles an instant or sorcery card from their graveyard and you may cast a copy for free', boxIn: () => 'look at the top card of your library and exile it face down', boxOut: () => 'you may play your cards exiled with this until end of turn', marchAll: () => 'copy each of your artifact creatures', sanwell: () => 'exile the top six cards; you may cast a Vehicle or artifact creature from among them', scholar: () => 'search for a Plains card; it can enter tapped if an opponent has more lands, otherwise it goes to your hand', copyPaidExile: () => 'create a token copy of the exiled card; it is also an artifact',
  wreck: () => 'create a tapped Powerstone for each nonland card that went to their graveyard from the battlefield this turn', satchel: () => 'reveal the top card: a creature makes a Saproling, a land enters, anything else gains 2 life', fromAshes: () => 'destroy all nonbasic lands; their controllers may fetch that many basic lands', chooseDirection: () => 'choose left or right', warCadence: () => 'creatures can block this turn only if their controller pays {X} for each', witchHunt: () => 'a random opponent gains control of this',
  welder: () => 'its controller sacrifices the artifact and returns an artifact card from their graveyard to the battlefield', inciteRebellion: () => 'each player and each of their creatures take damage equal to the number of creatures that player controls', enchBane: () => 'the enchantment deals damage equal to its mana value to its controller unless they sacrifice it', readRunes: () => 'draw X cards; for each one, discard a card or sacrifice a permanent',
  dieSuspend: (e) => `exile it with ${e.n} time counters; it has suspend`, liquimetal: () => 'the target is also an artifact until end of turn', nextAffinity: () => 'your next spell this turn costs {1} less for each artifact you control', urn: () => 'if this is untapped, that player adds {C} for each artifact they control', humiliate: (e) => `opponents' creatures lose all abilities and are ${e.p}/${e.t} until end of turn`, untapSelfAnd: (e) => `untap this and all your ${e.sub}`,
  trialBounce: () => 'return every creature blocking it or blocked by it to its owner\'s hand', armory: () => 'you may attach any number of Equipment to this', exileOtherMade: () => 'exile the other tokens made with this', nab: () => 'gain control of that artifact until the end of your next turn',
  grandeur: () => "each player may discard their hand and draw cards equal to their greatest commander's mana value", mobRule: (e) => `gain control of all creatures with power ${e.n} or ${e.less ? 'less' : 'greater'} until end of turn`, predHour: () => "your creatures gain menace, and when they deal combat damage to a player you may play the top card of that player's library", predExile: () => "exile the top card of that player's library; you may play it with mana of any color",
  sinisterWaltz: () => 'choose three creature cards in your graveyard: two return to the battlefield at random, the other goes to the bottom of your library', tapSubAny: (e) => `you may tap any number of your ${e.sub}s`, countersTapped: () => 'put a +1/+1 counter on each of them', capriMove: () => 'you may choose which player it attacks', dredgeMire: () => 'each opponent chooses a creature card in their graveyard; you put them onto the battlefield', returnAllExiledWith: () => 'return each creature card exiled with this to the battlefield',
  finality: () => 'you may put two +1/+1 counters on your creature, then all creatures get -4/-4', nissaTop: () => 'look at the top card of your library; you may put a land, or a creature with a low enough mana value, onto the battlefield', nissaLands: () => 'those lands become 5/5 creatures with flying and haste until end of turn',
  aetherSnap: () => 'remove all counters from all permanents and exile all tokens', infernalOffer: (e) => (e.part === 1 ? 'you and an opponent you choose each sacrifice a creature and draw two cards' : 'you and an opponent you choose each return a creature card from your graveyards to the battlefield'),
  xathrid: (e) => `sacrifice another creature and each opponent loses life equal to its power; if you can't, tap this and lose ${e.n} life`, commit: () => "put the target into its owner's library second from the top", floodLand: () => 'put a flood counter on the land; it is also an Island', equipPrevToSelf: () => 'if it is an Equipment, attach it to this',
  windgraceDraw: () => 'draw a card, or two if you discarded a land', borderland: () => 'each player may discard a card to search for a basic land', gyrus: () => 'you may exile a weaker creature card from your graveyard to attack with a copy of it', huntingWilds: () => 'untap those Forests; they become 3/3 creatures with haste',
  realityScramble: () => 'put a permanent you own on the bottom of your library, then put the next card that shares a type onto the battlefield', xantcha: () => 'its controller loses 2 life and you draw a card', grudges: () => 'if you chose that opponent, change the target of their spell that targets you or your permanent',
  countersPerColor: () => 'put a +1/+1 counter on each target for each of its colors', jaredReturn: () => 'return a multicolored card from your graveyard to your hand; if it was all five colors, draw a card and create two Treasures',
  relicMana: (e) => `remove its ${e.kind} counters and add one mana of any color for each`, castUpToTotal: (e) => `exile the top ${e.n} cards; you may cast spells among them with total mana value up to ${e.total} for free`, tiller: () => 'untap that land, or tap a nonland permanent an opponent controls',
  giveBloodthirst: (e) => `it enters with ${e.n} more +1/+1 counters if an opponent was dealt damage this turn`, kindredCharge: () => 'copy each of your creatures of the chosen type; the copies have haste and are exiled at the next end step',
  bounty: () => 'put a bounty counter on the target; when it dies, its controller\'s opponents each draw a card and gain 2 life', bountyPaid: () => 'each opponent draws a card and gains 2 life', mindEater: () => 'that player exiles a card from their hand; you may play it while you have this',
  coppercoats: (e) => `create a ${e.token?.name} for each creature the target opponents control`, armTokens: () => 'you may attach an Equipment to each of those tokens', roarPump: (e) => `creatures attacking your opponents get +${e.n}/+0`, neyali: () => 'exile the top card of your library for each player attacked; you may play it on turns you attacked with a token',
  flurryCopy: () => 'copy that spell if it targets something; if not, draw a card', castCountered: () => 'you may cast the countered card for free', baralCast: () => 'you may cast a cheaper spell of the same card type from your hand for free; if you don\'t, create First Mate Ragavan with haste',
  flourish: () => 'if it was destroyed, its controller exiles cards until a nonland card and may cast it for free', giveForGood: (e) => `it gains "${e.trigger?.text}"`, copyNextCast: () => 'your next instant or sorcery this turn is copied',
  returnKilled: () => 'return each card destroyed this way to the battlefield under your control', tapOrToken: (e) => `its controller may tap it; if they don't, you create a ${e.token?.name} token`,
  retype: (e) => `change one of its creature types (in its text too) to ${e.sub}`, timothar: () => 'you may pay {1} and exile it to create a Bat that brings it back when it hits a player', batBack: () => 'sacrifice this and return the exiled card tapped',
  damageOrSac: (e) => `deal ${e.n} damage to the target opponent unless they sacrifice a creature`, thundermaw: () => 'deal 1 damage to each flying creature your opponents control and tap them',
  oversimplify: () => 'exile all creatures; each player gets a Fractal with +1/+1 counters equal to the power they lost', endCounters: (e) => `put ${e.n} +1/+1 counters on it at the next end step`,
  commandersInsight: () => 'the target player draws X cards, plus one for each time they cast a commander from the command zone', cutpurse: () => 'tokens your opponents would create this turn are created under your control instead',
  plainToHand: () => 'return a creature card with no abilities from your graveyard to your hand', turnEmblem: (e) => `this turn: ${e.text}`,
  creaturesUncounter: () => "your creature spells can't be countered this turn", fightGrothama: () => 'you may have it fight Grothama', drawPerDamageToMe: () => 'each player draws cards equal to the damage their sources dealt to this turn',
  loamShuffle: () => 'shuffle any number of cards from that player\'s graveyard into their library', drawPerTheirs: () => 'draw a card for each creature the two target players control',
  dragonsIn: (e) => `exile all your creatures and create a ${e.token?.name} token for each`, dragonsOut: (e) => `sacrifice your ${e.sub}s and return the exiled cards`,
  mirrorMatch: () => 'for each creature attacking you, make a token copy that blocks it; exile those tokens at end of combat', snakeform: (e) => `the target becomes a ${e.p}/${e.t} ${e.sub} with no abilities until end of turn`,
  syntheticDestiny: () => 'exile all your creatures; at the next end step reveal cards until you find that many creature cards and put them onto the battlefield',
  anyPlayerMay: () => 'any player may use this ability', freezeWhile: () => "those creatures don't untap while you control this",
  malfegor: () => 'discard your hand; each opponent sacrifices a creature for each card you discarded', joinForces: () => 'starting with you, each player may pay any amount of mana',
  eachPlayerToken: (e) => `each player creates X ${e.token?.p}/${e.token?.t} ${e.token?.name} tokens`, prevGetsToken: (e) => `the damaged player (or that permanent's controller) creates a ${e.token?.name} token`,
  warcraft: () => 'you choose which creatures attack and block this turn', bounceWhere: (e) => (e.except ? `return every creature that isn't a ${e.except.join(', ')} to its owner's hand` : "return your opponents' creatures with toughness up to the number of Islands you control to their owners' hands"),
  attackNextCombat: () => "the target attacks in its controller's next combat if able", stripTarget: () => 'remove all counters from the target', kaalia: (e) => `you may put a creature card (${e.subs.join(', ')}) from your hand onto the battlefield attacking that opponent`,
  prevIncubates: () => 'its controller incubates X, where X is its mana value', alsoArtifact: () => 'it becomes an artifact in addition to its other types',
  returnEachType: (e) => `return up to one card of each of these types from your graveyard to your hand: ${e.types.join(', ')}`,
  castFromTop: (e) => `look at the top ${e.n} cards of your library; you may cast one ${e.filter} with mana value up to this creature's power for free, and the rest go to the bottom`,
  copyTokenMore: (e) => `copy the target token (twice if it's a ${e.sub})`, frugivore: () => 'create a Food; you may exile three cards from your graveyard to do it again',
  cacheGrab: (e) => `you may take a permanent card from the milled cards; create a Food if you control a ${e.sub} or took one`,
  massacreExcept: (e) => `every creature that isn't a ${e.subs.join(', ')} gets -1/-1 for each of those you control`, wheelMay: (e) => `each player may discard their hand and draw ${e.n} cards`,
  mirrorweave: () => 'every other creature becomes a copy of the target until end of turn', manifoldInsights: () => 'reveal ten cards; each opponent chooses a different nonland card for your hand, the rest go to the bottom',
  distributeAmong: (e) => `split X +1/+1 counters among any number of ${e.sub} creatures`, serpentPact: () => 'choose a creature type; the target player draws and loses life equal to the number of those creatures they control',
  rootsReturn: (e) => `return a land or ${e.sub} card from your graveyard to your hand; if you can't, draw a card`, exileDeadWith: () => 'exile that card with this',
  castOneExiled: (e) => `you may cast one ${e.filter} card exiled with this, this turn`,
  exiledWithBack: () => 'put the cards exiled with this onto the battlefield under their owners\' control',
  landCreature: (e) => `that land becomes a 0/0 ${e.sub} creature with haste that's still a land`,
  cmdToBf: () => 'put this onto the battlefield from the command zone (no commander tax)', notInCombat: () => 'not during combat',
  exchangeTwo: () => 'two creatures change controllers', flickerform: () => 'exile the enchanted creature and its Auras; they return together at the next end step',
  sacSmallTokens: () => 'sacrifice any number of creatures with base power or toughness 1 or less, and make a token for each',
  stripCounters: () => 'remove all counters from a permanent or an opponent', nextSpellLess: () => 'your next spell this turn costs {1} less for each counter removed',
  processN: (e) => `you may put ${e.n} exiled cards your opponents own into their graveyards; if you don't, stop here`,
  sufferPast: () => 'exile X cards from a player\'s graveyard; they lose 1 life and you gain 1 life for each',
  planarNothing: () => "nothing happens (this isn't a Planechase game)", hawkHome: (e) => `if that player has more lands than you, return this to your hand and you may put a ${e.filter} card onto the battlefield tapped`,
  lureAttacks: () => 'on that opponent\'s next turn, their creatures attack this planeswalker if able', hexproofYou: () => 'you gain hexproof until end of turn',
  gyManyTurn: (e) => `you may cast ${e.filter} spells from your graveyard this turn`, basePtEot: (e) => `the target has base power and toughness ${e.p}/${e.t} until end of turn`,
  dawnbreak: () => 'you choose a creature card in an opponent\'s graveyard, they choose one in yours, and you may return both', graveSifter: () => 'each player names a creature type and returns any number of those cards from their graveyard to their hand',
  waveOfVitriol: () => 'each player sacrifices all artifacts, enchantments and nonbasic lands, then may find a basic land for each land lost',
  typeLoot: () => 'you may draw a card for each other creature you control that shares a creature type with this; if you do, discard a card',
  landsBehind: (e) => `if an opponent has more lands than you, you may put a ${e.filter} card from your library onto the battlefield tapped (up to ${e.times} times)`,
  castDiscarded: () => 'you may exile one of those nonland cards from your graveyard and cast it this turn',
  spiritReturn: (e) => `return an artifact, creature or non-Aura enchantment card with mana value ${e.maxMv} or less from your graveyard to the battlefield as a 1/1 flying Spirit with a finality counter`,
  castExiledWith: () => 'choose a card exiled with this; you may cast it this turn for free, then it goes to the bottom of its owner\'s library',
  copyLeftGy: () => 'this may become a copy of an artifact or creature card that just left your graveyard, until end of turn',
  votesMillBurn: (e) => `mill a card for each ${e.opt} vote, then deal damage to each opponent equal to the total mana value of those cards`,
  flashNextType: () => 'you may cast your next spell of the chosen type this turn as though it had flash',
  gySelfTop: () => 'put this card from your graveyard on top of your library',
  exilePutWith: () => 'exile the creature this card put onto the battlefield',
  exileItSelfHand: () => "exile that creature card, then return this to its owner's hand",
  gyAllToHand: (e) => `return all ${e.filter} cards from your graveyard to your hand`,
  destroySubject: () => 'destroy that creature',
  countersForExiled: () => 'put a +1/+1 counter on target attacking creature for each nonland card exiled this way',
  gyShuffleChosen: () => 'shuffle any number of cards from your graveyard into your library',
  allHitSelf: () => 'each creature deals damage to itself equal to its power',
  paragonDies: () => 'exile this and you gain 2 life',
  phaseOut: () => "the target permanent phases out (it's treated as though it doesn't exist until its controller's next untap step)",
  bounceSharedType: () => 'you may return another permanent you control that shares a card type with it to your hand',
  eotSubtype: (e) => `this card becomes a ${e.sub} until end of turn`,
  hofriCopy: (e) => `create a token copy of that creature that's also a ${e.sub}; when the token leaves, the exiled card goes to its owner's graveyard`,
  exileOnDies: () => 'that creature gains "When this creature dies, exile it"',
  exileReturnTransformed: () => 'exile this card, then return it transformed',
  okagachi: () => 'the defending player picks a nonland card in your graveyard; it returns to your hand and this creature gets +X/+0 (X = its mana value)',
  tap: (e) => `tap ${whoText(e)}`, untap: (e) => `untap ${whoText(e)}`, noop: () => 'nothing (this part is ignored)',
  ringTempts: () => 'the Ring tempts you: the Ring gains its next ability (up to 4) and you choose a creature you control as your Ring-bearer',
  restrictLastMana: (e) => `that mana can only be spent to cast ${e.only} spells`,
  playHideaway: () => 'you may play the card exiled with this permanent without paying its mana cost',
  subjectCountersToSelf: () => 'put the counters that creature had on this permanent',
  moveCountersFromSelf: () => 'move all counters from this permanent onto the target creature',
  copyEachTokenAll: () => 'for each token you control, create a token that\'s a copy of it',
  venture: () => 'venture into the dungeon: enter a dungeon (Lost Mine of Phandelver, Dungeon of the Mad Mage or Tomb of Annihilation) or move to its next room, and do what the room says',
  punishEach: (e) => `each player loses ${e.n} life unless they ${e.pay === 'discard' ? 'discard a card' : 'sacrifice an artifact, a creature, or a land'}`,
  oubliette: () => 'discard a card and sacrifice an artifact, a creature, and a land',
  madWizard: () => 'draw three cards and reveal them; you may cast one of them without paying its mana cost',
  // v1.154
  sacAllYours: (e) => `sacrifice all ${e.filter}s you control`,
  payXDraw: () => 'you may pay {X}, up to the life you just gained; if you do, draw X cards',
  kodama: () => 'you may put a permanent card with the same or lower mana value from your hand onto the battlefield (not for a permanent this ability put there)',
  payTakeMilled: (e) => `you may pay ${e.cost} and ${e.life} life to put one of the milled cards into your hand`,
  revealHandOrTop: () => 'reveal a card from your hand or the top of your library; a creature card goes onto the battlefield',
  selectiveObliteration: () => "each player chooses a color, then every permanent that isn't colorless or only its controller's color is exiled",
  tutorGy: (e) => `search your library and graveyard for ${e.named ? `a card named ${e.named}` : `a ${e.filter || ''} card`}${e.maxMv != null ? ` with mana value ${e.maxMv === 'x' ? 'X' : e.maxMv} or less` : ''} and put it ${e.dest === 'hand' ? 'into your hand' : 'onto the battlefield'}`,
  exileSelfGy: () => 'exile this card from your graveyard',
  tokenPerChosen: (e) => `create a ${e.kind} token for each creature you control of the chosen type`,
  behold: (e) => `behold a ${e.sub} (choose one you control or reveal one from your hand)`,
  untapFound: () => 'untap the land you just found',
  modularMove: () => 'put its +1/+1 counters on a target artifact creature', graftMove: () => 'move a +1/+1 counter from this onto that creature', unearth: () => 'return this card to the battlefield with haste; exile it at the next end step or if it would leave',
  embalm: (e) => `create a Zombie token copy of this card${e.eternal ? ' that is 4/4' : ''}`,
  becomePerm: (e) => `${e.need ? `if this is a ${e.need}, it` : 'this'} becomes a ${e.types}${e.pt ? ` with base power and toughness ${e.pt.join('/')}` : ''}${e.keywords?.length ? ` and has ${e.keywords.join(', ')}` : ''}${e.gain ? ' with a new ability' : ''} for good`,
  ringLose: (e) => `that player loses the game if the Ring has tempted you ${e.n} or more times; otherwise the Ring tempts you`,
  losePerGyCreature: () => 'each opponent loses 1 life for each creature card in their graveyard', oddEvenNoBlock: () => "choose odd or even: creatures with such a mana value can't block this turn",
  backupGrant: () => 'if that is another creature, it gains the abilities below until end of turn',
  unmorph: () => 'turn this card face up',
  baseXAll: (e) => `creatures you control have base power and toughness X/X${e.allTypes ? ' and every creature type' : ''} until end of turn`,
  eachCreatureHitsCtl: (e) => `each creature deals ${e.n} damage to its controller`,
  tokenPerDied: (e) => `for each permanent destroyed this way, its controller creates a ${e.token?.p}/${e.token?.t} ${e.token?.name || ''} token`,
  tokenOthers: (e) => `each player except the target creates a ${e.token?.p}/${e.token?.t} ${e.token?.name || ''} token`,
  rampWho: (e) => `${{ each: 'each player', eachOpponent: 'each opponent', prevController: "that land's controller" }[e.who] || 'the target player'} searches for a basic land and puts it onto the battlefield${e.tapped ? ' tapped' : ''}`,
  livingDeath: () => 'each player exiles the creature cards in their graveyard, sacrifices their creatures, then puts the exiled cards onto the battlefield',
  gyAllToHand: (e) => `return all creature cards with power ${e.maxPower} or less from your graveyard to your hand`,
  exileTopHalf: () => 'the target opponent exiles the top half of their library',
  exiledToHand: () => "return the exiled card to its owner's hand",
  returnExiledNow: () => 'the exiled creature returns to the battlefield under your control',
  cutDeal: () => 'each opponent draws a card, then you draw a card for each opponent who did',
  tokenUnlessSac: (e) => `for each opponent, you create a ${e.token?.p}/${e.token?.t} ${e.token?.name || ''} token unless that player sacrifices a ${e.filter}`,
  pumpEquippedOrNamed: (e) => `the equipped creature or a creature you control named ${e.name} gets ${e.p}/${e.t} until end of turn`,
  selfToBottom: () => "put this card on the bottom of its owner's library",
  redirect: () => 'change the target of a spell that has a single target (to another legal target)',
  extraLandManaEot: (e) => `until end of turn, whenever a player taps a ${e.sub} for mana, they add an additional {${e.color}}`,
  returnOwnedExile: (e) => `return all ${e.filter || ''} cards you own in exile to the battlefield${e.tapped ? ' tapped' : ''}`, // v1.147
  returnExiledWith: (e) => `put a ${e.filter || ''} card exiled with this permanent onto the battlefield under your control${e.tapped ? ' tapped' : ''}${e.counters ? ` with ${e.counters} additional +1/+1 counters` : ''}`,
  imprintHand: (e) => `you may exile a ${e.filter ? e.filter + ' ' : ''}card from your hand (this permanent remembers it)`,
  pumpOrShrink: (e) => `the target creature gets +${e.p}/+${e.t} or -${e.p}/-${e.t} until end of turn (your choice)`,
  emblem: (e) => `you get an emblem: ${e.text}`,
  mergeToken: (e) => `create ${e.name}, a legendary ${e.p}/${e.t} token${(e.keywords || []).length ? ` with ${e.keywords.join(', ')}` : ''} that has all triggered abilities of the cards exiled to pay the cost`,
  draw: (e) => { const n = many(e); const c = n === '1' ? 'a card' : `${n} cards`; return `${e.discardFirst ? 'each player discards their hand; ' : ''}${e.who === 'you' || !e.who ? 'you draw' : whoText(e) + ' draws'} ${c}`; },
  damage: (e) => e.perOppType ? `damage to each opponent equal to the number of ${e.perOppType}s that player controls` : `${many(e)} damage ${e.divided ? `divided as you choose among ${whoText(e)} (the game splits it to destroy what it can, the rest to a player)` : `to ${whoText(e) || 'the target'}`}${e.fromSubject ? ' (dealt by that creature)' : ''}`,
  destroy: (e) => `destroy ${whoText(e)}`, exile: (e) => `exile ${whoText(e)}`, bounce: (e) => `return ${whoText(e)} to its owner's hand`,
  counters: (e) => `put ${many(e)} ${e.kind === 'm1m1' ? '-1/-1' : '+1/+1'} counter(s) on ${e.who === 'targetPlayerGroup' ? `each of ${describeFilter(e.filter)} the target player controls` : e.who === 'group' ? `each of ${describeFilter(e.filter)}` : whoText(e)}`,
  sacUnlessBounce: (e) => `sacrifice this unless you return ${e.what} you control to its owner's hand`,
  perOppAct: (e) => e.act === 'reanimate' ? "for each opponent, put up to one creature card from that player's graveyard onto the battlefield under your control" : `for each ${e.everyone ? 'player' : 'opponent'}, ${{ destroy: 'destroy', exile: 'exile', bounce: "return to its owner's hand", tap: 'tap', goad: 'goad', stealEOT: 'gain control (until end of turn) of', steal: 'gain control of', damage: `deal ${num(e.n)} damage to` }[e.act]} up to one ${describeFilter(e.filter).replace(/s$/, '')} that player controls${e.untilLeaves ? ', until this leaves the battlefield' : ''}`,
  untapUpTo: (e) => `untap up to ${num(e.n)} ${e.what}s`,
  tapOrUntap: (e) => `tap or untap ${whoText(e)} (your choice)`,
  exileNamed: (e) => `${e.may ? 'you may ' : ''}exile ${e.self ? 'this and ' : ''}${(e.names || []).join(', ')}${e.needAll ? ' (only if you control all of them)' : ''} (the next part only happens if you do)`,
  exileOwnGy: (e) => `exile ${num(e.n)} ${e.filter ? e.filter + ' ' : ''}card(s) from your graveyard (the next part only happens if you do)`,
  token: (e) => `create ${many(e)} ${e.p ? `${e.p}/${e.t} ` : ''}${e.name || e.kind || ''} token(s)${(e.keywords || []).length ? ` with ${e.keywords.join(', ')}` : ''}${e.tapped ? ', tapped' : ''}${e.attacking ? ' and attacking' : ''}`,
  gainLife: (e) => `${whoText(e) || 'you'} gain ${/^@subject/.test(e.n) ? "life equal to that creature's " + (e.n === '@subjectToughness' ? 'toughness' : 'power') : many(e) + ' life'}`,
  loseLife: (e) => `${whoText(e) || 'you'} lose ${many(e)} life${e.unlessDiscard ? ' unless they discard a card' : ''}`, poison: (e) => `${whoText(e) || 'that player'} gets ${many(e)} poison counter${e.n === 1 || e.n === '1' ? '' : 's'} (10 poison counters and a player loses)`, loseHalf: (e) => `${whoText(e)} loses half their life, rounded up`,
  scry: (e) => `${e.who === 'target' ? 'the target player scries' : e.surveil ? 'surveil' : 'scry'} ${num(e.n)}${e.thenDraw ? `, then ${e.who === 'target' ? 'draws' : 'draw'} ${num(e.thenDraw)} card(s)` : ''}`, mill: (e) => `${whoText(e) || 'you'} mill${e.who === 'you' || !e.who ? '' : 's'} ${many(e)} card(s)`,
  pump: (e) => {
    const bits = [];
    if (e.p !== '+0' || e.t !== '+0') bits.push(`${e.p}/${e.t}`);
    const kws = (e.keywords || []).map((k) => (k.startsWith('prot:') ? `protection from ${PROT[k.slice(5)]}` : k === 'cantblock' ? "can't block" : k === 'unblockable' ? "can't be blocked" : k === 'noabilities' ? 'loses all abilities' : k.replace(/^annihilator:/, 'annihilator ')));
    if (kws.length) bits.push(kws.map(kwWords).join(', '));
    if (e.kwSrc) bits.push(e.kwSrc === 'mustblock' ? 'blocks this card this turn if able' : "can't block this card this turn");
    if (e.choice) bits.push(`one of ${e.choice.join(' / ')} (chosen on resolution)`);
    if (e.protChoice) bits.push('protection from a colour chosen on resolution');
    return `${whoText(e)}: ${bits.join(' + ') || 'nothing'} ${e.whileSrc ? 'for as long as you control this permanent' : e.dur === 'next' ? 'until your next turn' : 'until end of turn'}`;
  },
  pumpAll: (e) => `all creatures get ${e.p}/${e.t} until end of turn`, pumpOpp: (e) => `creatures your opponents control get ${e.p}/${e.t} until end of turn`,
  pumpChosen: (e) => `creatures ${e.all ? '' : 'you control '}of the chosen type get ${e.p}/${e.t}${(e.keywords || []).length ? ` and ${e.keywords.join(', ')}` : ''} until end of turn`,
  pumpNotChosen: (e) => `creatures that aren't of the chosen type get ${e.p}/${e.t} until end of turn`, pumpDefending: (e) => `creatures the defending player controls get ${e.p}/${e.t} until end of turn`,
  setBase: (e) => `${whoText(e)} has base power and toughness ${e.p}/${e.t} until end of turn`, kwCounter: (e) => `put a ${e.kw} counter on ${whoText(e)}`,
  multCounters: (e) => `multiply the +1/+1 counters on ${whoText(e)} by ${e.mult}`, monstrosity: (e) => `monstrosity ${e.n}: if not monstrous yet, +${e.n} counters and becomes monstrous`,
  adapt: (e) => `adapt ${e.n}: ${e.n} +1/+1 counters if it has none`, bolster: (e) => `bolster ${num(e.n)}: counters on your creature with the least toughness`, amass: (e) => `amass ${cap(e.sub)} ${num(e.n)}`,
  levelUp: (e) => `level up to level ${e.to}`, proliferate: () => 'proliferate (one more of each counter on any number of permanents/players)', incubate: (e) => `incubate ${many(e)} (an Incubator token you can turn into a Phyrexian)`,
  energy: (e) => `you get ${e.n} energy`, experience: (e) => `you get ${e.n} experience counter(s)`, monarch: () => 'you become the monarch', populate: () => 'populate (copy a creature token you control)', explore: (e) => `${whoText(e) || 'it'} explores`,
  connive: (e) => `${whoText(e) || 'it'} connives (draw, discard, +1/+1 counter if a nonland was discarded)`, discover: (e) => `discover ${num(e.n)}`, manifest: (e) => (e.forPrev ? 'its controller manifests the top card of their library' : 'manifest the top card of your library'),
  role: (e) => `create a ${cap(e.role)} Role token attached to ${whoText(e)}`, goad: (e) => (e.ofThat ? 'goad each creature that player controls' : e.all ? "goad all creatures you don't control" : `goad ${whoText(e)}`),
  dig: (e) => `look at the top ${num(e.n)} cards, take ${e.take || 1}${e.filter ? ` ${e.filter}` : ''} (to ${e.dest || 'hand'}), the rest ${e.rest || 'to the bottom'}`,
  lookTop: (e) => `look at the top ${num(e.n)} cards of your library`,
  counterPerColor: (e) => `for each color, put a +1/+1 counter on a ${e.subtype} you control of that color`, winIfFive: () => 'if five different ones got counters this way, you win the game',
  manaShortDrain: () => 'if less mana was spent on that spell than its mana value, the target opponent loses the difference', doubleCounters: () => 'double the number of +1/+1 counters on each of those creatures', doubleCountersAll: () => 'double the number of +1/+1 counters on each creature you control',
  doublePT: (e) => `double the power${e.both ? ' and toughness' : ''} of ${e.who === 'yours' ? `each ${e.subtype ? cap(e.subtype) + ' ' : ''}creature you control` : e.who === 'self' ? 'this creature' : 'the target creature'} until end of turn`,
  nextUncounterable: () => "the next spell you cast this turn can't be countered", rollDie: (e) => `roll ${e.n && e.n !== 1 ? e.n : 'a'} d${e.sides}${e.keep === 'high' ? ' and keep the highest' : e.n && e.n !== 1 ? ' (the result is the total)' : ''}${e.addCount ? ` and add the number of ${e.addCount}` : ''} (results are logged)`,
  flipCoin: (e) => (e.until ? 'flip a coin until you lose a flip' : e.perOpp ? 'flip a coin for each opponent' : `flip ${e.n === 1 || e.n == null ? 'a coin' : num(e.n) + ' coins'}`) + ' (each flip is a fair 50/50, logged)',
  perOppFlip: (e) => `for each flip you ${e.won ? 'won' : 'lost'}, deal ${e.n} damage to the opponent that flip was for`,
  // v1.163
  vowKeep: () => "each player keeps one creature with a vow counter and sacrifices the rest; those creatures can't attack you while they have the counter",
  advokist: (e) => `each player may put ${num(e.n)} +1/+1 counters on a creature they control; if they do, their creatures can't attack you until your next turn`,
  lendAttached: () => 'that player gains control of the equipped creature until end of turn, and it untaps', thresholdMark: () => 'check threshold (seven or more cards in your graveyard)', buryFromLib: (e) => `search ${whoText(e)}'s library for up to ${e.n} ${e.filter} cards and put them into their graveyard`, returnDied: (e) => e.all ? 'with threshold, return the cards in your graveyard destroyed this way to the battlefield' : `return a creature card that died this way to the battlefield under your control; it's also a black ${cap(e.sub)}`,
  drawOrMillDamage: (e) => `the target opponent may let you draw ${num(e.n)}; otherwise you mill ${num(e.mill)} and they're dealt damage equal to those cards' total mana value`,
  moveOneCounter: (e) => (e.part === 'from' ? `choose what to take a counter from: ${whoText(e)}` : `move one counter from it onto ${whoText(e)}`),
  countConvoked: (e) => `put a ${e.kind === 'p1p1' ? '+1/+1' : e.kind} counter on each creature that convoked this`, unlessCtlPays: (e) => `${e.effects.map((x) => explainEffect(x)).join(', ')} unless that creature's controller pays {${e.n}}`,
  forceAttack: (e) => `creatures ${e.who === 'target' ? 'the target player controls' : 'your opponents control'} attack this turn if able`, pumpAttackingOpps: (e) => `each other creature attacking one of your opponents gets ${e.p}/${e.t} until end of turn`,
  alsoIs: (e) => `it's also a ${COLOR[e.color]} ${cap(e.sub)}`, clearCounters: (e) => `remove all ${e.kind} counters from all permanents`, planarDie: () => 'roll the planar die (nothing happens outside Planechase)', abilityCostMore: (e) => `this ability costs {1} more for each ${e.forEach}`,
  // v1.164
  drawDiff: () => 'if that player has more cards in hand than you, draw the difference', serenity: (e) => `exile up to ${num(e.n)} other creatures and/or creature cards from graveyards`,
  playExiled: (e) => `you may ${e.castOnly ? 'cast' : 'play'} the exiled card${e.until === 'eot' ? ' this turn' : e.until === 'next' ? ' until the end of your next turn' : ' for as long as it stays exiled'}${e.anyMana ? ', with mana of any color' : ''}`,
  parley: () => 'each player reveals the top card of their library', forEachParley: (e) => `for each ${e.land ? 'land' : 'nonland'} card revealed: ${e.effects.map((x) => explainEffect(x)).join(', ')}`,
  tokenHasMark: (e) => `it has ${(e.keywords || []).join(', ')} and "${e.text}"`, auraToToken: () => 'if that enchantment is an Aura, you may attach it to the token', excavate: () => 'draw as many cards as you have in hand, then discard that many',
  millUntil: (e) => `${e.who === 'eachOpponent' ? 'each opponent' : e.who === 'each' ? 'each player' : 'that player'} puts cards from the top of their library into their graveyard until a ${e.land ? 'land' : 'nonland'} card`,
  exiledOneToGy: () => 'put a card exiled with this into its owner\'s graveyard', loseDiedOwn: () => 'each player loses 1 life for each of their creatures destroyed this way', attackerTaps: () => 'the attacking player may tap or untap a permanent',
  // v1.167
  watchTrig: (e) => `${e.who === 'attackers' ? 'your attacking creatures' : 'that creature'} ${e.keywords ? `gain${e.who === 'attackers' ? '' : 's'} ${e.keywords.join(', ')} and ` : ''}get${e.who === 'attackers' ? '' : 's'} a triggered ability ${e.combat ? 'this combat' : 'this turn'}`, asSource: () => 'the card that set this up does its effect',
  giveUntilNext: (e) => `until your next turn, your creatures have "${e.text}"`, exileGyCopy: () => 'exile a creature card with that mana value from your graveyard and create a changed token copy of it', wastewake: () => 'you and the defending player each discard a card or sacrifice a permanent; draw a card for each land lost that way',
  station: () => 'tap another untapped creature you control: this gets charge counters equal to its power',
  phaseProliferated: () => 'choose any of your permanents that got a counter this way: they phase out', counterChoice: () => 'put a +1/+1 counter or two charge counters on the target', animateArtifacts: (e) => `your noncreature artifacts become ${e.p}/${e.t} creatures until end of turn`, giveLostCounters: () => 'the target gets the counters it had', moveAllCounters: () => 'move any number of counters from the first target to the second', copyArtifactX: () => 'this becomes a copy of an artifact you control with mana value X',
  // v1.168
  glimpse: () => 'at the next end step, the ones you did not play go to your graveyard and you get a token for each', flashbackAll: () => 'instants and sorceries in your graveyard have flashback this turn for their mana cost', counterEntered: () => 'put a +1/+1 counter on each of your creatures that entered this turn; draw a card if that was two or more', timeDraw: (e) => `put a time counter on this, draw a card for each time counter, and sacrifice it at ${e.max}`,
  reselectAttack: (e) => `choose up to ${e.n} attacking creatures and change who they attack`, revealDrawOr: (e) => `you may reveal your top card and draw it if it's an ${e.what}; otherwise put ${e.n} +1/+1 counters on this`, letThemCast: () => 'the opponent whose turn it is may cast a spell from their hand for free: you copy it, or draw a card if they do not', turnTrig: (e) => `this turn, against the target opponent: ${e.text}`, noAttackMe: () => "creatures can't attack you until your next turn", copyAtTokenMark: () => 'the copy targets the new token',
  rad: (e) => `that player gets ${e.twice ? 'two rad counters for each attacking creature' : 'rad counters'}`, oppsDrawYou: () => 'each opponent draws a card, and you draw a card for each of those', returnOwnDraw: () => 'you may return a nonland permanent you own to your hand; if you do, draw a card', damageSelf: (e) => `this deals ${e.n} damage to itself`,
  noBlockFrom: () => "the target can't be blocked this turn by creatures of a player with the most life", livingLore: () => 'sacrifice this, then you may cast the exiled card for free',
  loamcraft: () => 'you may discard lands; for each one, return a nonland permanent card from your graveyard to your hand', landFromAnyGy: (e) => `put a land card from any graveyard onto the battlefield${e.tapped ? ' tapped' : ''} under your control`, keepLands: (e) => `each player keeps ${e.n} lands and sacrifices the rest`, landsHandGy: (e) => `put up to X lands from your hand or graveyard onto the battlefield${e.tapped ? ' tapped' : ''}`,
  loseCounters: () => 'each opponent loses all their counters', gyPick: (e) => `return ${e.may ? 'up to one' : 'one'} ${e.filter} card from your graveyard to your hand${e.ifSacd ? ' if you sacrificed a permanent this way' : ''}`, counterMine: (e) => `put a ${e.kind === 'shield' ? 'shield' : '+1/+1'} counter on a creature you control`,
  drawIfPower: (e) => `each player who controls a creature with power ${e.min} or greater draws a card`, countersNamed: () => 'put +1/+1 counters equal to its power on each of your creatures with the same name', kindredSummons: () => 'reveal cards until you find as many creatures of the chosen type as you control, and put them onto the battlefield',
  returnOfType: (e) => `return up to ${e.n} creature cards of the chosen type from your graveyard to the battlefield (all of them if it was foretold)`, keepOneOnTop: () => 'look at that many cards from the top of your library, keep one on top and put the rest on the bottom',
  // v1.166
  tokensInsteadMark: () => 'more tokens instead', counterBottomMark: () => 'the countered spell goes to the bottom of its owner\'s library', threshBfMark: () => 'with seven or more cards in your graveyard, onto the battlefield instead',
  tokensBecome: () => 'you may choose a token you control: your other tokens become copies of it', castEachGy: () => 'for each opponent, you may cast an instant or sorcery from their graveyard for free (then it\'s exiled)', destroyRest: () => 'choose up to one creature and destroy all the others',
  swapArmies: () => 'untap both armies; you and the target opponent swap all creatures until end of turn, and they have haste', vatOthers: () => 'put the other cards exiled with this into their owners\' graveyards', temptLands: () => 'put a land from your library onto the battlefield; each opponent may do the same, and you get one more for each who does',
  ricochet: () => 'you may choose new targets for an instant or sorcery spell, then copy it', peekExile: (e) => `look at the top ${num(e.n)} cards of the target opponent's library and exile one face down`, exiledOwnerToken: () => 'the exiled card\'s owner gets a token as big as that card\'s mana value',
  tempt: () => 'do it; each opponent may do the same, and you do it once more for each who does', tokensAtEach: () => 'for each opponent, create tokens that must attack that opponent this turn',
  preventAllYou: () => 'prevent all damage that would be dealt to you this turn', secretOpp: () => 'secretly choose an opponent',
  gyToBottom: () => 'a player puts their graveyard on the bottom of their library in a random order', chooseOpp: () => 'choose an opponent ("that player" afterwards)', becomeRenowned: () => 'this creature becomes renowned',
  sacAnyLands: () => 'sacrifice any number of lands', searchLandsN: () => 'search your library for that many land cards and put them onto the battlefield tapped',
  commanderToBf: () => 'you may put your commander from the command zone onto the battlefield (it has haste and goes back at the next end step)',
  giveSunburst: () => 'that spell gains sunburst (it enters with a +1/+1 counter for each color of mana spent on it)',
  distribute: (e) => `put ${num(e.n)} +1/+1 counters, split as you like, on up to ${num(e.target?.count || e.n)} target creatures`,
  tapAllOf: () => 'tap all creatures the target player controls', loseGame: () => 'the target player loses the game',
  animateSelf: (e) => `this card becomes a ${e.p}/${e.t} creature until end of turn`,
  moveCountersFromSelf: () => 'you may move any number of +1/+1 counters from this card onto your other creatures',
  searchOppLib: (e) => `search ${e.who === 'that' ? "that player's" : "the target player's"} library for ${e.upTo ? 'up to ' : ''}${num(e.n)} ${e.filter || 'any'} card(s) and ${e.dest === 'steal' ? 'put it onto the battlefield under your control' : 'exile them'}; they shuffle`,
  shuffleThat: () => 'that player shuffles their library',
  exileSameName: () => "exile every other card with that name from its owner's graveyard, hand and library, then they shuffle",
  levelCounter: () => 'put a level counter on this creature (its LEVEL bands give it new power/toughness and abilities)',
  exileUntilCast: (e) => `${e.who === 'you' ? 'exile cards from the top of your library' : "the target opponent exiles cards from the top of their library"} until a ${e.filter} card${e.maxMv != null ? ` with mana value ${e.maxMv === '@lesser' ? 'less than this card\'s' : '≤' + e.maxMv}` : ''}; you may cast it free${e.bottom ? ', the rest go to the bottom in a random order' : ''}`,
  tuck: (e) => e.nthX ? "put the target into its owner's library just beneath the top X cards" : e.shuffle ? `its owner shuffles the target into their library${e.ownerDraws ? `, then draws ${e.ownerDraws}` : ''}` : `put the target on ${e.top ? 'top' : 'the bottom'} of its owner's library`,
  gyToLibrary: (e) => `put ${e.upTo ? 'up to ' : ''}${num(e.n)} ${e.filter || ''} card(s) from ${e.opp ? "an opponent's" : e.own ? 'your' : 'a'} graveyard on ${e.top ? 'top' : 'the bottom'} of its owner's library`,
  exileDamagedThisWay: () => 'a creature dealt damage this way that would die this turn is exiled instead',
  prepare: () => 'this permanent becomes prepared (you may cast a copy of its spell; doing so unprepares it)',
  empowerJace: (e) => `put ${num(e.n)} loyalty counter(s) on your Jace token (first creating a blue Jace planeswalker token with "[-1]: Surveil 1" and "[-3]: Draw a card" if you have none)`,
  earthbend: (e) => `earthbend ${num(e.n)}: target land you control becomes a 0/0 creature with haste (still a land) with ${num(e.n)} +1/+1 counter(s); if it dies or is exiled it returns tapped`,
  handPick: (e) => `${e.who === 'that' ? 'that player' : e.who === 'eachOpponent' ? 'each opponent' : 'the target player'} reveals ${e.reveal != null ? num(e.reveal) + ' card(s) of their choice' : 'their hand'}; you ${e.may ? 'may ' : ''}choose a ${e.filter || 'any'} card${e.mv ? ` with mana value ${e.mv === '<=' ? '≤' : '≥'}${e.mvN}` : ''} from it${e.gy ? ' (or from their graveyard)' : ''} and they ${e.dest === 'exile' ? 'exile' : 'discard'} it`,
  discardHandOpt: (e) => (e?.must ? 'discard your hand' : 'you may discard your hand'), drawSpellColors: () => "if you did, draw a card for each of that spell's colors",
  champion: (e) => `exile another ${e.filter} you control, or sacrifice this card if you can't (it comes back when this card leaves)`,
  tempTop: () => 'until end of turn, you may look at the top card of your library any time and play cards from it', tempTopCitadel: () => 'spells cast this way cost life equal to their mana value instead of mana', takeLooked: () => 'put any number of the looked-at cards of the chosen type into your hand',
  revealUntil: (e) => `reveal until a ${e.filter} card, put it ${e.dest === 'battlefield' ? 'onto the battlefield' : 'into your hand'}, the rest ${e.rest === 'graveyard' ? 'into your graveyard' : 'on the bottom'}`,
  revealPut: (e) => `reveal cards and put the ${e.filter || 'matching'} ones ${e.dest === 'battlefield' ? 'onto the battlefield' : 'into your hand'}`,
  topToHandIf: (e) => `look at the top card; if it's a ${e.filter}${e.chosen ? ' of the chosen type' : ''}, put it ${e.toBattlefield ? 'onto the battlefield' : 'into your hand'}`,
  switchPT: (e) => `switch ${whoText(e)}'s power and toughness until end of turn`,
  selfHarm: (e) => `${whoText(e)} deals damage to itself equal to its power`,
  pumpTargetPlayer: (e) => `creatures the target player controls get ${e.p >= 0 ? '+' : ''}${e.p}/${e.t >= 0 ? '+' : ''}${e.t} until end of turn`,
  removeSelfCounter: (e) => `remove ${num(e.n)} ${e.kind} counter(s) from this card`,
  tutor: (e) => e.named ? 'search your library for a card with the same name as this card and put it into your hand' : `search your library for a ${e.filter} card and put it ${e.dest === 'battlefield' ? 'onto the battlefield' : 'into your hand'}`,
  ramp: (e) => `search for ${num(e.n)} ${e.filter}${e.orSub ? ` or ${e.orSub}` : ''} card(s) and put ${e.dest === 'battlefield' ? `onto the battlefield${e.tapped ? ' tapped' : ''}` : 'into your hand'}`,
  searchToGy: (e) => `search your library for a ${e.filter} card and put it into your graveyard`, prevRamp: () => "its controller may search for a basic land and put it onto the battlefield",
  destroySelf: () => 'destroy this permanent', exhume: () => 'each player puts a creature card from their graveyard onto the battlefield', devotionMana: () => 'choose a colour and add mana of it equal to your devotion to it',
  commanderToHand: () => 'put your commander into your hand from the command zone', keepN: (e) => `that player keeps up to ${num(e.n)} creatures and sacrifices the rest`, keepEachType: () => 'each opponent keeps one permanent of each permanent type and sacrifices the rest',
  lordVoid: (e) => `exile the top ${num(e.n)} cards of that player's library and put a creature card from among them onto the battlefield under your control`,
  sacIfFewGy: (e) => `if you have fewer than ${num(e.n)} creature cards in your graveyard, sacrifice a creature`, loseLostThisTurn: () => 'each opponent loses as much life as they already lost this turn',
  exileSubjectGy: () => 'exile that card from your graveyard', exileIfLeaves: () => 'if it would leave the battlefield, exile it instead', rebirth: () => 'until end of turn, if that creature dies it comes back tapped',
  necro: () => 'exile the top card of your library face down; it goes to your hand at your end step', animateDead: () => 'return a creature card from a graveyard to the battlefield under your control, enchanted by this (it gets -1/-0)',
  gifted2: () => 'find two different cards; an opponent picks which goes to your hand, the other goes to your graveyard', hailfire: () => 'X times: each opponent loses 3 life unless they sacrifice a nonland permanent or discard a card',
  impulse: (e) => (e.noPlay ? `exile the top ${num(e.n)} card(s) of your library` : `exile the top ${num(e.n)} card(s); you may play them this turn`), intetExile: () => 'exile your top card face down; you may play it free while this card stays',
  freeCast: (e) => `you may cast a ${e.filter || ''}spell with mana value ${e.max === 'x' ? 'X' : e.max} or less from your hand for free`.replace('a spell', 'a spell'),
  reanimate: (e) => `return target ${e.filter || 'creature'} card${e.maxCmc != null ? ` (mana value ≤${e.maxCmc})` : ''}${e.maxPow != null ? ` (power ${e.maxPow} or less)` : ''} from ${e.from === 'any' ? 'a' : 'your'} graveyard to ${e.dest === 'battlefield' ? 'the battlefield' : 'your hand'}`,
  returnSelf: (e) => `return this card to ${e.dest === 'battlefield' ? 'the battlefield' : "its owner's hand"}`, returnSelfGy: (e) => `return this card from your graveyard to ${e.dest === 'battlefield' ? `the battlefield${e.tapped ? ' tapped' : ''}` : 'your hand'}`,
  returnPrev: () => 'return that card to the battlefield under your control', returnExiled: () => 'return the exiled card to the battlefield', returnLand: () => 'return a land you control to its owner\'s hand',
  returnOnDeath: (e) => `choose ${whoText(e)}; if it dies this turn, return it to its owner's hand`, reviveDiedThisTurn: (e) => `return up to ${e.n} creature cards that died this turn to the battlefield`,
  exileGy: (e) => `exile ${e.upTo ? 'up to ' : ''}${e.n} ${e.filter || ''} card(s) from ${e.opp ? "an opponent's" : 'a'} graveyard`, exileAll: (e) => `exile all ${describeFilter(e.filter)}`,
  exileSelf: () => 'exile this card', exileSelfNow: () => 'exile this card', sacSelfNow: () => 'sacrifice this card', shuffleSelf: () => 'shuffle this card into its owner\'s library', shuffleSelfIntoLibrary: () => 'shuffle this card into its owner\'s library',
  flicker: (e) => `exile ${whoText(e)}, then return it to the battlefield${e.tapped ? ' tapped' : ''} under ${e.yours ? 'your' : "its owner's"} control${e.p1p1 ? ' with a +1/+1 counter on it' : ''}`,
  // v1.115: turn history effects
  untapAttackers: (e) => (e.now ? 'untap all attacking creatures' : 'untap all creatures that attacked this turn'),
  returnFromBfTurn: (e) => `return to your hand every ${e.what} card put into your graveyard from the battlefield this turn`,
  countersEntered: (e) => `put ${e.n} +1/+1 counter(s) on each ${e.what ? e.what + ' ' : ''}creature that entered${e.mine ? ' under your control' : ''} this turn`, chaosWarp: (e) => `${whoText(e)}'s owner shuffles it into their library and reveals the top card; a permanent card goes onto the battlefield`,
  destroyAll: (e) => `destroy all ${describeFilter(e.filter)}`, destroyNotChosen: () => "destroy all creatures that aren't of a chosen type", bounceAll: (e) => `return all ${describeFilter(e.filter)} to their owners' hands`,
  bounceOwn: (e) => `return a ${e.filter} you control to its owner's hand`, tapAllOpp: () => 'tap all creatures your opponents control', sacThenReanimate: (e) => `choose ${e.n} creature cards in your graveyard, sacrifice a creature, and if you do, return them to the battlefield${e.tapped ? ' tapped' : ''}`, revealCastShared: () => "reveal the top card of your library; if it's a creature card that shares a creature type with a creature you control, you may cast it for free, otherwise put it on the bottom", noMaxHandGame: () => 'you have no maximum hand size for the rest of the game', fog: (e) => (e.except?.length ? `prevent all combat damage this turn except from ${e.except.map((x) => x + 's').join(' and ')}` : e.creatures ? 'prevent all damage creatures would deal this turn' : 'prevent all combat damage this turn'),
  edict: (e) => `${whoText(e) || 'each opponent'} sacrifice${e.who === 'you' ? '' : 's'} a ${describeFilter(e.filter).replace(/s$/, '')}`, sacOwn: (e) => `sacrifice a ${e.filter}`,
  sacIt: () => 'sacrifice it', sacSubject: () => 'sacrifice that creature', sacSubjectDraw: () => "sacrifice that creature and draw cards equal to its power",
  discard: (e) => `${whoText(e) || 'you'} discard${e.who === 'you' || !e.who ? '' : 's'} ${many(e)} card(s)`, discardUnless: (e) => `discard ${e.n} cards unless you discard a ${e.filter} card`,
  discardColor: () => 'choose a colour; that player reveals their hand and discards every card of that colour',
  loot: (e) => (e.discardFirst ? `discard ${num(e.discard)}, then draw ${num(e.draw)}` : `draw ${num(e.draw)}, then discard ${num(e.discard)}`), wheelSelf: (e) => `discard your hand, then draw ${num(e.n)}`,
  windfall: (e = {}) => (e.minusOne ? 'each player discards their hand, then draws that many cards minus one' : '') || 'each player discards their hand, then draws as many as the most anyone discarded', windfallish: () => 'each player may shuffle their hand and graveyard into their library, then draws seven',
  brainstorm: (e) => `draw ${num(e.draw)}, then put ${num(e.put)} cards from your hand on top of your library`,
  counter: (e) => e.toHand ? `return target ${e.filter ? e.filter + ' ' : ''}spell to its owner's hand` : (`counter ${e.upTo ? 'up to one ' : ''}target ${e.filter || ''} spell`.replace('  ', ' ') + (e.unlessPay ? ` unless its controller pays ${e.unlessPay === 'x' ? '{X}' : e.unlessPay === '2x' ? 'twice {X}' : e.unlessPay === '@greatestPower' ? 'mana equal to the greatest power among your creatures' : `{${e.unlessPay}}`}` : '')), counterExileMark: () => 'a spell countered this way is exiled instead', copySpell: (e) => `copy target ${e.filter || ''} spell (new targets allowed)`.replace('  ', ' '),
  payOrStop: (e) => `you may pay ${e.cost}; the rest happens only if you do`, addMana: (e) => e.perPower ? `add {${e.perPower}} for each point of that creature's power` : e.colorsAmong ? 'add one mana of each color among permanents you control' : e.different ? `add ${e.n} mana of different colors` : `add ${(e.symbols || []).map((s) => `{${s}}`).join('') || (e.xFrom === 'attackingPower' ? 'X mana in any colors (X = total power of attacking creatures)' : e.only || e.any ? `${e.n} mana in any colors` : 'mana')}${e.only === 'spell' ? ', only for spells' : e.only ? `, only for ${e.only} spells` : ''}${e.keep ? ', kept until end of turn' : ''}`,
  extraLand: () => 'you may play an additional land this turn', putLand: () => 'you may put a land card from your hand onto the battlefield', putFromHand: (e) => `you may put ${e.filter && e.filter !== 'permanent' ? (/^[aeiou]/.test(e.filter) ? 'an ' : 'a ') + e.filter : 'a permanent'} card from your hand onto the battlefield${e.attacking ? ' tapped and attacking' : ''}`,
  exileWholeGy: (e) => `exile ${e.who === 'eachOpponent' ? "each opponent's graveyard" : e.who === 'each' ? 'every graveyard' : "the target player's graveyard"}`,
  tapXBoost: (e) => `you may tap any number (X) of untapped ${typeName(e.subtype)} you control; this gets +X/+0 until end of turn and deals X damage to the player or planeswalker it's attacking`,
  reselectAttack: () => 'you may choose a different player or planeswalker for the target attacking creature to attack (not its own controller)',
  fight: (e) => `${e.self ? 'this creature' : describeTarget(e.mine)} fights ${whoText(e)}`, bite: (e) => (e.eachOpp ? 'this creature deals damage equal to its power to each opponent' : `${e.self ? 'this creature' : describeTarget(e.mine)} deals damage equal to its power to ${whoText(e)}`),
  copyToken: (e) => `create a token copy of ${whoText(e)}${e.nonLegendary ? ' (not legendary)' : ''}`, copyForOthers: () => "each other player creates a token copy of it", shredderCopies: () => 'a tapped and attacking token copy of this card for each other opponent (sacrificed at end of combat)',
  tempCopy: (e) => `this card becomes a copy of ${e.fromFound ? 'the card found' : whoText(e)} until end of turn${e.addType ? ` (also an ${e.addType})` : ''}${e.keepName ? ', keeping its own name' : ''}${e.legendary ? ' and legendary' : ''}`, irmaCopy: (e) => `this card becomes a copy of ${whoText(e)} (keeping its name and this ability) and gets a +1/+1 counter`,
  tokenChoice: (e) => `create a ${(e.kinds || []).map(cap).join(' or ')} token (your choice)`, tokenPerOpp: (e) => `for each opponent, create a ${e.p}/${e.t} ${e.name} token${e.tapped ? ' tapped and attacking that player' : ''}`,
  atEnd: (e) => `${e.act === 'exile' ? 'exile' : 'sacrifice'} it at the next end step`,
  preventNext: (e) => `prevent the next ${num(e.n)} damage to ${whoText(e)} this turn`,
  exileIfDies: () => 'if that creature would die this turn, exile it instead',
  // v1.133 (nightly)
  exileGyAll: (e) => `exile all ${e.filter ? e.filter + ' ' : ''}cards from ${e.who === 'target' ? "target player's graveyard" : e.who === 'all' ? 'all graveyards' : e.who === 'opponents' ? "your opponents' graveyards" : e.who === 'you' ? 'your graveyard' : "that player's graveyard"}${e.exceptBasic ? ' (not basic lands)' : ''}${e.fromBfTurn ? ' that died this turn' : ''}`,
  homeward: () => 'each player gains control of all creatures they own',
  handToBottom: (e) => `${e.may ? 'you may ' : ''}put a card from your hand on the bottom of your library`,
  extraTurnLoseMark: () => 'you lose the game at the beginning of that extra turn\'s end step',
  animateTarget: (e) => `${describeTarget(e.target)} becomes a ${e.p}/${e.t} creature until end of turn${e.keywords?.length ? ` with ${e.keywords.join(', ')}` : ''}`,
  destroyThatCombatant: () => 'destroy the creature it blocked',
  removeAllCountersOf: (e) => `remove all ${e.kind === 'm1m1' ? '-1/-1' : e.kind === 'p1p1' ? '+1/+1' : e.kind} counters from ${e.target ? describeTarget(e.target) : e.onSelf ? 'this card' : 'it'}`,
  dmgMinusHand: (e) => `deal damage to that player equal to ${e.k} minus the number of cards in their hand`,
  bounceSelfEOC: () => 'return this card to its owner\'s hand at end of combat',
  sacSelfEOC: () => 'sacrifice this card at end of combat',
  nextISCopy: () => 'copy the next instant or sorcery spell you cast this turn',
  returnSelfEnduring: () => "if it was a creature, return it to the battlefield under its owner's control — it's an enchantment, not a creature",
  enduringMark: () => "it's an enchantment (not a creature)",
  exileDyingTurn: () => 'if a creature would die this turn, exile it instead',
  repeat: (e) => `${explainEffect(e.effect)}, ${num(e.n)} times`,
  delayedEnd: (e) => `at the next end step, ${e.act === 'hand' ? 'return it to its owner\'s hand' : e.act === 'battlefield' ? `return it to the battlefield${e.tapped ? ' tapped' : ''} under ${e.yours ? 'your' : 'its owner\'s'} control` : e.act === 'exile' ? 'exile it' : 'sacrifice it'}${e.self ? ' (this card)' : ''}`, attachSelfToCreated: () => 'attach this card to the token just created', transformSelf: () => 'transform this card', skullsporeToken: () => 'create a Fungus Dinosaur whose size is the total power of the creatures that died', ifExiledType: (e) => `if you exiled a ${e?.land ? 'land' : 'nonland'} card this way, more happens`, exiledWithToGy: () => 'put a card with mana value X exiled with it into its owner\'s graveyard', etali: () => 'exile cards from each library; cast any of the nonland ones for free', poisonThat: () => 'that player gets that many poison counters', ghaltaToken: () => 'create a tapped and attacking X/X Dinosaur with trample', putFromHandAny: (e) => `put any number of ${e?.filter || 'creature'} cards from your hand onto the battlefield`, dmgSubject: (e) => `it deals ${e?.n ?? ''} damage to that creature`, pumpIfSubjectSub: (e) => `if a ${e?.sub || 'creature'} was dealt damage this way, it gets ${e?.p}/${e?.t}`, becomeCopyKeep: () => 'it becomes a copy of another creature, keeping its name and this ability', tokenCopySelfArtifact: () => 'if it isn\'t a token, create a token copy of it that\'s also an artifact', ifCastFromHand: () => 'if you cast it from your hand, more happens', subjectDealsAmount: () => 'that creature deals that much damage to a target', rubble: () => 'return a creature card of the chosen type with a finality counter', wallify: () => 'each opponent\'s noncreature artifact becomes a 0/4 Wall while you control this', ignition: () => 'your creature deals damage equal to its power to each other creature and each opponent', dmgCtxPlayer: (e) => `it deals ${e?.n ?? 1} damage to that player`, timetwister: () => 'each player shuffles hand and graveyard into library and draws seven', lordPit: (e) => `sacrifice another creature; if you can\'t, it deals ${e?.n ?? 7} damage to you`, exileIfDiesTurn: () => 'if it would die this turn, exile it instead', whelp: () => 'if activated four or more times this turn, sacrifice it at the end step', powerSurge: () => 'it deals damage equal to that player\'s untapped lands at the start of the turn', natSelect: () => 'look at the top three cards of target player\'s library and reorder them (or shuffle)', forcefield: () => 'the next combat damage to you from an unblocked creature is reduced to 1', kudzu: () => 'destroy the land; its controller moves Kudzu to another land', earthbind: () => 'if it has flying, 2 damage to it and it loses flying', setColor: (e) => `target permanent becomes ${({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[e?.color] || 'a color'}`, dmgSubjectCtl: () => 'it deals damage to that permanent\'s controller', dmgThatPlayerCount: (e) => `it deals that player damage equal to their ${e?.what || 'land'}s`, unlessPayDmg: (e) => `it deals ${e?.n ?? ''} damage to you unless you pay ${e?.cost || ''}`, unlessPayHordes: () => 'unless you pay, tap it and sacrifice a land an opponent chooses', preventNextYou: (e) => `prevent the next ${e?.n ?? ''} damage to you this turn`, copShield: () => 'prevent the next damage from a source of that color to you this turn', lookHand: () => 'look at target player\'s hand', manaShort: () => 'tap all lands target player controls; they lose unspent mana', channel: () => 'until end of turn, pay 1 life for {C} any time', animateSelfEOC: (e) => `it becomes a ${e?.p}/${e?.t} artifact creature until end of combat`, powerSinkMark: () => 'if they don\'t pay, they tap their mana lands and lose unspent mana', basilisk: () => 'destroy non-Wall creatures in combat with it at end of combat', animateMv: () => 'until your next turn, a noncreature artifact becomes an artifact creature with P/T equal to its mana value', karnWish: () => 'put a face-up artifact card you own from exile into your hand', outsideGame: () => 'nothing (there are no cards outside the game here)', counterIfArtCreature: () => 'if it\'s an artifact creature, put a +1/+1 counter on it', braids: (e) => `you may sacrifice a permanent; each opponent sacrifices one sharing a type, or loses ${e?.life ?? 2} life and you draw`, rainOfFilth: () => 'until end of turn, your lands can be sacrificed for {B}', selfGainsText: (e) => `this card gains "${e?.text || 'an ability'}"`, imprintFromHand: () => 'you may exile a card from your hand with this card', tutorExilePlay: (e) => `search ${e?.opp ? 'an opponent\'s' : 'your'} library for a card and exile it face down; you may play it while it stays exiled`, beseech: () => 'tutor a card face down; if bargained, cast it free (mana value 4 or less), otherwise put it into your hand', yawgWill: () => 'this turn, you may play lands and cast spells from your graveyard; cards going to your graveyard are exiled instead', dauthiPlay: () => 'choose an opponent\'s exiled card with a void counter; you may play it this turn for free', payLifeDraw: () => 'pay any amount of life and draw that many cards', giveSelfToOpponent: () => 'an opponent gains control of this card', protEverything: () => 'you gain protection from everything until your next turn', counterSubjectSpell: () => 'counter that spell', sawInHalf: () => 'if it died, its controller creates two copies with half its power and toughness (rounded up)', lookExileTop: (e) => `look at the top ${e.n ?? 3} cards of target player's library and exile any of them`, discardHandAll: () => 'each player discards their hand', selfToTop: () => 'put this card on top of its owner\'s library', spoilAll: (e) => `until end of turn, that player's creatures lose all abilities and are ${e.p}/${e.t}`, peerAbyss: () => 'target player draws half their library and loses half their life (rounded up)', finalParting: () => 'search for two cards: one to your hand, one to your graveyard, then shuffle', flashThisTurn: (e) => `you may cast ${e.creature ? 'creature ' : ''}spells this turn as though they had flash`, reanimateTotalMv: () => 'put creature cards from any graveyards with total mana value up to the roll onto the battlefield under your control', villainousWealth: () => 'target opponent exiles the top X cards of their library; you may cast any number of the spells with mana value X or less for free', distributeSelfCounters: () => 'you may spread as many +1/+1 counters as this card had among your creatures', shuffleGyIntoLib: () => 'shuffle your graveyard into your library', pumpEither: (e) => `the creature it's on gets ${e.a.join('/')} or ${e.b.join('/')} until end of turn (you choose)`, transformAll: (e) => `transform every double-faced ${e.subtype}${e.yours ? ' you control' : ''}`,
  regen: (e) => `regenerate ${whoText(e)}`, chooseType: () => 'choose a creature type', eachChooseType: () => 'each player chooses a creature type', descFury: () => 'you may sacrifice one of them and reveal until a creature that shares a type, onto the battlefield',
  modal: (e) => `choose ${e.pick === -1 ? 'any number' : e.pick}: ${(e.modes || []).map((m) => (m.effects || []).map(explainEffect).join(', ')).join(' / ')}`,
  eotTrigger: (e) => `until end of turn: ${explainTrigger(e.trigger)} → ${(e.trigger?.effects || []).map(explainEffect).join(', ')}`,
  countersOnDealers: () => 'a +1/+1 counter on each of your creatures that dealt damage', milledToBattlefield: (e) => `you may put a ${e.what} card from among the milled cards onto the battlefield`,
  perOppCreature: () => 'for each opponent, choose up to one creature they control', damageChosen: (e) => `${many(e)} damage to each of the chosen creatures`, prevGainPower: () => "its controller gains life equal to its power",
  abilityCostLess: (e) => (e.startDeckMin ? `this ability costs {${e.n}} less if your starting deck had ${e.startDeckMin}+ cards` : e.ifCond ? `this ability costs {${e.n}} less if ${explainCond(e.ifCond)}` : `this ability costs {1} less for each ${e.counter} counter on this card`), attackedLose: () => 'each player this creature attacked this turn loses the game', untapAll: (e) => `${e.who === 'attacker' ? 'the attacking opponent untaps' : 'untap'} all ${e.nonland ? 'nonland permanents' : e.types || 'permanents'}${e.who === 'attacker' ? ' they control' : ' you control'}`,
  sameForAttackers: () => 'each opponent attacking that player does the same', fortunateFew: () => 'each player saves one nonland permanent they don\'t control; destroy all other nonland permanents',
  untapAttackers: () => 'untap all attacking creatures', extraCombat: () => 'an additional combat phase after this one', skipNextUntap: () => "it doesn't untap during its controller's next untap step",
  giveRebound: () => 'that spell gains rebound (exiled; cast it free at your next upkeep)', territorial: () => "picks a random opponent it didn't attack last combat and must attack them (else taps)",
  endTurn: () => 'end the turn (spells on the stack are exiled, go to cleanup)', exileTopOf: (e) => `${{ defending: 'the defending player', that: 'that player', target: 'the target player', eachOpponent: 'each opponent', each: 'each player' }[e.who] || 'that player'} exiles the top ${many(e)} card(s) of their library`, removeAnyCounter: (e) => `remove ${num(e.n)} counter(s) of your choice from ${describeTarget(e.target)}`, loseKwOpp: (e) => `until end of turn, ${e.what}s your opponents control lose ${(e.kws || []).join(' and ')}`, noHexproofOpp: () => "until end of turn, your opponents' creatures lose hexproof and shroud",
  perOppPick: (e) => `for each opponent, ${e.act} up to one permanent they control with an ${e.parity} mana value`, forgeCounter: () => 'a +1/+1 counter if it is a creature, a loyalty counter if it is a planeswalker',
  stealSubject: () => 'put that card onto the battlefield under your control', exileVictim: () => 'exile the creature it dealt damage to',
  sacSelfTokensPower: (e) => `sacrifice this card and create ${e.token?.name || ''} tokens equal to its power`, sowerExile: (e) => `target opponent exiles their top ${num(e.n)} cards; put any of their exiled lands onto the battlefield under your control`,
  addSubtype: (e) => `${whoText(e)} becomes a ${cap(e.sub)} in addition to its other types`, turnFaceUp: () => 'turn a face-down (manifested) creature you control face up',
  exileTopFaceDown: () => 'exile your top card face down (you may look at it)', linkExiledToToken: () => 'when that token leaves the battlefield, the exiled card goes to your hand',
  copyAbility: () => 'copy an activated or triggered ability you control from a colorless source (offered as it happens)',
  selfToLibraryNth: (e) => `you may put this card into its owner's library ${e.n === 3 ? 'third' : e.n === 2 ? 'second' : e.n + 'th'} from the top`,
  attachEquip: (e) => `attach ${e.which === 'self' ? 'this Equipment' : e.auras ? 'an Aura or Equipment you control' : 'an Equipment you control'} to ${e.to === 'target' ? whoText(e) : 'it'}`, exploreEach: (e) => `each ${cap(e.filter)} you control explores`,
  mentor: () => 'put a +1/+1 counter on an attacking creature with less power than this one (mentor)',
  returnAllGy: (e) => `return all ${e.filter} cards from ${e.allGy ? "all graveyards to the battlefield under their owners' control" : 'your graveyard to the battlefield'}${e.tapped ? ' tapped' : ''}`, drawUpTo: (e) => `draw until you have ${e.n} cards in hand`,
  unlessPays: (e) => `that player may pay {${e.n}}; if they don't: ${(e.effects || []).map((x) => explainEffect(x)).join(', then ')}`,
  drawUnlessPays: (e) => `you may draw a card unless that player pays {${e.n}}`, extraTurn: (e) => `${e.target ? 'target player takes' : 'take'} an extra turn after this one`,
  randomOpp: () => 'choose an opponent at random ("that player" afterwards)', addCounter: (e) => `put ${num(e.n)} ${e.kind} counter(s) on ${whoText(e)}`,
  gainPerHand: (e) => `gain ${e.n} life for each card in ${describeTarget(e.target)}'s hand`, winGame: () => 'you win the game', subjectBitesSelf: () => 'that creature deals damage equal to its power to this card',
  gainControl: (e) => `${e.toThat ? 'that player gains' : 'gain'} control of ${e.attached ? 'the equipped/enchanted creature' : whoText(e)}${e.eot ? ' until end of turn' : e.whileSource ? ' for as long as you control this card' : ''}`,
  gainControlAll: (e) => `gain control of all ${e.filter}s${e.who === 'that' ? ' that player controls' : ''}`, gyToTop: (e) => `put a ${e.filter || ''} card from your graveyard on top of your library`.replace('  ', ' '),
  sacUnless: (e) => `sacrifice this card unless you sacrifice a ${e.filter}`,
  sacUnlessPay: (e) => `pay ${e.cost} or sacrifice this card`,
  discardUpTo: (e) => `discard ${e.n >= 99 ? 'any number of' : `up to ${e.n}`} cards`,
  sacAllColored: () => 'each player sacrifices every permanent that has a colour', copyEachToken: () => 'for each creature token you control, create a copy of it',
  copySelfToken: () => 'create a token copy of this card', castCommanderFree: () => 'you may cast your commander from the command zone without paying its mana cost (tax still applies)',
  revealTop: () => 'reveal the top card of your library', revealedToBattlefield: (e) => `you may put the revealed card onto the battlefield if it's a permanent with mana value ${e.maxCmc} or less`,
  revealedToHand: () => 'otherwise put the revealed card into your hand', sacAnyDraw: () => 'sacrifice any number of other permanents, then draw that many cards',
  castFromGyThisTurn: (e) => `choose a ${e.filter || ''}card in your graveyard; you may cast it this turn`.replace('  ', ' '),
  loseKw: (e) => `${whoText(e)} loses ${(e.kws || []).join(' and ')} until end of turn`,
  shuffleGyCards: (e) => `the target player shuffles up to ${e.n} chosen cards from their graveyard into their library`,
  millTopMay: () => "you may put that card into its owner's graveyard",
  lookTopOf: (e) => `look at the top card of ${describeTarget(e.target)}'s library`, skipTurn: () => 'you skip your next turn',
  landTypeEot: (e) => `${whoText(e)} becomes the basic land type of your choice until end of turn (it taps for that color)`,
  typeEot: (e) => `${e.onSelf ? 'this creature' : whoText(e)} becomes the creature type of your choice until end of turn`,
  // v1.130 (nightly)
  suspendSelf: (e) => `exile this card with ${e.n} time counters on it (it's suspended: one comes off each upkeep, then you cast it free)`,
  kinship: () => "kinship: if the top card of your library shares a creature type with this creature, reveal it (the next part happens only if you do)",
  playRevealedFree: () => 'you may play the revealed card without paying its mana cost',
  putLastCounters: (e) => `put this card's counters on ${whoText(e)}`,
  noCombatDmg: (e) => `${e.onThat ? 'that creature' : whoText(e)} deals no combat damage this turn`,
  eocAct: (e) => `at end of combat, ${e.act === 'bounce' ? "return that creature to its owner's hand" : 'destroy that creature'}`,
  noRegenTurn: (e) => `${whoText(e)} can't be regenerated this turn`, noRegenMark: () => "a creature destroyed this way can't be regenerated",
  untapRemoveCombat: () => 'you may untap it and remove it from combat',
  playerExile: (e) => `${e.who === 'each' ? 'each player' : e.who === 'eachOpponent' ? 'each opponent' : 'the target player'} exiles ${e.n === 'a' || e.n === 'one' || e.n === 1 ? 'a card' : `${e.n} cards`} of their choice from their ${e.zone}`,
  loseGameSelf: () => 'you lose the game', loseNextEnd: () => 'at the beginning of your next end step, you lose the game',
  loseHalfLife: (e) => `${e.who === 'you' ? 'you lose' : e.who === 'each' ? 'each player loses' : e.who === 'eachOpponent' ? 'each opponent loses' : 'the target player loses'} half their life, rounded ${e.up ? 'up' : 'down'}`,
  // v1.131 (nightly)
  awaken: (e) => `awaken ${num(e.n)}: target land you control becomes a 0/0 Elemental creature with haste (still a land) with ${num(e.n)} +1/+1 counter(s)`,
  blight: (e) => `${e.may ? 'you may blight' : 'blight'} ${num(e.n)}: put ${num(e.n)} -1/-1 counter(s) on a creature you control`,
  recruit: () => 'recruit: draw a card, then discard a card; if you discarded a nonland card, create a 1/1 white Human Soldier creature token',
  processExile: () => "you may put a card an opponent owns from exile into that player's graveyard",
  sacUnlessDiscard: () => 'sacrifice this unless you discard a card',
  elseGyMark: () => 'otherwise, put that card into your graveyard',
  endure: (e) => `it endures ${num(e.n)}: put ${num(e.n)} +1/+1 counter(s) on it, or create a ${num(e.n)}/${num(e.n)} white Spirit creature token`,
  vehicleAnimate: () => 'this Vehicle becomes an artifact creature until end of turn',
  tapAllWhat: (e) => e.mine ? `tap all ${e.what}s you control` : `tap all ${e.other ? 'other ' : ''}${e.what}s${e.noKw ? ` without ${e.noKw}` : ''}`,
  vote: (e) => `starting with you, each player votes for ${e.options.join(' or ')}`, repeatVotes: (e) => `for each ${e.opt} vote: ${(e.effects || []).map(explainEffect).join(', ')}`,
  commandersHome: () => 'the target player returns each commander they control to the command zone',
  setLife: (e) => `${e.who === 'you' ? 'your' : e.who === 'each' ? "each player's" : "the target player's"} life total becomes ${e.amongAll ? `the ${e.amongAll} life total among all players` : num(e.n)}`,
  noLandsTurn: (e) => `${e.who === 'eachOpponent' ? 'each opponent' : 'the target player'} can't play lands this turn`,
  handToTop: (e) => `${e.who === 'eachOpponent' ? 'each opponent puts' : 'the target player puts'} a card from their hand on top of their library`,
  // v1.132 (nightly)
  clash: () => 'clash with an opponent (each reveals the top card of their library; the higher mana value wins)',
  p1p1OffEOC: () => 'remove a +1/+1 counter from it at end of combat',
  noPreventTurn: () => "damage can't be prevented this turn",
  milledToHand: (e) => `you may put a ${e.filter ? e.filter + ' ' : ''}card from among the milled cards into your hand`,
  excessMark: () => "excess damage is dealt to that creature's controller instead",
  forage: (e) => `${e.may ? 'you may ' : ''}forage (exile three cards from your graveyard or sacrifice a Food)`,
  landsNoUntapNext: () => "lands you control don't untap during your next untap step",
  colorEOT: (e) => `${e.onSelf ? 'this' : 'the target'} becomes ${e.color === '' ? 'colorless' : e.color === 'choice' ? 'the color of your choice' : ({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[e.color]} until end of turn`,
  flipSelf: (e) => `${e.may ? 'you may ' : ''}flip this card (it stays flipped)`, // v1.144 (nightly)
  redirectNextSelf: (e) => `the next ${e.n} damage to this card this turn is dealt to the target creature you control instead`, // v1.144 (nightly)
  sacOrDiscard: (e) => `you may sacrifice ${/^[aeiou]/.test(e.filter || '') ? 'an' : 'a'} ${e.filter} or discard a card`, // v1.144 (nightly)
  moveOneCounterFromSelf: (e) => `move a ${e.kind === 'm1m1' ? '-1/-1' : '+1/+1'} counter from this card onto the target creature`, // v1.144 (nightly)
  exert: () => `you may exert this creature (it won't untap during your next untap step); if you do, the rest happens`, // v1.144 (nightly)
  digTakeMark: () => 'put one of the looked-at cards into your hand and the rest on the bottom', // v1.144 (nightly)
  playItNextTurnMark: () => 'you may play the exiled card until the end of your next turn', // v1.144 (nightly)
  // v1.150 (nightly)
  fbCostMark: () => 'its flashback cost is equal to its mana cost', gyExileMark: () => 'if that spell would be put into your graveyard, it is exiled instead',
  copyCardMark: () => 'copy the exiled card', castCopyMark: () => 'you may cast the copy without paying its mana cost', chooseColorMark: () => 'choose a color',
  chooseTargetMark: (e) => `choose ${describeTarget(e.target)}`, impulsePickMark: () => 'choose one of the exiled cards (only that one may be played)', elseHandMark: () => "if you didn't put the card onto the battlefield, put it into your hand",
  castGyNow: (e) => `you may cast ${/^[aeiou]/.test(e.filter) ? 'an' : 'a'} ${e.filter} card from your graveyard${e.maxMv != null ? ` with mana value ${e.maxMv === '@selfPower' ? "up to this creature's power" : `${e.maxMv} or less`}` : ''}${e.free ? ' without paying its mana cost' : ' this turn'}${e.exileAfter ? '; if it would go to your graveyard, it is exiled instead' : ''}`,
  prevGainToughness: () => "its controller gains life equal to its toughness", preventFromChosen: () => 'choose a source; prevent all damage it would deal this turn',
  fightPrevPair: () => "your creature fights a creature of an opponent's choice that they control (it's tapped)", animateVehicles: () => 'Vehicles you control become artifact creatures until end of turn',
  transformNextUpkeep: () => 'transform this card at the beginning of the next upkeep', regrowOpp: (e) => `return ${e.n} cards from an opponent's graveyard to their hand`,
  lifeLockNext: () => "until your next turn, your life total can't change", // v1.151
  manual: (e) => `not automated — you'll be asked to do it by hand: ${(e.texts || []).join(' ')}`,
};
// Types that are builder field kinds, not effects (never produced by the parser as effects).
export const NOT_EFFECTS = ['number', 'select', 'text', 'tokenAttacking']; // tokenAttacking only joins the token before it while reading (v1.112)
export const explained = (type) => !!E[type];

export function explainEffect(e) {
  const fn = E[e?.type];
  const body = fn ? fn(e) : (() => {
    const extra = Object.entries(e).filter(([k, v]) => !['type', 'cond'].includes(k) && v != null && typeof v !== 'object').map(([k, v]) => `${k}=${v}`).join(', ');
    return `${e.type}${extra ? ` (${extra})` : ''}${e.target ? ` → ${describeTarget(e.target)}` : ''}`;
  })();
  const pre = e.cond ? `only if ${explainCond(e.cond)}: ` : '';
  const mult = e.xMul ? ` (×${e.xMul} for each ${countText(e.xCount)})` : '';
  const forP = e.forPlayer === 'subjectCtl' ? " (that creature's controller does it)" : '';
  const rnd = e.random ? ' (picked at random)' : ''; // v1.114
  const fl = e.xCount === '@flipsWon' || e.xCount === '@flipsLost' ? ` (once for each flip you ${e.xCount === '@flipsWon' ? 'won' : 'lost'})` : '';
  return pre + body + (fl ? fl : mult) + rnd + forP;
}

// Trigger events.
export const EVENTS = {
  // v1.158: js/parts.js
  scried: 'you scry', proliferated: 'you proliferate', crime: 'you commit a crime (target an opponent, something of theirs, or a card in their graveyard)', expend: 'you spend your Nth mana this turn (expend)', becameMonarch: 'you become the monarch', dungeonDone: 'you complete a dungeon', clashed: 'you clash', playerDamaged: 'is dealt damage (a player)', becameMonstrous: 'becomes monstrous', exploited: 'exploits a creature', explored: 'explores', connived: 'connives',
  turnedFaceUp: 'it is turned face up', // v1.133
  attackedN: 'an opponent attacks you with two or more creatures', dmgPrevented: 'damage to you is prevented', artifactMana: 'an artifact is tapped for mana', milledCre: 'creature cards go to your graveyard from your library', enchantedLost: 'the enchanted player loses the game',
  unblocked: 'attacks and isn\'t blocked', unblockedGroup: "attack you and aren't blocked",
  coinWon: 'you win a coin flip', coinLost: 'you lose a coin flip', dieRolled: 'you roll a die (or a result in the range shown)',
  nthCounter: 'its Nth +1/+1 counter is put on it (e.g. the tenth)', counterAny: 'you put one or more counters on another creature',
  chapter: 'a lore counter reaches this chapter (Saga)',
  etb: 'enters', landToGy: 'one or more land cards are put into your graveyard', dies: 'dies', attacks: 'attacks', combatDamage: 'deals combat damage to a player', combatDamageOnce: 'deal combat damage to a player (once per combat)', cast: 'a spell is cast',
  upkeep: 'upkeep', drawstep: 'draw step', endstep: 'end step', combat: 'beginning of combat', main1: 'first main phase', main2: 'second main phase', leaves: 'leaves the battlefield', toGy: 'goes to a graveyard',
  mutated: 'a creature mutates', // v1.162
  outlasted: "its outlast ability is activated", emergeSac: 'it is sacrificed for emerge', // v1.161
  blocks: 'blocks', blocked: 'becomes blocked', blockedBy: 'becomes blocked by a creature (once for each blocker)', draw: 'a card is drawn', gainLife: 'life is gained', loseLife: 'life is lost', boast: 'you activate a boast ability', sacrificed: 'a permanent is sacrificed', youAttack: 'you attack', landfall: 'a land enters',
  crewed: 'becomes crewed', cycled: 'a card is cycled', ringTempts: 'the Ring tempts you', targetedByAbility: 'one or more of your creatures become the target of an activated ability', tapped: 'becomes tapped', dealtDamage: 'is dealt damage', countersPut: '+1/+1 counters are put on it', playerAttacked: 'the enchanted player is attacked',
  becameTarget: "becomes the target of an opponent's spell or ability", becameTargetAny: 'becomes the target of a spell or ability', dealsDamagePlayer: 'deals damage to a player', landPlayed: 'plays a land', dealsDamage: 'deals damage', combatDamageCreature: 'deals combat damage to a creature', damageToCreature: 'deals damage to a creature', cardLeftGy: 'leaves your graveyard', plotted: 'becomes plotted', becameTargetSpell: 'becomes the target of a spell',
  sourceDamageOnce: 'deals damage (once for each batch of damage)',




  fought: 'fights', becameUntapped: 'becomes untapped', spellDmgPrevented: 'damage from your spell to an opponent is prevented', destroyedByOpp: "an opponent's spell or ability destroys it", exiledFromLG: 'one or more cards are exiled from your library or graveyard', // v1.169
  cardToGy: 'a card is put into a graveyard from anywhere', abilityActivated: 'an ability (mana abilities too) is activated', discarded: 'a card is discarded', surveil: 'you surveil',
};
export function explainTrigger(t) {
  return (t?.on || []).map((o) => {
    const who = o.self ? 'this card' : o.attached ? 'the equipped/enchanted creature' : o.enchanted ? '' : [o.other ? 'another' : 'a', o.nontoken ? 'nontoken' : '', o.token ? 'token' : '',
      o.color ? String(COLOR[o.color] || '').toLowerCase() : '', o.countSubtype ? `${cap(o.countSubtype)} (one or more)` : o.subtype ? typeName(o.subtype) : (o.types || []).join(' or ') || (o.event === 'sourceDamageOnce' ? 'source' : '') || (['etb', 'dies', 'attacks', 'leaves'].includes(o.event) ? 'creature' : ''),
      o.chosenOf ? 'of the chosen type' : '', o.withKw ? `with ${o.withKw}` : '', o.minPower != null ? `with power ${o.minPower}+` : '', o.withCounter ? 'with a counter' : '',
      o.scope === 'you' ? 'you control' : o.scope === 'opponent' ? 'an opponent controls' : ''].filter(Boolean).join(' ');
    const extra = [o.while ? `while ${explainCond(o.while)}` : '', o.batch ? '(once for the whole group)' : '', o.yourTurn ? 'during your turn' : '', o.noncombat ? '(noncombat damage)' : o.combatOnly ? '(combat damage)' : '', o.alone ? 'alone' : '', o.isAll ? `(only if ${o.isAll.join(' and ')})` : '', o.ToughMin != null ? `(toughness ${o.ToughMin} or more)` : '', o.MvMin != null ? `(mana value ${o.MvMin} or more)` : o.MvMax != null ? `(mana value ${o.MvMax} or less)` : '', o.atkMin ? `with ${o.atkMin} or more` : '', o.fromGy ? 'while this card is in your graveyard' : '', o.fromHand ? 'from your hand' : '', o.castFilter ? `(${o.castFilter} spells)` : '', o.nth ? `(${o.nth === 1 ? 'first' : o.nth === 2 ? 'second' : o.nth === 3 ? 'third' : o.nth + 'th'} ${o.event === 'cast' ? 'spell' : 'card'} each turn)` : '', o.firstTime || o.firstTurn ? '(the first time each turn)' : '', o.firstAttack ? '(first attack each turn)' : '', o.dmgBySelf ? '(a creature this card dealt damage to this turn)' : '', o.attacksYou ? '(attacking you)' : ''].filter(Boolean).join(' ');
    const phase = ['upkeep', 'drawstep', 'endstep', 'combat', 'main1', 'main2'].includes(o.event);
    return phase ? `at the beginning of ${o.scope === 'you' ? 'your' : o.scope === 'opponent' ? "each opponent's" : 'each'} ${EVENTS[o.event]}` : `${who ? who + ' ' : ''}${EVENTS[o.event] || o.event}${extra ? ' ' + extra : ''}`;
  }).join(' or ');
}

// Always-on abilities.
export function explainStatic(st) {
  const who = st.filter && typeof st.filter === 'object' && !Array.isArray(st.filter) ? describeFilter(st.filter) : st.subtype === '@chosen' ? `${st.other ? 'other ' : ''}creatures you control of the chosen type` : st.subtype ? `${st.other ? 'other ' : ''}${typeName(st.subtype)}s you control` : st.kind === 'selfIf' ? 'this card' : st.kind === 'attachedIf' || st.kind === 'attached' ? 'the creature it is attached to' : `${st.other ? 'other ' : ''}creatures you control`;
  const pt = (st.p || st.t) ? `${st.p >= 0 ? '+' : ''}${st.p}/${st.t >= 0 ? '+' : ''}${st.t}${st.perCounter ? ` for each ${st.perCounter} counter on this card` : ''}` : '';
  const bits = [pt, (st.keywords || []).map((k) => (k === 'goadedAura' ? 'goaded' : kwWords(k))).join(', ')].filter(Boolean).join(' and ');
  const cond = st.cond ? ` (only while ${explainCond(st.cond)})` : '';
  const S = {
    abundance: () => 'instead of drawing, you may take the next land or the next nonland card from your library', extraVote: () => 'while voting, you get an additional vote', groupNoAttackYou: () => `${(st.text || 'those creatures').replace(/ can't attack.*$/i, '').toLowerCase()} can't attack you or your planeswalkers`, namedNoAttackYou: () => `creatures named ${cap(st.name)} can't attack you`, // v1.164
    creatureSpellsHave: (s = {}) => `creature spells you cast have ${s.kw}`, attackedPump: () => 'your creatures get +1/+0 for each time they attacked this turn', playExiledAfterSac: () => 'on your turn, once you have sacrificed a nontoken permanent, you may play the cards this exiled', oppLandsLock: () => "a land an opponent taps for mana doesn't untap in their next untap step",
    proliferateTwice: () => 'when you proliferate, you do it twice', winAtCounters: (s = {}) => `with ${s.n} or more ${s.counter} counters on it, you win the game`,
    dmgToChosen: () => 'damage to the chosen player and their permanents is doubled', sidePump: (s = {}) => `creatures of players who chose ${s.side} get +${s.p}/+${s.t}`, attackDirection: () => 'each player can attack only the next opponent in the chosen direction', cheaperChosenColors: () => 'your spells cost {1} less for each of the two chosen colors they are',
    ownSubLock: (s = {}) => `your ${s.sub}s can't attack or block`, tokenShield: () => 'damage to your creature tokens is prevented', noOppCastCombat: () => "opponents can't cast spells during combat", subProtChosen: (s = {}) => `your ${s.sub} creatures have protection from creatures of the chosen type`, askColorOnAttach: () => 'choose a color each time it becomes attached',
    nonArtImprovise: () => 'your nonartifact spells have improvise',
    desertLands: () => 'your lands are also Deserts', grantOffspring: (s = {}) => `your creature spells have offspring ${s.cost || ''}`, tetsuko: () => "your creatures with power or toughness 1 or less can't be blocked",
    visitation: () => 'your creature tokens are 4/4 Angels with flying and vigilance instead', stewardAbilities: () => 'your creatures have the abilities of the land cards exiled with this',
    theater: () => 'on your turn, if an opponent lost life, you may play the cards exiled with this', sanwellShield: () => 'takes no damage while your artifact creature is attacking', artEncore: () => 'artifact creature cards in your graveyard have encore', bigUncounter: (s = {}) => `your creature spells with power ${s.n} or more can't be countered`,
    cagedSun: () => 'lands that make the chosen color make one more mana of it', subLock: (s = {}) => `opponents' ${s.sub}s can't block and can't attack you`, artifactConvoke: () => 'your artifact spells have convoke',
    bloodEquip: () => 'your Blood tokens are Equipment that give +2/+0', vampMadness: () => 'your Vampire creature cards have madness', allLandAbilities: () => 'has every activated ability of the lands on the battlefield', anyColorAbilities: () => 'you may pay for its abilities with mana of any color', oneAttacker: () => 'only one creature can attack each combat', oneBlocker: () => 'only one creature can block each combat',
    oppsCantLose: () => "you can't win and your opponents can't lose", gyRetrace: (s = {}) => `${(s.subs || []).join(' and ')} cards in your graveyard have retrace`, targetAbilityTax: (s = {}) => `opponents' abilities that target your ${s.sub} cost {${s.n}} more`, exploreTwice: () => 'your creatures explore twice',
    enterOpp: () => 'enters under the control of an opponent you choose', xantchaAttack: () => "attacks each combat if able, but never its owner",
    archelos: (s = {}) => `while this is ${s.tapped ? '' : 'un'}tapped, other permanents enter ${s.tapped ? '' : 'un'}tapped`, multiConvoke: () => 'your multicolored spells have convoke', alaraKnight: () => 'your other multicolored creatures get +1/+1 for each of their colors', mustBePaid: () => 'exiled instead of entering unless mana was spent to cast it',
    ownExiledAbilities: () => 'this has the abilities of the creature cards exiled with it', playMindEater: () => 'you may play the cards exiled with this', allBase: (s = {}) => `creatures that aren't ${s.not}s are ${(s.base || []).join('/')}`,
    noCounters: () => "spells can't be countered", lierFlashback: () => 'your instants and sorceries in the graveyard have flashback for their mana cost',
    boastLess: (s = {}) => `your boast abilities cost {1} less for each ${s.sub} you control`, esix: () => 'the first tokens you create each of your turns may be copies of another creature instead', plainAnthem: (s = {}) => `your creatures with no abilities get +${s.p}/+${s.t}`, plainUnblocked: () => 'your creatures with no abilities may deal combat damage as though unblocked',
    bello: () => 'during your turn, your artifacts and enchantments with mana value 4 or more (not Equipment or Auras) are 4/4 Elementals with indestructible and haste that draw a card when they hit', treasureCascade: () => 'your first spell each turn paid with Treasure mana has cascade',
    onlyKwAttack: (s = {}) => `creatures without ${(s.kws || []).join(' or ')} can't attack`, allBlockOrNone: () => "can't be blocked unless every creature the defending player controls blocks it",
    castersCantAttack: () => "opponents who cast a spell this turn can't attack", attackersCantCast: () => "opponents who attacked this turn can't cast spells", noCastCombat: () => "players can't cast spells during combat", colorCantBlock: () => "creatures of that color can't block",
    oppsCantSearch: () => "your opponents can't search their libraries", oppsNoExtraTurns: () => 'your opponents skip their extra turns', payForCounters: () => 'when you cast a creature spell you may pay more mana; it enters with that many more +1/+1 counters',
    dmgSwing: (s = {}) => (s.mine ? 'damage from your creatures is doubled' : s.double ? 'damage to your opponents and their permanents is doubled' : 'damage to you and your permanents is halved, rounded down'), safeAttackers: (s = {}) => `your attacking ${s.type || ''} creatures take no combat damage`,
    copyHostAbility: () => 'when the equipped creature uses an ability, you may pay {1} to copy it', foodAbilities: () => 'your Foods have the abilities of the creature cards exiled with this', artifactsFood: () => 'during your turn your artifacts are Foods too',
    onlyFromGy: () => "you can't cast this from anywhere but your graveyard", castGyMany: (s = {}) => `you may cast ${s.filter} spells from your graveyard`, curseMustAttack: () => "the enchanted player's creatures attack each combat if able",
    siegeAll: () => 'while this attacks, your creatures may deal their combat damage as though they weren\'t blocked', spellDmgPrevent: () => 'damage your spells would deal to opponents is prevented',
    dealtTwice: () => 'when a creature you control is dealt damage, your permanents\' triggers for it happen one more time',
    gySacCast: (s = {}) => `you may cast this card from your graveyard for ${s.cost || 'another cost'}`,
    attackTwice: () => 'when a creature attacks, your permanents\' triggers for it happen one more time',
    chosenTwice: () => 'triggered abilities of your other creatures of the chosen type trigger one more time', topAbilities: (s = {}) => `while the top card of your library is a ${s.sub || 'matching'} card, this has its activated abilities`, drawDouble: () => 'you draw two cards instead of one, except for the first card of your draw step',
    grantEvoke: (s = {}) => `${s.sub || 'some'} permanent spells you cast from your hand have evoke ${String(s.cost || '').toUpperCase()}`, playEachTypeGy: () => 'on each of your turns, you may play a land and cast one permanent spell of each permanent type from your graveyard', // v1.167
    spellTriggersTwice: () => 'when you cast or copy an instant or sorcery, your triggers for it happen one more time', // v1.166
    planarDice: () => 'planar dice: roll one more and ignore one (nothing happens outside Planechase)', // v1.163
    lifeLocked: () => "your life total can't change", // v1.151
    costTaxYou: () => `your ${st.filter || ''} spells cost {${st.sym || '1'}} more to cast`, // v1.150 (nightly)
    toughDamage: () => `each creature${st.who === 'all' ? '' : ' you control'}${st.greater ? ' with toughness greater than its power' : ''} assigns combat damage equal to its toughness rather than its power`, // v1.150 (nightly)
    targetSpellTax: () => `spells your opponents cast that target this cost {${st.n}} more`, // v1.144 (nightly)
    lifeFloor: () => `damage can't reduce your life total below ${st.n}`, // v1.144 (nightly)
    crewBonus: () => `crews Vehicles (and saddles Mounts) as though its power were ${st.n} greater`, // v1.144 (nightly)
    crewedByBonus: () => `${(st.name || 'a named creature').replace(/\b[a-z]/g, (c) => c.toUpperCase())} crews this Vehicle as though its power were ${st.n} greater`, // v1.146
    noCreatureEtbTriggers: () => "creatures entering don't cause abilities to trigger", // v1.144 (nightly)
    nullRod: () => "activated abilities of artifacts can't be activated (anyone's)", // v1.133
    preventDmg: () => `prevent all ${st.combat ? 'combat ' : ''}damage that would be dealt ${st.to && st.by ? 'to and by' : st.to ? 'to' : 'by'} ${st.onAttached ? 'enchanted creature' : 'this card'}${st.fromCreatures ? ' by creatures' : ''}`,
    exileOppDying: () => "if a creature an opponent controls would die, exile it instead", exileSelfDying: () => 'if this card would die, exile it instead',
    preventToYou: () => `prevent ${st.n} of each damage a ${st.creature ? 'creature' : 'source'} would deal to you${st.combat ? ' in combat' : ''}`,
    krarkThumb: () => 'when you flip a coin, you flip two and keep the better one', extraDie: () => 'when you roll dice, you roll one extra and ignore the lowest',
    selfAllColors: () => 'this card is all colors', playerHexproof: () => "you have hexproof (opponents' spells and abilities can't target you)",
    playerShroud: () => "you have shroud (no spell or ability can target you)", kira: () => 'the first time each turn one of your creatures becomes the target of a spell or ability, that spell or ability is countered',
    castFromGyOnce: () => `${st.land ? 'once during each of your turns, you may play a land from your graveyard, or: ' : ''}once during each of your turns, you may cast a ${st.filter} spell from your graveyard`,
    evadeGreater: () => "this creature can't be blocked by creatures with greater power",
    dmgToOppPlus: () => `${st.other ? 'other sources' : 'sources'} you control deal ${st.plus || 1} more damage to opponents and their permanents`,
    folkHero: () => 'your commander creatures draw you a card (once each turn) when you cast a spell that shares a creature type with them',
    anthem: () => `${who}: ${bits || '—'}`, selfIf: () => `this card: ${bits || '—'}`, attachedIf: () => `the creature it is attached to: ${bits || '—'}`, attached: () => `the creature it is attached to: ${bits || '—'}`,
    selfKeyword: () => `this card has ${(st.keywords || []).map(kwWords).join(', ')}`,
    exileDamagedBySelf: () => 'a creature this dealt damage to this turn is exiled instead of dying',
    noLifeGain: () => "players can't gain life", lifeDouble: () => 'if you would gain life, you gain twice that much instead', selfKwIf: () => `this card has ${(st.keywords || []).join(', ')} while ${st.when}`, cantBlock: () => "this card can't block",
    deckRule: () => 'a deck-building rule (more than one copy is allowed); nothing to do in a game', perEach: () => `this card gets +${st.p}/+${st.t} for each ${st.count}`, ptManual: () => `its size counts "${st.count}", which the game can't count yet — set it with +1/+1 counters (it won't die for having 0 toughness)`, cdaPT: () => `${st.which === 'toughness' ? 'toughness equals' : st.which === 'power' ? 'power equals' : 'power and toughness equal'} ${/^@/.test(st.count) ? countText(st.count) : 'the number of ' + st.count}`,
    etbCounters: () => `${st.cond?.k === 'kicked' ? 'if kicked, ' : ''}enters with ${st.n === '@kicks' ? 'a counter per kick' : st.n === '@xPaid' ? 'X' : st.n === '@count' ? `a counter for each ${st.count}` : st.n} ${({ p1p1: '+1/+1', m1m1: '-1/-1', p1p0: '+1/+0', p0p1: '+0/+1', p2p2: '+2/+2' })[st.counter] || st.counter} counter(s)`,
    etbBonus: () => `each other ${typeName(st.subtype)} you control enters with extra +1/+1 counters`, counterMult: () => 'extra +1/+1 counters whenever counters are put on your creatures',
    tokenMult: () => `${st.mult === 2 ? 'twice' : st.mult + ' times'} as many tokens${st.creatureOnly ? ' (creature tokens)' : ''}`, manufactor: () => 'make a Clue, Food and Treasure instead of one of them',
    costReduce: () => `${typeof st.filter === 'string' ? (st.filter === '@chosen' ? 'creature spells of the chosen type' : st.filter === '@chosenCardType' ? 'spells of the chosen card type' : st.filter === '@imprintShare' ? 'spells that share a card type with the exiled card' : `${st.filter ? st.filter + ' ' : ''}spells`) : 'spells'}${st.all ? ' (everyone\'s)' : ''}${st.other ? ' (other than this)' : ''} cost {${st.n}} less${st.eminence ? ' (works from the command zone too)' : ''}`,
    costTax: () => `${st.filter} spells your opponents cast cost {${st.n}} more`, costLessPerOppAttacked: () => 'costs {1} less for each opponent you attacked this turn', altCostAll: () => `you may pay ${st.cost} instead of a spell's mana cost`,
    attackTax: () => `opponents pay {${st.n}} for each creature attacking you`, attachedMana: () => 'the enchanted land makes extra mana', grantMana: () => 'your creatures can tap for mana',
    landsAnyColor: () => 'your lands tap for any colour', landsFromTop: () => 'you may play lands from the top of your library', landsFromGy: () => 'you may play lands from your graveyard', extraLand: () => (st.each ? 'each player may play an extra land each turn' : 'you may play an extra land each turn'),
    noUntap: () => "this card doesn't untap during your untap step",
    attachedNoUntap: () => `the creature it's attached to doesn't untap during its controller's untap step${st.unlessMonarch ? ' unless that player is the monarch' : ''}`,
    groupMustAttack: () => `${describeFilter(st.filter)} attack each combat if able`,
    groupEvadeBy: () => `${describeFilter(st.filter)} can't be blocked by ${typeName(st.by)}s`,
    groupBase: () => `other creatures you control have base power and toughness ${(st.base || []).join('/')}${st.addSub ? ` and are ${typeName(st.addSub)}s too` : ''}`, fogBank: () => 'prevent all combat damage dealt to and by this card', doubleXPermanent: () => 'X is doubled for permanent spells you cast with {X} in their cost', copyXSpell: () => 'instant and sorcery spells you cast with {X} in their cost are copied (abilities aren\'t copied yet)', etbOrElse: (s) => `as it enters, ${s?.act === 'sacrifice' ? 'sacrifice' : 'discard'} a ${s?.what || 'land'} or it goes to the graveyard`, gyToExileYours: () => 'cards and tokens going to your graveyard are exiled instead', voidExile: () => 'cards going to an opponent\'s graveyard are exiled with a void counter', maxHand: (s) => `your maximum hand size is ${s?.n ?? 5}`, animateAttachedPT: (s) => `the enchanted permanent is a ${(s?.pt || [0, 0]).join('/')} creature${s?.subtypes?.length ? ` (${s.subtypes.join(' ')})` : ''} as well as its other types`, maxHandMod: (s) => `${s?.who === 'opponents' ? "each opponent's" : 'your'} maximum hand size is ${(s?.n ?? -1) < 0 ? 'reduced' : 'increased'} by ${Math.abs(s?.n ?? 1)}`, oppHandsRevealed: () => 'your opponents play with their hands revealed (you can see them)', convokeFromExile: () => 'spells you cast from exile have convoke', landsMakeB: () => 'lands tapped for mana produce {B} instead', cumUpkeep: (s) => `cumulative upkeep: pay ${s?.mana || 'its cost'}${s?.life ? ` and ${s.life} life` : ''} per age counter or sacrifice it`, oppAgent: () => 'you choose for opponents when they search their libraries; what they find is exiled and you may play it', noop: () => 'nothing extra (handled by another part of the card)', landBecomes: (s) => `${s?.from || 'those land'}s are ${s?.to || 'another type'} (they tap for that color)`, selfEvadeBy: (s) => `can't be blocked by ${s?.by || ''}s`, stasis: () => 'players skip their untap steps', cantBlockPowerGE: (s) => `can't block creatures with power ${s?.n ?? 2} or greater`, landsAreCreatures: (s) => `${s?.sub || 'those land'}s are 1/1 creatures that are still lands`, whiteAsRed: () => 'you may spend white mana as though it were red', abilityTax: (s) => `abilities of those ${s?.type || 'permanent'}s cost ${s?.n ?? ''} more`, untapOne: (s) => `players untap at most one ${s?.what || 'permanent'} in their untap step`, meekstone: (s) => `creatures with power ${s?.n ?? 3}+ don't untap`, cdaNamed: () => 'power and toughness equal the number of creatures with this name', manabarbs: () => 'a player tapping a land for mana takes 1 damage', manaFlare: () => 'lands tapped for mana make one more of that mana', extraLandManaAll: (s) => `${s?.sub || 'those land'}s tapped for mana add an extra mana`, auraControl: () => 'you control the enchanted permanent', attachedLandType: (s) => `the enchanted land is ${s?.sub === '@chosen' ? 'the chosen type' : `a ${s?.sub || 'land type'}`}`, animateAttached: () => 'the enchanted artifact is a creature with P/T equal to its mana value', cloneEnter: (s) => `it may enter as a copy of a ${s?.what || 'creature'}`, attackIfDefLand: (s) => `can only attack if an opponent controls a ${s?.sub || 'land'}`, sacIfNoLand: (s) => `sacrifice it when you control no ${s?.sub || 'land'}s`, preventAllBut1: (s) => `damage to your other ${s?.sub || 'creature'}s is reduced to 1`, needLands: (s) => `can't attack or block unless you control ${s?.n ?? 7}+ lands`, grantProwl: (s) => `${s?.sub || ''} spells you cast have prowl`, monarchMana: () => 'while you\'re the monarch, lands make one more mana of any color', grantEscape: (s) => `${s?.sub || ''} cards in your graveyard have escape (mana cost + exile ${s?.others ?? 3} other cards)`, karnLock: () => 'activated abilities of artifacts your opponents control can\'t be activated', phantom: (s) => (s?.many ? 'damage to this card is prevented; it loses that many +1/+1 counters instead' : 'damage to this card is prevented; it loses a +1/+1 counter instead'), regrowOnRemove: (s) => `each +1/+1 counter it loses comes back as ${s?.n ?? 2} at the next end step`, faceUpCounters: (s) => `when it's turned face up, it gets ${s?.n ?? 5} +1/+1 counters`, pacifism: () => "the enchanted creature can't attack or block", revealTop: () => 'play with your top card revealed',
    evadeLess: () => "creatures with less power can't block it", evadePower: () => `creatures with power ${st.n} or less can't block it`, lifePlus: () => `gain ${st.n} more life whenever you gain life`,
    allColors: () => 'each nonland permanent you control is all five colors (white, blue, black, red and green)',
    groupGrant: () => `${st.selfOnly ? 'this card' : who} ${st.selfOnly ? 'has' : 'have'}: ${[...(st.grant?.triggers || []).map((t) => `when ${explainTrigger(t)} → ${t.effects.map(explainEffect).join(', ')}`), ...(st.grant?.activated || []).map((a) => `ability: ${(a.effects || []).map(explainEffect).join(', ')}`), (st.grant?.mana || []).length ? 'a mana ability' : '', (st.grant?.keywords || []).join(', ')].filter(Boolean).join('; ')}`,
    noLegendRule: () => `the legend rule doesn't apply to your ${typeName(st.subtype)}s`, grantEncore: () => `${typeName(st.subtype)} creature cards in your graveyard have encore {X} (X = mana value)`,
    grantReplicate: () => `your ${typeName(st.subtype)} spells have replicate (cost = mana cost; copies of permanents become tokens)`, flashFor: () => (st.all ? `you may cast spells at instant speed${st.whileTapped ? ' while this card is tapped' : ''}` : `${st.any ? 'any player' : 'you'} may cast ${(st.subtypes || [st.subtype]).map(typeName).join(' and ')} spells at instant speed`),
    lookTop: () => 'you may look at your top card any time', typeAdd: () => 'your Slivers and nontoken creatures are also the chosen type', everyCreatureType: () => `your creatures are every creature type${st.all ? ' (also your creature spells, and creature cards you own in your hand, library, graveyard, exile and command zone)' : ''}`,
    selfChosenType: () => 'this card is also the chosen type', blockOnlyBy: () => `${typeName(st.subtype)}s can't be blocked except by ${typeName(st.by)}s`, targetTax: () => `${who}: an opponent's spell or ability targeting one is countered unless they pay {${st.n}}`,
    plusMutagen: () => 'whenever you create tokens, also create a Mutagen token', vigor: () => 'damage to your other creatures becomes +1/+1 counters instead', drawTriggersTwice: () => 'abilities that trigger on drawing trigger an extra time',
    doubleDamage: () => 'double the damage your creatures with counters deal', coinOfMastery: () => 'your creatures enter with a +1/+1 counter per mana from artifacts spent on them',
    coatOfArms: () => 'each creature gets +1/+1 for each other creature that shares a creature type with it', legion: () => `all ${cap(st.subtype)}s get +1/+1 for each other ${cap(st.subtype)}`,
    gyAbilityDiscount: () => `activated abilities of cards in your graveyard cost {${st.n}} less (not below one mana)`, grantCycling: () => `${cap(st.subtype)} cards in every hand have ${st.cycling} ${st.cost}`,
    costReduceColored: () => 'spells of the chosen type cost {W}{U}{B}{R}{G} less (coloured mana only)', grantCascade: () => st.firstEachTurn ? 'the first spell you cast each turn has cascade' : `${st.filter} spells you cast${st.fromHand ? ' from your hand' : ''}${st.minMv ? ` with mana value ${st.minMv}+` : ''} have cascade${st.times > 1 ? ' ×' + st.times : ''}`,
    monolithAlt: () => 'once each turn, cast a colorless spell from your hand for {0}', duplicant: () => 'has the power, toughness and creature types of the last creature card exiled with it',
    // v1.154
    abilityHaste: () => 'you may activate abilities of your creatures the turn they arrive', yourManaFlare: () => 'whenever you tap a land for mana, add one more mana of any type it made',
    grantEquip: () => `Equipment you control have equip ${st.cost}${st.cond ? ` while ${explainCond(st.cond)}` : ''}`, equipInstant: () => 'during your turn you may equip any time you could cast an instant', equipFreeFirst: () => 'the first equip ability you activate each of your turns is free',
    colorlessTwice: () => 'abilities of your colorless spells and other colorless permanents trigger an additional time', equippedTwice: () => 'while this is equipped, its abilities and those of Equipment attached to it trigger an additional time',
    groupEvadeLess: () => "creatures with less power than this one can't block your creatures", annihilatorCounters: () => 'annihilator X, where X is the number of +1/+1 counters on this',
transmute: () => `it loses all abilities${st.sub ? ` and is a ${st.sub}` : ''}${st.pt ? ` with base power and toughness ${st.pt.join('/')}` : ''}`, becomeWhile: () => `while ${explainCond(st.cond)}, this is a ${(st.pt || []).join('/')} ${st.sub} with ${(st.kws || []).join(', ')} and "${st.gives}"`, blockTax: () => `while this attacks, creatures can't block unless their controller pays {${st.n}} each`, keepMana: () => `you don't lose unspent {${st.color}} mana`, grantBlitz: () => `creature spells you cast with mana value ${st.minMv}+ have blitz (for their mana cost)`, blitzLess: () => `blitz costs you {${st.n}} less for each time you've cast your commander`, grantEmerge: () => 'creature spells you cast have emerge (for their mana cost)', grantCasualty: () => `${st.first ? 'the first' : 'each'} ${st.filter} spell you cast${st.first ? ' each turn' : ''} has casualty ${st.n} (sacrifice a creature with power ${st.n}+ to copy it)`, grantDredge: () => `${st.filter} cards in your graveyard have dredge ${st.n}`, grantMiracle: () => `${st.filter} cards in your hand have miracle ${st.cost ? st.cost.toUpperCase() : `(their mana cost, {${st.reduce}} less)`}`, // v1.159
    grantBloodthirst: () => `your other colorless creatures enter with ${st.n} +1/+1 counters if an opponent was dealt damage this turn`, castExiledTurn: () => 'once each turn, you may cast a small enough spell exiled with this card this turn for free',
    cantLose: () => `${st.whileAttached ? 'while this is attached to a creature you control, ' : ''}you can't lose the game and your opponents can't win the game`, gyAbilities: () => `this has all activated abilities of all ${cap(st.sub)} cards in your graveyard`,
    extraColorless: () => 'whenever you tap a permanent for {C}, add an additional {C}', extraLandMana: () => `whenever you tap a ${st.sub} for mana, add an additional {${st.color}}`, allLandsType: () => `each land is a ${st.sub} too`,
    boastTwice: () => 'your creatures can boast twice during each of your turns', noHandPlay: () => "you can't play lands or cast spells from your hand", blackForLife: () => 'you may pay 2 life instead of each {B} in a cost', skipDraw: () => 'you skip your draw step', oppNoLifeGain: () => "your opponents can't gain life", doubleOppLoss: () => 'during your turn, opponents lose twice as much life', counterThreshold: () => `when it has ${st.n}+ ${st.counter} counters: ${(st.effects || []).map(explainEffect).join(', ')}`,
    exileInsteadDie: () => `an opponent's nontoken creature that would die is exiled instead${st.token ? `, and you create a ${st.token.name || ''} token` : ''}${st.gain ? `, and you gain ${st.gain} life` : ''}`,
    abilityCostLessGroup: () => `activated abilities of ${describeFilter(st.filter || {})} cost {${st.n}} less to activate`,
    hojo: () => `the first activated ability you activate during your turn that targets a creature you control costs {${st.n}} less`,
    landsUntapped: () => 'lands you control enter untapped',
    lifeForPip: () => `${st.filter} spells you cast can cost {${st.color}} less if you pay ${st.life} life as you cast them`,
    etbTriggersTwice: () => `if ${st.types?.length ? `an ${st.types.join(' or ')}` : 'a permanent'} entering makes an ability of a permanent you control trigger, it triggers an additional time`,
    devotionNotCreature: () => `this card isn't a creature while your devotion to ${(st.colors || []).map((k) => COLOR[k]).join(' and ')} is less than ${st.n}`,
    untapOthers: () => (st.group ? "these permanents untap during each other player's untap step" : "this card untaps during each other player's untap step"), castFromTop: () => (st.filter ? `you may cast ${st.filter.join(' and ')} spells from the top of your library` : st.chosen ? 'you may cast creature spells of the chosen type from the top of your library' : `${st.once ? 'once each turn, ' : ''}you may ${st.lands === true ? 'play lands' : st.lands ? `play ${st.lands} lands` : ''}${st.lands && st.what ? ' and ' : ''}${st.what ? `cast ${st.what}` : ''} from the top of your library${st.citadel ? ', paying life instead of mana' : ''}${st.flash ? ' (as though they had flash)' : ''}${st.cond || st.condK ? ' (only while its condition holds)' : ''}${st.extraCost ? (st.extraCost.cost === 'sacNonland' ? ' by also sacrificing a nonland permanent' : st.extraCost.cost === 'removeCounter' ? ' by also removing a counter from one of your creatures' : ` by also paying ${st.extraCost.n} life`) : ''}${st.equipAttach ? ' (an Equipment cast this way attaches to one of your creatures as it enters)' : ''}${st.onCast ? ' (and you get a bonus when you do)' : ''}`),
    namedKw: () => `${st.sub === 'equipment' ? 'Equipment' : st.sub + 's'} named ${(st.names || []).map((n) => (n === '~' ? 'this card' : n)).join(', ')} have ${(st.keywords || []).join(', ')}`, freeCastType: () => `you may cast ${st.subtype} spells without paying their mana costs`, oppEnterTapped: () => `${st.what ? st.what.map((w) => w + 's').join(' and ') : 'creatures and nonbasic lands'} your opponents control enter tapped`, targetLifeTax: () => `spells your opponents cast that target this cost ${st.n} more life`,
    valgavoth: () => "a card you didn't control that would go to an opponent's graveyard is exiled instead", valgaPlay: () => 'during your turn you may play cards exiled with this, paying life equal to their mana value instead of mana',
    sowerLink: () => 'whenever one of the two chosen players is dealt damage, the other loses that much life',
    etbExtra: () => (st.subtype === '@chosen' ? 'each other creature you control of the chosen type enters with an extra +1/+1 counter' : `${st.fromGy ? 'while this card is in your graveyard, ' : ''}each ${st.notSub ? `non-${st.notSub} creature` : st.subtype} you control enters with an extra +1/+1 counter`), shuffleInsteadOfGy: () => 'if this card would go to a graveyard, it is shuffled into its owner\'s library instead',
    spendAny: () => `you may spend mana as though it were mana of any ${st.anyType ? 'type' : 'color'}${st.spells ? ` to cast ${st.spells} spells` : ''}`,
    plusTokens: () => `whenever you create tokens, also create ${st.thatMany ? 'that many' : 'one'} ${st.token?.name || ''} token(s)`, noOppCastMyTurn: () => "your opponents can't cast spells during your turn",
    castSelfFromGy: () => (st.cond ? `you may cast this card from your graveyard while ${explainCond(st.cond)}` : "you may cast this card from your graveyard"),
    dmgToOppMult: () => `damage your sources would deal to opponents and their permanents is ${st.mult === 3 ? 'tripled' : 'doubled'}`,
    uncounterable: () => `your ${(st.filter || []).map(typeName).join(', ')} spells can't be countered`, noteOnly: () => 'reminder only (no effect of its own)', spellCap: () => `each player can't cast more than ${st.n} spell${st.n > 1 ? 's' : ''} each turn`,
  };
  return (S[st.kind] ? S[st.kind]() : st.kind) + cond;
}
export const staticExplained = (kind) => !!explainStatic({ kind }) && explainStatic({ kind }) !== kind;
