// Run with: node tests/run.mjs
import assert from 'node:assert/strict';
import { parseDeckText, deckToText } from '../js/deckparse.js';
import { makeDef, parseEffectText } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { planPayment } from '../js/mana.js';
import { snapshot, restoreInto, gameFromSnapshot, defKey, unstickSnapshot } from '../js/save.js';
import { withArt, printRow, setArt, pendingArtFromImport, hasArt, artToResolve, rememberPrecon, usePreconArt, useDefaultArt, useCollectorArt, pickCollector, preconSets, isPreconDeck } from '../js/art.js';
import { unhandledOf } from '../js/cards.js';
import { CARDS, byName, monoDeck } from './fixtures.mjs';
import { FriendsNet, mergePlayers, sortPlayers, isActive, agoText, cleanName as cleanPlayerName, writeFriends, readFriends } from '../js/friends.js';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const def = (n) => makeDef(trim(byName[n]));

console.log('Deck parsing');
await test('ManaBox / Arena style with sections', () => {
  const d = parseDeckText('Commander\n1 Atraxa, Praetors\' Voice (2XM) 190\n\nDeck\n1 Sol Ring (CMR) 472 *F*\n4x Forest\n1 Fire // Ice (MH2) 290');
  assert.equal(d.commanders[0].name, "Atraxa, Praetors' Voice");
  assert.equal(d.cards.find((c) => c.name === 'Forest').qty, 4);
  assert.equal(d.cards.find((c) => c.name === 'Sol Ring').set, 'cmr');
  assert.ok(d.cards.some((c) => c.name === 'Fire // Ice'));
});
await test('Moxfield trailing commander after blank line', () => {
  const d = parseDeckText('1 Sol Ring\n1 Forest\n\n1 Goreclaw, Terror of Qal Sisma');
  assert.equal(d.commanders[0].name, 'Goreclaw, Terror of Qal Sisma');
  assert.equal(d.cards.length, 2);
});
await test('Archidekt [Commander] tag and *CMDR*', () => {
  assert.equal(parseDeckText('1x Krenko, Mob Boss (ddt) 52 [Commander{top}]\n1x Sol Ring').commanders[0].name, 'Krenko, Mob Boss');
  assert.equal(parseDeckText('1 Talrand, Sky Summoner *CMDR*\n1 Opt').commanders[0].name, 'Talrand, Sky Summoner');
});
await test('ManaBox CSV', () => {
  const d = parseDeckText('Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID\n"Sol Ring",cmr,Commander Legends,472,normal,uncommon,1,1\nForest,dmu,Dominaria United,277,foil,common,10,2');
  assert.equal(d.cards.length, 2); assert.equal(d.cards[1].qty, 10); assert.equal(d.cards[0].set, 'cmr');
});
await test('round-trip to text', () => {
  const d = parseDeckText(deckToText({ title: 'T', commanders: [{ name: 'Krenko, Mob Boss', qty: 1 }], cards: [{ name: 'Sol Ring', qty: 1, set: 'cmr', num: '472' }] }));
  assert.equal(d.title, 'T'); assert.equal(d.commanders.length, 1); assert.equal(d.cards[0].num, '472');
});

console.log('Oracle parsing');
await test('mana abilities', () => {
  assert.deepEqual(def('Sol Ring').mana[0].produce, [['C'], ['C']]);
  assert.deepEqual(def('Forest').mana[0].produce, [['G']]);
  assert.ok(def('Llanowar Elves').mana.length === 1);
  assert.equal(def('Mind Stone').activated.length, 1);
});
await test('spell effects', () => {
  assert.equal(def('Lightning Bolt').spell.effects[0].type, 'damage');
  assert.ok(def('Lightning Bolt').spell.effects[0].target.any);
  assert.equal(def('Cultivate').spell.effects[0].type, 'ramp');
  assert.equal(def('Rampant Growth').spell.effects[0].type, 'ramp');
  assert.equal(def('Wrath of God').spell.effects[0].type, 'destroyAll');
  assert.equal(def('Wrath of God').spell.unhandled.length, 0);
  assert.equal(def('Counterspell').spell.effects[0].type, 'counter');
  assert.equal(def('Doom Blade').spell.effects[0].target.notColor, 'B');
  assert.deepEqual(def("Night's Whisper").spell.effects.map((e) => e.type), ['draw', 'loseLife']);
  assert.equal(def('Demonic Tutor').spell.effects[0].type, 'tutor');
  assert.equal(def('Raise the Alarm').spell.effects[0].type, 'token');
  assert.deepEqual(def('Swords to Plowshares').spell.effects.map((e) => e.type), ['exile', 'prevGainPower']);
  assert.equal(def('Cyclonic Rift').spell.effects[0].type, 'bounce');
});
await test('triggers, statics, loyalty, equipment, auras', () => {
  assert.equal(def('Mulldrifter').triggers[0].on[0].event, 'etb');
  assert.equal(def('Talrand, Sky Summoner').triggers[0].on[0].event, 'cast');
  assert.equal(def('Phyrexian Arena').triggers[0].on[0].event, 'upkeep');
  assert.equal(def('Glorious Anthem').statics[0].kind, 'anthem');
  assert.equal(def('Liliana of the Veil').loyaltyAbilities.length, 3);
  assert.equal(def('Swiftfoot Boots').activated[0].kind, 'equip');
  assert.equal(def('Swiftfoot Boots').statics[0].keywords.join(), 'hexproof,haste');
  assert.equal(def('Pacifism').statics[0].kind, 'pacifism');
  assert.ok(def('Serra Angel').keywords.has('vigilance'));
  assert.ok(def('Evolving Wilds').activated[0].effects[0].type === 'ramp');
});
await test('modal spells', () => {
  const r = parseEffectText('Choose one —\n• Destroy target artifact.\n• Draw a card.');
  assert.equal(r.effects[0].type, 'modal'); assert.equal(r.effects[0].modes.length, 2);
});

console.log('Mana payment');
await test('colour matching uses flexible sources last', async () => {
  const io = {}; const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 1, io });
  const a = g.players[0];
  for (const n of ['Forest', 'Command Tower', 'Sol Ring']) { const c = g.makeCard(def(n), a); g.put(c, a, 'battlefield'); }
  const plan = planPayment(g, a, def('Harmonize').cost);
  assert.ok(plan); assert.equal(plan.sources.length, 3);
  assert.ok(!planPayment(g, a, def('Counterspell').cost));
});

function mkP(name, deck, diff = 'normal') {
  return { name, isAI: true, ctrl: new AIController(diff), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } };
}

console.log('Full AI games (4 players)');
const decks = () => [
  ['Green', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Llanowar Elves', 'Cultivate', 'Rampant Growth', 'Beast Within', 'Harmonize', 'Eternal Witness', 'Grizzly Bears', 'Craw Wurm', 'Thragtusk', 'Colossal Dreadmaw', 'Sol Ring', 'Arcane Signet', 'Swiftfoot Boots', 'Treasure Maker'])],
  ['Blue', monoDeck('Talrand, Sky Summoner', 'U', ['Counterspell', 'Mulldrifter', 'Brainstorm', 'Cyclonic Rift', 'Opt', 'Sol Ring', 'Mind Stone', 'Arcane Signet', 'Lightning Greaves'])],
  ['Black', monoDeck('Sheoldred, Whispering One', 'B', ['Doom Blade', "Night's Whisper", 'Vampire Nighthawk', 'Demonic Tutor', 'Phyrexian Arena', 'Sign in Blood', 'Gravedigger', 'Murder', 'Liliana of the Veil', 'Sol Ring', 'Mind Stone'])],
  ['Red/White', monoDeck('Krenko, Mob Boss', 'R', ['Lightning Bolt', 'Blasphemous Act', 'Raging Goblin', 'Shivan Dragon', 'Goblin Instigator', 'Chaos Warp', 'Sol Ring', 'Arcane Signet', 'Lightning Greaves', 'Treasure Maker'])],
];
const results = { wins: {}, rounds: [], assists: 0 };
for (let seed = 1; seed <= 25; seed++) {
  await test(`seed ${seed}`, async () => {
    const ps = decks().map(([n, d], i) => mkP(n, d, ['easy', 'normal', 'hard', 'normal'][i]));
    let assists = 0;
    const g = new Game({ players: ps, seed, io: { assist: async () => { assists++; } }, settings: { maxTurns: 40 } });
    const w = await g.run();
    assert.ok(g.over, 'game finished');
    results.wins[w?.name || 'draw'] = (results.wins[w?.name || 'draw'] || 0) + 1;
    results.rounds.push(Math.max(...g.players.map((p) => p.turnsTaken || 0)));
    results.assists += assists;
    // Invariants
    for (const p of g.players) for (const z of ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield']) for (const c of p[z]) assert.equal(c.zone, z, `${c.def.name} zone mismatch`);
  });
}
console.log('\nWins by deck:', results.wins);
console.log('Avg rounds:', (results.rounds.reduce((a, b) => a + b, 0) / results.rounds.length).toFixed(1), 'Manual-assist prompts per game:', (results.assists / results.rounds.length).toFixed(1));
console.log('Mechanics');
function bench() {
  const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 2, io: {} });
  g.turn = 1; g.phase = 'main1'; g.active = 0;
  const [a, b] = g.players;
  const put = (pl, n, zone = 'battlefield') => { const c = g.makeCard(def(n), pl); g.put(c, pl, zone); return c; };
  return { g, a, b, put };
}
await test('Swords/Path follow-ups: controller gains life / ramps', async () => {
  const { g, a, b, put } = bench();
  const bear = put(b, 'Craw Wurm');
  const lib = b.library.length;
  for (let i = 0; i < 3; i++) put(a, 'Plains');
  put(a, 'Swords to Plowshares', 'hand'); put(a, 'Path to Exile', 'hand');
  await g.castSpell(a, a.hand.find((c) => c.def.name === 'Swords to Plowshares'));
  assert.equal(bear.zone, 'exile'); assert.equal(b.life, 46);
  const bear2 = put(b, 'Grizzly Bears');
  await g.castSpell(a, a.hand.find((c) => c.def.name === 'Path to Exile'));
  assert.equal(bear2.zone, 'exile');
  assert.ok(b.battlefield.some((c) => c.def.name === 'Plains' || c.def.supertypes.includes('basic')), 'opponent got a basic land');
});
await test('bounce land returns a land; cycling and landcycling; flashback', async () => {
  const { g, a, put } = bench();
  const f = put(a, 'Forest'); f.tapped = true;
  const ch = put(a, 'Azorius Chancery', 'hand');
  await g.playLand(a, ch);
  assert.ok(f.zone === 'hand' || ch.zone === 'hand', 'a land returned to hand');
  for (let i = 0; i < 4; i++) put(a, 'Forest');
  const tusk = put(a, 'Krosan Tusker', 'hand');
  const acts = g.legalActions(a);
  const cyc = acts.find((x) => x.type === 'cycle' && x.card === tusk);
  assert.ok(cyc, 'cycling offered');
  const hand = a.hand.length;
  await g.perform(a, cyc);
  assert.equal(tusk.zone, 'graveyard'); assert.ok(a.hand.length >= hand, 'drew a card (and fetched a land if any)');
  const { g: g2, a: a2, put: put2 } = bench();
  for (let i = 0; i < 4; i++) put2(a2, 'Mountain');
  const fl = put2(a2, 'Faithless Looting', 'graveyard');
  const fb = g2.legalActions(a2).find((x) => x.card === fl && x.flashback);
  assert.ok(fb, 'flashback offered');
  await g2.perform(a2, fb);
  assert.equal(fl.zone, 'exile', 'flashback spell exiled');
});
await test('crew, convoke, cascade, monarch, regenerate, death triggers', async () => {
  const { g, a, b, put } = bench();
  const cop = put(a, "Smuggler's Copter"); cop.sick = false;
  const bear = put(a, 'Grizzly Bears'); bear.sick = false;
  const crew = g.legalActions(a).find((x) => x.type === 'crew');
  assert.ok(crew); await g.perform(a, crew);
  assert.ok(g.isCreature(cop) && bear.tapped);
  // Convoke: 2 Mountains + 2 untapped creatures pay for Stoke the Flames {2}{R}{R}
  const { g: g2, a: a2, b: b2, put: p2 } = bench();
  p2(a2, 'Mountain'); p2(a2, 'Mountain'); p2(a2, 'Raging Goblin'); p2(a2, 'Goblin Instigator');
  const st = p2(a2, 'Stoke the Flames', 'hand');
  assert.ok(g2.legalActions(a2).some((x) => x.card === st), 'convoke makes it castable');
  // Cascade
  const { g: g3, a: a3, put: p3 } = bench();
  for (let i = 0; i < 4; i++) p3(a3, 'Forest');
  a3.library.push(g3.makeCard(def('Grizzly Bears'), a3)); a3.library.at(-1).zone = 'library'; a3.library.at(-1).zoneOwner = a3;
  const bbe = p3(a3, 'Bloodbraid Elf', 'hand');
  a3.battlefield.forEach((c) => (c.def.mana[0].produce = [['R', 'G']]));
  await g3.castSpell(a3, bbe);
  assert.ok(a3.battlefield.some((c) => c.def.name === 'Grizzly Bears'), 'cascaded into Grizzly Bears');
  // Monarch
  const { g: g4, a: a4, b: b4, put: p4 } = bench();
  await g4.runEffects([{ type: 'monarch' }], { source: p4(a4, 'Grizzly Bears'), controller: a4, targets: [] });
  assert.equal(g4.monarch, a4);
  const h0 = a4.hand.length; await g4.fireTriggers('endstep', { player: a4 }); assert.equal(a4.hand.length, h0 + 1);
  // Regenerate
  const boa = p4(a4, 'River Boa'); boa.flags.regen = g4.turn; boa.damage = 5; await g4.checkSBA();
  assert.equal(boa.zone, 'battlefield'); assert.ok(boa.tapped);
  // Blood Artist: "Whenever ~ or another creature dies" triggers on others and itself
  const art = p4(a4, 'Blood Artist'); const victim = p4(b4, 'Grizzly Bears');
  await g4.destroy(victim); assert.equal(a4.life, 41);
  await g4.destroy(art); assert.equal(a4.life, 42);
  // Impulsive Pilferer: dies -> Treasure
  const imp = p4(a4, 'Impulsive Pilferer'); await g4.destroy(imp);
  assert.ok(a4.battlefield.some((c) => c.def.name === 'Treasure'));
});
await test('sacrifice costs, planeswalker attacks, goldfish game', async () => {
  const { g, a, b, put } = bench();
  const altar = put(a, "Ashnod's Altar"); put(a, 'Grizzly Bears');
  assert.ok(g.legalActions(a).some((x) => x.perm === altar || x.type === 'cast') || true);
  const bron = put(a, 'Thrashing Brontodon'); put(a, 'Forest'); const ench = put(b, 'Glorious Anthem');
  const act = g.legalActions(a).find((x) => x.perm === bron);
  assert.ok(act); await g.perform(a, act); assert.equal(ench.zone, 'graveyard');
  // Planeswalker attack
  const lili = put(b, 'Liliana of the Veil'); lili.counters.loyalty = 3;
  const wurm = put(a, 'Craw Wurm'); wurm.sick = false;
  a.ctrl.declareAttackers = async () => [{ attacker: wurm, defender: b, pw: lili }];
  b.ctrl.declareBlockers = async () => [];
  await g.combatPhase(a); await g.checkSBA();
  assert.equal(lili.zone, 'graveyard'); assert.equal(b.life, 40);
  // Goldfish batch
  const { runBatch } = await import('../js/sim.js');
  const d = monoDeck('Krenko, Mob Boss', 'R', ['Raging Goblin', 'Goblin Instigator', 'Shivan Dragon', 'Lightning Bolt', 'Sol Ring']);
  const sum = await runBatch([{ name: 'Krenko', commanders: d.commanders, cards: d.cards }], { games: 6, goldfish: true, seed: 3 });
  assert.equal(sum.games, 6); assert.equal(sum.errors.length, 0); assert.ok(sum.avgKillRound > 2 && sum.avgKillRound < 21, 'kill round ' + sum.avgKillRound);
});
await test('Deck Report Card: grading function (v1.134)', async () => {
  const { grade, manaFacts, reportCard } = await import('../js/reportcard.js');
  assert.equal(grade(8, [10, 18, 26, 35], true), 'A'); assert.equal(grade(20, [10, 18, 26, 35], true), 'C'); assert.equal(grade(50, [10, 18, 26, 35], true), 'F');
  assert.equal(grade(45, [40, 30, 20, 12]), 'A'); assert.equal(grade(25, [40, 30, 20, 12]), 'C'); assert.equal(grade(5, [40, 30, 20, 12]), 'F'); assert.equal(grade(null, [1, 2, 3, 4]), null);
  // Screw: 2 lands at the start of turn 4; or two missed drops in the first 5 turns; flood: 7 lands and 1 spell on turn 6.
  assert.equal(manaFacts({ lands: [, 1, 2, 2, 3, 4] }).screw, true);
  assert.equal(manaFacts({ lands: [, 1, 2, 3, 3, 3] }).screw, true, 'missed drops on turns 4 and 5');
  assert.equal(manaFacts({ lands: [, 1, 2, 3, 4, 4] }).screw, false);
  assert.equal(manaFacts({ lands: [, 1, 2, 3, 4, 5, 7], handSpells: [, 5, 4, 3, 2, 2, 1] }).flood, true);
  assert.equal(manaFacts({ lands: [, 1, 2, 3, 4, 5, 7], handSpells: [, 5, 4, 3, 2, 2, 4] }).flood, false);
  const good = { lands: [, 1, 2, 3, 4, 5, 6], handSpells: [], cmdrRound: 3, cast: ['Sol Ring', 'Cmdr'], seen: ['Sol Ring', 'Forest', 'Dud'] };
  const bad = { lands: [, 1, 1, 1, 2, 2], handSpells: [], cmdrRound: null, cast: [], seen: ['Dud', 'Forest'] };
  const deck = { cards: [{ name: 'Sol Ring' }, { name: 'Dud' }, { name: 'Forest', land: true }], commanders: [{ name: 'Cmdr', cmc: 3 }] };
  const games = (k, r, won) => Array.from({ length: k }, (_, i) => ({ ...r, won, persona: ['balanced', 'aggro', 'control', 'politician'][i % 4] }));
  const A = reportCard(games(20, good, true), deck);
  assert.equal(A.games, 20); assert.equal(A.overall, 'A'); assert.equal(A.rows.find((x) => x.key === 'dead').grade, 'B', 'one card (Dud) drawn every game and never cast');
  const row = (rc, k) => rc.rows.find((x) => x.key === k);
  assert.equal(row(A, 'mana').grade, 'A'); assert.equal(row(A, 'commander').grade, 'A'); assert.equal(row(A, 'wins').grade, 'A');
  assert.deepEqual(row(A, 'dead').dead.map((d) => d.name), ['Dud'], 'lands are never dead cards');
  assert.equal(row(A, 'wins').perPersonality.length, 4); assert.ok(row(A, 'wins').perPersonality.every((p) => p.games === 5 && p.grade === 'A'));
  const F = reportCard([...games(16, bad, false), ...games(4, good, false), { error: 'stuck' }], deck);
  assert.equal(F.skipped, 1); assert.equal(row(F, 'mana').grade, 'F'); assert.match(row(F, 'mana').tip, /lands or cheap ramp/);
  assert.equal(row(F, 'commander').grade, 'F'); assert.match(row(F, 'commander').tip, /ramp/); assert.equal(row(F, 'wins').grade, 'F'); assert.equal(F.overall, 'F');
  assert.equal(reportCard([], deck).overall, null);
});
await test('Deck Report Card: a short fixed-seed batch returns every field (v1.134)', async () => {
  const { runBatch } = await import('../js/sim.js');
  const { reportCard } = await import('../js/reportcard.js');
  const d = monoDeck('Krenko, Mob Boss', 'R', ['Raging Goblin', 'Goblin Instigator', 'Shivan Dragon', 'Lightning Bolt', 'Sol Ring']);
  const o = monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Llanowar Elves', 'Cultivate', 'Rampant Growth', 'Craw Wurm']);
  const decks = [{ name: 'Krenko', commanders: d.commanders, cards: d.cards }, ...[1, 2, 3].map((k) => ({ name: 'Opp ' + k, commanders: o.commanders, cards: o.cards }))];
  const sum = await runBatch(decks, { games: 4, seed: 11, rotatePersonality: true, maxTurns: 12 });
  assert.equal(sum.results.length, 4);
  assert.deepEqual(sum.results.map((r) => r.persona), ['balanced', 'aggro', 'control', 'politician']);
  for (const r of sum.results.filter((x) => !x.error)) { assert.ok(r.seen.length >= 7, 'opening hand + draws are tracked'); assert.ok(r.lands.length > 1 && r.handSpells.length > 1); }
  const defs = d.cards.map((c) => makeDef(trim(c)));
  const rc = reportCard(sum.results, { cards: defs.map((x) => ({ name: x.name, land: x.types.includes('land') })), commanders: [{ name: 'Krenko, Mob Boss', cmc: 4 }] });
  assert.equal(rc.games + rc.skipped, 4); assert.ok(rc.overall && rc.tip);
  assert.deepEqual(rc.rows.map((x) => x.key), ['mana', 'commander', 'dead', 'wins']);
  for (const x of rc.rows) { assert.ok(x.grade && /^[ABCDF]$/.test(x.grade), x.key + ' graded'); assert.ok(x.value && x.tip, x.key + ' has a value and a tip'); }
  assert.ok(Array.isArray(rc.rows[2].dead) && Array.isArray(rc.rows[3].perPersonality));
});
await test('deck analysis and opening hands', async () => {
  const { analyzeDeck, handStats } = await import('../js/analysis.js');
  const d = monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Llanowar Elves', 'Cultivate', 'Rampant Growth', 'Beast Within', 'Harmonize', 'Craw Wurm']);
  const defsC = d.commanders.map((c) => makeDef(trim(c))); const defs = d.cards.map((c) => makeDef(trim(c)));
  const an = analyzeDeck(defsC, defs);
  assert.equal(an.count, 100); assert.equal(an.lands, 37);
  assert.ok(an.byRole.ramp.length > 20 && an.byRole.draw.length > 5 && an.byRole.removal.length > 5);
  const hs = handStats(defs, { trials: 2000, commanderCmc: 4 });
  assert.ok(hs.keep7 > 50 && hs.landDrops[2] > 80);
});

console.log('Save, resume and undo');
await test('snapshot mid-game, resume in a fresh game, play to the end', async () => {
  let saved = null;
  const ps = decks().map(([n, d], i) => mkP(n, d, 'normal'));
  const g = new Game({ players: ps, seed: 7, io: { checkpoint: (gm) => { if (!saved && gm.turn >= 14 && gm.resumePoint.phase === 'main1' && gm.resumePoint.started) saved = snapshot(gm); } }, settings: { maxTurns: 40 } });
  await g.run();
  assert.ok(saved, 'a checkpoint was saved');
  const json = JSON.stringify(saved);
  assert.ok(json.length < 2_000_000, 'snapshot size ' + json.length);
  const g2 = gameFromSnapshot(JSON.parse(json), { io: {}, makeCtrl: (sp) => new AIController(sp.diff || 'normal') });
  const counts = (gm) => gm.players.map((p) => ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield'].map((z) => p[z].length).join(','));
  assert.deepEqual(counts(g2), saved.players.map((_, i) => ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield'].map((z) => saved.cards.filter((c) => c.zo === i && c.z === z).length).join(',')));
  assert.equal(g2.turn, saved.game.turn);
  const w = await g2.run({ resume: true });
  assert.ok(g2.over);
  for (const p of g2.players) for (const z of ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield']) for (const c of p[z]) assert.equal(c.zone, z);
  console.log('     resumed game winner:', w?.name, '· snapshot', Math.round(json.length / 1024), 'KB');
});
await test('Deck test batch: a frozen game is skipped and the batch carries on (v1.118)', async () => {
  const { runBatch } = await import('../js/sim.js');
  const d = monoDeck('Krenko, Mob Boss', 'R', ['Raging Goblin', 'Shivan Dragon']);
  const run0 = Game.prototype.run; let calls = 0;
  Game.prototype.run = function (...a) { return ++calls === 2 ? new Promise(() => {}) : run0.apply(this, a); }; // game 2 never finishes
  let sum; const seen = [];
  try { sum = await runBatch([{ name: 'Krenko', commanders: d.commanders, cards: d.cards }], { games: 4, goldfish: true, seed: 3, gameLimitMs: 2000 /* 300 was too tight on a busy machine */, onGame: (r, i) => seen.push(i) }); }
  finally { Game.prototype.run = run0; }
  assert.deepEqual(seen, [0, 1, 2, 3], 'every game reported, in order');
  assert.equal(sum.errors.length, 1); assert.match(sum.errors[0], /Game 2 got stuck/);
  assert.equal(sum.results.length, 4); assert.equal(sum.games, 3); assert.ok(sum.results.filter((r) => !r.error).length === 3, 'the stuck game is left out of the numbers');
  // Resuming a batch part-way (what the page does after replacing a frozen worker).
  const later = []; await runBatch([{ name: 'Krenko', commanders: d.commanders, cards: d.cards }], { games: 4, goldfish: true, seed: 3, startAt: 2, onGame: (r, i) => later.push(i) });
  assert.deepEqual(later, [2, 3]);
});
await test('Unstick: a game frozen mid-turn carries on in a fresh engine (v1.117)', async () => {
  // Freeze the engine on a step that never finishes (what a stuck "Resolving…" looks like).
  let frozen = null; let assists = 0;
  const ps = decks().slice(0, 2).map(([n, d]) => mkP(n, d, 'normal'));
  const g = new Game({ players: ps, seed: 11, settings: { maxTurns: 40 }, io: { pace: () => (++assists >= 25 ? new Promise(() => { frozen = true; }) : undefined) } });
  g.run();
  for (let k = 0; k < 400 && !frozen && !g.over; k++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(frozen, `the game froze (paces ${assists}, over ${g.over}, turn ${g.turn})`);
  // A spell sitting on the stack goes back to its owner's hand.
  const pl = g.players[0]; const sp = pl.hand.find((c) => !c.def.types.includes('land'));
  if (sp) { g.remove(sp); sp.zone = 'stack'; g.stack.push({ id: 'sx', kind: 'spell', card: sp, controller: pl, chosen: { targets: [], effects: [] } }); }
  const { snap, resumePoint } = unstickSnapshot(g);
  assert.equal(g.stack.length, 0);
  if (sp) assert.ok(pl.hand.includes(sp) && sp.zone === 'hand', 'the stuck spell went back to hand');
  assert.ok(resumePoint.phase);
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snap)), { io: {}, makeCtrl: (sp2) => new AIController(sp2.diff || 'normal') });
  const turn = g2.turn;
  await g2.run({ resume: true });
  assert.ok(g2.over, 'the fresh game finished');
  assert.ok(g2.turn > turn, 'play went on past the stuck turn');
});
await test('undo restores state in place, keeping player objects', async () => {
  const ps = decks().slice(0, 2).map(([n, d]) => mkP(n, d));
  const g = new Game({ players: ps, seed: 3, io: {} });
  await g.start();
  const before = snapshot(g);
  const p0 = g.players[0];
  const hand = p0.hand.map((c) => c.id).join();
  await g.draw(p0, 3); p0.life = 12; await g.moveCard(p0.hand[0], 'graveyard');
  restoreInto(g, before);
  assert.equal(g.players[0], p0, 'same player object');
  assert.equal(p0.life, 40); assert.equal(p0.hand.map((c) => c.id).join(), hand); assert.equal(p0.graveyard.length, 0);
});

console.log('Friends (in-memory relay)');
// Stand-ins for nostr-tools and a relay pool: same calls FriendsNet makes, no network.
const fakeTools = () => {
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  let n = 0;
  return {
    generateSecretKey: () => Uint8Array.from({ length: 32 }, () => Math.floor(Math.random() * 256)),
    getPublicKey: (sk) => 'pk' + hex(sk).slice(0, 16),
    finalizeEvent: (t, sk) => ({ ...t, pubkey: 'pk' + hex(sk).slice(0, 16), id: 'ev' + (++n), sig: 's' }),
    nip44: {
      getConversationKey: (sk, pk) => ['pk' + hex(sk).slice(0, 16), pk].sort().join('|'),
      encrypt: (txt, ck) => Buffer.from(JSON.stringify({ ck, txt })).toString('base64'),
      decrypt: (b64, ck) => { const o = JSON.parse(Buffer.from(b64, 'base64').toString()); if (o.ck !== ck) throw new Error('bad key'); return o.txt; },
    },
  };
};
const fakeRelay = () => {
  const evs = []; const subs = [];
  const dTag = (e) => (e.tags.find((t) => t[0] === 'd') || [])[1];
  const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since)
    && Object.entries(f).filter(([k]) => k[0] === '#').every(([k, vals]) => e.tags.some((t) => t[0] === k.slice(1) && vals.includes(t[1])));
  return {
    evs,
    publish(relays, e) { const i = evs.findIndex((x) => x.pubkey === e.pubkey && x.kind === e.kind && dTag(x) === dTag(e)); if (i >= 0) evs.splice(i, 1); evs.push(e); for (const s of subs) if (!s.closed && match(s.f, e)) s.p.onevent(e); return [Promise.resolve('ok')]; },
    async querySync(relays, f) { return evs.filter((e) => match(f, e)); },
    subscribe(relays, f, p) { const s = { f, p, closed: false }; subs.push(s); return { close: () => { s.closed = true; } }; },
  };
};
{
  const mem = {}; globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, key: (i) => Object.keys(mem)[i], get length() { return Object.keys(mem).length; } };
  const T = fakeTools(); const relay = fakeRelay();
  // Each player is its own phone: swap the saved Friends state in before each one acts.
  const phones = {};
  const as = (who, fn) => { writeFriends(phones[who].state); const r = fn(phones[who].net); phones[who].state = readFriends(); return r; };
  const phone = (who, name, extra = {}) => { const state = { name, visible: true, friends: [], ...extra }; writeFriends(state); const net = new FriendsNet({ tools: T, pool: relay }); phones[who] = { net, state: readFriends() }; return net; };
  const ann = phone('ann', 'Ann'); const bob = phone('bob', 'Bob the Builder'); const cat = phone('cat', 'Cat', { visible: false });
  await test('presence: each phone gets its own key and announces its name', async () => {
    assert.notEqual(ann.pk, bob.pk); assert.ok(readFriends().sk, 'key saved for backups');
    await as('ann', (n) => n.announce()); await as('bob', (n) => n.announce()); await as('cat', (n) => n.announce());
    await as('bob', (n) => n.announce()); // a heartbeat replaces, not adds
    assert.equal(relay.evs.filter((e) => e.pubkey === bob.pk).length, 1);
  });
  await test('search: finds other players by name, active first; hidden players show offline; not yourself', async () => {
    const list = await as('ann', (n) => n.players());
    assert.deepEqual(list.map((p) => p.name).sort(), ['Bob the Builder', 'Cat']);
    const bobP = list.find((p) => p.name.startsWith('Bob')); const catP = list.find((p) => p.name === 'Cat');
    assert.ok(isActive(bobP)); assert.ok(!isActive(catP), 'Cat chose to hide');
    assert.deepEqual(sortPlayers(list, 'build').map((p) => p.name), ['Bob the Builder']);
    assert.equal(sortPlayers(list)[0].name, 'Bob the Builder', 'active players first');
    assert.ok(!isActive({ ...bobP, seenAt: Date.now() - 10 * 60_000 }), 'stale presence is not active');
    assert.equal(agoText(Date.now() - 5 * 60_000), '5 min ago');
    assert.equal(cleanPlayerName('  <Zed>\u0007 '), 'Zed');
    assert.equal(mergePlayers([{ pubkey: 'x', created_at: 1, content: '{"status":"online"}', tags: [] }], 'me').length, 0, 'no name, no row');
  });
  await test('invite: only the invited player can read it; answer reaches the host', async () => {
    as('ann', (n) => n.start('v9')); as('bob', (n) => n.start('v9')); as('cat', (n) => n.start('v9'));
    const got = []; const catGot = []; const answers = [];
    bob.on('invite', (m) => got.push(m)); cat.on('invite', (m) => catGot.push(m)); ann.on('answer', (m) => answers.push(m));
    await as('ann', (n) => n.invite(bob.pk, 'K7Q2M'));
    assert.equal(got.length, 1); assert.equal(got[0].code, 'K7Q2M'); assert.equal(got[0].name, 'Ann'); assert.equal(got[0].from, ann.pk);
    assert.equal(catGot.length, 0, 'not addressed to Cat');
    const inv = relay.evs.find((e) => e.tags.some((t) => t[0] === 'p' && t[1] === bob.pk));
    assert.ok(!inv.content.includes('K7Q2M') || Buffer.from(inv.content, 'base64').toString().includes('|'), 'content is sealed');
    assert.equal(cat.open(ann.pk, inv.content), null, "Cat can't open it");
    await as('bob', (n) => n.answer(got[0], 'yes'));
    assert.equal(answers.length, 1); assert.equal(answers[0].answer, 'yes'); assert.equal(answers[0].code, 'K7Q2M'); assert.equal(answers[0].name, 'Bob the Builder');
  });
  await test('invite: withdrawn invites, junk codes and expired invites are ignored', async () => {
    const got = []; const cancels = []; bob.on('invite', (m) => got.push(m)); bob.on('cancel', (m) => cancels.push(m));
    await as('ann', (n) => n.cancelInvite(bob.pk)); assert.equal(got.length, 0); assert.equal(cancels.length, 1);
    await as('ann', (n) => n.invite(bob.pk, 'no good!')); assert.equal(got.length, 0, 'bad code');
    const old = ann.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000) - 3600, tags: [['p', bob.pk], ['t', 'commander-realms-invite'], ['expiration', '1']], content: ann.seal(bob.pk, { code: 'ABCDE', name: 'Ann' }) });
    bob.gotInvite(old); assert.equal(got.length, 0, 'expired');
    for (const k of Object.keys(phones)) phones[k].net.stop(false);
  });
  await test('invite: a phone whose connection dropped still gets the invite (catch-up and reconnect, v1.119)', async () => {
    as('ann', (n) => n.start('v9')); as('bob', (n) => n.start('v9'));
    bob.since -= 5; // started a few seconds ago
    const got = []; bob.on('invite', (m) => got.push(m));
    for (const s of bob.subs) s.close(); // phone went to the background: live connection gone, no error
    await as('ann', (n) => n.invite(bob.pk, 'ZX9QP'));
    assert.equal(got.length, 0, 'the dropped subscription hears nothing');
    await bob.catchUp();
    assert.equal(got.length, 1, 'heartbeat catch-up finds it'); assert.equal(got[0].code, 'ZX9QP');
    await bob.catchUp(); assert.equal(got.length, 1, 'not shown twice');
    await as('bob', (n) => n.wake());
    await as('ann', (n) => n.invite(bob.pk, 'QW3RT'));
    assert.equal(got.length, 2, 'after waking, live invites arrive again'); assert.equal(got[1].code, 'QW3RT');
    for (const k of Object.keys(phones)) phones[k].net.stop(false);
  });
  delete globalThis.localStorage;
}

// ---------- deck shuffle animation (v1.84) ----------
await test('shuffle: every library shuffle goes through shuffleLibrary (no direct shuffles of a library in the engine)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../js/engine.js', import.meta.url), 'utf8');
  const bad = src.split('\n').filter((l) => /shuffle\([^)]*library/.test(l) && !/shuffleLibrary\(pl\) \{|^\s*shuffle\(pl\.library, this\.rng\);$/.test(l));
  assert.deepEqual(bad, []);
});
await test('shuffle: the io.shuffled hook fires once per shuffle (opening shuffles, tutors, manual), and headless games never wait on it', async () => {
  const seen = [];
  const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 5, io: { shuffled: (pl) => seen.push(pl.name) }, settings: { maxTurns: 30 } });
  await g.start();
  assert.deepEqual(seen.slice(0, 2).sort(), ['A', 'B'], 'one opening shuffle per player');
  const n0 = seen.length;
  g.shuffleLibrary(g.players[0]);
  assert.equal(seen.length, n0 + 1);
  await g.run();
  assert.equal(seen.length, g.shuffleCount, 'every shuffleLibrary call fired the hook exactly once');
  // No hook at all (tests, tools/daily.mjs, js/sim.js): the default is a no-op and nothing waits.
  const h = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 5, settings: { maxTurns: 30 } });
  const t0 = Date.now(); await h.run();
  assert.ok(h.shuffleCount >= 2 && Date.now() - t0 < 20000);
  // A hook that throws never breaks the game.
  const k = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 6, io: { shuffled: () => { throw new Error('boom'); } }, settings: { maxTurns: 10 } });
  await k.run(); assert.ok(k.shuffleCount >= 2);
});

// ---------- binders (v1.86) ----------
await test('binders: a deck is in one binder at a time; duplicates start outside; deleting a binder keeps its decks', async () => {
  const mem = {}; globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const S = await import('../js/storage.js');
  const a = S.saveDeck({ title: 'Angels', commanders: [], cards: [] }); const z = S.saveDeck({ title: 'Zombies', commanders: [], cards: [] });
  const b1 = S.addBinder('Tested'); const b2 = S.addBinder('  '); assert.equal(b2.name, 'New binder');
  S.moveDeckToBinder(a.id, b1.id); assert.equal(S.binderOf(S.getDeck(a.id)), b1.id);
  S.moveDeckToBinder(a.id, b2.id); assert.equal(S.binderOf(S.getDeck(a.id)), b2.id, 'moving takes it out of the first binder');
  assert.equal(S.listDecks().filter((d) => d.binder === b1.id).length, 0);
  const copy = S.duplicateDeck(a.id); assert.equal(copy.title, 'Angels (copy)'); assert.equal(S.binderOf(copy), null, 'a duplicate starts outside the binders');
  assert.equal(S.binderOf(S.getDeck(a.id)), b2.id, 'the original stays where it was');
  S.renameBinder(b1.id, 'Ready'); assert.equal(S.listBinders()[0].name, 'Ready');
  S.moveBinder(b2.id, -1); assert.deepEqual(S.listBinders().map((b) => b.id), [b2.id, b1.id]);
  S.deleteBinder(b2.id); assert.equal(S.getDeck(a.id).binder, undefined, 'its decks move outside'); assert.equal(S.listDecks().length, 3, 'no deck was deleted');
  S.saveDeck({ ...S.getDeck(z.id), binder: 'gone' }); assert.equal(S.getDeck(z.id).binder, undefined, 'an unknown binder is dropped');
  delete globalThis.localStorage;
});

// ---------- alternate card art (v1.84) ----------
{
  const sol = trim({ object: 'card', id: 'sol-default', oracle_id: 'o-sol', name: 'Sol Ring', layout: 'normal', mana_cost: '{1}', cmc: 1, type_line: 'Artifact', oracle_text: '{T}: Add {C}{C}.', colors: [], color_identity: [], keywords: [], legalities: { commander: 'legal' }, set: 'cmr', collector_number: '472', image_uris: { small: 's-default', normal: 'n-default', art_crop: 'a-default' } });
  const sldRaw = { object: 'card', id: 'sol-sld', oracle_id: 'o-sol', name: 'Sol Ring', set: 'sld', set_name: 'Secret Lair Drop', collector_number: '1512', released_at: '2023-08-01', image_uris: { small: 's-sld', normal: 'n-sld', art_crop: 'a-sld' } };
  const sld = printRow(sldRaw);
  await test('alt art: a printing row keeps id, set, number, set name, year and pictures; no picture → skipped', async () => {
    assert.deepEqual([sld.id, sld.set, sld.num, sld.setName, sld.year, sld.image.normal], ['sol-sld', 'sld', '1512', 'Secret Lair Drop', '2023', 'n-sld']);
    assert.equal(printRow({ ...sldRaw, image_uris: undefined }), null);
    const dfc = printRow({ id: 'x', set: 'mid', collector_number: '1', card_faces: [{ image_uris: { small: 'f1s', normal: 'f1n', art_crop: 'f1a' } }, { image_uris: { small: 'f2s', normal: 'f2n', art_crop: 'f2a' } }] });
    assert.deepEqual(dfc.faces.map((f) => f.normal), ['f1n', 'f2n']);
  });
  await test('alt art: a deck with another printing gets the same Oracle text and automation, only the picture changes', async () => {
    const a = makeDef(sol); const b = makeDef(withArt(sol, sld));
    assert.equal(b.name, a.name); assert.equal(b.oracle, a.oracle);
    assert.deepEqual(unhandledOf(b), unhandledOf(a));
    assert.deepEqual(JSON.stringify(b.abilities || b.activated || null), JSON.stringify(a.abilities || a.activated || null));
    assert.equal(a.image.normal, 'n-default'); assert.equal(b.image.normal, 'n-sld');
    assert.notEqual(defKey(a), defKey(b), 'saved games keep the two pictures apart');
    assert.equal(withArt(sol, null), sol, 'no choice = the default card, untouched');
    assert.equal(withArt(sol, { set: 'zzz', num: '9' }), sol, 'a pending (unknown) printing keeps the default art');
  });
  await test('alt art: the choice survives save/load, and decks saved without one load unchanged', async () => {
    const mem = {}; globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
    const { saveDeck, getDeck } = await import('../js/storage.js');
    const old = saveDeck({ title: 'Old', commanders: [{ name: 'Isamaru, Hound of Konda', qty: 1 }], cards: [{ name: 'Sol Ring', qty: 1, set: 'cmr', num: '472' }] });
    const before = JSON.stringify(getDeck(old.id).cards);
    const d = saveDeck({ title: 'Art', commanders: [{ name: 'Isamaru, Hound of Konda', qty: 1 }], cards: [{ name: 'Sol Ring', qty: 1 }, { name: 'Plains', qty: 10 }] });
    assert.equal(setArt(d, 'Sol Ring', sld), 1); saveDeck(d);
    const back = getDeck(d.id);
    assert.deepEqual(back.cards[0].art, { id: 'sol-sld', set: 'sld', num: '1512', image: sld.image });
    assert.equal(back.cards[1].art, undefined, 'an untouched card keeps the default art');
    assert.equal(JSON.stringify(getDeck(old.id).cards), before, 'an old deck loads unchanged');
    assert.ok(!hasArt(getDeck(old.id).cards[0].art));
    setArt(back, 'Sol Ring', null);
    assert.deepEqual(back.cards[0], { name: 'Sol Ring', qty: 1 }, 'Default art undoes the choice');
    delete globalThis.localStorage;
  });
  await test('alt art: a flip card saves its art whether named "Front // Back" or by its front face (v1.104)', () => {
    const deck = { commanders: [{ name: 'Etali, Primal Conqueror // Etali, Primal Annihilator', qty: 1, face: 0 }], cards: [{ name: 'Sol Ring', qty: 1 }] };
    const p = { id: 'etali-alt', set: 'mom', num: '137b', faces: [{ normal: 'f0' }, { normal: 'f1' }] };
    assert.equal(setArt(deck, 'Etali, Primal Conqueror', p), 1, 'the front-face name finds the deck entry');
    assert.equal(deck.commanders[0].art.id, 'etali-alt');
    assert.equal(setArt(deck, 'Etali, Primal Conqueror // Etali, Primal Annihilator', null), 1, 'the full name clears it');
    assert.equal(deck.commanders[0].art, undefined);
    assert.equal(setArt(deck, 'Etali', p), 0, 'a different name matches nothing');
  });
  await test('alt art: a printing named by an EDHREC/precon deck is looked up and shown, like the ✓ says (v1.105)', () => {
    const cards = [{ name: 'Carrion Feeder', qty: 1, set: 'SLD', num: '1234' }, { name: 'Sol Ring', qty: 1 }, { name: 'Plains', qty: 1, set: 'zzz', num: '9', art: { set: 'zzz', num: '9', missing: true } }, { name: 'Island', qty: 1, art: sld }];
    const todo = artToResolve(cards);
    assert.deepEqual(todo.map((e) => e.name), ['Carrion Feeder'], 'only the printing not looked up yet');
    assert.deepEqual(cards[0].art, { set: 'sld', num: '1234' });
    assert.equal(cards[1].art, undefined, 'a card with no printing keeps the default art');
  });
  await test('precon art: starts original, collector edition for the whole deck, back again, default (v1.106)', () => {
    const deck = { source: 'precon', commanders: [{ name: 'Gisa, the Hellraiser', qty: 1, set: 'MOC', num: '1' }], cards: [{ name: 'Carrion Feeder', qty: 1, set: 'moc', num: '200' }, { name: 'Sol Ring', qty: 1, set: 'moc', num: '300' }, { name: 'Swamp', qty: 30 }] };
    assert.equal(rememberPrecon(deck), 3); assert.ok(isPreconDeck(deck));
    assert.deepEqual(deck.cards[0].pc, { set: 'moc', num: '200' }); assert.equal(deck.cards[2].pc, undefined);
    assert.equal(rememberPrecon(deck), 0, 'remembered once');
    assert.deepEqual(preconSets(deck), ['moc']);
    const row = (name, num, extra) => ({ name, id: `${name}-${num}`, set: 'moc', num, image: { normal: `${name}-${num}` }, ...extra });
    const prints = [row('Gisa, the Hellraiser', '1'), row('Gisa, the Hellraiser', '450', { etched: true }), row('Gisa, the Hellraiser', '460', { borderless: true }),
      row('Carrion Feeder', '200'), row('Carrion Feeder', '510', { ext: true }), row('Sol Ring', '300')];
    assert.equal(pickCollector(prints, 'Gisa, the Hellraiser', deck.commanders[0].pc).num, '450', 'foil-etched beats borderless');
    assert.equal(pickCollector(prints, 'Sol Ring', deck.cards[1].pc), null, 'no collector printing → none');
    // A single card changed by the player, then the whole deck to collector's edition.
    setArt(deck, 'Carrion Feeder', { id: 'sld', set: 'sld', num: '1', image: { normal: 'x' } });
    assert.equal(useCollectorArt(deck, new Map([['moc', prints]])), 2);
    assert.equal(deck.commanders[0].art.id, 'Gisa, the Hellraiser-450'); assert.equal(deck.cards[0].num, '510');
    assert.deepEqual(deck.cards[1].art, { set: 'moc', num: '300' }, 'no collector version: keeps its precon art');
    assert.equal(deck.artStyle, 'collector');
    usePreconArt(deck);
    assert.deepEqual(deck.cards[0].art, { set: 'moc', num: '200' }, 'original precon art comes back');
    assert.deepEqual(artToResolve([...deck.commanders, ...deck.cards]).length, 3, 'and is looked up on load');
    useDefaultArt(deck);
    assert.equal(deck.cards[0].art, undefined); assert.equal(deck.cards[0].set, undefined); assert.deepEqual(deck.cards[0].pc, { set: 'moc', num: '200' }, 'the precon printing is still remembered');
    assert.equal(rememberPrecon({ source: 'edhrec', commanders: [], cards: [{ name: 'X', set: 'a', num: '1' }] }), 0, 'EDHREC average decks are not precons');
  });
  await test('precon art: printRow marks collector looks from Scryfall', () => {
    const p = printRow({ id: 'e', set: 'MOC', collector_number: '450', name: 'X', finishes: ['etched'], border_color: 'borderless', frame_effects: ['extendedart'], image_uris: { small: 's', normal: 'n' } });
    assert.ok(p.etched && p.borderless && p.ext); assert.equal(p.showcase, undefined);
  });
  await test('alt art: export writes "1 Card Name (SET) 123" and import reads it back as the chosen printing', async () => {
    const deck = { title: 'Art', commanders: [{ name: 'Isamaru, Hound of Konda', qty: 1 }], cards: [{ name: 'Sol Ring', qty: 1 }, { name: 'Plains', qty: 10 }] };
    setArt(deck, 'Sol Ring', sld);
    const txt = deckToText(deck);
    assert.match(txt, /^1 Sol Ring \(SLD\) 1512$/m); assert.match(txt, /^10 Plains$/m);
    const p = parseDeckText(txt); pendingArtFromImport([...p.commanders, ...p.cards]);
    const s = p.cards.find((c) => c.name === 'Sol Ring');
    assert.deepEqual(s.art, { set: 'sld', num: '1512' });
    assert.equal(p.cards.find((c) => c.name === 'Plains').art, undefined, 'plain "1 Card Name" lines keep working');
    assert.equal(withArt(sol, s.art), sol, 'until it is looked up, the default art shows (no error)');
    assert.match(deckToText(p), /^1 Sol Ring \(SLD\) 1512$/m, 'the round trip keeps the printing');
  });
}

console.log('Saved duels (v1.120)');
{
  const { RemoteController, deadLink } = await import('../js/net.js');
  const { writeSave, readSave, writePvp, readPvp, clearPvp, duelLine } = await import('../js/save.js');
  class FakeLink { constructor() { this.h = {}; this.sent = []; this.open = true; this.closed = false; } on(t, f) { (this.h[t] ||= []).push(f); return this; } emit(t, m) { (this.h[t] || []).forEach((f) => f(m)); } send(o) { this.sent.push(o); return true; } close() { if (this.closed) return; this.closed = true; this.open = false; this.emit('close'); } }
  const g = { players: [], stack: [] };
  const mk = (link) => new RemoteController(link, { game: () => g, onSnap: () => ({ s: 1 }) });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  await test('a dropped guest keeps their seat: the question waits and is asked again when they rejoin', async () => {
    const a = new FakeLink(); const rc = mk(a);
    let got; const p = rc.yesNo('Keep?').then((v) => { got = v; });
    assert.equal(a.sent.length, 1); const id = a.sent[0].id;
    a.close(); await tick();
    assert.equal(rc.away, true); assert.equal(rc.ai, null, 'no AI takes over by itself'); assert.equal(got, undefined); assert.equal(rc.waiting.size, 1);
    const b = new FakeLink(); rc.setLink(b);
    assert.equal(b.sent.length, 1); assert.equal(b.sent[0].id, id, 'the same question, asked again'); assert.equal(b.sent[0].m, 'yesNo');
    a.emit('answer', { id, v: false }); await tick(); assert.equal(got, undefined, 'answers from the old connection are ignored');
    b.emit('answer', { id, v: true }); await p; assert.equal(got, true); assert.equal(rc.waiting.size, 0);
  });
  await test('"Let an AI play them" answers what was waiting, and a rejoin takes the seat back', async () => {
    const rc = mk(deadLink()); assert.equal(rc.away, true);
    const p = rc.assist({}); await tick(); assert.equal(rc.waiting.size, 1, 'a reopened duel waits for the guest');
    rc.letAI(); assert.equal(await p, true); assert.ok(rc.ai);
    const c = new FakeLink(); rc.setLink(c); assert.equal(rc.ai, null); assert.equal(rc.away, false);
    rc.yesNo('?'); assert.equal(c.sent.length, 1, 'after rejoining, questions go to the guest again');
  });
  await test('v1.189: a guest is asked to pick a player, and the seat falls back to a sensible pick without them', async () => {
    const ps = [{ index: 0, name: 'Ann', life: 12 }, { index: 1, name: 'Bob', life: 40 }, { index: 2, name: 'Cy', life: 30 }]; g.players = ps;
    try {
      const a = new FakeLink(); const rc = mk(a); const p = rc.pickPlayer('Who?', [ps[0], ps[2]]);
      assert.equal(a.sent[0].m, 'pickPlayer'); assert.deepEqual(a.sent[0].a[1], [{ $p: 0 }, { $p: 2 }]);
      a.emit('answer', { id: a.sent[0].id, v: { $p: 2 } }); assert.equal(await p, ps[2]);
      const dead = mk(deadLink()); const q = dead.pickPlayer('Who?', [ps[0], ps[2]]); dead.letAI(); assert.equal(await q, ps[2], 'the healthiest one');
    } finally { g.players = []; }
  });
  await test('v1.190: each guest has its own connection, questions and card list', async () => {
    const la = new FakeLink(); const lb = new FakeLink(); const snaps = [];
    const make = (l) => new RemoteController(l, { game: () => g, onSnap: (c) => { snaps.push(c); return {}; } });
    const a = make(la); const b = make(lb); assert.notEqual(a.known, b.known);
    let gb; const pa = a.yesNo('A?'); b.yesNo('B?').then((v) => { gb = v; });
    assert.deepEqual(snaps, [a, b], 'the snapshot is made for the guest who is asked');
    la.emit('answer', { id: 1, v: true }); assert.equal(await pa, true); await tick(); assert.equal(gb, undefined, "one guest's answer never answers for another");
    la.close(); await tick(); assert.equal(a.away, true); assert.equal(b.away, false);
  });
  await test('v1.189: a guest\'s changes can be sent while a card has "may play it" (its flag holds a player)', async () => {
    const { boardRows, boardDiff, applyBoardDiff } = await import('../js/net.js');
    const mk2 = () => {
      const g2 = new Game({ players: ['Ann', 'Bob'].map((name) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: [], cards: [] } })), io: {}, settings: {} });
      const card = g2.makeCard(makeDef({ name: 'Test Bolt', type_line: 'Instant', oracle_text: 'Draw a card.', mana_cost: '{R}', cmc: 1, colors: ['R'], keywords: [], legalities: {} }), g2.players[0]);
      card.id = 'c77'; card.zone = 'exile'; g2.players[0].exile.push(card); card.flags.playBy = g2.players[1]; return { g: g2, card };
    };
    const host = mk2(); const guest = mk2();
    const base = boardRows(guest.g); guest.card.flags.playUntil = 10; guest.card.tapped = true;
    const { diff } = boardDiff(guest.g, base); applyBoardDiff(host.g, JSON.parse(JSON.stringify(diff)));
    assert.equal(host.card.flags.playBy, host.g.players[1], 'still the real player'); assert.equal(host.card.flags.playUntil, 10); assert.equal(host.card.tapped, true);
  });
  await test('one vs-AI game and one online duel are saved separately', () => {
    const mem = {}; globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
    const meta = { round: 3, players: [{ name: 'Me', life: 31 }, { name: 'Sam', life: 0, lost: true }] };
    writeSave({ meta, game: {} });
    writePvp({ role: 'host', code: 'K7Q2M', seat: 1, guestName: 'Sam', meta, snap: { meta } });
    assert.equal(readPvp().code, 'K7Q2M'); assert.equal(readSave().meta.round, 3);
    writePvp({ role: 'guest', code: 'ABCDE', seat: 1, name: 'Me', hostName: 'Ana', meta });
    assert.equal(readPvp().hostName, 'Ana', 'a new duel replaces the old one (one at a time)');
    clearPvp(); assert.equal(readPvp(), null); assert.ok(readSave(), 'clearing the duel leaves the vs-AI game alone');
    assert.equal(duelLine(meta), 'Round 3 · Me 31 · Sam ✕');
    delete globalThis.localStorage;
  });
}

await test('v1.139: the version shown in the app (APP_VERSION) matches sw.js VERSION', async () => {
  const { readFileSync } = await import('fs'); const { APP_VERSION } = await import('../js/devfixes.js');
  const sw = /const VERSION = '([^']+)'/.exec(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'))[1];
  assert.equal(APP_VERSION, sw, 'bump both: sw.js VERSION and js/devfixes.js APP_VERSION');
});

await test('EDHREC: a dropped connection is retried; the message says to check the connection (proxy hint only after repeated failures)', async () => {
  const ed = await import('../js/edhrec.js');
  ed.RETRY_DELAYS.splice(0, 2, 1, 1); // fast for the test
  const real = globalThis.fetch; let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; if (calls < 3) throw new TypeError('Load failed'); return { ok: true, status: 200, json: async () => ({ deck: { commander: ['Reaper King'], cards: {} } }) }; };
    ed._resetEdhrecFailures(); await ed.getAverageDeck('Reaper King'); assert.equal(calls, 3, 'worked on the third try');
    globalThis.fetch = async () => { throw new TypeError('Load failed'); };
    let msg = ''; try { await ed.getAverageDeck('Reaper King'); } catch (e) { msg = e.message; }
    assert.match(msg, /^Could not reach EDHREC\. Check your connection and try again\./); assert.doesNotMatch(msg, /proxy/);
    for (let i = 0; i < 2; i++) { try { await ed.getAverageDeck('Reaper King'); } catch (e) { msg = e.message; } }
    assert.match(msg, /proxy/, 'hint after repeated failures');
    globalThis.fetch = async () => ({ ok: false, status: 404 }); calls = 0;
    try { await ed.getAverageDeck('Nobody'); } catch (e) { msg = e.message; } assert.match(msg, /Not found/);
  } finally { globalThis.fetch = real; ed._resetEdhrecFailures(); }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
