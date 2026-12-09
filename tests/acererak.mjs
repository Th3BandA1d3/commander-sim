// node tests/acererak.mjs — the Acererak deck check (#39, v1.71): dungeons, Vecna, cost changes, Panharmonicon and friends.
import assert from 'node:assert/strict';
import { makeDef, unhandledOf } from '../js/cards.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { trim } from '../js/scryfall.js';
import { snapshot, gameFromSnapshot } from '../js/save.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const card = (name, type_line, oracle_text, extra = {}) => makeDef({ name, type_line, oracle_text, oracle_id: 'o:' + name, cmc: 3, color_identity: [], mana_cost: '{3}', colors: [], ...extra });
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const game = () => new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 5, io: { assist: async () => {} } });
const onField = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'battlefield'); await g.enterBattlefield(c, {}); return c; };
const inHand = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'hand'); return c; };
const clear = (g) => { for (const q of g.players) for (const c of [...q.battlefield, ...q.hand]) g.remove(c); };
const bear = (n = 'Bear', p = '2', t = '2', extra = {}) => card(n, 'Creature — Bear', '', { power: p, toughness: t, ...extra });
const SWAMP = () => makeDef({ name: 'Swamp', type_line: 'Basic Land — Swamp', oracle_text: '({T}: Add {B}.)', oracle_id: 'o:Swamp', cmc: 0, color_identity: ['B'], colors: [], mana_cost: '' });
const swamps = async (g, pl, n) => { for (let i = 0; i < n; i++) await onField(g, pl, SWAMP()); };
const settle = async (g) => { for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack(); };

// Scryfall's current wording (what the app sees on the phone).
const T = {
  acererak: ['Acererak the Archlich', 'Legendary Creature — Zombie Wizard', "When Acererak the Archlich enters, if you haven't completed Tomb of Annihilation, return Acererak the Archlich to its owner's hand and venture into the dungeon.\nWhenever Acererak the Archlich attacks, for each opponent, you create a 2/2 black Zombie creature token unless that player sacrifices a creature of their choice.", { power: '5', toughness: '5', mana_cost: '{2}{B}', colors: ['B'], color_identity: ['B'] }],
  hand: ['Hand of Vecna', 'Legendary Artifact — Equipment', 'At the beginning of combat on your turn, equipped creature or a creature you control named Vecna gets +X/+X until end of turn, where X is the number of cards in your hand.\nEquip—Pay 1 life for each card in your hand.\nEquip {2}'],
  eye: ['Eye of Vecna', 'Legendary Artifact', 'When Eye of Vecna enters, you draw a card and you lose 2 life.\nAt the beginning of your upkeep, you may pay {2}. If you do, you draw a card and you lose 2 life.', { mana_cost: '{2}', cmc: 2 }],
  book: ['The Book of Vile Darkness', 'Legendary Artifact', 'At the beginning of your end step, if you lost 2 or more life this turn, create a 2/2 black Zombie creature token.\n{T}, Exile The Book of Vile Darkness and artifacts you control named Eye of Vecna and Hand of Vecna: Create Vecna, a legendary 8/8 black Zombie God creature token with indestructible and all triggered abilities of the exiled cards.', { mana_cost: '{B}{B}{B}', colors: ['B'] }],
  defiler: ['Defiler of Flesh', 'Creature — Phyrexian Horror', 'Menace\nAs an additional cost to cast black permanent spells, you may pay 2 life. Those spells cost {B} less to cast if you paid life this way. This effect reduces only the amount of black mana you pay.\nWhenever you cast a black permanent spell, target creature you control gets +1/+1 and gains menace until end of turn.', { power: '4', toughness: '4', colors: ['B'], mana_cost: '{2}{B}{B}', cmc: 4 }],
  rider: ['Murderous Rider', 'Creature — Zombie Knight', "Lifelink\nWhen Murderous Rider dies, put it on the bottom of its owner's library.", { power: '2', toughness: '3', colors: ['B'] }],
  imps: ["Imp's Mischief", 'Instant', "Change the target of target spell with a single target. You lose life equal to that spell's mana value.", { mana_cost: '{1}{B}', cmc: 2, colors: ['B'] }],
  snuff: ['Snuff Out', 'Instant', "If you control a Swamp, you may pay 4 life rather than pay this spell's mana cost.\nDestroy target nonblack creature. It can't be regenerated.", { mana_cost: '{3}{B}', cmc: 4, colors: ['B'] }],
  muck: ['Bubbling Muck', 'Sorcery', 'Until end of turn, whenever a player taps a Swamp for mana, that player adds an additional {B}.', { mana_cost: '{B}', cmc: 1, colors: ['B'] }],
  reanimate: ['Reanimate', 'Sorcery', "Put target creature card from a graveyard onto the battlefield under your control. You lose life equal to that card's mana value.", { mana_cost: '{B}', cmc: 1, colors: ['B'] }],
  flux: ['Aetherflux Reservoir', 'Artifact', 'Whenever you cast a spell, you gain 1 life for each spell you\'ve cast this turn.\nPay 50 life: Aetherflux Reservoir deals 50 damage to any target.', { mana_cost: '{4}', cmc: 4 }],
  key: ['Cloud Key', 'Artifact', 'As Cloud Key enters, choose artifact, creature, enchantment, instant, or sorcery.\nSpells you cast of the chosen type cost {1} less to cast.'],
  crystal: ['The Darkness Crystal', 'Legendary Artifact', 'Black spells you cast cost {1} less to cast.\nIf a nontoken creature an opponent controls would die, instead exile it and you gain 2 life.\n{4}{B}{B}, {T}: Put target creature card exiled with The Darkness Crystal onto the battlefield tapped under your control with two additional +1/+1 counters on it.', { colors: ['B'], mana_cost: '{2}{B}{B}', cmc: 4 }],
  anvil: ['Semblance Anvil', 'Artifact', 'Imprint — When Semblance Anvil enters, you may exile a nonland card from your hand.\nSpells you cast that share a card type with the exiled card cost {2} less to cast.'],
  panh: ['Panharmonicon', 'Artifact', 'If an artifact or creature entering causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.', { mana_cost: '{4}', cmc: 4 }],
  helm: ['Helm of Awakening', 'Artifact', 'Spells cost {1} less to cast.', { mana_cost: '{2}', cmc: 2 }],
  tiny: ['Tinybones Joins Up', 'Legendary Enchantment', 'When Tinybones Joins Up enters, any number of target players each discard a card.\nWhenever a legendary creature you control enters, any number of target players each mill a card and lose 1 life.', { mana_cost: '{B}', cmc: 1, colors: ['B'] }],
  lili: ['Liliana of the Dark Realms', 'Legendary Planeswalker — Liliana', "+1: Search your library for a Swamp card, reveal it, put it into your hand, then shuffle.\n−3: Target creature gets +X/+X or -X/-X until end of turn, where X is the number of Swamps you control.\n−6: You get an emblem with \"Swamps you control have '{T}: Add {B}{B}{B}{B}.'\"", { loyalty: '3', mana_cost: '{2}{B}{B}', cmc: 4, colors: ['B'] }],
};
const D = (k) => card(...T[k]);

await test('all 17 flagged cards (Scryfall wording) read as fully automated', () => {
  const bad = Object.keys(T).map((k) => [k, unhandledOf(D(k))]).filter(([, u]) => u.length);
  assert.deepEqual(bad, []);
});

console.log('Dungeons');
await test('venture: enter Lost Mine of Phandelver (AI), move room by room, complete it, then start a new one', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await g.venture(a);
  assert.deepEqual(a.dungeon, { name: 'Lost Mine of Phandelver', room: 'Cave Entrance' });
  await g.venture(a); assert.ok(['Goblin Lair', 'Mine Tunnels'].includes(a.dungeon.room));
  await g.venture(a); await settle(g);
  const hand0 = a.hand.length;
  await g.venture(a); // Temple of Dumathoin: draw a card, completes the dungeon
  assert.equal(a.hand.length, hand0 + 1);
  assert.equal(a.dungeon, null); assert.deepEqual(a.dungeonsDone, ['Lost Mine of Phandelver']);
  await g.venture(a); assert.equal(a.dungeon.room, 'Cave Entrance');
});

await test('Tomb of Annihilation: each player loses life, the Atropal arrives, and it counts as completed', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  a.isAI = false; a.ctrl.chooseModes = async (gg, pl, modes) => [modes.find((m) => /Tomb|Veils/.test(m.text)) || modes[0]];
  a.ctrl.chooseCards = async (gg, pl, { cards, min }) => cards.slice(0, min);
  const la = a.life; const lb = b.life;
  await g.venture(a); assert.equal(a.life, la - 1); assert.equal(b.life, lb - 1); // Trapped Entry
  await g.venture(a); await g.venture(a); await g.venture(a); // Veils of Fear → Sandfall Cell → Cradle of the Death God
  assert.ok(a.battlefield.some((c) => c.def.name === 'The Atropal' && g.power(c) === 4 && g.hasKw(c, 'deathtouch') && c.def.isLegendary));
  assert.deepEqual(a.dungeonsDone, ['Tomb of Annihilation']);
});

await test("Acererak enters: back to hand and venture; once Tomb of Annihilation is completed it stays", async () => {
  const g = game(); clear(g); const a = g.players[0];
  const ac = await onField(g, a, D('acererak')); await settle(g);
  assert.equal(ac.zone, 'hand'); assert.equal(a.dungeon?.room, 'Cave Entrance');
  a.dungeonsDone = ['Tomb of Annihilation'];
  const ac2 = await onField(g, a, D('acererak')); await settle(g);
  assert.equal(ac2.zone, 'battlefield'); assert.equal(a.dungeon?.room, 'Cave Entrance', 'no venture this time');
});

await test('Acererak attacks: an opponent with a token sacrifices it; one without creatures gives a Zombie', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const src = await onField(g, a, bear('Source'));
  const tk = await g.createToken(b, { name: 'Spirit', p: '1', t: '1', colors: ['W'], subtypes: ['spirit'], keywords: [] });
  await g.runEffects(D('acererak').triggers[1].effects, { source: src, controller: a, targets: [] });
  assert.equal(tk.zone, 'gone'); assert.ok(!a.battlefield.some((c) => /Zombie/.test(c.def.name)));
  await g.runEffects(D('acererak').triggers[1].effects, { source: src, controller: a, targets: [] });
  assert.equal(a.battlefield.filter((c) => /Zombie/.test(c.def.name)).length, 1);
});

await test('dungeon state survives a save and reload', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await g.venture(a); a.emblems = [{ kind: 'landMana', sub: 'swamp', symbols: ['B', 'B', 'B', 'B'], text: 'x' }];
  const g2 = gameFromSnapshot(snapshot(g), { io: { assist: async () => {} } });
  assert.deepEqual(g2.players[0].dungeon, a.dungeon); assert.equal(g2.players[0].emblems.length, 1);
});

console.log('Vecna');
await test('Hand of Vecna pumps the equipped creature by cards in hand', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const h = await onField(g, a, D('hand')); const b1 = await onField(g, a, bear('Holder'));
  h.attachedTo = b1; for (let i = 0; i < 3; i++) inHand(g, a, bear('X' + i));
  await g.runEffects(D('hand').triggers[0].effects, { source: h, controller: a, targets: [] });
  assert.equal(g.power(b1), 5);
});

await test('The Book: end-step Zombie only after losing 2 life; Vecna gets the triggered abilities of all three', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const book = await onField(g, a, D('book')); await onField(g, a, D('eye')); await onField(g, a, D('hand')); await settle(g);
  const z = () => a.battlefield.filter((c) => /Zombie/.test(c.def.name) && c.isToken).length;
  a.lifeLostTurn = 0; await g.runEffects(book.def.triggers[0].effects, { source: book, controller: a, targets: [] }); assert.equal(z(), 0);
  a.lifeLostTurn = 2; await g.runEffects(book.def.triggers[0].effects, { source: book, controller: a, targets: [] }); assert.equal(z(), 1);
  assert.ok(g.canPayAbility(a, book, book.def.activated[0]));
  await g.activate(a, book, 0); await settle(g);
  const v = a.battlefield.find((c) => c.def.name === 'Vecna');
  assert.ok(v, 'Vecna created'); assert.equal(g.power(v), 8); assert.ok(g.hasKw(v, 'indestructible')); assert.ok(v.def.isLegendary);
  assert.equal(v.def.triggers.length, 4, 'Eye (2) + Hand (1) + Book (1)');
  assert.deepEqual(unhandledOf(v.def), [], 'every borrowed trigger is automated on Vecna');
  // Hand of Vecna's trigger on Vecna pumps Vecna itself ("a creature you control named Vecna").
  const handTrig = v.def.triggers.find((tr) => tr.effects.some((x) => x.type === 'pumpEquippedOrNamed'));
  const p0 = g.power(v); await g.runEffects(handTrig.effects, { source: v, controller: a, targets: [] });
  assert.equal(g.power(v), p0 + a.hand.length);
  assert.ok(!a.battlefield.some((c) => ['The Book of Vile Darkness', 'Eye of Vecna', 'Hand of Vecna'].includes(c.def.name)));
});

await test('The Book can\'t be activated without the Eye and the Hand', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const book = await onField(g, a, D('book')); await onField(g, a, D('eye'));
  assert.ok(!g.canPayAbility(a, book, book.def.activated[0]));
});

console.log('Costs');
await test('Snuff Out: cast for 4 life with a Swamp, not without one', async () => {
  const g = game(); clear(g); const [a, b] = g.players; g.phase = 'main1'; g.active = 0;
  const so = inHand(g, a, D('snuff')); await onField(g, b, bear('Target'));
  assert.ok(!g.legalActions(a).some((x) => x.card === so && x.flashback === 'lifeAlt'));
  await onField(g, a, SWAMP());
  const act = g.legalActions(a).find((x) => x.card === so && x.flashback === 'lifeAlt');
  assert.ok(act, 'offered for 4 life'); const l0 = a.life;
  await g.castSpell(a, so, { flashback: 'lifeAlt' }); await settle(g);
  assert.equal(a.life, l0 - 4); assert.ok(!b.battlefield.some((c) => c.def.name === 'Target'));
});

await test('Helm of Awakening makes everyone\'s spells cost {1} less; Cloud Key only the chosen type', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  await onField(g, b, D('helm'));
  const c1 = inHand(g, a, bear('Three', '2', '2', { mana_cost: '{2}{G}', cmc: 3 }));
  assert.equal(g.castCost(c1).cost.generic, 1);
  const key = await onField(g, a, D('key'));
  assert.equal(key.flags.chosenCardType, 'creature');
  assert.equal(g.castCost(c1).cost.generic, 0);
  const art = inHand(g, a, card('Rock', 'Artifact', '', { mana_cost: '{3}' }));
  assert.equal(g.castCost(art).cost.generic, 2);
});

await test('Semblance Anvil imprints a card and discounts spells sharing its type by {2}', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const imp = inHand(g, a, card('Some Artifact', 'Artifact', '', { mana_cost: '{4}' }));
  const anvil = await onField(g, a, D('anvil')); await settle(g);
  assert.equal(imp.zone, 'exile'); assert.deepEqual(anvil.flags.imprintTypes, ['artifact']);
  const art = inHand(g, a, card('Rock', 'Artifact', '', { mana_cost: '{3}' }));
  const cre = inHand(g, a, bear('Four', '3', '3', { mana_cost: '{3}{G}', cmc: 4 }));
  assert.equal(g.castCost(art).cost.generic, 1); assert.equal(g.castCost(cre).cost.generic, 3);
});

await test('Defiler of Flesh: a black permanent spell can swap {B} for 2 life (the AI pays when healthy)', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await onField(g, a, D('defiler'));
  const sp = inHand(g, a, bear('Black Bear', '2', '2', { mana_cost: '{B}{B}', cmc: 2, colors: ['B'] }));
  const cc = g.castCost(sp); assert.equal(cc.cost.B, 1); assert.equal(cc.lifePips, 1);
  const ins = inHand(g, a, card('Black Instant', 'Instant', 'Draw a card.', { mana_cost: '{B}', cmc: 1, colors: ['B'] }));
  assert.equal(g.castCost(ins).lifePips, 0, 'instants are not permanent spells');
  await swamps(g, a, 1); g.phase = 'main1'; g.active = 0; const l0 = a.life;
  await g.castSpell(a, sp); await settle(g);
  assert.equal(a.life, l0 - 2); assert.ok(a.battlefield.some((c) => c.def.name === 'Black Bear'));
});

console.log('Other cards');
await test('Murderous Rider goes to the bottom of its owner\'s library when it dies', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const r = await onField(g, a, D('rider')); await g.moveCard(r, 'graveyard'); await g.flushEvents(); await settle(g);
  assert.equal(r.zone, 'library'); assert.equal(a.library[0], r);
});

await test("Imp's Mischief moves a removal spell onto another creature and costs its mana value in life", async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const mine = await onField(g, a, bear('Mine')); const theirs = await onField(g, b, bear('Theirs'));
  const bolt = inHand(g, b, card('Murder', 'Instant', 'Destroy target creature.', { mana_cost: '{1}{B}{B}', cmc: 3 }));
  g.remove(bolt); bolt.zone = 'stack';
  const item = { id: 'x1', kind: 'spell', card: bolt, controller: b, x: 0, chosen: { effects: bolt.def.spell.effects, targets: [[{ kind: 'perm', perm: mine }]] } };
  g.stack.push(item);
  const imps = D('imps'); const ch = await g.chooseForEffects(a, imps.spell.effects, { def: imps });
  assert.ok(ch, 'a spell with one target can be chosen'); const l0 = a.life;
  await g.runEffects(ch.effects, { source: { def: imps }, controller: a, targets: ch.targets });
  assert.equal(item.chosen.targets[0][0].perm, theirs); assert.equal(a.life, l0 - 3);
});

await test('Bubbling Muck: Swamps make {B}{B} this turn for everyone; Liliana\'s emblem makes {B}{B}{B}{B}', async () => {
  const { manaSources } = await import('../js/mana.js');
  const g = game(); clear(g); const [a, b] = g.players;
  await swamps(g, a, 2); await swamps(g, b, 1);
  const units = (pl) => manaSources(g, pl).reduce((n, s) => n + s.units.length, 0);
  assert.equal(units(a), 2);
  await g.runEffects(D('muck').spell.effects, { source: null, controller: a, targets: [] });
  assert.equal(units(a), 4); assert.equal(units(b), 2);
  g.turn++; assert.equal(units(a), 2, 'only until end of turn');
  a.emblems = []; await g.runEffects(D('lili').loyaltyAbilities[2].effects, { source: null, controller: a, targets: [] });
  assert.equal(units(a), 8);
});

await test('Liliana −3: +X/+X on your creature, -X/-X on an opponent\'s (X = Swamps)', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  await swamps(g, a, 3); const mine = await onField(g, a, bear('Mine')); const theirs = await onField(g, b, bear('Theirs', '4', '4'));
  const eff = D('lili').loyaltyAbilities[1].effects;
  await g.runEffects(eff, { source: null, controller: a, targets: [[{ kind: 'perm', perm: mine }]] }); assert.equal(g.power(mine), 5);
  await g.runEffects(eff, { source: null, controller: a, targets: [[{ kind: 'perm', perm: theirs }]] }); assert.equal(g.toughness(theirs), 1);
});

await test('Aetherflux Reservoir counts the spells you cast this turn', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const fx = await onField(g, a, D('flux'));
  // v1.115: spells cast this turn come from the turn record (g.th); last turn's spell isn't in it.
  const rec = (name, n) => ({ p: a.index, c: { name, types: ['instant'], subtypes: [], supertypes: [], colors: [] }, from: 'hand', n });
  g.turn = 2; g.th.casts.push(rec('A', 1), rec('B', 2));
  const l0 = a.life; await g.runEffects(fx.def.triggers[0].effects, { source: fx, controller: a, targets: [] });
  assert.equal(a.life, l0 + 2);
});

await test('The Darkness Crystal: an opponent\'s creature is exiled instead of dying (+2 life) and can come back with two counters', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const cr = await onField(g, a, D('crystal')); const v = await onField(g, b, bear('Victim', '3', '3'));
  const l0 = a.life; await g.moveCard(v, 'graveyard');
  assert.equal(v.zone, 'exile'); assert.equal(a.life, l0 + 2); assert.equal(v.flags.exiledWith, cr.id);
  await g.runEffects(cr.def.activated[0].effects, { source: cr, controller: a, targets: [] });
  assert.equal(v.zone, 'battlefield'); assert.equal(v.controller, a); assert.ok(v.tapped); assert.equal(g.power(v), 5);
});

await test('Panharmonicon: a creature entering triggers your enters abilities an additional time', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await onField(g, a, D('panh'));
  const l0 = a.life; await onField(g, a, card('Healer', 'Creature — Cleric', 'When this creature enters, you gain 2 life.', { power: '1', toughness: '1' })); await settle(g);
  assert.equal(a.life, l0 + 4);
});

await test('Tinybones Joins Up: the AI makes its opponents discard, not itself', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  inHand(g, a, bear('Keep')); inHand(g, b, bear('Lose'));
  await onField(g, a, D('tiny')); await settle(g);
  assert.equal(a.hand.length, 1); assert.equal(b.hand.length, 0);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
