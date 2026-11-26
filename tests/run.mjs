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
  assert.equal(def('Swords to Plowshares').spell.unhandled.length, 1);
  assert.equal(def('Cyclonic Rift').spell.effects[0].type, 'bounce');
});
await test('triggers, statics, loyalty, equipment, auras', () => {
  assert.equal(def('Mulldrifter').triggers[0].events[0], 'etb');
  assert.equal(def('Talrand, Sky Summoner').triggers[0].events[0], 'cast');
  assert.equal(def('Phyrexian Arena').triggers[0].events[0], 'upkeep');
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
