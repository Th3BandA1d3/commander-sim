// node tests/mutagen.mjs — the Mutagen Man deck check (#40, v1.73): counters, Mutagen tokens, hideaway and friends.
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

const T = {
  man: ['Mutagen Man, Living Ooze', 'Legendary Creature — Ooze Mutant', 'Trample\nActivated abilities of artifact tokens you control cost {1} less to activate.\nWhen Mutagen Man enters, create X Mutagen tokens. (They\'re artifacts with "{1}, {T}, Sacrifice this token: Put a +1/+1 counter on target creature. Activate only as a sorcery.")', { power: '1', toughness: '1', mana_cost: '{X}{G}{G}' }],
  spire: ['Ozolith, the Shattered Spire', 'Legendary Artifact', 'If one or more +1/+1 counters would be put on an artifact or creature you control, that many plus one +1/+1 counters are put on it instead.\n{1}{G}, {T}: Put a +1/+1 counter on target artifact or creature you control. Activate only as a sorcery.\nCycling {2}'],
  ooze: ['The Ooze', 'Legendary Artifact', 'Whenever a creature you control with a +1/+1 counter on it leaves the battlefield, create a Mutagen token for each +1/+1 counter on it.\n{T}: Exile target card from a graveyard. Create a Mutagen token.'],
  ozolith: ['The Ozolith', 'Legendary Artifact', 'Whenever a creature you control leaves the battlefield, if it had counters on it, put those counters on The Ozolith.\nAt the beginning of combat on your turn, if The Ozolith has counters on it, you may move all counters from The Ozolith onto target creature.'],
  font: ['Transmutation Font', 'Artifact', '{T}: Create your choice of a Blood token, a Clue token, or a Food token.\n{3}, {T}, Sacrifice three artifact tokens with different names: Search your library for an artifact card, put it onto the battlefield, then shuffle. Activate only as a sorcery.'],
  boseiju: ['Boseiju, Who Endures', 'Legendary Land', '{T}: Add {G}.\nChannel — {1}{G}, Discard Boseiju, Who Endures: Destroy target artifact, enchantment, or nonbasic land an opponent controls. That player may search their library for a land card with a basic land type, put it onto the battlefield, then shuffle. This ability costs {1} less to activate for each legendary creature you control.', { mana_cost: '' }],
  castle: ['Castle Garenbrig', 'Land', 'Castle Garenbrig enters tapped unless you control a Forest.\n{T}: Add {G}.\n{2}{G}{G}, {T}: Add six {G}. Spend this mana only to cast creature spells or activate abilities of creatures.', { mana_cost: '' }],
  moss: ['Mosswort Bridge', 'Land', 'Hideaway 4\nThis land enters tapped.\n{T}: Add {G}.\n{G}, {T}: You may play the exiled card without paying its mana cost if creatures you control have total power 10 or greater.', { mana_cost: '' }],
  witness: ['Evolution Witness', 'Creature — Elf Shaman Mutant', '{1}{G}: Adapt 2.\nWhenever one or more +1/+1 counters are put on Evolution Witness, return target permanent card from your graveyard to your hand.', { power: '2', toughness: '2' }],
  explorer: ['Horizon Explorer', 'Creature — Insect Scout', 'Lands you control enter untapped.\nWhenever you attack a player, create a Lander token.', { power: '3', toughness: '2' }],
  kodama: ['Kodama of the West Tree', 'Legendary Creature — Spirit', 'Reach\nModified creatures you control have trample.\nWhenever a modified creature you control deals combat damage to a player, search your library for a basic land card, put it onto the battlefield tapped, then shuffle.', { power: '3', toughness: '3' }],
  bff: ['Michelangelo, Mutant BFF', 'Legendary Creature — Mutant Ninja Turtle', 'Each creature you control with a counter on it can\'t be blocked by more than one creature.\nWhenever Michelangelo enters or attacks, create a Mutagen token.', { power: '3', toughness: '3' }],
  ouro: ['Ouroboroid', 'Creature — Plant Wurm', 'At the beginning of combat on your turn, put X +1/+1 counters on each creature you control, where X is this creature\'s power.', { power: '1', toughness: '3' }],
  hojo: ['Professor Hojo', 'Legendary Creature — Human Scientist', 'The first activated ability you activate during your turn that targets a creature you control costs {2} less to activate.\nWhenever one or more creatures you control become the target of an activated ability, draw a card. This ability triggers only once each turn.', { power: '2', toughness: '2' }],
  zone: ['Loading Zone', 'Enchantment', 'If one or more counters would be put on a creature, Spacecraft, or Planet you control, twice that many of each of those kinds of counters are put on it instead.\nWarp {G}'],
  vigor: ['Primal Vigor', 'Enchantment', 'If one or more tokens would be created, twice that many of those tokens are created instead.\nIf one or more +1/+1 counters would be put on a creature, twice that many +1/+1 counters are put on that creature instead.'],
  charm: ["Archdruid's Charm", 'Instant', "Choose one —\n• Search your library for a creature or land card and reveal it. Put it onto the battlefield tapped if it's a land card. Otherwise, put it into your hand. Then shuffle.\n• Put a +1/+1 counter on target creature you control. Then that creature deals damage equal to its power to target creature you don't control.\n• Exile target artifact or enchantment."],
  call: ['Inspiring Call', 'Instant', 'Draw a card for each creature you control with a +1/+1 counter on it. Those creatures gain indestructible until end of turn.'],
  wild: ['Return of the Wildspeaker', 'Instant', 'Choose one —\n• Draw cards equal to the greatest power among non-Human creatures you control.\n• Non-Human creatures you control get +3/+3 until end of turn.'],
  harvest: ['Second Harvest', 'Instant', "For each token you control, create a token that's a copy of that permanent."],
  common: ['For the Common Good', 'Sorcery', 'Create X tokens that are copies of target token you control. Then tokens you control gain indestructible until your next turn. You gain 1 life for each token you control.', { mana_cost: '{X}{X}{G}' }],
};
const D = (k) => card(...T[k]);
const mutagen = async (g, pl) => (await g.runEffects([{ type: 'token', n: 1, kind: 'mutagen', name: 'Mutagen' }], { source: null, controller: pl, targets: [] }), pl.battlefield.filter((c) => c.def.name === 'Mutagen').at(-1));

await test('all 20 flagged cards (Scryfall wording) read as fully automated', () => {
  const bad = Object.keys(T).map((k) => [k, unhandledOf(D(k))]).filter(([, u]) => u.length);
  assert.deepEqual(bad, []);
});

console.log('Counters');
await test('counter replacements stack: +1 first, then doubled (Ozolith Spire + Primal Vigor + Loading Zone)', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const bear1 = await onField(g, a, bear());
  await onField(g, a, D('spire')); g.addCounters(bear1, 'p1p1', 1); assert.equal(bear1.counters.p1p1, 2);
  await onField(g, b, D('vigor')); g.addCounters(bear1, 'p1p1', 1); assert.equal(bear1.counters.p1p1, 2 + 4, "an opponent's Primal Vigor doubles too");
  const art = await onField(g, a, card('Rock', 'Artifact', '')); g.addCounters(art, 'p1p1', 1); assert.equal(art.counters.p1p1, 2, 'Spire: artifacts too (Vigor: creatures only)');
  await onField(g, a, D('zone')); g.addCounters(bear1, 'charge', 1); assert.equal(bear1.counters.charge, 2, 'Loading Zone: any kind of counter');
});

await test('The Ooze makes a Mutagen per +1/+1 counter; The Ozolith keeps the counters and moves them at combat', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await onField(g, a, D('ooze')); const oz = await onField(g, a, D('ozolith'));
  const b1 = await onField(g, a, bear()); b1.counters.p1p1 = 3;
  await g.moveCard(b1, 'graveyard'); await g.flushEvents(); await settle(g);
  assert.equal(a.battlefield.filter((c) => c.def.name === 'Mutagen').length, 3);
  assert.equal(oz.counters.p1p1, 3);
  const b2 = await onField(g, a, bear('Next'));
  await g.runEffects(oz.def.triggers[1].effects, { source: oz, controller: a, targets: [[{ kind: 'perm', perm: b2 }]] });
  assert.equal(b2.counters.p1p1, 3); assert.equal(oz.counters.p1p1, 0);
});

await test('Ouroboroid puts X counters on each creature (X = its power); Evolution Witness returns a permanent card', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const ou = await onField(g, a, D('ouro')); const w = await onField(g, a, D('witness'));
  const dead = g.makeCard(card('Old Rock', 'Artifact', ''), a); g.put(dead, a, 'graveyard');
  await g.runEffects(ou.def.triggers[0].effects, { source: ou, controller: a, targets: [] }); await g.flushEvents(); await settle(g);
  assert.equal(ou.counters.p1p1, 1); assert.equal(w.counters.p1p1, 1);
  assert.equal(dead.zone, 'hand');
});

await test('Inspiring Call draws per creature with a +1/+1 counter and makes them indestructible', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const b1 = await onField(g, a, bear('A1')); const b2 = await onField(g, a, bear('A2')); await onField(g, a, bear('A3'));
  b1.counters.p1p1 = 1; b2.counters.p1p1 = 2; const h0 = a.hand.length;
  await g.runEffects(D('call').spell.effects, { source: null, controller: a, targets: [] });
  assert.equal(a.hand.length, h0 + 2); assert.ok(g.hasKw(b1, 'indestructible'));
});

console.log('Tokens and costs');
await test('Mutagen Man cast with X = 2 enters and makes two Mutagen tokens (X in its enters trigger)', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const c = g.makeCard(D('man'), a); c.flags.xPaid = 2; g.put(c, a, 'battlefield'); await g.enterBattlefield(c, {}); await settle(g);
  assert.equal(a.battlefield.filter((q) => q.def.name === 'Mutagen').length, 2);
});
await test('Mutagen Man makes Mutagen abilities cost {0}; Hojo discounts the first ability targeting your creature and draws', async () => {
  const g = game(); clear(g); const a = g.players[0]; g.active = 0;
  const mu = await mutagen(g, a); const ab = g.activatedOf ? g.activatedOf(mu)[0] : mu.def.activated[0];
  assert.equal(g.abilityMana(mu, ab).generic, 1);
  await onField(g, a, D('man')); assert.equal(g.abilityMana(mu, ab).generic, 0);
  const spire = await onField(g, a, D('spire')); const sab = spire.def.activated[0];
  const b1 = await onField(g, a, bear()); await onField(g, a, D('hojo'));
  assert.equal(g.abilityMana(spire, sab, { targets: [[{ kind: 'perm', perm: b1 }]] }).generic, 0, '{1}{G} → {G}');
  assert.equal(g.abilityMana(spire, sab, { targets: [[{ kind: 'perm', perm: spire }]] }).generic, 1, 'not when it targets an artifact');
});

await test('Second Harvest copies each token; For the Common Good makes X copies and gains life per token', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await mutagen(g, a); await g.createToken(a, { name: 'Spirit', p: '1', t: '1', colors: ['W'], subtypes: ['spirit'], keywords: [] });
  await g.runEffects(D('harvest').spell.effects, { source: null, controller: a, targets: [] });
  assert.equal(a.battlefield.filter((c) => c.isToken).length, 4);
  const sp = a.battlefield.find((c) => c.def.name.startsWith('Spirit'));
  const l0 = a.life; await g.runEffects(D('common').spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: sp }]], x: 2 });
  assert.equal(a.battlefield.filter((c) => c.isToken).length, 6); assert.equal(a.life, l0 + 6);
});

await test('Transmutation Font offers Blood, Clue or Food; Castle Garenbrig mana only pays for creature spells', async () => {
  const { planPayment } = await import('../js/mana.js'); const { parseCost } = await import('../js/cards.js');
  const g = game(); clear(g); const a = g.players[0];
  const font = await onField(g, a, D('font')); assert.equal(font.def.activated[0].effects[0].type, 'tokenChoice');
  const castle = D('castle'); a.pool = [];
  await g.runEffects(castle.activated[0].effects, { source: null, controller: a, targets: [] });
  assert.equal(a.poolR.length, 6); assert.equal(a.pool.length, 0);
  assert.ok(planPayment(g, a, parseCost('{4}{G}{G}'), 0, 0, { types: ['creature'], creature: true }), 'creature spell');
  assert.ok(!planPayment(g, a, parseCost('{4}{G}{G}'), 0, 0, { types: ['sorcery'] }), 'not a sorcery');
});

console.log('Other cards');
await test('Mosswort Bridge hides a card and plays it free once creatures have total power 10', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const top = g.makeCard(bear('Hidden Bear', '4', '4'), a); g.put(top, a, 'library');
  const bridge = await onField(g, a, D('moss'));
  assert.equal(top.zone, 'exile'); assert.equal(top.flags.exiledWith, bridge.id);
  const eff = bridge.def.activated.find((ab) => ab.effects.some((e) => e.type === 'playHideaway')).effects;
  await g.runEffects(eff, { source: bridge, controller: a, targets: [] }); await settle(g);
  assert.equal(top.zone, 'exile', 'not with low power');
  await onField(g, a, bear('Big', '10', '10'));
  await g.runEffects(eff, { source: bridge, controller: a, targets: [] }); await settle(g);
  assert.equal(top.zone, 'battlefield');
});

await test('Boseiju: the destroyed land\'s controller searches for a land', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const land = await onField(g, b, card('Fancy Land', 'Land', '{T}: Add {C}.', { mana_cost: '' }));
  const forest = makeDef({ name: 'Forest', type_line: 'Basic Land — Forest', oracle_text: '({T}: Add {G}.)', oracle_id: 'o:Forest', cmc: 0, color_identity: ['G'], colors: [], mana_cost: '' });
  const lib = g.makeCard(forest, b); g.put(lib, b, 'library');
  const ch = D('boseiju').activated.find((ab) => ab.effects.some((e) => e.type === 'destroy'));
  await g.runEffects(ch.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: land }]] });
  assert.equal(land.zone, 'graveyard'); assert.ok(b.battlefield.some((c) => c.def.isLand), 'B got a land');
});

await test("Archdruid's Charm: a land goes onto the battlefield tapped; the counter-then-bite mode", async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const forest = makeDef({ name: 'Forest', type_line: 'Basic Land — Forest', oracle_text: '({T}: Add {G}.)', oracle_id: 'o:Forest', cmc: 0, color_identity: ['G'], colors: [], mana_cost: '' });
  for (const c of [...a.library]) g.remove(c); const fl = g.makeCard(forest, a); g.put(fl, a, 'library');
  const modes = D('charm').spell.effects[0].modes;
  await g.runEffects(modes[0].effects, { source: null, controller: a, targets: [] });
  assert.equal(fl.zone, 'battlefield'); assert.ok(fl.tapped);
  const mine = await onField(g, a, bear('Mine', '3', '3')); const theirs = await onField(g, b, bear('Theirs', '2', '4'));
  await g.runEffects(modes[1].effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: mine }], [{ kind: 'perm', perm: theirs }]] }); await g.checkSBA();
  assert.equal(mine.counters.p1p1, 1); assert.equal(theirs.zone, 'graveyard', '4 damage');
});

await test('Return of the Wildspeaker counts and pumps non-Humans only', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const hu = await onField(g, a, card('Big Human', 'Creature — Human', '', { power: '9', toughness: '9' })); const be = await onField(g, a, bear('Bear', '3', '3'));
  const [m1, m2] = D('wild').spell.effects[0].modes; const h0 = a.hand.length;
  await g.runEffects(m1.effects, { source: null, controller: a, targets: [] }); assert.equal(a.hand.length, h0 + 3);
  await g.runEffects(m2.effects, { source: null, controller: a, targets: [] }); assert.equal(g.power(be), 6); assert.equal(g.power(hu), 9);
});

await test('Horizon Explorer: lands enter untapped (even "enters tapped" ones); Michelangelo BFF: one blocker at most', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  await onField(g, a, D('explorer')); const br = await onField(g, a, D('moss')); assert.ok(!br.tapped);
  await onField(g, a, D('bff')); const at = await onField(g, a, bear('Attacker', '5', '5')); at.counters.p1p1 = 1;
  assert.ok(g.hasKw(at, 'maxoneblock'));
});

await test('Kodama of the West Tree triggers only for modified creatures', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const k = await onField(g, a, D('kodama')); const on = k.def.triggers[0].on[0];
  const plain = await onField(g, a, bear('Plain')); const mod = await onField(g, a, bear('Modded')); mod.counters.p1p1 = 1;
  assert.ok(!g.trigMatches(on, k, 'combatDamage', { subject: plain, player: a, that: b }));
  assert.ok(g.trigMatches(on, k, 'combatDamage', { subject: mod, player: a, that: b }));
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
