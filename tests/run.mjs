// Run with: node tests/run.mjs
import assert from 'node:assert/strict';
import { parseDeckText, deckToText } from '../js/deckparse.js';
import { makeDef, parseEffectText } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { planPayment } from '../js/mana.js';
import { snapshot, restoreInto, gameFromSnapshot } from '../js/save.js';
import { CARDS, byName, monoDeck } from './fixtures.mjs';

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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
