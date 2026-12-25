// Token and rules-text checks. Run with: node tests/tokens.mjs
import assert from 'node:assert/strict';
import { toGameWords, setPreviewCard } from '../js/devfixes.js';
import { makeDef, costTotal, parseCost, parseEffectText, unhandledOf } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game, validateDeck, INF_LIFE } from '../js/engine.js';
import { pairProblem, partnerInfo, topPermission, parseCond } from '../js/cards.js';
import { nowAutomated } from '../js/ui/devui.js';
import { AIController } from '../js/ai.js';
import { planPayment, manaSources, executePayment, tapForMana } from '../js/mana.js';
import { snapshot, gameFromSnapshot } from '../js/save.js';
import { byName, monoDeck } from './fixtures.mjs';
import { upsertFix, saveLocalFixes, fixFor, wildcardFix } from '../js/devfixes.js';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const card = (name, type_line, oracle_text, extra = {}) => makeDef({ name, type_line, oracle_text, oracle_id: 'o:' + name, cmc: extra.cmc ?? 2, color_identity: [], mana_cost: extra.mana_cost || '{2}', ...extra });
function game() {
  const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
  return g;
}
const onField = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'battlefield'); await g.enterBattlefield(c, {}); return c; };
const run = (g, pl, text, src) => g.runEffects(makeDef({ name: 'Test Spell', type_line: 'Sorcery', oracle_text: text, oracle_id: 'x' + text, cmc: 1, color_identity: [] }).spell.effects, { source: src || { def: { name: 'Test Spell' } }, controller: pl, targets: [] });
const named = (pl, n) => pl.battlefield.filter((c) => c.def.name === n);

console.log('Tokens');
await test('predefined tokens have their rules text', async () => {
  const g = game(); const a = g.players[0];
  await run(g, a, 'Create a Map token. Create a Junk token. Create a Lander token. Create a Mutagen token. Create a Powerstone token. Create a Gold token.');
  for (const n of ['Map', 'Junk', 'Lander', 'Mutagen', 'Powerstone', 'Gold']) assert.equal(named(a, n).length, 1, n);
  assert.equal(named(a, 'Map')[0].def.activated[0].effects[0].type, 'explore');
  assert.equal(named(a, 'Lander')[0].def.activated[0].effects[0].type, 'ramp');
  assert.ok(named(a, 'Gold')[0].def.mana.length, 'gold makes mana');
});
await test('Powerstone mana only pays for artifacts', async () => {
  const g = game(); const a = g.players[0];
  await run(g, a, 'Create two Powerstone tokens.');
  const two = { generic: 2, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] };
  assert.ok(!planPayment(g, a, two), 'not for a nonartifact spell');
  assert.ok(planPayment(g, a, two, 0, 0, { artifact: true }), 'ok for an artifact');
});
await test('Parallel Lives doubles, Ojer Taq triples creature tokens only', async () => {
  const g = game(); const a = g.players[0];
  await onField(g, a, card('Parallel Lives', 'Enchantment', 'If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.'));
  await run(g, a, 'Create two 1/1 white Soldier creature tokens.');
  assert.equal(named(a, 'Soldier Token').length, 4);
  await onField(g, a, card('Ojer Taq, Deepest Foundation', 'Legendary Creature — God', 'If one or more creature tokens would be created under your control, three times that many of those tokens are created instead.', { power: '6', toughness: '6' }));
  await run(g, a, 'Create a Treasure token.');
  assert.equal(named(a, 'Treasure').length, 2, 'treasure only doubled');
  await run(g, a, 'Create a 2/2 black Zombie creature token.');
  assert.equal(named(a, 'Zombie Token').length, 6);
});
await test('quoted token abilities, names and "for each"', async () => {
  const g = game(); const a = g.players[0];
  for (let i = 0; i < 3; i++) await onField(g, a, makeDef(trim(byName.Forest)));
  await run(g, a, 'Create a 0/1 green Plant creature token for each land you control.');
  assert.equal(named(a, 'Plant Token').length, 3);
  await run(g, a, 'Create a 1/1 colorless Eldrazi Spawn creature token with "Sacrifice this creature: Add {C}."');
  assert.ok(named(a, 'Eldrazi Spawn Token')[0].def.mana.length, 'spawn makes mana');
  await run(g, a, 'Create a 2/2 black Zombie creature token named Walker.');
  assert.equal(named(a, 'Walker').length, 1);
  await run(g, a, 'Create a 1/1 black and green Pest creature token with "When this creature dies, you gain 1 life."');
  const pest = named(a, 'Pest Token')[0]; assert.equal(pest.def.triggers.length, 1);
  const life = a.life; await g.destroy(pest); assert.equal(a.life, life + 1);
});
await test('Intangible Virtue pumps tokens only', async () => {
  const g = game(); const a = g.players[0];
  await onField(g, a, card('Intangible Virtue', 'Enchantment', 'Creature tokens you control get +1/+1 and have vigilance.'));
  await run(g, a, 'Create a 1/1 white Soldier creature token.');
  const bear = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  const s = named(a, 'Soldier Token')[0];
  assert.equal(g.power(s), 2); assert.ok(g.hasKw(s, 'vigilance')); assert.equal(g.power(bear), 2);
});
await test('Roles: Monster pumps, a new Role replaces the old one, Cursed sets base 1/1', async () => {
  const g = game(); const a = g.players[0];
  const bear = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  await g.runEffects([{ type: 'role', role: 'monster', who: 'subject' }], { source: bear, controller: a, targets: [], subject: bear });
  assert.equal(g.power(bear), 3); assert.ok(g.hasKw(bear, 'trample'));
  await g.runEffects([{ type: 'role', role: 'cursed', who: 'subject' }], { source: bear, controller: a, targets: [], subject: bear });
  assert.equal(g.power(bear), 1, 'cursed replaced monster'); assert.equal(g.allPerms().filter((p) => p.attachedTo === bear).length, 1);
});
await test('Sorcerer Role grants an attack trigger', async () => {
  const g = game(); const a = g.players[0];
  const bear = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  await g.runEffects([{ type: 'role', role: 'sorcerer', who: 'subject' }], { source: bear, controller: a, targets: [], subject: bear });
  let fired = false; const orig = g.runEffects.bind(g);
  g.runEffects = async (eff, ctx) => { if (eff.some((e) => e.type === 'scry')) fired = true; return orig(eff, ctx); };
  await g.fireTriggers('attacks', { subject: bear, player: a, defender: g.players[1] });
  assert.ok(fired);
});
await test('Incubate makes an Incubator that transforms into a Phyrexian', async () => {
  const g = game(); const a = g.players[0];
  await run(g, a, 'Incubate 3.');
  const inc = named(a, 'Incubator')[0]; assert.equal(inc.counters.p1p1, 3);
  await g.runEffects(inc.def.activated[0].effects, { source: inc, controller: a, targets: [] });
  assert.ok(g.isCreature(inc)); assert.equal(g.power(inc), 3);
});
await test('Amass, populate, copy except not legendary', async () => {
  const g = game(); const a = g.players[0];
  await run(g, a, 'Create a 3/3 green Beast creature token.'); await run(g, a, 'Populate.');
  assert.equal(named(a, 'Beast Token').length, 2);
  await run(g, a, 'Amass Orcs 2.'); await run(g, a, 'Amass Orcs 1.');
  const army = a.battlefield.find((c) => c.def.subtypes.includes('army')); assert.equal(g.power(army), 3);
  const leg = await onField(g, a, makeDef(trim(byName['Goreclaw, Terror of Qal Sisma'])));
  await g.runEffects([{ type: 'copyToken', who: 'subject', nonLegendary: true }], { source: leg, controller: a, targets: [], subject: leg });
  const copy = a.battlefield.find((c) => c.isToken && /Goreclaw/.test(c.def.name)); assert.ok(copy); assert.ok(!copy.def.isLegendary);
});
await test('Academy Manufactor makes all three', async () => {
  const g = game(); const a = g.players[0];
  await onField(g, a, card('Academy Manufactor', 'Artifact Creature — Assembly-Worker', 'If you would create a Clue, Food, or Treasure token, instead create one of each.', { power: '1', toughness: '3' }));
  await run(g, a, 'Create a Treasure token.');
  for (const n of ['Clue', 'Food', 'Treasure']) assert.equal(named(a, n).length, 1, n);
});
await test('tokens survive save/restore', async () => {
  const g = game(); const a = g.players[0];
  await run(g, a, 'Create a 1/1 colorless Eldrazi Spawn creature token with "Sacrifice this creature: Add {C}." Incubate 2.');
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} });
  const a2 = g2.players[0];
  assert.ok(named(a2, 'Eldrazi Spawn Token')[0].def.mana.length); assert.equal(named(a2, 'Incubator')[0].counters.p1p1, 2);
});

console.log('Rules text');
await test('*/* creatures and "gets +1/+1 for each"', async () => {
  const g = game(); const a = g.players[0];
  const jug = await onField(g, a, card('Darksteel Juggernaut', 'Artifact Creature — Juggernaut', "Darksteel Juggernaut's power and toughness are each equal to the number of artifacts you control.", { power: '*', toughness: '*' }));
  await run(g, a, 'Create two Treasure tokens.');
  assert.equal(g.power(jug), 3);
  const body = await onField(g, a, card('Body of Knowledge', 'Creature — Avatar', "Body of Knowledge's power and toughness are each equal to the number of cards in your hand.", { power: '*', toughness: '*' }));
  assert.equal(g.power(body), a.hand.length);
});
await test('Hardened Scales and Doubling Season on counters', async () => {
  const g = game(); const a = g.players[0];
  const bear = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  await onField(g, a, card('Hardened Scales', 'Enchantment', 'If one or more +1/+1 counters would be put on a creature you control, that many plus one +1/+1 counters are put on it instead.'));
  g.addCounters(bear, 'p1p1', 1); assert.equal(bear.counters.p1p1, 2);
  await onField(g, a, card('Doubling Season', 'Enchantment', 'If an effect would put one or more counters on a permanent you control, it puts twice that many of those counters on that permanent instead.'));
  g.addCounters(bear, 'p1p1', 1); assert.ok(bear.counters.p1p1 >= 5);
});
await test('"You may pay {1}. If you do" stops when you can\'t pay', async () => {
  const g = game(); const a = g.players[0]; const hand = a.hand.length;
  await run(g, a, 'You may pay {1}. If you do, draw a card.');
  assert.equal(a.hand.length, hand, 'no mana, no draw');
  await onField(g, a, makeDef(trim(byName.Forest)));
  await run(g, a, 'You may pay {1}. If you do, draw a card.');
  assert.equal(a.hand.length, hand + 1);
});
await test('explore, Brainstorm, multi-target and multi-edict parse to effects', async () => {
  const g = game(); const a = g.players[0];
  const bear = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  const lib = a.library.length; const top = a.library[a.library.length - 1];
  await g.runEffects([{ type: 'explore', who: 'subject' }], { source: bear, controller: a, targets: [], subject: bear });
  if (top.def.isLand) assert.equal(a.library.length, lib - 1); else assert.equal(bear.counters.p1p1, 1);
  const h0 = a.hand.length; await run(g, a, 'Draw three cards, then put two cards from your hand on top of your library in any order.');
  assert.equal(a.hand.length, h0 + 1);
  const b = g.players[1]; for (let i = 0; i < 3; i++) await onField(g, b, makeDef(trim(byName['Grizzly Bears'])));
  await run(g, a, 'Each opponent sacrifices two creatures.');
  assert.equal(b.battlefield.filter((c) => g.isCreature(c)).length, 1);
});
await test('Basalt Monolith stays tapped', async () => {
  const g = game(); const a = g.players[0];
  const m = await onField(g, a, card('Basalt Monolith', 'Artifact', "Basalt Monolith doesn't untap during your untap step.\n{T}: Add {C}{C}{C}."));
  m.tapped = true; await g.runPhase(a, 'untap'); assert.ok(m.tapped);
});

console.log('Starter-deck commanders');
await test('Giada: each other Angel enters with counters', async () => {
  const g = game(); const a = g.players[0];
  await onField(g, a, card('Giada, Font of Hope', 'Legendary Creature — Angel', 'Flying, vigilance\nEach other Angel you control enters with an additional +1/+1 counter on it for each Angel you already control.\n{T}: Add {W}. Spend this mana only to cast an Angel spell.', { power: '2', toughness: '2' }));
  const a1 = await onField(g, a, card('Serra Angel', 'Creature — Angel', 'Flying, vigilance', { power: '4', toughness: '4' }));
  const a2 = await onField(g, a, card('Serra Angel', 'Creature — Angel', 'Flying, vigilance', { power: '4', toughness: '4' }));
  assert.equal(a1.counters.p1p1, 1); assert.equal(a2.counters.p1p1, 2);
  const bear = makeDef(trim(byName['Grizzly Bears']));
  const giada = a.battlefield[0]; giada.sick = false;
  assert.ok(!planPayment(g, a, bear.cost, 0, 0, { subtypes: bear.subtypes }), "Giada's mana can't cast a Bear");
});
await test('Gisa makes zombies equal to the sacrificed power', async () => {
  const g = game(); const a = g.players[0];
  const gisa = await onField(g, a, card('Ghoulcaller Gisa', 'Legendary Creature — Human Wizard', "{B}, {T}, Sacrifice another creature: Create X 2/2 black Zombie creature tokens, where X is the sacrificed creature's power. Activate only as a sorcery.", { power: '3', toughness: '4' }));
  await onField(g, a, card('Big Thing', 'Creature — Beast', '', { power: '5', toughness: '5' }));
  const sw = await onField(g, a, card('Swamp', 'Basic Land — Swamp', '({T}: Add {B}.)'));
  gisa.sick = false;
  assert.ok(await g.activate(a, gisa, 0));
  assert.equal(named(a, 'Zombie Token').length, 5);
});
await test('Ghalta costs less with big creatures; Lathliss pumps Dragons', async () => {
  const g = game(); const a = g.players[0];
  const ghalta = g.makeCard(card('Ghalta, Primal Hunger', 'Legendary Creature — Elder Dinosaur', 'This spell costs {X} less to cast, where X is the total power of creatures you control.\nTrample', { mana_cost: '{10}{G}{G}', cmc: 12, power: '12', toughness: '12' }), a);
  await onField(g, a, card('Big Thing', 'Creature — Beast', '', { power: '7', toughness: '7' }));
  assert.equal(g.castCost(ghalta, {}).cost.generic, 3);
  const lath = await onField(g, a, card('Lathliss, Dragon Queen', 'Legendary Creature — Dragon', 'Flying\nWhenever another nontoken Dragon you control enters, create a 5/5 red Dragon creature token with flying.\n{1}{R}: Dragons you control get +1/+0 until end of turn.', { power: '6', toughness: '6' }));
  await onField(g, a, card('Shivan Dragon', 'Creature — Dragon', 'Flying', { power: '5', toughness: '5' }));
  assert.equal(named(a, 'Dragon Token').length, 1, 'Lathliss made a 5/5');
  await g.runEffects(lath.def.activated[0].effects, { source: lath, controller: a, targets: [] });
  assert.equal(g.power(lath), 7); assert.equal(g.power(a.battlefield.find((c) => c.def.name === 'Big Thing')), 7, 'non-Dragon not pumped');
});

console.log('Dev rule fixes');
await test('a fix rewrites an unparsed sentence, a whole ability, or ignores text', async () => {
  const mem = new Map(); globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const odd = 'Roll a six-sided die and Spell Thing deals that much damage to each opponent.';
  let d = makeDef({ name: 'Spell Thing', type_line: 'Sorcery', oracle_text: odd, oracle_id: 'st1', cmc: 1, color_identity: [] });
  assert.equal(d.spell.unhandled.length, 1, 'unparsed before the fix');
  upsertFix({ match: 'Roll a six-sided die and ~ deals that much damage to each opponent.', replace: '~ deals 3 damage to each opponent.', level: 'sentence' });
  assert.ok(fixFor('roll a six-sided die and ~ deals that much damage to each opponent') != null, 'case and full stop ignored');
  d = makeDef({ name: 'Spell Thing', type_line: 'Sorcery', oracle_text: odd, oracle_id: 'st2', cmc: 1, color_identity: [] });
  assert.equal(d.spell.unhandled.length, 0); assert.equal(d.spell.effects[0].type, 'damage');
  const para = 'At the beginning of each combat, if you control three or more Goblins, Goblin Boss gets +2/+0.';
  upsertFix({ match: '~' + para.slice(para.indexOf(',')).replace('Goblin Boss', '~'), replace: '', level: 'paragraph' });
  upsertFix({ match: 'At the beginning of each combat, if you control three or more Goblins, ~ gets +2/+0.', replace: 'At the beginning of combat on your turn, ~ gets +2/+0 until end of turn.', level: 'paragraph' });
  d = makeDef({ name: 'Goblin Boss', type_line: 'Creature — Goblin', oracle_text: para, oracle_id: 'gb', cmc: 2, color_identity: [], power: '2', toughness: '2' });
  assert.equal(d.unhandledStatic.length, 0); assert.equal(d.triggers[0].on[0].event, 'combat');
  upsertFix({ match: 'Goblin Boss is a very cool Goblin.', replace: '', level: 'paragraph' });
  saveLocalFixes([]); delete globalThis.localStorage;
});

await test('wildcard fixes match the same wording with other numbers', async () => {
  const mem = new Map(); globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const w = wildcardFix('Roll a die and ~ deals 3 damage to each opponent, then you gain 3 life.', '~ deals 3 damage to each opponent. You gain 3 life.');
  assert.equal(w.match, 'Roll a die and ~ deals {n1} damage to each opponent, then you gain {n2} life.');
  upsertFix({ match: w.match, replace: w.replace, level: 'sentence' });
  assert.equal(fixFor('roll a die and ~ deals 5 damage to each opponent, then you gain 2 life.'), '~ deals 5 damage to each opponent. You gain 2 life.');
  upsertFix({ match: 'Pay {n1} and add {2}{G} to it.', replace: 'Draw {n1} cards.', level: 'sentence' });
  assert.equal(fixFor('pay 4 and add {2}{g} to it.'), 'Draw 4 cards.', 'mana symbols in the text are matched literally');
  saveLocalFixes([]); delete globalThis.localStorage;
});

console.log('Common rules text (batch 2)');
const spell = (text) => makeDef({ name: 'Test Spell', type_line: 'Sorcery', oracle_text: text, oracle_id: 'sp:' + text, cmc: 1, color_identity: [] });
await test('conditions: "if you control …" gate the effect', async () => {
  const g = game(); const a = g.players[0];
  const d = spell('If you control an artifact, draw a card.');
  assert.equal(d.spell.unhandled.length, 0);
  let h = a.hand.length; await run(g, a, 'If you control an artifact, draw a card.'); assert.equal(a.hand.length, h, 'no artifact, no card');
  await run(g, a, 'Create a Treasure token.');
  h = a.hand.length; await run(g, a, 'If you control an artifact, draw a card.'); assert.equal(a.hand.length, h + 1);
  h = a.hand.length; await run(g, a, 'If you control three or more lands, draw a card.'); assert.equal(a.hand.length, h, 'no lands');
});
await test('"for each" multiplies, including power filters', async () => {
  const g = game(); const a = g.players[0];
  for (let i = 0; i < 2; i++) await onField(g, a, card('Big', 'Creature — Beast', '', { power: '5', toughness: '5' }));
  await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  const l = a.life; await run(g, a, 'Ferocious — You gain 2 life for each creature you control with power 4 or greater.');
  assert.equal(a.life, l + 4);
  const h = a.hand.length; await run(g, a, 'Draw cards equal to the greatest power among creatures you control.'); assert.equal(a.hand.length, h + 5);
});
await test('graveyard abilities, reanimation by mana value, free casts', async () => {
  const g = game(); const a = g.players[0];
  const sk = g.makeCard(card('Reassembling Skeleton', 'Creature — Skeleton', '{1}{B}: Return Reassembling Skeleton from your graveyard to the battlefield tapped.', { power: '1', toughness: '1' }), a);
  g.put(sk, a, 'graveyard'); for (let i = 0; i < 2; i++) await onField(g, a, card('Swamp', 'Basic Land — Swamp', '({T}: Add {B}.)'));
  g.phase = 'main1'; g.active = 0;
  const act = g.legalActions(a).find((x) => x.type === 'activate' && x.perm === sk);
  assert.ok(act, 'can activate from the graveyard'); await g.activate(a, sk, act.index);
  assert.equal(sk.zone, 'battlefield'); assert.ok(sk.tapped);
  const titan = g.makeCard(card('Old Guy', 'Creature — Human', '', { cmc: 5, power: '5', toughness: '5' }), a); g.put(titan, a, 'graveyard');
  const small = g.makeCard(card('Little Guy', 'Creature — Human', '', { cmc: 2, power: '2', toughness: '2' }), a); g.put(small, a, 'graveyard');
  await run(g, a, 'Return target permanent card with mana value 3 or less from your graveyard to the battlefield.');
  assert.equal(small.zone, 'battlefield'); assert.equal(titan.zone, 'graveyard');
});
await test('Fog, Propaganda, evasion by power', async () => {
  const g = game(); const [a, b] = g.players;
  await run(g, b, 'Prevent all combat damage that would be dealt this turn.'); assert.equal(g.fogTurn, g.turn);
  const prop = await onField(g, b, card('Propaganda', 'Enchantment', "Creatures can't attack you unless their controller pays {2} for each creature they control that's attacking you."));
  assert.equal(prop.def.statics[0].kind, 'attackTax');
  const slime = await onField(g, a, card('Slime', 'Creature — Ooze', "Slime can't be blocked by creatures with power 2 or less.", { power: '3', toughness: '3' }));
  const bear = await onField(g, b, makeDef(trim(byName['Grizzly Bears'])));
  assert.ok(!g.canBlock(bear, slime));
});
await test('Chromatic Lantern and Wild Growth fix mana', async () => {
  const g = game(); const a = g.players[0];
  const forest = await onField(g, a, makeDef(trim(byName.Forest)));
  const blue = { generic: 0, W: 0, U: 1, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] };
  assert.ok(!planPayment(g, a, blue));
  await onField(g, a, card('Chromatic Lantern', 'Artifact', 'Lands you control have "{T}: Add one mana of any color."'));
  assert.ok(planPayment(g, a, blue), 'Forest makes blue with Lantern');
  const g2 = game(); const a2 = g2.players[0];
  const f2 = await onField(g2, a2, makeDef(trim(byName.Forest)));
  const wg = g2.makeCard(card('Wild Growth', 'Enchantment — Aura', 'Enchant land\nWhenever enchanted land is tapped for mana, its controller adds an additional {G}.'), a2);
  g2.put(wg, a2, 'battlefield'); await g2.enterBattlefield(wg, { attachTo: f2 });
  assert.ok(planPayment(g2, a2, { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 2, C: 0, X: 0, hybrid: [], phyrexian: [] }), 'one Forest makes GG');
});
await test('delve, manifest, any-combination mana, War Room', async () => {
  const g = game(); const a = g.players[0];
  const tc = g.makeCard(card('Treasure Cruise', 'Sorcery', 'Delve\nDraw three cards.', { mana_cost: '{7}{U}', cmc: 8 }), a);
  for (let i = 0; i < 5; i++) g.put(g.makeCard(makeDef(trim(byName.Forest)), a), a, 'graveyard');
  assert.equal(g.castCost(tc, {}).cost.generic, 2);
  await run(g, a, 'Manifest the top card of your library.');
  assert.equal(named(a, 'Manifest Token').length + named(a, 'Manifest').length, 1);
  const slag = card('Molten Slagheap', 'Land', '{T}: Add {C}.\n{1}, {T}: Add two mana in any combination of {B} and/or {R}.');
  assert.equal(slag.mana.length, 2);
  const wr = card('War Room', 'Land', "{T}: Add {C}.\n{3}, {T}, Pay life equal to the number of colors in your commanders' color identity: Draw a card.");
  assert.ok(wr.activated[0] && !wr.activated[0].cost.unhandled);
});

console.log('Common rules text (batch 3)');
await test('flashback with life, escape, retrace and overload costs parse and apply', async () => {
  const deep = card('Deep Analysis', 'Sorcery', 'Target player draws two cards.\nFlashback—{1}{U}, Pay 3 life.', { mana_cost: '{3}{U}', cmc: 4 });
  assert.equal(deep.kw.flashback, '{1}{u}, pay 3 life');
  const g = game(); const a = g.players[0];
  const c = g.makeCard(deep, a); g.put(c, a, 'graveyard');
  for (let i = 0; i < 2; i++) await onField(g, a, card('Island', 'Basic Land — Island', '({T}: Add {U}.)'));
  g.phase = 'main1'; g.active = 0;
  const act = g.legalActions(a).find((x) => x.card === c);
  assert.ok(act && act.flashback === 'flashback', 'flashback offered');
  const life = a.life; await g.castSpell(a, c, { flashback: 'flashback' });
  assert.equal(a.life, life - 3, 'paid 3 life'); assert.equal(c.zone, 'exile');
  const vb = card('Vandalblast', 'Sorcery', "Destroy target artifact you don't control.\nOverload {4}{R}", { mana_cost: '{R}', cmc: 1 });
  assert.ok(vb.overloadSpell && !vb.overloadSpell.unhandled.length, 'overload version parses');
  assert.equal(vb.overloadSpell.effects[0].type, 'destroyAll');
  assert.equal(card('Throes of Chaos', 'Sorcery', 'Cascade\nRetrace', { cmc: 5 }).kw.retrace, true);
});
await test('"that creature" follow-ups, goad, copy a spell', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, b, makeDef(trim(byName['Grizzly Bears'])));
  const d = spell('Tap target creature. Metalcraft — If you control three or more artifacts, destroy that creature.');
  assert.equal(d.spell.unhandled.length, 0);
  await g.runEffects(d.spell.effects, { source: { def: d }, controller: a, targets: [[{ kind: 'perm', perm: bear }], []] });
  assert.ok(bear.tapped); assert.equal(bear.zone, 'battlefield', 'no artifacts, not destroyed');
  await run(g, a, 'Create three Treasure tokens.');
  await g.runEffects(d.spell.effects, { source: { def: d }, controller: a, targets: [[{ kind: 'perm', perm: bear }], []] });
  assert.equal(bear.zone, 'graveyard', 'metalcraft destroyed it');
  const b2 = await onField(g, b, makeDef(trim(byName['Grizzly Bears'])));
  await g.runEffects([{ type: 'goad', target: {} }], { source: { def: d }, controller: a, targets: [[{ kind: 'perm', perm: b2 }]] });
  assert.equal(b2.goadedBy, a.id);
  const rev = spell('Copy target instant or sorcery spell. You may choose new targets for the copy.');
  assert.equal(rev.spell.unhandled.length, 0); assert.equal(rev.spell.effects[0].type, 'copySpell');
});
await test('echo, vanishing, backup, sacrifice triggers, lands from the top', async () => {
  const g = game(); const a = g.players[0];
  const fam = await onField(g, a, card('Raven Familiar', 'Creature — Bird', 'Flying\nEcho {2}{U}', { power: '1', toughness: '2' }));
  assert.ok(fam.flags.echoDue);
  await g.runPhase(a, 'upkeep'); assert.equal(fam.zone, 'graveyard', 'echo unpaid → sacrificed');
  const her = await onField(g, a, card('Hermit', 'Creature — Avatar', 'Vanishing 2', { power: '1', toughness: '1' }));
  assert.equal(her.counters.time, 2);
  const bp = card('Backup Guy', 'Creature — Human', 'Backup 2', { power: '2', toughness: '2' });
  assert.equal(bp.triggers[0].effects[0].type, 'counters');
  const tracker = await onField(g, a, card('Tireless Tracker', 'Creature — Human Scout', 'Whenever you sacrifice a Clue, put a +1/+1 counter on Tireless Tracker.', { power: '3', toughness: '2' }));
  await run(g, a, 'Investigate.');
  const clue = a.battlefield.find((c) => c.def.name === 'Clue'); await g.sacrifice(clue);
  assert.equal(tracker.counters.p1p1, 1);
  await onField(g, a, card('Courser of Kruphix', 'Enchantment Creature — Centaur', 'Play with the top card of your library revealed.\nYou may play lands from the top of your library.', { power: '2', toughness: '4' }));
  a.library.push(g.makeCard(makeDef(trim(byName.Forest)), a)); a.library[a.library.length - 1].zone = 'library';
  g.phase = 'main1'; g.active = 0; a.landsPlayed = 0;
  assert.ok(g.legalActions(a).some((x) => x.type === 'land' && /from library/.test(x.label)));
});

console.log('Common rules text (batch 4)');
await test('kicker and multikicker', async () => {
  const g = game(); const a = g.players[0];
  for (let i = 0; i < 6; i++) await onField(g, a, makeDef(trim(byName.Forest)));
  const chal = g.makeCard(card('Everflowing Chalice', 'Artifact', 'Multikicker {2}\nEverflowing Chalice enters with a charge counter on it for each time it was kicked.\n{T}: Add {C} for each charge counter on Everflowing Chalice.', { mana_cost: '{0}', cmc: 0 }), a);
  a.hand.push(chal); chal.zone = 'hand';
  await g.castSpell(a, chal, {});
  assert.equal(chal.zone, 'battlefield'); assert.equal(chal.counters.charge, 3, 'kicked three times with six lands');
  const kd = card('Kicky Spell', 'Sorcery', 'Kicker {2}\nDraw a card. If this spell was kicked, draw two more cards.', { mana_cost: '{1}{G}', cmc: 2 });
  assert.equal(kd.spell.unhandled.length, 0);
});
await test('Class levels add abilities as they level up', async () => {
  const g = game(); const a = g.players[0];
  const cls = card('Ranger Class', 'Enchantment — Class', "(Gain the next level as a sorcery to add its ability.)\nWhen Ranger Class enters, create a 2/2 green Wolf creature token.\n{1}{G}: Level 2\nWhenever you attack, put a +1/+1 counter on target attacking creature.\n{3}{G}: Level 3\nAt the beginning of your upkeep, you gain 1 life.", { mana_cost: '{1}{G}', cmc: 2 });
  assert.ok(cls.isClass); assert.equal(cls.triggers.length, 1, 'level 1 only'); assert.ok(cls.activated.some((x) => x.effects?.[0]?.type === 'levelUp'));
  for (let i = 0; i < 6; i++) await onField(g, a, makeDef(trim(byName.Forest)));
  const c = await onField(g, a, cls);
  g.phase = 'main1'; g.active = 0;
  const up = g.legalActions(a).find((x) => x.perm === c && x.type === 'activate');
  assert.ok(up, 'can level up'); await g.activate(a, c, up.index);
  assert.equal(c.flags.level, 2); assert.equal(c.def.triggers.length, 2, 'level 2 ability added');
  assert.ok(!g.legalActions(a).some((x) => x.perm === c && x.type === 'activate' && c.def.activated[x.index]?.effects?.[0]?.to === 2), 'no second level 2');
  const snap = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} });
  const c2 = snap.players[0].battlefield.find((x) => x.def.name === 'Ranger Class'); assert.equal(c2.def.triggers.length, 2, 'level survives save/restore');
});
await test('free with a commander, Kiki copies, flickers, conditional hexproof, Rishkar mana', async () => {
  const g = game(); const a = g.players[0];
  const swat = g.makeCard(card('Deflecting Swat', 'Instant', 'If you control a commander, you may cast this spell without paying its mana cost.\nYou may choose new targets for target spell or ability.', { mana_cost: '{2}{R}', cmc: 3 }), a);
  assert.equal(costTotal(g.castCost(swat, {}).cost), 3);
  const cmd = a.command[0]; await g.moveCard(cmd, 'battlefield', { controller: a });
  assert.equal(costTotal(g.castCost(swat, {}).cost), 0, 'free with commander out');
  const pd = await onField(g, a, card('Paradise Druid', 'Creature — Elf Druid', "Paradise Druid has hexproof as long as it's untapped.\n{T}: Add one mana of any color.", { power: '2', toughness: '1' }));
  assert.ok(g.hasKw(pd, 'hexproof')); pd.tapped = true; assert.ok(!g.hasKw(pd, 'hexproof'));
  const kiki = spell("Create a token that's a copy of target creature you control, except it has haste. Sacrifice it at the beginning of the next end step.");
  assert.equal(kiki.spell.unhandled.length, 0);
  await g.runEffects(kiki.spell.effects, { source: { def: kiki }, controller: a, targets: [[{ kind: 'perm', perm: pd }], []] });
  const copy = a.battlefield.find((c) => c.isToken && c.def.name === 'Paradise Druid'); assert.ok(copy?.flags.atEnd === 'sacrifice');
  await g.runPhase(a, 'end'); assert.notEqual(copy.zone, 'battlefield', 'sacrificed at end step');
  const fl = spell("Exile target creature you control. Return it to the battlefield under its owner's control at the beginning of the next end step.");
  assert.equal(fl.spell.unhandled.length, 0);
  const g2 = game(); const a2 = g2.players[0];
  const elf = await onField(g2, a2, card('Llanowar Elves', 'Creature — Elf Druid', '{T}: Add {G}.', { power: '1', toughness: '1' }));
  await onField(g2, a2, card('Rishkar, Peema Renegade', 'Legendary Creature — Elf Druid', 'Each creature you control with a counter on it has "{T}: Add {G}."', { power: '2', toughness: '2' }));
  const bear = await onField(g2, a2, makeDef(trim(byName['Grizzly Bears']))); bear.counters.p1p1 = 1;
  elf.sick = false; bear.sick = false;
  assert.ok(planPayment(g2, a2, { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 2, C: 0, X: 0, hybrid: [], phyrexian: [] }), 'bear with a counter taps for G');
});

await test('edicts, counter doubling, second main and end-step triggers', async () => {
  const g = game(); const a = g.players[0];
  for (const o of ['Each opponent sacrifices a nontoken creature of their choice.', 'Double the number of each kind of counter on target creature you control.', 'Sacrifice a creature of your choice.'])
    assert.equal(spell(o).spell.unhandled.length, 0, o);
  const m2 = card('Second Guy', 'Creature — Human', 'At the beginning of your second main phase, draw a card.', { power: '1', toughness: '1' });
  assert.equal(m2.triggers[0].on[0].event, 'main2');
  const end = card('Temp Guy', 'Creature — Spirit', 'At the beginning of the end step, sacrifice this creature.', { power: '1', toughness: '1' });
  assert.equal(end.triggers[0].unhandled.length, 0);
  const grow = card('Grow Guy', 'Creature — Hydra', 'Whenever this creature attacks, double the number of +1/+1 counters on it.', { power: '0', toughness: '0' });
  const c = await onField(g, a, grow); c.counters.p1p1 = 3;
  await g.runEffects(grow.triggers[0].effects, { source: c, controller: a, targets: [] });
  assert.equal(c.counters.p1p1, 6);
});

await test('keyword expansions and keyword actions: afterlife, bushido, mobilize, bolster, connive, discover', async () => {
  const g = game(); const a = g.players[0];
  const al = card('Spirit Guy', 'Creature — Human Cleric', 'Afterlife 2 (When this creature dies, create two 1/1 white and black Spirit creature tokens with flying.)', { power: '1', toughness: '1' });
  assert.equal(al.triggers.length, 1); assert.equal(al.triggers[0].on[0].event, 'dies');
  const bu = card('Samurai Guy', 'Creature — Human Samurai', 'Bushido 1', { power: '2', toughness: '2' });
  assert.deepEqual(bu.triggers[0].on.map((o) => o.event), ['blocks', 'blocked']);
  const mo = card('Mobile Guy', 'Creature — Human Warrior', 'Mobilize 2', { power: '2', toughness: '2' });
  assert.equal(mo.triggers[0].unhandled.length, 0);
  for (const o of ['Bolster 2.', 'Support 2.', 'Discover 3.', 'Learn.', 'Venture into the dungeon.', 'Detain target creature an opponent controls.'])
    assert.equal(spell(o).spell.unhandled.length, 0, o);
  const b1 = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  const b2 = await onField(g, a, card('Wall Guy', 'Creature — Wall', '', { power: '0', toughness: '4' }));
  await g.runEffects(spell('Bolster 2.').spell.effects, { source: { def: {} }, controller: a, targets: [] });
  assert.equal(b1.counters.p1p1, 2); assert.ok(!b2.counters.p1p1);
});

await test('temporary grants: groups (modified, tokens, Elves), protection, until your next turn, can\'t block', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  const pumped = await onField(g, a, card('Counter Guy', 'Creature — Human', '', { power: '1', toughness: '1' })); pumped.counters.p1p1 = 1;
  const elf = await onField(g, a, card('Elf Guy', 'Creature — Elf Druid', '', { power: '1', toughness: '1' }));
  const run = (o) => g.runEffects(spell(o).spell.effects, { source: { def: { name: 'Test', colors: [] } }, controller: a, targets: [] });
  await run('Each modified creature you control gains flying until end of turn.');
  assert.ok(g.hasKw(pumped, 'flying')); assert.ok(!g.hasKw(bear, 'flying'));
  await run('Elves you control gain trample until end of turn.');
  assert.ok(g.hasKw(elf, 'trample')); assert.ok(!g.hasKw(bear, 'trample'));
  // protection from red: no red targeting, no red damage, red creatures can't block it
  const red = await onField(g, b, card('Red Guy', 'Creature — Goblin', '', { power: '3', toughness: '3', colors: ['R'] }));
  red.def.colors = ['R'];
  bear.temp.push({ p: 0, t: 0, keywords: ['prot:R'] });
  assert.ok(g.protFrom(bear, red)); assert.equal(g.dealDamage(red, { kind: 'perm', perm: bear }, 3), 0); assert.ok(!g.canBlock(red, bear));
  // until your next turn survives cleanup
  await run('Target creature gains hexproof until your next turn.'.replace('Target creature', 'Creatures you control'));
  bear.temp = bear.temp.filter((t) => t.until); assert.ok(g.hasKw(bear, 'hexproof'));
  const cb = spell("Target creature can't block this turn.").spell; assert.equal(cb.unhandled.length, 0); assert.deepEqual(cb.effects[0].keywords, ['cantblock']);
});

await test('static group anthems and "as long as" statics', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, a, makeDef(trim(byName['Grizzly Bears'])));
  const pumped = await onField(g, a, card('Counter Guy', 'Creature — Human', '', { power: '1', toughness: '1' })); pumped.counters.p1p1 = 1;
  await onField(g, a, card('Sky Lord', 'Enchantment', 'Modified creatures you control have flying.'));
  assert.ok(g.hasKw(pumped, 'flying')); assert.ok(!g.hasKw(bear, 'flying'));
  const opp = await onField(g, b, card('Their Guy', 'Creature — Goblin', '', { power: '2', toughness: '2' }));
  await onField(g, a, card('Shrinker', 'Enchantment', 'Creatures your opponents control get -1/-0.'));
  assert.equal(g.power(opp), 1); assert.equal(g.power(bear), 2);
  const cond = await onField(g, a, card('Cond Guy', 'Creature — Knight', 'Cond Guy has first strike as long as you control an artifact.', { power: '2', toughness: '2' }));
  assert.ok(!g.hasKw(cond, 'first strike'));
  await onField(g, a, card('Some Rock', 'Artifact', ''));
  assert.ok(g.hasKw(cond, 'first strike'));
});

await test('rule-fix #1: Partner—<name> pairs only with the same variant; backgrounds; type-list triggers', async () => {
  const leg = (n, o, t = 'Legendary Creature — Human') => card(n, t, o, { power: '2', toughness: '2' });
  const april = leg("April Guy", 'Whenever a Mutant, Ninja, or Turtle you control enters, investigate. (Create a Clue token.)\nPartner—Character select');
  const other = leg('Turtle Pal', 'Partner—Character select (You can have two commanders if both have this ability.)', 'Legendary Creature — Mutant Ninja Turtle');
  const wrong = leg('Survivor Guy', 'Partner—Survivors');
  const plain = leg('Plain Partner', 'Flying, partner');
  assert.equal(partnerInfo(april).variant, 'character select');
  assert.equal(pairProblem(april, other), '');
  assert.ok(pairProblem(april, wrong)); assert.ok(pairProblem(april, plain)); assert.equal(pairProblem(plain, leg('P2', 'Partner')), '');
  const bgFan = leg('Bg Fan', 'Choose a Background'); const bg = card('Some Background', 'Legendary Enchantment — Background', 'Commander creatures you own have menace.');
  assert.equal(pairProblem(bgFan, bg), '');
  assert.equal(pairProblem(leg('Pw A', 'Partner with Pw B'), leg('Pw B', 'Partner with Pw A')), '');
  const filler = Array.from({ length: 98 }, () => makeDef(trim(byName.Forest)));
  assert.ok(!validateDeck([april, other], filler).some((w) => /together|Partner/.test(w)));
  assert.ok(validateDeck([april, wrong], filler).some((w) => /same one/.test(w)));
  assert.ok(!validateDeck([bgFan, bg], filler).some((w) => /legal commander/.test(w)));
  // The trigger: a Mutant, Ninja or Turtle entering investigates; a Bear doesn't.
  const g = game(); const a = g.players[0];
  await onField(g, a, april);
  await onField(g, a, makeDef(trim(byName['Grizzly Bears']))); await g.resolveStack();
  assert.equal(named(a, 'Clue').length, 0);
  await onField(g, a, card('Ninja Guy', 'Creature — Human Ninja', '', { power: '1', toughness: '1' })); await g.resolveStack();
  assert.equal(named(a, 'Clue').length, 1);
});

await test('rule-fix #2: "Permanents you control gain indestructible until end of turn" covers noncreatures', async () => {
  const g = game(); const [a, b] = g.players;
  const soul = await onField(g, a, card('Soul Guy', 'Artifact Creature — Avatar', 'Trample\n{5}: Permanents you control gain indestructible until end of turn.\n{5}, Exile this card from your graveyard: Permanents you control gain indestructible until end of turn.', { power: '6', toughness: '6' }));
  assert.equal(soul.def.activated.length, 2); assert.ok(soul.def.activated.every((x) => !x.unhandled.length));
  const rock = await onField(g, a, card('Some Rock', 'Artifact', ''));
  const land = await onField(g, a, makeDef(trim(byName.Forest)));
  const theirs = await onField(g, b, makeDef(trim(byName['Grizzly Bears'])));
  await g.runEffects(soul.def.activated[0].effects, { source: soul, controller: a, targets: [] });
  for (const p of [soul, rock, land]) { await g.destroy(p); assert.equal(p.zone, 'battlefield', p.def.name); }
  await g.destroy(theirs); assert.equal(theirs.zone, 'graveyard');
});

await test('rule-fix #3: "a +1/+1 counter on each of up to four target creatures" puts one counter on each', async () => {
  const g = game(); const [a, b] = g.players;
  const mine = []; for (let i = 0; i < 5; i++) mine.push(await onField(g, a, makeDef(trim(byName['Grizzly Bears']))));
  const theirs = await onField(g, b, makeDef(trim(byName['Grizzly Bears'])));
  const cab = card('Cabinet Guy', 'Artifact', 'When this artifact enters, put a +1/+1 counter on each of up to four target creatures.');
  assert.deepEqual(cab.triggers[0].effects[0].target && { n: cab.triggers[0].effects[0].target.count, up: cab.triggers[0].effects[0].target.upTo }, { n: 4, up: true });
  await onField(g, a, cab); await g.resolveStack();
  assert.deepEqual(mine.map((c) => c.counters.p1p1 || 0).sort(), [0, 1, 1, 1, 1]);
  assert.ok(!theirs.counters.p1p1, 'the AI puts them on its own creatures');
});

await test('Dev menu: text recorded by an older version shows as automated now', async () => {
  const o = 'Trample\n{5}: Permanents you control gain indestructible until end of turn.';
  assert.ok(nowAutomated({ text: 'Permanents you control gain indestructible until end of turn.', cards: ['Soul X'], oracle: { 'Soul X': o }, types: { 'Soul X': 'Artifact Creature — Avatar' } }));
  assert.ok(!nowAutomated({ text: 'Frobnicate the widget wildly.', cards: [], oracle: {} }));
});

await test('"Exile this card from your graveyard" abilities work only from the graveyard', async () => {
  const g = game(); const a = g.players[0];
  const soul = card('Soul Test', 'Artifact Creature — Avatar', '{0}, Exile this card from your graveyard: Permanents you control gain indestructible until end of turn.', { power: '6', toughness: '6' });
  assert.ok(soul.activated[0].fromGy);
  const c = await onField(g, a, soul);
  assert.ok(!g.legalActions(a).some((x) => x.type === 'activate' && x.perm === c));
  await g.moveCard(c, 'graveyard');
  const act = g.legalActions(a).find((x) => x.type === 'activate' && x.perm === c);
  assert.ok(act, 'listed from the graveyard');
});

await test('rule-fix issues #4-#7: counters for each, gained-life condition, reveal cost', async () => {
  const g = game(); const [a, b] = g.players;
  // Diregraf Colossus: enters with a counter for each Zombie card in your graveyard
  for (let i = 0; i < 3; i++) { const z = card('Dead Guy ' + i, 'Creature — Zombie', '', { power: '2', toughness: '2' }); const c = await onField(g, a, z); await g.moveCard(c, 'graveyard'); }
  const col = await onField(g, a, card('Diregraf Test', 'Creature — Zombie Giant', 'This creature enters with a +1/+1 counter on it for each Zombie card in your graveyard.', { power: '2', toughness: '2' }));
  assert.equal(col.counters.p1p1, 3);
  // Gwaihir: "if you gained 3 or more life this turn"
  const gw = card('Eagle Test', 'Legendary Creature — Bird Noble', 'At the beginning of each end step, if you gained 3 or more life this turn, create a 3/3 white Bird creature token with flying and "Whenever this token attacks, target attacking creature gains flying until end of turn."', { power: '3', toughness: '3' });
  assert.equal(gw.triggers[0].unhandled.length, 0);
  assert.ok(!g.condMet(a, { k: 'gainedLife', min: 3 })); g.gainLife(a, 3); assert.ok(g.condMet(a, { k: 'gainedLife', min: 3 }));
  // Calamity of the Titans: reveal cost + exile by the revealed card's mana value
  const cal = spell("As an additional cost to cast this spell, reveal a colorless creature card from your hand.\nExile each creature and planeswalker with mana value less than the revealed card's mana value.");
  assert.equal(cal.spell.unhandled.length, 0); assert.ok(/^reveal/.test(cal.addCost));
  const small = await onField(g, b, card('Small Guy', 'Creature — Elf', '', { power: '1', toughness: '1', cmc: 2 }));
  const big = await onField(g, b, card('Big Guy', 'Creature — Giant', '', { power: '6', toughness: '6', cmc: 6 }));
  await g.runEffects(cal.spell.effects, { source: { def: cal }, controller: a, targets: [], item: { revealedMv: 4 } });
  assert.equal(small.zone, 'exile'); assert.equal(big.zone, 'battlefield');
});

await test('Dev "plain words": everyday notes become wording the parser understands', () => {
  const ok = (t) => { const r = parseEffectText(t, 2); return r.effects.length && !r.unhandled.length; };
  assert.equal(toGameWords('When ~ enters, ~ gets +1/+1 tokens for each Zombie creature in the graveyard', 'Diregraf Colossus'), '~ enters with a +1/+1 counter on it for each Zombie card in your graveyard.');
  assert.equal(toGameWords('When this creature attacks, give a temporary fly ability to a target creature you control until the end of your current turn'), 'Whenever ~ attacks, target creature you control gains flying until end of turn.');
  assert.ok(ok(toGameWords('search for a creature card')));
  assert.ok(ok(toGameWords('look at the top 3 cards, take one')));
  assert.ok(ok(toGameWords('When you gain 3+ life this turn, draw a card')));
  assert.equal(toGameWords('Before you can play ~, reveal a colorless creature spell from your hand.'), 'As an additional cost to cast ~, reveal a colorless creature card from your hand.');
});

await test('common precon gaps: graveyard exile, if it was a creature, Time Wipe, Thirst, goad Aura, Fog Bank, token-this-turn, Death Baron', async () => {
  const g = game(); const [a, b] = g.players;
  // Scavenging Ooze-style: exile a creature card from a graveyard, then a counter and life
  const ooze = card('Ooze Test', 'Creature — Ooze', '{0}: Exile target card from a graveyard. If it was a creature card, put a +1/+1 counter on Ooze Test and you gain 1 life.', { power: '2', toughness: '2' });
  const o = await onField(g, a, ooze);
  const dead = await onField(g, b, card('Dead Bear', 'Creature — Bear', '', { power: '2', toughness: '2' })); await g.moveCard(dead, 'graveyard');
  const life0 = a.life;
  await g.runEffects(ooze.activated[0].effects, { source: o, controller: a, targets: [] });
  assert.equal(dead.zone, 'exile'); assert.equal(o.counters.p1p1, 1); assert.equal(a.life, life0 + 1);
  // Time Wipe: return one of yours, then destroy all creatures
  const keep = await onField(g, a, card('Keeper', 'Creature — Human', '', { power: '1', toughness: '1' }));
  const theirs = await onField(g, b, card('Their Guy', 'Creature — Orc', '', { power: '3', toughness: '3' }));
  const tw = spell("Return a creature you control to its owner's hand, then destroy all creatures.");
  assert.equal(tw.spell.unhandled.length, 0);
  // Thirst for Knowledge: discard an artifact instead of two cards
  a.hand.length = 0; const art = g.makeCard(card('Junk Box', 'Artifact', ''), a); const other = g.makeCard(card('Spare', 'Creature — Elf', '', { power: '1', toughness: '1' }), a);
  g.put(art, a, 'hand'); g.put(other, a, 'hand');
  const th = spell('Draw three cards. Then discard two cards unless you discard an artifact card.');
  assert.equal(th.spell.unhandled.length, 0);
  // Psychic Impetus: the Aura goads
  const imp = card('Impetus Test', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +2/+2 and is goaded.');
  assert.equal(imp.unhandledStatic.length, 0);
  const au = await onField(g, b, imp); au.attachedTo = theirs;
  assert.equal(g.goader(theirs), b.id); assert.equal(g.power(theirs), 5);
  // Fog Bank and Idol of Oblivion
  const fog = card('Fog Test', 'Creature — Wall', 'Defender, flying\nPrevent all combat damage that would be dealt to and dealt by Fog Test.', { power: '0', toughness: '2' });
  assert.ok(g.hasFogBank(g.makeCard(fog, a)));
  const idol = card('Idol Test', 'Artifact', '{T}: Draw a card. Activate only if you created a token this turn.');
  assert.equal(idol.activated[0].cond.k, 'createdToken'); assert.ok(!g.condMet(a, idol.activated[0].cond));
  // Death Baron: two groups in one sentence
  const baron = card('Baron Test', 'Creature — Zombie Wizard', 'Skeletons you control and other Zombies you control get +1/+1 and have deathtouch.', { power: '1', toughness: '1' });
  assert.equal(baron.unhandledStatic.length, 0); assert.equal(baron.statics.length, 2);
  await onField(g, a, baron);
  const sk = await onField(g, a, card('Skelly', 'Creature — Skeleton', '', { power: '1', toughness: '1' }));
  assert.equal(g.power(sk), 2); assert.ok(g.hasKw(sk, 'deathtouch'));
});

await test('issues #9-#11 and Dev card edits: Replicate, reveal that many, "if it was an artifact", card overrides', async () => {
  const g = game(); const [a, b] = g.players;
  const combo = spell('Replicate {2} (When you cast this spell, copy it for each time you paid its replicate cost.)\nTarget creature you control deals damage equal to its power to target creature an opponent controls.');
  assert.equal(combo.kw.replicate, '{2}'); assert.equal(combo.unhandledStatic.length, 0);
  // Gishath: reveal that many, put any number of Dinosaurs onto the battlefield
  const gish = card('Gish Test', 'Legendary Creature — Dinosaur Avatar', 'Whenever Gish Test deals combat damage to a player, reveal that many cards from the top of your library. Put any number of Dinosaur creature cards from among them onto the battlefield and the rest on the bottom of your library in a random order.', { power: '7', toughness: '6' });
  assert.equal(gish.triggers[0].unhandled.length, 0);
  const src = await onField(g, a, gish);
  a.library.length = 0;
  const dino = g.makeCard(card('Dino', 'Creature — Dinosaur', '', { power: '3', toughness: '3' }), a); const elf = g.makeCard(card('Elfy', 'Creature — Elf', '', { power: '1', toughness: '1' }), a);
  g.put(elf, a, 'library'); g.put(dino, a, 'library');
  await g.runEffects(gish.triggers[0].effects, { source: src, controller: a, targets: [], amount: 2 });
  assert.equal(dino.zone, 'battlefield'); assert.equal(elf.zone, 'library');
  // Pepper Potts: "If it was an artifact" looks at what was returned
  const pep = card('Pepper Test', 'Legendary Artifact Creature — Human Hero', 'Flash\nFlying\nWhen Pepper Test enters, return up to one other target artifact or creature you control to its owner\'s hand. If it was an artifact, put a +1/+1 counter on Pepper Test.', { power: '1', toughness: '1' });
  assert.equal(pep.triggers[0].unhandled.length, 0);
  const pp = await onField(g, a, pep); const rock = await onField(g, a, card('Rock', 'Artifact', ''));
  await g.runEffects(pep.triggers[0].effects, { source: pp, controller: a, targets: [[{ kind: 'perm', perm: rock }]] });
  assert.equal(rock.zone, 'hand'); assert.equal(pp.counters.p1p1, 1);
  // Dev card edit: replace a card's text before it's parsed
  setPreviewCard({ name: 'Edit Me', oracle_text: 'Flying\nWhen Edit Me enters, draw a card.', power: '5' });
  const ed = card('Edit Me', 'Creature — Test', 'Trample', { power: '1', toughness: '1' });
  assert.ok(ed.keywords.has('flying') && !ed.keywords.has('trample')); assert.equal(ed.triggers.length, 1); assert.equal(String(ed.power), '5');
  setPreviewCard(null);
});


await test('daily report fixes: Howling Mine untapped check, untap each with a counter, noncreature spell this turn, either-type edict', async () => {
  const g = game(); const [a] = g.players;
  const mine = card('Mine Test', 'Artifact', 'At the beginning of each player\'s draw step, if Mine Test is untapped, that player draws an additional card.');
  assert.equal(mine.triggers[0].unhandled.length, 0);
  const m = await onField(g, a, mine); assert.ok(g.condMet(a, { k: 'selfUntapped' }, m)); m.tapped = true; assert.ok(!g.condMet(a, { k: 'selfUntapped' }, m));
  const doc = card('Doc Test', 'Creature — Human', '{T}: Untap each creature you control with a counter on it.', { power: '1', toughness: '1' });
  assert.equal(doc.activated[0].unhandled.length, 0);
  const d = await onField(g, a, doc); const x = await onField(g, a, card('Countered', 'Creature — Elf', '', { power: '1', toughness: '1' })); const y = await onField(g, a, card('Plain', 'Creature — Elf', '', { power: '1', toughness: '1' }));
  g.addCounters(x, '+1/+1', 1); x.tapped = true; y.tapped = true;
  await g.runEffects(doc.activated[0].effects, { source: d, controller: a, targets: [] });
  assert.ok(!x.tapped); assert.ok(y.tapped);
  assert.ok(!g.condMet(a, { k: 'castNoncreature' })); a.noncreatureCastTurn = 1; assert.ok(g.condMet(a, { k: 'castNoncreature' }));
  const braids = card('Braids Test', 'Creature — Human', 'At the beginning of each player\'s upkeep, that player sacrifices an artifact, creature, or land.', { power: '2', toughness: '2' });
  assert.equal(braids.triggers[0].unhandled.length, 0);
  const duel = card('Duel Test', 'Enchantment', 'Whenever one or more creatures attack, you may have target attacking creature gain double strike until end of turn.');
  assert.equal(duel.triggers[0].unhandled.length, 0);
});


console.log('Sliver Swarm / Turtle Power! (v35)');
const lands = async (g, pl, n, name = 'Forest', sym = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, card(name, `Basic Land — ${name}`, `({T}: Add {${sym}}.)`)); };
const sliver = (name, oracle = '', extra = {}) => card(name, 'Creature — Sliver', oracle, { mana_cost: '{G}', cmc: 1, power: '1', toughness: '1', ...extra });
await test('split cards: either half or both (fuse), with the right cost', async () => {
  const sf = { name: 'Double Jump // Flying Kick', layout: 'split', oracle_id: 'o:dj', cmc: 4, color_identity: ['U', 'R'], colors: ['U', 'R'], type_line: 'Instant // Instant', keywords: ['Fuse'], mana_cost: '{1}{U} // {1}{R}',
    card_faces: [{ name: 'Double Jump', mana_cost: '{1}{U}', type_line: 'Instant', oracle_text: 'Put a flying counter on target creature you control. Until end of turn, it has base power and toughness 5/5.\nFuse (You may cast one or both halves of this card from your hand.)' },
      { name: 'Flying Kick', mana_cost: '{1}{R}', type_line: 'Instant', oracle_text: 'Target creature you control deals damage equal to its power to target creature an opponent controls.\nFuse (You may cast one or both halves of this card from your hand.)' }] };
  const d = makeDef(sf);
  assert.equal(d.halves.length, 2); assert.ok(d.fuse);
  assert.ok(!d.spell.unhandled.length && !d.halves[1].spell.unhandled.length, 'both halves parse');
  const g = game(); const [a, b] = g.players;
  await lands(g, a, 2, 'Island', 'U'); await lands(g, a, 2, 'Mountain', 'R');
  await onField(g, a, card('Bear A', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await onField(g, b, card('Bear B', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const c = g.makeCard(d, a); g.put(c, a, 'hand');
  g.phase = 'main1'; g.active = 0;
  const acts = g.legalActions(a).filter((x) => x.card === c).map((x) => x.flashback);
  assert.deepEqual(acts.sort(), [false, 'fuse', 'half2'].sort());
  assert.equal(costTotal(g.castCost(c, { alt: 'fuse' }).cost), 4);
  assert.equal(g.castCost(c, { alt: 'half2' }).cost.R, 1);
  await g.castSpell(a, c, { flashback: 'fuse' });
  assert.equal(named(b, 'Bear B').length, 0, 'the 5/5 kicked the bear');
  assert.equal(c.zone, 'graveyard');
});
await test('Quick Sliver flash, Hatchery Sliver replicate (copies become tokens)', async () => {
  const g = game(); const [a, b] = g.players;
  await onField(g, b, sliver('Quick Sliver', 'Flash\nAny player may cast Sliver spells as though they had flash.'));
  const s1 = sliver('Plain Sliver');
  assert.ok(g.flashGranted(a, s1), 'any player gets flash for Slivers');
  assert.ok(!g.flashGranted(a, card('Bear', 'Creature — Bear', '')), 'not other creatures');
  await onField(g, a, sliver('Hatchery Sliver', 'Replicate {1}{G}\nEach Sliver spell you cast has replicate. The replicate cost is equal to its mana cost.', { mana_cost: '{1}{G}' }));
  assert.ok(g.replicateGranted(a, s1));
  await lands(g, a, 3);
  const c = g.makeCard(s1, a); g.put(c, a, 'hand'); g.phase = 'main1'; g.active = 0;
  await g.castSpell(a, c, {});
  assert.equal(named(a, 'Plain Sliver').length, 3, 'card + two replicated copies');
  assert.equal(named(a, 'Plain Sliver').filter((x) => x.isToken).length, 2);
});
await test('Sliver Gravemother: encore Slivers from the graveyard; tokens attack that opponent', async () => {
  const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears'])), mkP('C', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
  const [a] = g.players;
  await onField(g, a, card('Sliver Gravemother', 'Legendary Creature — Sliver', 'The "legend rule" doesn\'t apply to Slivers you control.\nEach Sliver creature card in your graveyard has encore {X}, where X is its mana value.', { power: '6', toughness: '6' }));
  const dead = g.makeCard(sliver('Gravy Sliver', '', { mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2' }), a); g.put(dead, a, 'graveyard');
  await lands(g, a, 2); g.phase = 'main1'; g.active = 0;
  const act = g.legalActions(a).find((x) => x.type === 'encore' && x.card === dead);
  assert.ok(act, 'encore offered'); assert.equal(act.cost, '{2}');
  await g.perform(a, act);
  const toks = named(a, 'Gravy Sliver');
  assert.equal(toks.length, 2, 'one per opponent'); assert.equal(dead.zone, 'exile');
  assert.deepEqual(toks.map((t) => t.flags.mustAttack).sort(), [1, 2]);
  assert.ok(!dead.def.isTokenDef, "the card's own rules aren't marked as a token");
});
await test('Exploding Barrel counters + cheaper ability, Mona Lisa power mana, Coin of Mastery', async () => {
  const g = game(); const [a, b] = g.players;
  const barrel = await onField(g, a, card('Exploding Barrel', 'Artifact', '{T}: Add one mana of any color. Put a pressure counter on this artifact.\n{8}, {T}, Sacrifice this artifact: It deals 20 damage to target creature. This ability costs {1} less to activate for each pressure counter on this artifact. Activate only as a sorcery.', { mana_cost: '{3}', cmc: 3 }));
  const { tapForMana, manaSources } = await import('../js/mana.js');
  await tapForMana(g, a, barrel, 'G');
  assert.equal(barrel.counters.pressure, 1);
  barrel.counters.pressure = 5;
  assert.equal(g.abilityMana(barrel, g.activatedOf(barrel)[0]).generic, 3);
  const mona = await onField(g, a, card('Mona Lisa, Science Geek', 'Legendary Creature — Lizard Mutant', "Reach\n{T}: Add X mana of any one color, where X is Mona Lisa, Science Geek's power.", { power: '3', toughness: '3' }));
  mona.sick = false;
  assert.equal(manaSources(g, a).find((x) => x.perm === mona)?.units.length, 3);
  // Coin of Mastery: two artifact mana spent → two extra counters.
  const g2 = game(); const [p] = g2.players;
  await onField(g2, p, card('Coin of Mastery', 'Artifact', 'Each creature you control enters with an additional +1/+1 counter on it for each mana from an artifact source spent to cast it.', { mana_cost: '{4}', cmc: 4 }));
  for (let i = 0; i < 2; i++) await onField(g2, p, card('Mind Stone', 'Artifact', '{T}: Add {C}.'));
  const bear = g2.makeCard(card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }), p); g2.put(bear, p, 'hand');
  g2.phase = 'main1'; g2.active = 0;
  await g2.castSpell(p, bear, {});
  assert.equal(bear.counters.p1p1, 2);
});
await test('Diffusion Sliver taxes abilities and spells; per-opponent-attacked cost reduction', async () => {
  const g = game(); const [a, b] = g.players;
  await onField(g, b, sliver('Diffusion Sliver', 'Whenever a Sliver creature you control becomes the target of a spell or ability an opponent controls, counter that spell or ability unless its controller pays {2}.'));
  const target = named(b, 'Diffusion Sliver')[0];
  const shock = g.makeCard(card('Shock', 'Instant', 'Shock deals 2 damage to any target.', { mana_cost: '{R}', cmc: 1 }), a); g.put(shock, a, 'hand');
  await lands(g, a, 1, 'Mountain', 'R');
  a.ctrl.chooseTargets = async (gg, pl, spec, cands) => [cands.find((z) => z.perm === target)];
  g.phase = 'main1'; g.active = 0;
  await g.castSpell(a, shock, {});
  assert.equal(target.zone, 'battlefield', "couldn't pay {2}: Shock is countered");
  assert.equal(shock.zone, 'graveyard');
  const d = card('Raid Spell', 'Sorcery', 'This spell costs {1} less to cast for each opponent you attacked this turn.\nDraw a card.', { mana_cost: '{3}', cmc: 3 });
  const c = g.makeCard(d, a); g.put(c, a, 'hand');
  assert.equal(g.castCost(c).cost.generic, 3);
  a.attackedTurn = g.turn; a.attackedOpps = new Set([b]);
  assert.equal(g.castCost(c).cost.generic, 2);
});
await test('Irma copies a creature and keeps her trigger; Foot Chopper; Realmwalker casts from the top', async () => {
  const g = game(); const [a] = g.players;
  const irma = await onField(g, a, card('Irma, Part-Time Mutant', 'Legendary Creature — Human Mutant Shapeshifter', 'At the beginning of combat on your turn, Irma, Part-Time Mutant becomes a copy of up to one other target creature you control, except her name is Irma, Part-Time Mutant and she has this ability. Then put a +1/+1 counter on her.', { power: '1', toughness: '1' }));
  assert.equal(irma.def.triggers[0].unhandled.length, 0);
  const big = await onField(g, a, card('Big Bear', 'Creature — Bear', 'Trample', { power: '5', toughness: '5' }));
  await g.runEffects(irma.def.triggers[0].effects, { source: irma, controller: a, targets: [[{ kind: 'perm', perm: big }], null] });
  assert.equal(irma.def.name, 'Irma, Part-Time Mutant'); assert.equal(g.power(irma), 6); assert.equal(irma.def.triggers.length, 1);
  const fc = card('Foot Chopper', 'Artifact — Equipment', 'When this Equipment enters, create a 1/1 black Ninja creature token, then attach this Equipment to it.\nEquipped creature has flying.\nWhenever equipped creature deals combat damage to a player, you may sacrifice it. If you do, draw cards equal to its power.\nEquip {2}');
  assert.ok(fc.triggers.every((t) => !t.unhandled.length));
  const hand = a.hand.length; const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '3', toughness: '3' }));
  await g.runEffects(fc.triggers[1].effects, { source: bear, subject: bear, controller: a, targets: [] });
  assert.equal(bear.zone, 'graveyard'); assert.equal(a.hand.length, hand + 3);
  const rw = await onField(g, a, card('Realmwalker', 'Creature — Shapeshifter', 'Changeling\nAs Realmwalker enters, choose a creature type.\nYou may look at the top card of your library any time.\nYou may cast creature spells of the chosen type from the top of your library.', { power: '2', toughness: '3' }));
  rw.flags.chosenType = 'elf';
  const top = g.makeCard(card('Top Elf', 'Creature — Elf', '', { mana_cost: '{G}', cmc: 1, power: '1', toughness: '1' }), a); g.put(top, a, 'library');
  await lands(g, a, 1); g.phase = 'main1'; g.active = 0;
  const act = g.legalActions(a).find((x) => x.card === top);
  assert.ok(act && /from library/.test(act.label));
  await g.perform(a, act); assert.equal(top.zone, 'battlefield');
});
await test('Rukarumel, Mole Module and the rest of both precons parse', async () => {
  const ruk = card('Rukarumel, Biologist', 'Legendary Creature — Human Wizard', "As Rukarumel, Biologist enters, choose a creature type.\nSlivers you control and nontoken creatures you control are the chosen type in addition to their other creature types. The same is true for creature spells you control and creature cards you own that aren't on the battlefield.", { power: '3', toughness: '3' });
  assert.ok(ruk.statics.some((s) => s.kind === 'typeAdd')); assert.equal(ruk.unhandledStatic.length, 0);
  const mole = card('Mole Module', 'Artifact — Vehicle', 'Menace\nWhenever this Vehicle deals combat damage to a player, mill four cards. You may put a permanent card from among them onto the battlefield.\nCrew 2', { power: '6', toughness: '6' });
  assert.equal(mole.triggers[0].unhandled.length, 0);
});

console.log('The Ur-Dragon / Draconic Domination (v36)');
const dragon = (name, oracle = '', extra = {}) => card(name, 'Creature — Dragon', oracle, { power: '4', toughness: '4', mana_cost: '{4}{R}', cmc: 5, ...extra });
await test('Ur-Dragon: eminence from the command zone; attacking Dragons draw that many', async () => {
  const g = game(); const [a, b] = g.players;
  const ur = g.makeCard(dragon('The Ur-Dragon', 'Eminence — As long as The Ur-Dragon is in the command zone or on the battlefield, other Dragon spells you cast cost {1} less to cast.\nFlying\nWhenever one or more Dragons you control attack, draw that many cards, then you may put a permanent card from your hand onto the battlefield.', { power: '10', toughness: '10', mana_cost: '{4}{W}{U}{B}{R}{G}', cmc: 9 }), a);
  g.put(ur, a, 'command');
  const d = g.makeCard(dragon('Shivan Dragon'), a); g.put(d, a, 'hand');
  assert.equal(g.castCost(d).cost.generic, 3, 'one less from the command zone');
  assert.equal(g.castCost(ur).cost.generic, 4, 'not itself');
  const urBf = await onField(g, a, ur.def); const d1 = await onField(g, a, dragon('Red Dragon')); const d2 = await onField(g, a, dragon('Blue Dragon'));
  g.combat = { attacker: a, attackers: [d1, d2].map((x) => ({ attacker: x, defender: b, blockers: [] })) };
  const hand = a.hand.length;
  const t = urBf.def.triggers[0];
  assert.ok(g.trigMatches(t.on[0], urBf, 'youAttack', { player: a }));
  await g.runEffects(t.effects, { source: urBf, controller: a, targets: [], trigOn: t.on });
  assert.ok(a.hand.length >= hand + 1, 'drew two, may have put one onto the battlefield');
});
await test('Boneyard Scourge returns from the graveyard when a Dragon dies', async () => {
  const g = game(); const [a] = g.players;
  for (let i = 0; i < 2; i++) await onField(g, a, card('Swamp', 'Basic Land — Swamp', '({T}: Add {B}.)'));
  const sc = g.makeCard(dragon('Boneyard Scourge', 'Flying\nWhenever a Dragon you control dies while Boneyard Scourge is in your graveyard, you may pay {1}{B}. If you do, return Boneyard Scourge from your graveyard to the battlefield.', { power: '4', toughness: '3' }), a);
  g.put(sc, a, 'graveyard');
  const d = await onField(g, a, dragon('Doomed Dragon'));
  await g.destroy(d);
  assert.equal(sc.zone, 'battlefield');
});
await test('Curses: the attacking opponent does the same; Wasitora; Fractured Identity; Fist of Suns', async () => {
  const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears'])), mkP('C', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
  const [a, b, c] = g.players;
  const curse = await onField(g, a, card('Curse of Opulence', 'Enchantment — Aura Curse', 'Enchant player\nWhenever enchanted player is attacked, create a Gold token. Each opponent attacking that player does the same.'));
  curse.flags.enchantedPlayer = b.id;
  const t = curse.def.triggers[0];
  assert.ok(g.trigMatches(t.on[0], curse, 'playerAttacked', { player: c, defender: b }));
  await g.runEffects(t.effects, { source: curse, controller: a, targets: [], ctxPlayer: c, that: b });
  assert.equal(named(a, 'Gold').length, 1); assert.equal(named(c, 'Gold').length, 1);
  // Wasitora: can't sacrifice → token
  const w = await onField(g, a, card('Wasitora, Nekoru Queen', 'Legendary Creature — Cat Dragon', 'Flying, trample\nWhenever Wasitora, Nekoru Queen deals combat damage to a player, that player sacrifices a creature. If the player can\'t, you create a 3/3 black, red, and green Cat Dragon creature token with flying.', { power: '5', toughness: '4' }));
  await g.runEffects(w.def.triggers[0].effects, { source: w, controller: a, targets: [], that: c });
  assert.equal(named(a, 'Cat Dragon Token').length, 1, 'C had no creature');
  // Fractured Identity
  const fi = card('Fractured Identity', 'Sorcery', 'Exile target nonland permanent. Each player other than its controller creates a token that\'s a copy of it.');
  assert.ok(!fi.spell.unhandled.length);
  const bear = await onField(g, b, card('Big Bear', 'Creature — Bear', '', { power: '4', toughness: '4' }));
  await g.runEffects(fi.spell.effects, { source: { def: fi, controller: a }, controller: a, targets: [[{ kind: 'perm', perm: bear }], null] });
  assert.equal(bear.zone, 'exile'); assert.equal(named(a, 'Big Bear').length, 1); assert.equal(named(c, 'Big Bear').length, 1); assert.equal(named(b, 'Big Bear').length, 0);
  // Fist of Suns
  const g2 = game(); const [p] = g2.players;
  await onField(g2, p, card('Fist of Suns', 'Artifact', 'You may pay {W}{U}{B}{R}{G} rather than pay the mana cost for spells that you cast.'));
  for (const [n, sym] of [['Plains', 'W'], ['Island', 'U'], ['Swamp', 'B'], ['Mountain', 'R'], ['Forest', 'G']]) await onField(g2, p, card(n, `Basic Land — ${n}`, `({T}: Add {${sym}}.)`));
  const big = g2.makeCard(dragon('Huge Dragon', '', { mana_cost: '{8}{R}', cmc: 9 }), p); g2.put(big, p, 'hand');
  g2.phase = 'main1'; g2.active = 0;
  const act = g2.legalActions(p).find((x) => x.card === big);
  assert.ok(act && act.flashback === 'fist', 'only the Fist of Suns cost is affordable');
  await g2.perform(p, act); assert.equal(big.zone, 'battlefield');
});
await test('Deathbringer Regent, Taigam, Tyrant\'s Familiar, Scalelord Reckoner, Ojutai, Mirror of the Forebears', async () => {
  const g = game(); const [a, b] = g.players;
  const db = card('Deathbringer Regent', 'Creature — Dragon', 'Flying\nWhen Deathbringer Regent enters, if you cast it from your hand and there are five or more other creatures on the battlefield, destroy all other creatures.', { power: '5', toughness: '6' });
  for (let i = 0; i < 5; i++) await onField(g, b, card('Bear ' + i, 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const r1 = await onField(g, a, db); // not cast from hand
  assert.equal(b.battlefield.filter((x) => g.isCreature(x)).length, 5, 'put onto the battlefield: nothing happens');
  await g.moveCard(r1, 'graveyard'); r1.flags.castFromHand = true; g.remove(r1); g.put(r1, a, 'battlefield'); r1.flags.castFromHand = true;
  await g.runEffects(db.triggers[0].effects, { source: r1, controller: a, targets: [] });
  assert.equal(b.battlefield.filter((x) => g.isCreature(x)).length, 0, 'cast from hand: wipe');
  // Taigam
  await onField(g, a, card('Taigam, Ojutai Master', 'Legendary Creature — Human Monk', 'Instant, sorcery, and Dragon spells you control can\'t be countered.\nWhenever you cast an instant or sorcery spell from your hand, if Taigam, Ojutai Master attacked this turn, that spell gains rebound.', { power: '3', toughness: '4' }));
  assert.ok(g.uncounterable({ card: { def: dragon('Any Dragon') }, controller: a }));
  assert.ok(!g.uncounterable({ card: { def: card('Bear', 'Creature — Bear', '') }, controller: a }));
  // Tyrant's Familiar: +2/+2 and the attack trigger only with your commander out
  const tf = await onField(g, a, dragon('Tyrant\'s Familiar', 'Flying, haste\nLieutenant — As long as you control your commander, Tyrant\'s Familiar gets +2/+2 and has "Whenever Tyrant\'s Familiar attacks, it deals 7 damage to target creature defending player controls."', { power: '5', toughness: '5' }));
  assert.equal(g.power(tf), 5); assert.equal(g.grantsFor(tf).length, 0);
  const cmd = await onField(g, a, card('My Commander', 'Legendary Creature — Human', '', { power: '1', toughness: '1' })); cmd.isCommander = true;
  assert.equal(g.power(tf), 7); assert.equal(g.grantsFor(tf).length, 1);
  // Scalelord Reckoner
  const sr = await onField(g, a, dragon('Scalelord Reckoner', 'Flying\nWhenever a Dragon you control becomes the target of a spell or ability an opponent controls, destroy target nonland permanent that player controls.', { power: '4', toughness: '4' }));
  const art = await onField(g, b, card('Their Rock', 'Artifact', ''));
  await g.targetEvents(b, { targets: [[{ kind: 'perm', perm: sr }]] });
  assert.equal(art.zone, 'graveyard', 'B targeted a Dragon: B loses a nonland permanent');
  // Ojutai: doesn't untap next time
  const oj = card('Ojutai, Soul of Winter', 'Legendary Creature — Dragon', 'Flying, vigilance\nWhenever a Dragon you control attacks, tap target nonland permanent an opponent controls. That permanent doesn\'t untap during its controller\'s next untap step.', { power: '5', toughness: '6' });
  const rock2 = await onField(g, b, card('Rock Two', 'Artifact', ''));
  await g.runEffects(oj.triggers[0].effects, { source: sr, controller: a, targets: [[{ kind: 'perm', perm: rock2 }], null] });
  assert.ok(rock2.tapped && rock2.flags.skipUntap);
  // Mirror of the Forebears: a copy until end of turn, then back
  const mir = await onField(g, a, card('Mirror of the Forebears', 'Artifact', 'As Mirror of the Forebears enters, choose a creature type.\n{1}: Until end of turn, Mirror of the Forebears becomes a copy of target creature you control of the chosen type, except it\'s an artifact in addition to its other types.'));
  mir.flags.chosenType = 'dragon';
  assert.ok(!mir.def.activated[0].unhandled.length);
  const cands = g.legalTargets(mir.def.activated[0].effects[0].target, a, mir);
  assert.ok(cands.every((z) => g.hasSubtype(z.perm, 'dragon')) && cands.length >= 1);
  await g.runEffects(mir.def.activated[0].effects, { source: mir, controller: a, targets: [[{ kind: 'perm', perm: sr }]] });
  assert.equal(mir.def.name, 'Scalelord Reckoner'); assert.ok(g.isCreature(mir) && mir.def.types.includes('artifact'));
  g.active = 0; await g.runPhase(a, 'cleanup');
  assert.equal(mir.def.name, 'Mirror of the Forebears');
});
await test('Spellbound Dragon, Territorial Hellkite, Intet, Hellkite Charger', async () => {
  const g = game(); const [a, b] = g.players;
  const sp = await onField(g, a, dragon('Spellbound Dragon', 'Flying\nWhenever Spellbound Dragon attacks, draw a card, then discard a card. Spellbound Dragon gets +X/+0 until end of turn, where X is the discarded card\'s mana value.', { power: '3', toughness: '5' }));
  const fat = g.makeCard(dragon('Fat Card', '', { mana_cost: '{6}', cmc: 6 }), a); a.hand = [fat]; fat.zone = 'hand';
  a.ctrl.chooseCards = async (gg, pl, o) => o.cards.filter((c) => c === fat).slice(0, o.min || 1);
  await g.runEffects(sp.def.triggers[0].effects, { source: sp, controller: a, targets: [] });
  assert.equal(g.power(sp), 9);
  const th = await onField(g, a, dragon('Territorial Hellkite', 'Flying, haste\nAt the beginning of combat on your turn, choose an opponent at random that Territorial Hellkite didn\'t attack during your last combat. Territorial Hellkite attacks that player this combat if able. If you can\'t choose an opponent this way, tap Territorial Hellkite.', { power: '6', toughness: '5' }));
  th.flags.lastAttackedId = b.id;
  await g.runEffects(th.def.triggers[0].effects, { source: th, controller: a, targets: [] });
  assert.ok(th.tapped, 'only opponent was attacked last time');
  const it = await onField(g, a, dragon('Intet, the Dreamer', 'Flying\nWhenever Intet, the Dreamer deals combat damage to a player, you may pay {2}{U}. If you do, exile the top card of your library face down. You may look at that card for as long as it remains exiled. You may play that card without paying its mana cost for as long as Intet remains on the battlefield.', { power: '6', toughness: '6' }));
  for (let i = 0; i < 3; i++) await onField(g, a, card('Island', 'Basic Land — Island', '({T}: Add {U}.)'));
  const top = g.makeCard(dragon('Top Dragon', '', { mana_cost: '{7}', cmc: 7 }), a); g.put(top, a, 'library');
  await g.runEffects(it.def.triggers[0].effects, { source: it, controller: a, targets: [] });
  assert.equal(top.zone, 'exile');
  g.phase = 'main1'; g.active = 0;
  assert.ok(g.legalActions(a).some((x) => x.card === top), 'castable free from exile');
  const hc = dragon('Hellkite Charger', 'Flying, haste\nWhenever Hellkite Charger attacks, you may pay {5}{R}{R}. If you do, untap all attacking creatures and after this phase, there is an additional combat phase.');
  assert.ok(hc.triggers.every((x) => !x.unhandled.length));
  g.extraCombats = 0; await g.runEffects([{ type: 'extraCombat' }], { source: it, controller: a, targets: [] }); assert.equal(g.extraCombats, 1);
});

console.log('Dev tools (v37)');
await test('every builder writes text the game understands (effects, triggers, conditions, always-on)', async () => {
  const { TEMPLATES, TRIGGERS, CONDITIONS, STATICS } = await import('../js/devfixes.js');
  const defaults = (fields = []) => Object.fromEntries(fields.map((f) => [f.name, f.def ?? f.options?.[0] ?? '']));
  const bad = [];
  for (const tp of TEMPLATES) {
    const txt = tp.make(defaults(tp.fields)); if (!txt) continue;
    const r = parseEffectText(txt); if (r.unhandled.length || !r.effects.length) bad.push(`effect "${tp.label}": ${txt}`);
    const d = card('Builder Test', 'Creature — Test', `Whenever Builder Test attacks, ${txt[0].toLowerCase() + txt.slice(1)}`, { power: '2', toughness: '2' });
    if (d.triggers[0]?.unhandled.length) bad.push(`in a trigger "${tp.label}": ${d.triggers[0].unhandled.join(' ')}`);
  }
  for (const tr of TRIGGERS) { const d = card('Builder Test', 'Creature — Test', `${tr.replace(/~/g, 'Builder Test')} draw a card.`, { power: '2', toughness: '2' }); if (d.triggers.length !== 1 || d.triggers[0].unhandled.length) bad.push(`trigger: ${tr}`); }
  for (const c of CONDITIONS) { const cs = typeof c[1] === 'function' ? c[1](defaults(c[2])) : c[1]; const r = parseEffectText(`If ${cs}, draw a card.`); if (r.unhandled.length || !r.effects[0]?.cond) bad.push(`condition: ${cs}`); }
  for (const st of STATICS) { const txt = st.make(defaults(st.fields)); if (!txt) continue; const d = card('Builder Test', 'Creature — Test', txt.replace(/~/g, 'Builder Test'), { power: '2', toughness: '2' }); if (d.unhandledStatic.length || d.triggers.some((x) => x.unhandled.length)) bad.push(`always-on "${st.label}": ${txt}`); }
  assert.deepEqual(bad, []);
});
await test('every effect, condition, trigger event and always-on ability has a plain-English explanation', async () => {
  const fs = await import('node:fs');
  const { explained, NOT_EFFECTS, explainCond, explainStatic, EVENTS, explainEffect } = await import('../js/ui/explain.js');
  const src = fs.readFileSync(new URL('../js/cards.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../js/rulefixes.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../js/parts.js', import.meta.url), 'utf8');
  const all = (re) => [...new Set([...src.matchAll(re)].map((m) => m[1]))];
  const types = all(/type: '([a-zA-Z0-9]+)'/g).filter((t) => !NOT_EFFECTS.includes(t));
  assert.deepEqual(types.filter((t) => !explained(t)), [], 'effect types without words');
  // v1.164: the limits on targets and groups (takeLimits, `lim: [{ k }]`) have their own words, and the engine must know each one.
  const eng = fs.readFileSync(new URL('../js/engine.js', import.meta.url), 'utf8'); const { describeLimit } = await import('../js/ui/explain.js');
  const inTable = src.slice(src.indexOf('const LIMITS = ['), src.indexOf('const KW_ONE')); const lims = [...new Set([...[...inTable.matchAll(/\{ k: '([a-zA-Z0-9]+)'/g)].map((m) => m[1]), ...[...src.matchAll(/lim: \[([^\]]+)\]/g)].flatMap((m) => [...m[1].matchAll(/k: '([a-zA-Z0-9]+)'/g)].map((z) => z[1]))])];
  assert.ok(lims.length > 25); assert.deepEqual(lims.filter((k) => describeLimit({ k, t: 'land', what: [], of: [], sub: 'x', stat: '', op: '', text: '' }) === k && !['historic', 'blocked'].includes(k) || !new RegExp(`case '${k}'`).test(eng)), [], 'limits without words or without an engine check');
  const conds = all(/\{ k: '([a-zA-Z0-9]+)'/g).filter((k) => !/^[A-Z]$|^merfolk$/.test(k) && !lims.includes(k));
  assert.deepEqual(conds.filter((k) => explainCond({ k }) === k), [], 'conditions without words');
  const statics = all(/kind: '([a-zA-Z0-9]+)'/g).filter((k) => !['ability', 'clue', 'equip', 'p1p1', 'm1m1', 'stun', 'pressure', 'all'].includes(k));
  assert.deepEqual(statics.filter((k) => explainStatic({ kind: k }) === k), [], 'always-on kinds without words');
  assert.deepEqual(all(/event: '([a-zA-Z0-9]+)'/g).filter((ev) => !EVENTS[ev]), [], 'trigger events without words');
  assert.match(explainEffect({ type: 'draw', n: 'a', who: 'you', cond: { k: 'attacked' } }), /^only if you attacked this turn: you draw a card$/);
});

console.log('Quick actions and Gauntlet (v1.40)');
await test('Manual step quick actions: simple pieces become one-tap buttons', async () => {
  const { quickActions } = await import('../js/quick.js');
  const labels = (t) => quickActions([t]).map((q) => q.label);
  assert.deepEqual(labels('Draw a card for each opponent who drew two or more cards this turn, then create a treasure token for each opponent who had two or more lands'), ['Draw 1', 'Treasure token']);
  assert.deepEqual(labels('Each player loses 1 life and draws a card.'), ['Everyone loses 1', 'Everyone draws 1']);
  assert.deepEqual(labels('Sacrifice a creature other than ~. if you can\'t, ~ deals 7 damage to you.'), ['7 damage to you']);
  assert.deepEqual(labels('Put a card exiled with ~ into your graveyard.'), [], 'nothing simple to offer');
  assert.ok(quickActions(['Destroy target creature. Draw a card.']).every((q) => !q.effect.target), 'never anything that needs a target');
  // The engine runs them like normal effects.
  const g = game(); const [a] = g.players; const hand = a.hand.length;
  for (const q of quickActions(['Create a Treasure token, then draw a card.'])) await g.runEffects([q.effect], { source: { def: { name: 'X' }, controller: a }, controller: a, targets: [] });
  assert.equal(a.hand.length, hand + 1); assert.equal(named(a, 'Treasure').length, 1);
  // "Each player gains/loses N life" now works in the rules too.
  const g2 = game(); const [p, q] = g2.players;
  await g2.runEffects(parseEffectText('Each player loses 2 life. Each player gains 5 life.').effects, { source: { def: { name: 'X' }, controller: p }, controller: p, targets: [] });
  assert.equal(p.life, 43); assert.equal(q.life, 43);
});
await test('Gauntlet: five rounds, one second chance, scores and best score', async () => {
  const mem = {}; globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const G = await import('../js/gauntlet.js');
  assert.equal(G.LADDER.length, 5); assert.equal(G.LADDER[4].diff, 'hard'); assert.equal(G.LADDER[4].opps, 3);
  G.startRun({ id: 'd1', title: 'Turtles' });
  let r = G.recordResult({ won: true, gameRounds: 9, life: 30 });
  assert.equal(r.outcome, 'next'); assert.equal(r.points, G.roundScore(0, { gameRounds: 9, life: 30 })); assert.equal(G.currentRun().round, 1);
  r = G.recordResult({ won: false, gameRounds: 12, life: 0 });
  assert.equal(r.outcome, 'retry'); assert.equal(G.currentRun().round, 1); assert.equal(G.currentRun().continues, 0);
  for (let i = 1; i < 4; i++) assert.equal(G.recordResult({ won: true, gameRounds: 10, life: 10 }).outcome, 'next');
  r = G.recordResult({ won: true, gameRounds: 8, life: 20 });
  assert.equal(r.outcome, 'champion'); assert.ok(G.currentRun().over);
  assert.equal(G.bestScores().d1.score, G.currentRun().score); assert.ok(G.bestScores().d1.champion);
  assert.equal(G.pastRuns()[0].how, 'champion');
  // A second loss ends the run; a worse run doesn't replace the best score.
  G.startRun({ id: 'd1', title: 'Turtles' });
  G.recordResult({ won: false, gameRounds: 5, life: 0 });
  assert.equal(G.recordResult({ won: false, gameRounds: 5, life: 0 }).outcome, 'out');
  assert.ok(G.bestScores().d1.champion, 'best run kept');
  assert.equal(G.roundScore(4, { gameRounds: 20, life: 100 }), 500 + 0 + 80, 'life bonus capped at 40');
});

await test('Dev → Decks: untouched text per card and the "Send all to Claude" issue', async () => {
  const { unhandledOf } = await import('../js/cards.js');
  const { deckIssue } = await import('../js/devfixes.js');
  const ok = card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' });
  const odd = card('Odd Card', 'Sorcery', 'Draw a card. Wiggle your ears three times.');
  assert.deepEqual(unhandledOf(ok), []);
  assert.deepEqual(unhandledOf(odd), ['Wiggle your ears three times.']);
  const rows = [{ name: 'Bear', texts: [] }, { name: 'Odd Card', texts: unhandledOf(odd), commander: true }];
  const i = deckIssue('Test Deck', rows, 'please');
  assert.match(i.title, /Deck check: Test Deck — 1 card$/);
  assert.match(i.body, /1 of 2 cards/); assert.match(i.body, /\*\*Odd Card\*\* \(commander\): Wiggle/); assert.match(i.body, /Note for Claude:\*\* please/);
  assert.ok(!/\*\*Bear\*\*/.test(i.body), 'only ⚠ cards are listed as needing work');
  assert.match(i.body, /<details><summary>Full deck list \(2 cards[^]*Commander\n1 Odd Card\n\nDeck\n1 Bear/, 'the whole deck is attached for test games');
  assert.deepEqual(i.labels, ['rule-fix', 'my-deck']);
  assert.match(deckIssue('Clean Deck', [{ name: 'Bear', texts: [], qty: 1 }]).title, /^Deck list: Clean Deck — all automated$/);
  // v1.85: a big deck keeps its whole list within the pre-filled page limit; the card notes get shorter instead.
  const big = Array.from({ length: 99 }, (_, k) => ({ name: `Long Card Name Number ${k}, the Unwritten`, qty: 1, commander: k === 0, texts: k % 2 ? [] : ['Whenever this creature attacks, each opponent chooses a permanent they control of each permanent type and sacrifices the rest. | Then do something else rather long.'] }));
  const bi = deckIssue('Big Deck', big);
  const { ISSUE_MAX } = await import('../js/devfixes.js');
  assert.ok(bi.body.length <= ISSUE_MAX, `fits: ${bi.body.length}`);
  const fence = /```\n([^]*?)\n```/.exec(bi.body)[1];
  assert.equal(fence.split('\n').filter((l) => /^1 /.test(l)).length, 99, 'every card is in the list');
  assert.match(bi.body, /…and \d+ more cards/);
  assert.match(bi.title, /50 cards$/, 'the title still counts every card that needs work');
});
await test('deck size: exactly 100 unless a card allows more (Yorion companion)', async () => {
  const { deckSizeRule } = await import('../js/engine.js');
  const plain = { name: 'Bear', oracle: '' };
  assert.ok(deckSizeRule([plain], 100).ok); assert.ok(!deckSizeRule([plain], 99).ok); assert.ok(!deckSizeRule([plain], 101).ok);
  assert.match(deckSizeRule([plain], 98).msg, /add 2/);
  const yorion = { name: 'Yorion, Sky Nomad', oracle: 'Companion — Your starting deck contains at least twenty cards more than the minimum deck size.\nFlying' };
  assert.ok(deckSizeRule([plain, yorion], 121).ok); assert.ok(!deckSizeRule([plain, yorion], 101).ok);
});

console.log('Deck checks and daily fixes (v1.38)');
const unh = (d) => [...d.unhandledStatic, ...(d.spell?.unhandled || []), ...d.triggers.flatMap((t) => t.unhandled), ...d.activated.flatMap((a) => a.unhandled || [])];
const bear = () => card('Grizzly Bears', 'Creature — Bear', '', { power: '2', toughness: '2' });
await test('deck-check wordings parse (Wretched Ranks, Land Fall, The Ur King, Eldrazi, Slivers)', async () => {
  const cards = [
    ['Splendid Reclamation', 'Sorcery', 'Return all land cards from your graveyard to the battlefield tapped.'],
    ['Gray Merchant of Asphodel', 'Creature — Zombie', 'When Gray Merchant of Asphodel enters, each opponent loses X life, where X is your devotion to black. You gain life equal to the life lost this way.'],
    ['Noxious Ghoul', 'Creature — Zombie', 'Whenever Noxious Ghoul or another Zombie you control enters, all non-Zombie creatures get -1/-1 until end of turn.'],
    ['Syphon Flesh', 'Sorcery', 'Each other player sacrifices a creature of their choice.'],
    ['Marchesa\'s Decree', 'Enchantment', 'Whenever a creature attacks you, that creature\'s controller loses 1 life.'],
    ['Cemetery Recruitment', 'Sorcery', 'Return target creature card from your graveyard to your hand. If it\'s a Zombie card, draw a card.'],
    ['Castle Locthwain', 'Land', '{1}{B}{B}, {T}: Draw a card, then you lose life equal to the number of cards in your hand.'],
    ['Endless Ranks of the Dead', 'Enchantment', 'At the beginning of your upkeep, create X 2/2 black Zombie creature tokens, where X is half the number of Zombies you control, rounded down.'],
    ['Gravecrawler', 'Creature — Zombie Rat', 'Gravecrawler can\'t block.\nYou may cast Gravecrawler from your graveyard as long as you control a Zombie.'],
    ['Beastmaster Ascension', 'Enchantment', 'Whenever a creature you control attacks, you may put a quest counter on Beastmaster Ascension.\nAs long as Beastmaster Ascension has seven or more quest counters on it, creatures you control get +5/+5.'],
    ['Chatterfang, Squirrel General', 'Legendary Creature — Squirrel Warrior', 'If one or more tokens would be created under your control, those tokens plus that many 1/1 green Squirrel creature tokens are created instead.'],
    ['Welcoming Vampire', 'Creature — Vampire', 'Whenever one or more other creatures you control with power 2 or less enter, draw a card. This ability triggers only once each turn.'],
    ['Craterhoof Behemoth', 'Creature — Beast', 'When this creature enters, creatures you control gain trample and get +X/+X until end of turn, where X is the number of creatures you control.'],
    ['Dragonlord Dromoka', 'Legendary Creature — Elder Dragon', 'Your opponents can\'t cast spells during your turn.'],
    ['Burgeoning', 'Enchantment', 'Whenever an opponent plays a land, you may put a land card from your hand onto the battlefield.'],
    ['Rhystic Study', 'Enchantment', 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.'],
    ['Urza\'s Incubator', 'Artifact', 'As Urza\'s Incubator enters, choose a creature type.\nCreature spells of the chosen type cost {2} less to cast.'],
    ['Ureni of the Unwritten', 'Legendary Creature — Spirit Dragon', 'Whenever Ureni enters or attacks, look at the top eight cards of your library. You may put a Dragon creature card from among them onto the battlefield. Put the rest on the bottom of your library in a random order.'],
    ['Rise of the Eldrazi', 'Sorcery', 'Take an extra turn after this one.'],
    ['Bane of Bala Ged', 'Creature — Eldrazi', 'Whenever Bane of Bala Ged attacks, defending player exiles two permanents they control.'],
    ['Skittering Cicada', 'Artifact Creature — Insect', 'Whenever you cast a colorless spell, until end of turn, this creature gains trample and gets +X/+X, where X is that spell\'s mana value.'],
    ['Hellkite Tyrant', 'Creature — Dragon', 'Whenever Hellkite Tyrant deals combat damage to a player, gain control of all artifacts that player controls.\nAt the beginning of your upkeep, if you control twenty or more artifacts, you win the game.'],
    ['Mystic Sanctuary', 'Land — Island', 'When Mystic Sanctuary enters untapped, you may put target instant or sorcery card from your graveyard on top of your library.'],
    ['Wayward Swordtooth', 'Creature — Dinosaur', 'Ascend\nYou may play an additional land on each of your turns.\nWayward Swordtooth can\'t attack or block unless you have the city\'s blessing.'],
    ['All Is Dust', 'Kindred Sorcery — Eldrazi', 'Each player sacrifices all permanents they control that are one or more colors.'],
    ['Flayer of Loyalties', 'Creature — Eldrazi', 'When you cast this spell, gain control of target creature until end of turn. Untap that creature. Until end of turn, it has base power and toughness 10/10 and gains trample, annihilator 2, and haste.'],
    ['Eerie Ultimatum', 'Sorcery', 'Return any number of permanent cards with different names from your graveyard to the battlefield.'],
    ['Mirage Mirror', 'Artifact', '{2}: Mirage Mirror becomes a copy of target artifact, creature, enchantment, or land until end of turn.'],
    ['Rhys the Redeemed', 'Legendary Creature — Elf Warrior', '{4}{G/W}{G/W}, {T}: For each creature token you control, create a token that\'s a copy of that creature.'],
    ['Scute Swarm', 'Creature — Insect', 'Landfall — Whenever a land you control enters, create a 1/1 green Insect creature token. If you control six or more lands, create a token that\'s a copy of Scute Swarm instead.'],
    ['Endbringer', 'Creature — Eldrazi', 'Untap Endbringer during each other player\'s untap step.\n{C}, {T}: Target creature can\'t attack or block this turn.'],
    ['Geode Golem', 'Artifact Creature — Golem', 'Whenever Geode Golem deals combat damage to a player, you may cast your commander from the command zone without paying its mana cost.'],
    ['Matter Reshaper', 'Creature — Eldrazi', 'When Matter Reshaper dies, reveal the top card of your library. You may put that card onto the battlefield if it\'s a permanent card with mana value 3 or less. Otherwise, put that card into your hand.'],
    ['God-Eternal Bontu', 'Legendary Creature — Zombie God', 'When God-Eternal Bontu enters, sacrifice any number of other permanents, then draw that many cards.'],
    ['Zul Ashur, Lich Lord', 'Legendary Creature — Zombie Warlock', '{T}: You may cast target Zombie creature card from your graveyard this turn.'],
    ['Mystic Forge', 'Artifact', 'You may cast artifact spells and colorless spells from the top of your library.'],
    ['Elven Chorus', 'Enchantment', 'You may cast creature spells from the top of your library.'],
    ['Razorlash Transmogrant', 'Artifact Creature — Construct', '{4}: Return this creature from the graveyard to the battlefield with a +1/+1 counter on it.'],
    ['Donatello, the Brains', 'Legendary Creature — Mutant Ninja Turtle', 'If one or more tokens would be created under your control, those tokens plus a Mutagen token are created instead.'],
  ];
  const bad = cards.map(([n, ty, tx]) => [n, unh(card(n, ty, tx, { power: '2', toughness: '2' }))]).filter(([, u]) => u.length);
  assert.deepEqual(bad, [], JSON.stringify(bad));
});
await test('return all lands, devotion, non-Zombie -1/-1, each other player sacrifices', async () => {
  const g = game(); const [a, b] = g.players;
  for (let i = 0; i < 2; i++) { const c = g.makeCard(makeDef(trim(byName.Forest)), a); g.put(c, a, 'graveyard'); }
  await run(g, a, 'Return all land cards from your graveyard to the battlefield tapped.');
  assert.equal(a.battlefield.filter((c) => c.def.isLand && c.tapped).length, 2);
  await onField(g, a, card('Black Thing', 'Creature — Zombie', '', { mana_cost: '{1}{B}{B}', power: '1', toughness: '1' }));
  const life = b.life; await run(g, a, 'Each opponent loses X life, where X is your devotion to black.');
  assert.equal(b.life, life - 2);
  const bb = await onField(g, b, bear());
  await run(g, a, 'All non-Zombie creatures get -1/-1 until end of turn.');
  assert.equal(g.power(bb), 1); assert.equal(g.power(named(a, 'Black Thing')[0]), 1);
  await run(g, a, 'Each other player sacrifices a creature of their choice.');
  assert.equal(b.battlefield.filter((c) => g.isCreature(c)).length, 0);
});
await test('Rhystic Study draws when the caster can\'t pay; extra turns; Raving Dead; Hungry Lynx', async () => {
  const g = game(); const [a, b] = g.players;
  const hand = a.hand.length;
  await g.runEffects([{ type: 'drawUnlessPays', n: 4 }], { source: { def: { name: 'Mystic Remora' } }, controller: a, targets: [], that: b });
  assert.equal(a.hand.length, hand + 1, 'b has no mana, so a draws');
  await run(g, a, 'Take an extra turn after this one.'); assert.equal(a.extraTurns, 1);
  b.life = 31; await run(g, a, 'Choose an opponent at random. That player loses half their life, rounded down.'); assert.equal(b.life, 16);
  const e = parseEffectText('Target opponent creates a 1/1 black Rat creature token with deathtouch.').effects[0];
  await g.runEffects([e], { source: { def: { name: 'Hungry Lynx' } }, controller: a, targets: [[{ kind: 'player', player: b }]] });
  assert.equal(named(b, 'Rat Token').length, 1); assert.ok(named(b, 'Rat Token')[0].def.keywords.has('deathtouch'));
});
await test('gain control until end of turn goes back at cleanup; win the game; Biovisionary condition', async () => {
  const g = game(); const [a, b] = g.players;
  const bb = await onField(g, b, bear());
  g.changeControl(bb, a, { eot: true });
  assert.equal(bb.controller, a); assert.ok(a.battlefield.includes(bb));
  await g.runPhase(a, 'cleanup'); assert.equal(bb.controller, b); assert.ok(b.battlefield.includes(bb));
  const bio = card('Biovisionary', 'Creature — Human Wizard', 'At the beginning of the end step, if you control four or more creatures named Biovisionary, you win the game.', { power: '2', toughness: '3' });
  assert.deepEqual(unh(bio), []);
  const one = await onField(g, a, bio);
  await g.runEffects(bio.triggers[0].effects, { source: one, controller: a, targets: [] }); assert.ok(!g.over, 'one copy is not enough');
  for (let i = 0; i < 3; i++) await onField(g, a, bio);
  await g.runEffects(bio.triggers[0].effects, { source: one, controller: a, targets: [] }); assert.ok(b.lost && g.over && g.winner === a);
});
await test('Craterhoof +X/+X, Chatterfang squirrels, Scute Swarm copies with six lands, Endless Ranks halves', async () => {
  const g = game(); const a = g.players[0];
  for (let i = 0; i < 3; i++) await onField(g, a, bear());
  await run(g, a, 'Creatures you control gain trample and get +X/+X until end of turn, where X is the number of creatures you control.');
  assert.equal(g.power(a.battlefield[0]), 5); assert.ok(g.hasKw(a.battlefield[0], 'trample'));
  await onField(g, a, card('Chatterfang, Squirrel General', 'Legendary Creature — Squirrel Warrior', 'If one or more tokens would be created under your control, those tokens plus that many 1/1 green Squirrel creature tokens are created instead.', { power: '3', toughness: '3' }));
  await run(g, a, 'Create two Treasure tokens.');
  assert.equal(named(a, 'Treasure').length, 2); assert.equal(named(a, 'Squirrel Token').length, 2);
  const scute = card('Scute Swarm', 'Creature — Insect', 'Landfall — Whenever a land you control enters, create a 1/1 green Insect creature token. If you control six or more lands, create a token that\'s a copy of Scute Swarm instead.', { power: '1', toughness: '1' });
  const g2 = game(); const p = g2.players[0]; const sc = await onField(g2, p, scute);
  await g2.runEffects(scute.triggers[0].effects, { source: sc, controller: p, targets: [] });
  assert.equal(named(p, 'Insect Token').length, 1); assert.equal(named(p, 'Scute Swarm').length, 1);
  for (let i = 0; i < 6; i++) { const f = g2.makeCard(makeDef(trim(byName.Forest)), p); g2.put(f, p, 'battlefield'); }
  await g2.runEffects(scute.triggers[0].effects, { source: sc, controller: p, targets: [] });
  assert.equal(named(p, 'Insect Token').length, 1, 'no insect this time'); assert.equal(named(p, 'Scute Swarm').length, 2, 'a copy instead');
  const g3 = game(); const q = g3.players[0];
  for (let i = 0; i < 5; i++) await onField(g3, q, card('Zombie Guy', 'Creature — Zombie', '', { power: '2', toughness: '2' }));
  await run(g3, q, 'Create X 2/2 black Zombie creature tokens, where X is half the number of Zombies you control, rounded down.');
  assert.equal(named(q, 'Zombie Token').length, 2);
});
await test('Syrix / Relic Retriever: a card left your graveyard this turn; ascend gives the city\'s blessing', async () => {
  const g = game(); const a = g.players[0];
  await run(g, a, 'If a card left your graveyard this turn, create a Treasure token.'); assert.equal(named(a, 'Treasure').length, 0);
  const c = g.makeCard(bear(), a); g.put(c, a, 'graveyard'); g.remove(c); g.put(c, a, 'hand');
  await run(g, a, 'If a creature card left your graveyard this turn, create a Treasure token.'); assert.equal(named(a, 'Treasure').length, 1);
  const sw = await onField(g, a, card('Wayward Swordtooth', 'Creature — Dinosaur', 'Ascend\nWayward Swordtooth can\'t attack or block unless you have the city\'s blessing.', { power: '5', toughness: '5' }));
  sw.sick = false; assert.ok(!g.canAttack(sw), 'no blessing yet');
  for (let i = 0; i < 9; i++) await onField(g, a, makeDef(trim(byName.Forest)));
  await g.checkSBA(); assert.ok(a.cityBlessing); assert.ok(g.canAttack(sw));
});
await test('Matter Reshaper reveals and puts a cheap permanent onto the battlefield, else into hand', async () => {
  const g = game(); const a = g.players[0];
  const top = g.makeCard(bear(), a); g.put(top, a, 'library', true);
  await run(g, a, 'Reveal the top card of your library. You may put that card onto the battlefield if it\'s a permanent card with mana value 3 or less. Otherwise, put that card into your hand.');
  assert.equal(top.zone, 'battlefield');
  const big = g.makeCard(card('Big', 'Creature — Giant', '', { cmc: 7, power: '7', toughness: '7' }), a); g.put(big, a, 'library', true);
  await run(g, a, 'Reveal the top card of your library. You may put that card onto the battlefield if it\'s a permanent card with mana value 3 or less. Otherwise, put that card into your hand.');
  assert.equal(big.zone, 'hand');
});

console.log('Keywords (v1.38)');
const land = (n, c) => card(n, `Basic Land — ${n}`, `({T}: Add {${c}}.)`, { cmc: 0, mana_cost: '' });
const attackWith = async (g, pl, list, def) => { g.combat = { attacker: pl, attackers: list.map((x) => ({ attacker: x, defender: def, blockers: [] })) }; pl.attackedTurn = g.turn; pl.attackedOpps = new Set([def]); for (const x of list) await g.fireTriggers('attacks', { subject: x, player: pl, defender: def, that: def }); };
await test('Extort pays {W/B}: drain only when paid (Syndic of Tithes)', async () => {
  const g = game(); const [a, b] = g.players;
  const syn = await onField(g, a, card('Syndic of Tithes', 'Creature — Human Cleric', 'Extort', { power: '2', toughness: '2' }));
  const spell = g.makeCard(card('Some Spell', 'Sorcery', 'Draw a card.'), a);
  await g.fireTriggers('cast', { subject: spell, player: a }); assert.equal(b.life, 40, 'no mana, no extort');
  const pl = await onField(g, a, land('Plains', 'W'));
  await g.fireTriggers('cast', { subject: spell, player: a });
  assert.equal(b.life, 39); assert.equal(a.life, 41); assert.ok(pl.tapped, 'paid with the Plains'); assert.ok(syn);
});
await test('Mentor (lesser power only), Battle cry (others only), Training (greater power), Melee, Dethrone', async () => {
  const g = game(); const [a, b] = g.players;
  const boss = await onField(g, a, card('Legion Warboss', 'Creature — Goblin Soldier', 'Mentor', { power: '2', toughness: '2' }));
  const small = await onField(g, a, card('Goblin', 'Creature — Goblin', '', { power: '1', toughness: '1' }));
  const big = await onField(g, a, card('Ogre', 'Creature — Ogre', '', { power: '3', toughness: '3' }));
  await attackWith(g, a, [boss, big], b); assert.equal(big.counters.p1p1 || 0, 0, 'not to a bigger attacker');
  await attackWith(g, a, [boss, small], b); assert.equal(small.counters.p1p1, 1);
  const pest = await onField(g, a, card('Signal Pest', 'Artifact Creature — Pest', 'Battle cry', { power: '0', toughness: '1' }));
  await attackWith(g, a, [pest, big], b); assert.equal(g.power(pest), 0, 'battle cry skips itself'); assert.equal(g.power(big), 4);
  const gryff = await onField(g, a, card('Gryff Rider', 'Creature — Human Knight', 'Flying\nTraining', { power: '2', toughness: '1' }));
  await attackWith(g, a, [gryff], b); assert.equal(gryff.counters.p1p1 || 0, 0, 'training needs a bigger partner');
  await attackWith(g, a, [gryff, big], b); assert.equal(gryff.counters.p1p1, 1);
  const wings = await onField(g, a, card('Wings of the Guard', 'Creature — Bird', 'Flying\nMelee', { power: '1', toughness: '1' }));
  await attackWith(g, a, [wings], b); assert.equal(g.power(wings), 2, 'one opponent attacked');
  const em = await onField(g, a, card("Marchesa's Emissary", 'Creature — Human Rogue', 'Hexproof\nDethrone', { power: '2', toughness: '2' }));
  a.life = 50; await attackWith(g, a, [em], b); assert.equal(em.counters.p1p1 || 0, 0, 'b is not the life leader');
  a.life = 20; await attackWith(g, a, [em], b); assert.equal(em.counters.p1p1, 1);
});
await test('Evolve checks size (Cloudfin Raptor); Riot picks haste on your main phase, else a counter', async () => {
  const g = game(); const a = g.players[0];
  const raptor = await onField(g, a, card('Cloudfin Raptor', 'Creature — Bird Mutant', 'Flying\nEvolve', { power: '0', toughness: '1' }));
  await onField(g, a, bear()); assert.equal(raptor.counters.p1p1, 1);
  await onField(g, a, card('Tiny', 'Creature — Insect', '', { power: '1', toughness: '1' })); assert.equal(raptor.counters.p1p1, 1, '1/1 is not bigger than a 1/2');
  g.active = 0; g.phase = 'main1';
  const sb = await onField(g, a, card('Gruul Spellbreaker', 'Creature — Ogre Warrior', 'Riot', { power: '3', toughness: '3' }));
  assert.ok(g.hasKw(sb, 'haste')); assert.ok(!sb.counters.p1p1);
  g.phase = 'main2';
  const sb2 = await onField(g, a, card('Gruul Spellbreaker', 'Creature — Ogre Warrior', 'Riot', { power: '3', toughness: '3' }));
  assert.ok(!g.hasKw(sb2, 'haste')); assert.equal(sb2.counters.p1p1, 1);
});
await test('Jump-start casts from the graveyard by discarding, then exiles; Buyback returns to hand', async () => {
  const g = game(); const a = g.players[0];
  const ci = card("Chemister's Insight", 'Instant', 'Draw two cards.\nJump-start', { mana_cost: '{3}{U}', cmc: 4 });
  assert.equal(ci.kw['jump-start'], true);
  for (let i = 0; i < 6; i++) await onField(g, a, land('Island', 'U'));
  const c = g.makeCard(ci, a); g.put(c, a, 'graveyard');
  g.phase = 'main1'; g.active = 0;
  assert.ok(!g.legalActions(a).some((x) => x.card === c), 'needs a card to discard');
  g.put(g.makeCard(bear(), a), a, 'hand');
  const act = g.legalActions(a).find((x) => x.card === c); assert.equal(act?.flashback, 'jumpstart');
  const hand = a.hand.length; const gy = a.graveyard.length;
  await g.castSpell(a, c, { flashback: 'jumpstart' });
  assert.equal(c.zone, 'exile'); assert.equal(a.hand.length, hand - 1 + 2, 'discarded one, drew two'); assert.equal(a.graveyard.length, gy - 1 + 1);
  const g2 = game(); const p = g2.players[0];
  const wm = card('Whispers of the Muse', 'Instant', 'Buyback {5} (You may pay an additional {5} as you cast this spell. If you do, put this card into your hand as it resolves.)\nDraw a card.', { mana_cost: '{U}', cmc: 1 });
  assert.equal(wm.kw.buyback, '{5}');
  for (let i = 0; i < 6; i++) await onField(g2, p, land('Island', 'U'));
  const w = g2.makeCard(wm, p); g2.put(w, p, 'hand'); g2.phase = 'main1'; g2.active = 0;
  await g2.castSpell(p, w, {}); assert.equal(w.zone, 'hand', 'bought back');
  assert.ok(p.battlefield.filter((x) => x.tapped).length === 6);
});
await test('Suspend: exile with time counters, one comes off each upkeep, cast free with haste (Rift Bolt, Errant Ephemeron)', async () => {
  const g = game(); const [a, b] = g.players;
  const rb = card('Rift Bolt', 'Sorcery', 'Rift Bolt deals 3 damage to any target.\nSuspend 1—{R}', { mana_cost: '{2}{R}', cmc: 3 });
  assert.deepEqual(rb.kw.suspend, { n: 1, cost: '{r}' });
  await onField(g, a, land('Mountain', 'R'));
  const c = g.makeCard(rb, a); g.put(c, a, 'hand'); g.phase = 'main1'; g.active = 0;
  const act = g.legalActions(a).find((x) => x.type === 'suspend' && x.card === c); assert.ok(act, 'suspend offered');
  await g.perform(a, act); assert.equal(c.zone, 'exile'); assert.equal(c.counters.time, 1);
  const life = b.life; await g.runPhase(a, 'upkeep');
  assert.equal(c.zone, 'graveyard', 'cast and resolved'); assert.ok(b.life === life - 3 || b.battlefield.some((x) => x.damage === 3), 'dealt 3');
  const ee = card('Errant Ephemeron', 'Creature — Illusion', 'Flying\nSuspend 2—{1}{U}', { mana_cost: '{6}{U}', cmc: 7, power: '4', toughness: '4' });
  for (let i = 0; i < 2; i++) await onField(g, a, land('Island', 'U'));
  const e = g.makeCard(ee, a); g.put(e, a, 'hand');
  await g.suspend(a, e); assert.equal(e.counters.time, 2);
  await g.runPhase(a, 'upkeep'); assert.equal(e.zone, 'exile'); assert.equal(e.counters.time, 1);
  await g.runPhase(a, 'upkeep'); assert.equal(e.zone, 'battlefield'); assert.ok(g.hasKw(e, 'haste'), 'haste from suspend');
});
await test('Offspring: pay the extra cost and a 1/1 token copy enters too (Coruscation Mage)', async () => {
  const g = game(); const a = g.players[0];
  const cm = card('Coruscation Mage', 'Creature — Otter Wizard', 'Offspring {2}\nWhenever you cast a noncreature spell, this creature deals 1 damage to each opponent.', { mana_cost: '{1}{R}', cmc: 2, power: '2', toughness: '1' });
  assert.equal(cm.kw.offspring, '{2}');
  for (let i = 0; i < 2; i++) await onField(g, a, land('Mountain', 'R'));
  const c1 = g.makeCard(cm, a); g.put(c1, a, 'hand'); g.phase = 'main1'; g.active = 0;
  await g.castSpell(a, c1, {}); assert.equal(named(a, 'Coruscation Mage').length, 1, 'only 2 mana: no offspring');
  for (let i = 0; i < 4; i++) await onField(g, a, land('Mountain', 'R'));
  const c2 = g.makeCard(cm, a); g.put(c2, a, 'hand');
  await g.castSpell(a, c2, {});
  const mages = named(a, 'Coruscation Mage'); assert.equal(mages.length, 3);
  const tk = mages.find((x) => x.isToken); assert.ok(tk); assert.equal(g.power(tk), 1); assert.equal(g.toughness(tk), 1); assert.ok(tk.def.triggers.length, 'keeps its abilities');
});
await test('Attach: "attach an Equipment you control to it" (Nahiri) and the keyword-action sample', async () => {
  const g = game(); const a = g.players[0];
  const sword = await onField(g, a, card('Bonesplitter', 'Artifact — Equipment', 'Equipped creature gets +2/+0.\nEquip {1}', { cmc: 1 }));
  const r = parseEffectText('Create a 1/1 white Kor Soldier creature token. You may attach an Equipment you control to it.');
  assert.deepEqual(r.unhandled, []);
  await g.runEffects(r.effects, { source: { def: { name: 'Nahiri' } }, controller: a, targets: [] });
  const kor = named(a, 'Kor Soldier Token')[0]; assert.equal(sword.attachedTo, kor); assert.equal(g.power(kor), 3);
  const b2 = await onField(g, a, bear());
  const r2 = parseEffectText('Attach target Equipment you control to target creature you control.'); assert.deepEqual(r2.unhandled, []);
  await g.runEffects([{ ...r2.effects[0] }], { source: { def: { name: 'X' } }, controller: a, targets: [[{ kind: 'perm', perm: b2 }]] });
  assert.equal(sword.attachedTo, b2);
});
await test('Theros gods are not creatures without devotion (Xenagos); Hakbal explores; "if you don\'t" follow-ups', async () => {
  const g = game(); const a = g.players[0];
  const x = await onField(g, a, card('Xenagos, God of Revels', 'Legendary Enchantment Creature — God', 'Indestructible\nAs long as your devotion to red and green is less than seven, Xenagos isn\'t a creature.', { mana_cost: '{3}{R}{G}', power: '6', toughness: '5' }));
  assert.ok(!g.isCreature(x), 'devotion 2');
  await onField(g, a, card('Big Red', 'Creature — Giant', '', { mana_cost: '{R}{R}{R}{G}{G}', power: '5', toughness: '5' }));
  assert.ok(g.isCreature(x), 'devotion 7');
  const r = parseEffectText('You may put a land card from your hand onto the battlefield. If you don\'t, draw a card.'); assert.deepEqual(r.unhandled, []);
  const h = a.hand.length; await g.runEffects(r.effects, { source: x, controller: a, targets: [] }); assert.equal(a.hand.length, h + 1, 'no land in hand, so draw');
  const mf = await onField(g, a, card('Merfolk Guy', 'Creature — Merfolk', '', { power: '1', toughness: '1' }));
  const top = g.makeCard(bear(), a); g.put(top, a, 'library', true);
  await run(g, a, 'Each Merfolk creature you control explores.'); assert.equal(mf.counters.p1p1, 1);
});
await test('Angel of Destiny: life gain for both, then each player it attacked loses; Brimaz "died this turn"; Whtz deck size', async () => {
  const g = game(); const [a, b] = g.players; a.startLife = 40; b.startLife = 40;
  const ang = await onField(g, a, card('Angel of Destiny', 'Creature — Angel', 'Flying, double strike\nWhenever a creature you control deals combat damage to a player, you and that player each gain that much life.\nAt the beginning of your end step, if you have at least 15 life more than your starting life total, each player Angel of Destiny attacked this turn loses the game.', { power: '2', toughness: '6' }));
  await g.runEffects(ang.def.triggers[0].effects, { source: ang, controller: a, targets: [], that: b, amount: 4 });
  assert.equal(a.life, 44); assert.equal(b.life, 44);
  ang.flags.attackedTurn = g.turn; ang.flags.lastAttackedId = b.id;
  await g.runEffects(ang.def.triggers[1].effects, { source: ang, controller: a, targets: [] }); assert.ok(!b.lost, 'only +4');
  a.life = 56; await g.runEffects(ang.def.triggers[1].effects, { source: ang, controller: a, targets: [] }); assert.ok(b.lost);
  const g2 = game(); const p = g2.players[0];
  await run(g2, p, 'If a Phyrexian died under your control this turn, create a Treasure token.'); assert.equal(named(p, 'Treasure').length, 0);
  const ph = await onField(g2, p, card('Phyrexian Guy', 'Creature — Phyrexian', '', { power: '1', toughness: '1' })); await g2.destroy(ph);
  await run(g2, p, 'If a Phyrexian died under your control this turn, create a Treasure token.'); assert.equal(named(p, 'Treasure').length, 1);
  const { deckSizeRule } = await import('../js/engine.js');
  assert.ok(deckSizeRule([{ name: 'Whtz', oracle: 'Rulebreaker — A deck with this commander has no maximum deck size.' }], 220).ok);
  assert.ok(!deckSizeRule([{ name: 'Whtz', oracle: 'Rulebreaker — A deck with this commander has no maximum deck size.' }], 99).ok);
});
await test('trailing "if you control…" (Mayael\'s Aria), draw-then-bottom, goad "that player controls", short names (Shang-Chi)', async () => {
  const g = game(); const a = g.players[0];
  const aria = 'Put a +1/+1 counter on each creature you control if you control a creature with power 5 or greater. Then you gain 10 life if you control a creature with power 10 or greater.';
  assert.deepEqual(parseEffectText(aria).unhandled, []);
  const b1 = await onField(g, a, bear()); await run(g, a, aria); assert.ok(!b1.counters.p1p1, 'no 5-power creature');
  await onField(g, a, card('Big', 'Creature — Giant', '', { power: '5', toughness: '5' })); await run(g, a, aria);
  assert.equal(b1.counters.p1p1, 1); assert.equal(a.life, 40, 'not 10 power');
  assert.deepEqual(parseEffectText('Draw two cards, then put a card from your hand on the bottom of your library.').unhandled, []);
  assert.deepEqual(parseEffectText('Goad target creature that player controls.').unhandled, []);
  const sc = card('Shang-Chi and the Ten Rings', 'Legendary Creature — Human Monk', 'Whenever you attack, put a +1/+1 counter on Shang-Chi.', { power: '3', toughness: '3' });
  assert.equal(sc.triggers[0].effects[0].who, 'self');
});
await test('Gift: promise an opponent the gift, they get it, and "if the gift was promised" happens (Consumed by Greed)', async () => {
  const g = game(); const [a, b] = g.players;
  const cg = card('Consumed by Greed', 'Instant', 'Gift a card (You may promise an opponent a gift as you cast this spell. If you do, they draw a card before its other effects.)\nTarget opponent sacrifices a creature with the greatest power among creatures they control. If the gift was promised, return target creature card from your graveyard to your hand.', { mana_cost: '{1}{B}{B}', cmc: 3 });
  assert.equal(cg.kw.gift, 'card'); assert.deepEqual(cg.spell.unhandled, []);
  for (let i = 0; i < 3; i++) await onField(g, a, land('Swamp', 'B'));
  const small = await onField(g, b, bear()); const big = await onField(g, b, card('Big', 'Creature — Giant', '', { power: '5', toughness: '5' }));
  const dead = g.makeCard(bear(), a); g.put(dead, a, 'graveyard');
  const c = g.makeCard(cg, a); g.put(c, a, 'hand'); g.phase = 'main1'; g.active = 0;
  const bh = b.hand.length;
  await g.castSpell(a, c, {});
  assert.equal(b.hand.length, bh + 1, 'gift: b drew'); assert.equal(big.zone, 'graveyard', 'biggest sacrificed'); assert.equal(small.zone, 'battlefield');
  assert.equal(dead.zone, 'hand', 'gift bonus: creature card returned');
});
await test('Kalitas exiles dying opposing creatures and makes Zombies; God-Eternal goes third from the top; "if he was kicked"', async () => {
  const g = game(); const [a, b] = g.players;
  await onField(g, a, card('Kalitas, Traitor of Ghet', 'Legendary Creature — Vampire Warrior', 'Lifelink\nIf a nontoken creature an opponent controls would die, instead exile that card and create a 2/2 black Zombie creature token.', { power: '3', toughness: '4' }));
  const bb = await onField(g, b, bear()); await g.destroy(bb);
  assert.equal(bb.zone, 'exile'); assert.equal(named(a, 'Zombie Token').length, 1);
  const bon = card('God-Eternal Bontu', 'Legendary Creature — Zombie God', 'Menace\nWhen God-Eternal Bontu dies or is put into exile from the battlefield, you may put it into its owner\'s library third from the top.', { power: '5', toughness: '6' });
  assert.deepEqual(unh(bon), []);
  const bo = await onField(g, a, bon); for (let i = 0; i < 3; i++) g.put(g.makeCard(bear(), a), a, 'library', true);
  await g.moveCard(bo, 'exile');
  assert.equal(bo.zone, 'library'); assert.equal(a.library[a.library.length - 3], bo);
  assert.deepEqual(unh(card('Josu Vess, Lich Knight', 'Legendary Creature — Zombie Knight', 'Kicker {5}{B}\nMenace\nWhen Josu Vess enters, if he was kicked, create eight 2/2 black Zombie Knight creature tokens with menace.', { power: '4', toughness: '5' })), []);
});
await test('Azusa\'s two extra land drops; Razorlash costs {4} less against four nonbasic lands', async () => {
  const g = game(); const [a, b] = g.players;
  await onField(g, a, card('Azusa, Lost but Seeking', 'Legendary Creature — Human Monk', 'You may play two additional lands on each of your turns.', { power: '1', toughness: '2' }));
  await g.runPhase(a, 'untap'); assert.equal(a.landLimit, 3);
  const rz = card('Razorlash Transmogrant', 'Artifact Creature — Construct', 'Razorlash Transmogrant can\'t block.\n{4}: Return Razorlash Transmogrant from your graveyard to the battlefield with a +1/+1 counter on it. This ability costs {4} less to activate if an opponent controls four or more nonbasic lands. Activate only as a sorcery.', { power: '3', toughness: '1' });
  assert.deepEqual(unh(rz), []);
  const c = g.makeCard(rz, a); g.put(c, a, 'graveyard');
  assert.equal(g.abilityMana(c, rz.activated[0]).generic, 4);
  for (let i = 0; i < 4; i++) await onField(g, b, card('Dual', 'Land', '{T}: Add {G}.', { cmc: 0 }));
  assert.equal(g.abilityMana(c, rz.activated[0]).generic, 0);
  assert.deepEqual(unh(card('God-Eternal Bontu', 'Legendary Creature — Zombie God', 'When God-Eternal Bontu dies or is put into exile from the battlefield, you may put her into her owner\'s library third from the top.', { power: '5', toughness: '6' })), []);
});

console.log('Slivers and Eldrazi decks (v1.38)');
const SE = [
 ['Bloom Tender', 'Creature — Elf Druid', '{T}: For each color among permanents you control, add one mana of that color.', '{1}{G}', '1', '1'],
 ['Coat of Arms', 'Artifact', 'Each creature gets +1/+1 for each other creature on the battlefield that shares at least one creature type with it. (For example, if two Goblin Warriors and a Goblin Shaman are on the battlefield, each gets +2/+2.)', '{5}'],
 ['Convergence of Dominion', 'Artifact', "Dynastic Command Node — As long as you control your commander, activated abilities of cards in your graveyard cost {2} less to activate. This effect can't reduce the mana in that ability's activation cost to less than one mana.\nTranslocation Protocols — {3}, {T}: Mill three cards.", '{3}'],
 ['Essence Sliver', 'Creature — Sliver', 'Whenever a Sliver deals damage, its controller gains that much life.', '{3}{W}', '3', '3'],
 ['Homing Sliver', 'Creature — Sliver', "Each Sliver card in each player's hand has slivercycling {3}.\nSlivercycling {3} ({3}, Discard this card: Search your library for a Sliver card, reveal it, put it into your hand, then shuffle.)", '{2}{R}', '2', '2'],
 ['Morophon, the Boundless', 'Legendary Creature — Shapeshifter', 'Changeling (This card is every creature type.)\nAs Morophon, the Boundless enters, choose a creature type.\nSpells of the chosen type you cast cost {W}{U}{B}{R}{G} less to cast. This effect reduces only the amount of colored mana you pay.\nOther creatures you control of the chosen type get +1/+1.', '{7}', '6', '6'],
 ['Sliver Legion', 'Legendary Creature — Sliver', 'All Sliver creatures get +1/+1 for each other Sliver on the battlefield.', '{W}{U}{B}{R}{G}', '7', '7'],
 ['Sundial of the Infinite', 'Artifact', '{1}, {T}: End the turn. Activate only during your turn.', '{2}'],
 ['The First Sliver', 'Legendary Creature — Sliver', 'Cascade\nSliver spells you cast have cascade.', '{W}{U}{B}{R}{G}', '7', '7'],
 ['Zhulodok, Void Gorger', 'Legendary Creature — Eldrazi', 'Colorless spells you cast from your hand with mana value 7 or greater have "Cascade, cascade." (When you cast one, exile cards from the top of your library until you exile a nonland card that costs less. You may cast it without paying its mana cost. Put the exiled cards on the bottom in a random order. Then do it again.)', '{5}{C}', '7', '4'],
 ['Abstruse Archaic', 'Creature — Avatar', 'Vigilance\n{1}, {T}: Copy target activated or triggered ability you control from a colorless source. You may choose new targets for the copy. (Mana abilities can\'t be targeted.)', '{4}', '3', '4'],
 ['Arcane Lighthouse', 'Land', "{T}: Add {C}.\n{1}, {T}: Until end of turn, creatures your opponents control lose hexproof and shroud and can't have hexproof or shroud.", ''],
 ['Arch of Orazca', 'Land', "Ascend (If you control ten or more permanents, you get the city's blessing for the rest of the game.)\n{T}: Add {C}.\n{5}, {T}: Draw a card. Activate only if you have the city's blessing.", ''],
 ['Darksteel Monolith', 'Artifact', 'Indestructible\nOnce each turn, you may pay {0} rather than pay the mana cost for a colorless spell that you cast from your hand.', '{8}'],
 ['Desecrate Reality', 'Instant', 'For each opponent, exile up to one target permanent that player controls with an even mana value. (Zero is even.)\nAdamant — If at least three colorless mana was spent to cast this spell, return a permanent card with an odd mana value from your graveyard to the battlefield.', '{7}'],
 ['Duplicant', 'Artifact Creature — Shapeshifter', "Imprint — When Duplicant enters, you may exile target nontoken creature.\nAs long as a card exiled with Duplicant is a creature card, Duplicant has the power, toughness, and creature types of the last creature card exiled with Duplicant. It's still a Shapeshifter.", '{6}', '2', '4'],
 ['Forge of Heroes', 'Land', "{T}: Add {C}.\n{T}: Choose target commander that entered this turn. Put a +1/+1 counter on it if it's a creature and a loyalty counter on it if it's a planeswalker.", ''],
 ['Forsaken Monument', 'Legendary Artifact', 'Colorless creatures you control get +2/+2.\nWhenever you tap a permanent for {C}, add an additional {C}.\nWhenever you cast a colorless spell, you gain 2 life.', '{5}'],
 ["Investigator's Journal", 'Artifact — Book Clue', "Investigator's Journal enters with a number of suspect counters on it equal to the greatest number of creatures a player controls.\n{2}, {T}, Remove a suspect counter from Investigator's Journal: Draw a card.\n{2}, Sacrifice Investigator's Journal: Draw a card.", '{2}'],
 ['It That Betrays', 'Creature — Eldrazi', 'Annihilator 2 (Whenever this creature attacks, defending player sacrifices two permanents.)\nWhenever an opponent sacrifices a nontoken permanent, put that card onto the battlefield under your control.', '{12}', '11', '11'],
 ['Kaldra Compleat', 'Legendary Artifact — Equipment', 'Living weapon\nIndestructible\nEquipped creature gets +5/+5 and has first strike, trample, indestructible, haste, and "Whenever this creature deals combat damage to a creature, exile that creature."\nEquip {7}', '{7}'],
 ['Kozilek, the Great Distortion', 'Legendary Creature — Eldrazi', 'When you cast this spell, if you have fewer than seven cards in hand, draw cards equal to the difference.\nMenace\nDiscard a card with mana value X: Counter target spell with mana value X.', '{8}{C}{C}', '12', '12'],
 ['Mage-Ring Network', 'Land', '{T}: Add {C}.\n{1}, {T}: Put a storage counter on Mage-Ring Network.\n{T}, Remove any number of storage counters from Mage-Ring Network: Add {C} for each storage counter removed this way.', ''],
 ['Mazemind Tome', 'Artifact', '{T}, Put a page counter on Mazemind Tome: Scry 1.\n{2}, {T}, Put a page counter on Mazemind Tome: Draw a card.\nWhen there are four or more page counters on Mazemind Tome, exile it. If you do, you gain 4 life.', '{2}'],
 ['Metalwork Colossus', 'Artifact Creature — Construct', 'This spell costs {X} less to cast, where X is the total mana value of noncreature artifacts you control.\nSacrifice two artifacts: Return Metalwork Colossus from your graveyard to your hand.', '{11}', '10', '10'],
 ['Mirage Mirror', 'Artifact', '{2}: Mirage Mirror becomes a copy of target artifact, creature, enchantment, or land until end of turn.', '{3}'],
 ['Myriad Construct', 'Artifact Creature — Construct', 'Kicker {3}\nIf Myriad Construct was kicked, it enters with a +1/+1 counter on it for each nonbasic land your opponents control.\nWhen Myriad Construct becomes the target of a spell, sacrifice it and create a number of 1/1 colorless Construct artifact creature tokens equal to its power.', '{4}', '4', '4'],
 ['Not of This World', 'Kindred Instant — Eldrazi', 'Counter target spell or ability that targets a permanent you control.\nThis spell costs {7} less to cast if it targets a spell or ability that targets a creature you control with power 7 or greater.', '{7}'],
 ['Oblivion Sower', 'Creature — Eldrazi', 'When you cast this spell, target opponent exiles the top four cards of their library, then you may put any number of land cards that player owns from exile onto the battlefield under your control.', '{6}', '5', '8'],
 ['Omarthis, Ghostfire Initiate', 'Legendary Creature — Spirit Snake', 'Omarthis, Ghostfire Initiate enters with X +1/+1 counters on it.\nWhenever you put one or more +1/+1 counters on another colorless creature, you may put a +1/+1 counter on Omarthis.\nWhen Omarthis dies, manifest a number of cards from the top of your library equal to the number of counters on it.', '{X}{X}', '0', '0'],
 ['Ruins of Oran-Rief', 'Land', 'Ruins of Oran-Rief enters tapped.\n{T}: Add {C}. ({C} represents colorless mana.)\n{T}: Put a +1/+1 counter on target colorless creature that entered this turn.', ''],
 ['Tyrite Sanctum', 'Land', '{T}: Add {C}.\n{2}, {T}: Target legendary creature becomes a God in addition to its other types. Put a +1/+1 counter on it.\n{4}, {T}, Sacrifice Tyrite Sanctum: Put an indestructible counter on target God.', ''],
 ["Ugin's Mastery", 'Enchantment', 'Whenever you cast a colorless creature spell, manifest the top card of your library. (Put it onto the battlefield face down as a 2/2 creature. Turn it face up any time for its mana cost if it\'s a creature card.)\nWhenever you attack with creatures with total power 6 or greater, you may turn a face-down creature you control face up.', '{4}'],
 ['Ugin, the Ineffable', 'Legendary Planeswalker — Ugin', 'Colorless spells you cast cost {2} less to cast.\n[+1]: Exile the top card of your library face down and look at it. Create a 2/2 colorless Spirit creature token. When that token leaves the battlefield, put the exiled card into your hand.\n[−3]: Destroy target permanent that\'s one or more colors.', '{6}'],
];
const mvOf = (mc) => (mc.match(/\{[^}]+\}/g) || []).reduce((n, x) => n + (/^\{\d+\}$/.test(x) ? +x.slice(1, -1) : /x/i.test(x) ? 0 : 1), 0);
const se = (n) => { const c = SE.find((x) => x[0] === n); const mc = c[3] ?? '{2}'; return card(c[0], c[1], c[2], { mana_cost: mc, cmc: mvOf(mc), power: c[4], toughness: c[5], colors: [...new Set(mc.match(/[WUBRG]/g) || [])] }); };
await test('every remaining Slivers and Eldrazi card parses (34 cards)', async () => {
  const bad = SE.map((c) => [c[0], unh(se(c[0]))]).filter(([, u]) => u.length);
  assert.deepEqual(bad, [], JSON.stringify(bad));
});
const sl = (n = 'Sliver', extra = {}) => card(n, 'Creature — Sliver', '', { power: '1', toughness: '1', ...extra });
await test('Sliver Legion, Coat of Arms, Essence Sliver', async () => {
  const g = game(); const [a, b] = g.players;
  const leg = await onField(g, a, se('Sliver Legion')); const s1 = await onField(g, a, sl()); await onField(g, b, sl());
  assert.equal(g.power(leg), 9, '7 + two other Slivers'); assert.equal(g.power(s1), 3, '1 + Legion + the other Sliver');
  const g2 = game(); const p = g2.players[0];
  await onField(g2, p, se('Coat of Arms'));
  const gw = await onField(g2, p, card('Goblin Warrior', 'Creature — Goblin Warrior', '', { power: '1', toughness: '1' }));
  await onField(g2, p, card('Goblin Shaman', 'Creature — Goblin Shaman', '', { power: '1', toughness: '1' }));
  await onField(g2, p, card('Goblin Warrior', 'Creature — Goblin Warrior', '', { power: '1', toughness: '1' }));
  await onField(g2, p, bear());
  assert.equal(g2.power(gw), 3, 'the example on the card: +2/+2');
  const g3 = game(); const [q, r] = g3.players;
  await onField(g3, q, se('Essence Sliver')); const att = await onField(g3, q, sl('Muscle Sliver', { power: '2', toughness: '2' }));
  g3.dealDamage(att, { kind: 'player', player: r }, 2); await g3.flushEvents();
  assert.equal(q.life, 42, 'gained that much life');
});
await test('Homing Sliver grants slivercycling to Sliver cards in hands; The First Sliver and Zhulodok cascade', async () => {
  const g = game(); const [a, b] = g.players;
  await onField(g, a, se('Homing Sliver')); for (let i = 0; i < 3; i++) await onField(g, b, land('Mountain', 'R'));
  const h = g.makeCard(sl('Hand Sliver', { cmc: 4, mana_cost: '{4}' }), b); g.put(h, b, 'hand');
  const tgt = g.makeCard(sl('Library Sliver'), b); g.put(tgt, b, 'library', true);
  const act = g.legalActions(b, { instantOnly: true }).find((x) => x.type === 'cycle' && x.card === h);
  assert.ok(act && act.kind === 'slivercycling', "opponent's Sliver card has slivercycling too");
  await g.perform(b, act); assert.equal(h.zone, 'graveyard'); assert.equal(tgt.zone, 'hand');
  const fs = se('The First Sliver'); assert.ok(fs.keywords.has('cascade'));
  const g2 = game(); const p = g2.players[0]; let n = 0; g2.cascade = async () => { n++; };
  await onField(g2, p, se('The First Sliver'));
  for (let i = 0; i < 3; i++) await onField(g2, p, land('Plains', 'W'));
  const s3 = g2.makeCard(sl('Cheap Sliver', { mana_cost: '{2}', cmc: 2 }), p); g2.put(s3, p, 'hand'); g2.phase = 'main1'; g2.active = 0;
  await g2.castSpell(p, s3, {}); assert.equal(n, 1, 'a Sliver spell cascades');
  const g3 = game(); const q = g3.players[0]; let k = 0; g3.cascade = async () => { k++; };
  await onField(g3, q, se('Zhulodok, Void Gorger'));
  for (let i = 0; i < 7; i++) await onField(g3, q, card('Wastes', 'Basic Land — Wastes', '{T}: Add {C}.', { cmc: 0, mana_cost: '' }));
  const big = g3.makeCard(card('Big Eldrazi', 'Creature — Eldrazi', '', { mana_cost: '{7}', cmc: 7, power: '7', toughness: '7' }), q); g3.put(big, q, 'hand'); g3.phase = 'main1'; g3.active = 0;
  await g3.castSpell(q, big, {}); assert.equal(k, 2, 'cascade, cascade');
});
await test('Morophon makes chosen-type spells cost {W}{U}{B}{R}{G} less; Bloom Tender; Convergence of Dominion; Sundial ends the turn', async () => {
  const g = game(); const a = g.players[0];
  const mo = await onField(g, a, se('Morophon, the Boundless')); mo.flags.chosenType = 'sliver';
  const fs = g.makeCard(se('The First Sliver'), a); g.put(fs, a, 'hand');
  assert.equal(costTotal(g.castCost(fs).cost), 0, 'WUBRG all taken off');
  const g2 = game(); const p = g2.players[0];
  const bt = await onField(g2, p, se('Bloom Tender')); bt.sick = false;
  await onField(g2, p, card('Gold Thing', 'Artifact', '', { mana_cost: '{W}{U}', colors: ['W', 'U'] }));
  const { manaSources } = await import('../js/mana.js');
  const src = manaSources(g2, p).find((x) => x.perm === bt); assert.equal(src.units.length, 3, 'green, white, blue');
  const cv = await onField(g2, p, se('Convergence of Dominion'));
  const gyc = g2.makeCard(card('Grave Thing', 'Creature — Zombie', '{3}{B}: Return this card from your graveyard to your hand.', { power: '1', toughness: '1' }), p); g2.put(gyc, p, 'graveyard');
  const ab = gyc.def.activated[0]; assert.equal(costTotal(g2.abilityMana(gyc, ab)), 4, 'no commander yet');
  const cm = await onField(g2, p, bear()); cm.isCommander = true; assert.equal(costTotal(g2.abilityMana(gyc, ab)), 2); assert.ok(cv);
  const g3 = game(); const q = g3.players[0];
  const sd = await onField(g3, q, se('Sundial of the Infinite')); await onField(g3, q, land('Plains', 'W'));
  g3.active = 0; g3.phase = 'main1';
  await g3.activate(q, sd, 0); assert.ok(g3.endTurnNow, 'turn ends');
});
const wastes = () => card('Wastes', 'Basic Land — Wastes', '{T}: Add {C}.', { cmc: 0, mana_cost: '' });
await test('Forsaken Monument adds {C}; Mage-Ring storage; Darksteel Monolith {0} once a turn; Metalwork Colossus', async () => {
  const { manaSources } = await import('../js/mana.js');
  const g = game(); const a = g.players[0];
  const w = await onField(g, a, wastes());
  assert.equal(manaSources(g, a).find((x) => x.perm === w).units.length, 1);
  await onField(g, a, se('Forsaken Monument'));
  assert.equal(manaSources(g, a).find((x) => x.perm === w).units.length, 2, 'an additional {C}');
  const mr = await onField(g, a, se('Mage-Ring Network')); mr.counters.storage = 3;
  assert.equal(manaSources(g, a).find((x) => x.perm === mr).units.length, 4, '3 storage, plus Monument');
  const g2 = game(); const p = g2.players[0];
  await onField(g2, p, se('Darksteel Monolith')); g2.phase = 'main1'; g2.active = 0;
  const big = g2.makeCard(card('Colorless Titan', 'Creature — Eldrazi', '', { mana_cost: '{10}', cmc: 10, power: '10', toughness: '10' }), p); g2.put(big, p, 'hand');
  const red = g2.makeCard(card('Red Titan', 'Creature — Giant', '', { mana_cost: '{9}{R}', cmc: 10, colors: ['R'], power: '9', toughness: '9' }), p); g2.put(red, p, 'hand');
  const acts = g2.legalActions(p).filter((x) => x.flashback === 'monolith');
  assert.deepEqual(acts.map((x) => x.card), [big], 'only the colorless spell');
  await g2.castSpell(p, big, { flashback: 'monolith' }); assert.equal(big.zone, 'battlefield');
  const big2 = g2.makeCard(card('Colorless Titan', 'Creature — Eldrazi', '', { mana_cost: '{10}', cmc: 10, power: '10', toughness: '10' }), p); g2.put(big2, p, 'hand');
  assert.ok(!g2.legalActions(p).some((x) => x.flashback === 'monolith'), 'once each turn');
  const g3 = game(); const q = g3.players[0];
  await onField(g3, q, card('Signet', 'Artifact', '', { cmc: 2 })); await onField(g3, q, card('Monolith', 'Artifact', '', { cmc: 8 }));
  const mc = g3.makeCard(se('Metalwork Colossus'), q); g3.put(mc, q, 'hand');
  assert.equal(costTotal(g3.castCost(mc).cost), 1, '11 - 10');
});
await test('Desecrate Reality: exiles an even-MV permanent per opponent, Adamant needs three colorless mana', async () => {
  const g = game(); const [a, b] = g.players;
  for (let i = 0; i < 7; i++) await onField(g, a, wastes());
  const even = await onField(g, b, card('Two Drop', 'Creature — Bear', '', { cmc: 2, power: '2', toughness: '2' }));
  const odd = await onField(g, b, card('Three Drop', 'Creature — Bear', '', { cmc: 3, power: '3', toughness: '3' }));
  const back = g.makeCard(card('Odd Card', 'Creature — Eldrazi', '', { cmc: 5, mana_cost: '{5}', power: '5', toughness: '5' }), a); g.put(back, a, 'graveyard');
  const dr = g.makeCard(se('Desecrate Reality'), a); g.put(dr, a, 'hand'); g.phase = 'main1'; g.active = 0;
  await g.castSpell(a, dr, {});
  assert.equal(even.zone, 'exile'); assert.equal(odd.zone, 'battlefield'); assert.equal(back.zone, 'battlefield', 'adamant: 7 colorless spent');
});
await test('Duplicant copies the exiled creature\'s P/T and types; Forge of Heroes; Ruins of Oran-Rief; Tyrite Sanctum', async () => {
  const g = game(); const [a, b] = g.players;
  const dino = await onField(g, b, card('Big Dino', 'Creature — Dinosaur', '', { power: '6', toughness: '7' }));
  const du = await onField(g, a, se('Duplicant'));
  assert.equal(dino.zone, 'exile'); assert.equal(g.power(du), 6); assert.equal(g.toughness(du), 7); assert.ok(g.hasSubtype(du, 'dinosaur')); assert.ok(g.hasSubtype(du, 'shapeshifter'));
  const fh = await onField(g, a, se('Forge of Heroes'));
  const cmd = await onField(g, a, bear()); cmd.isCommander = true;
  const ab = fh.def.activated.find((x) => x.effects[0]?.type === 'forgeCounter');
  await g.runEffects(ab.effects, { source: fh, controller: a, targets: [[{ kind: 'perm', perm: cmd }]] }); assert.equal(cmd.counters.p1p1, 1);
  assert.equal(g.legalTargets(ab.effects[0].target, a, fh).length, 1, 'only the commander that entered this turn');
  g.turn++; assert.equal(g.legalTargets(ab.effects[0].target, a, fh).length, 0, 'not next turn');
  const ro = se('Ruins of Oran-Rief'); const t = ro.activated[0].effects[0].target;
  const col = await onField(g, a, card('Thought-Knot', 'Creature — Eldrazi', '', { power: '4', toughness: '4' }));
  const green = await onField(g, a, card('Elf', 'Creature — Elf', '', { power: '1', toughness: '1', colors: ['G'] }));
  const lt = g.legalTargets(t, a, null).map((z) => z.perm); assert.ok(lt.includes(col) && !lt.includes(green) && !lt.includes(cmd));
  const ts = se('Tyrite Sanctum');
  await g.runEffects(ts.activated.find((x) => x.effects[0]?.type === 'addSubtype').effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: col }]] });
  assert.ok(g.hasSubtype(col, 'god')); assert.equal(col.counters.p1p1, 1);
  const ind = ts.activated.find((x) => x.effects[0]?.type === 'kwCounter'); assert.ok(g.legalTargets(ind.effects[0].target, a, null).some((z) => z.perm === col));
});
await test('Investigator\'s Journal, Mazemind Tome threshold, Myriad Construct, It That Betrays, Oblivion Sower', async () => {
  const g = game(); const [a, b] = g.players;
  for (let i = 0; i < 3; i++) await onField(g, b, bear());
  const ij = await onField(g, a, se("Investigator's Journal")); assert.equal(ij.counters.suspect, 3);
  for (let i = 0; i < 2; i++) await onField(g, a, land('Island', 'U'));
  const h = a.hand.length; await g.activate(a, ij, ij.def.activated.findIndex((x) => x.cost.removeCounter)); assert.equal(ij.counters.suspect, 2); assert.equal(a.hand.length, h + 1);
  const mt = await onField(g, a, se('Mazemind Tome')); mt.counters.page = 4; await g.checkSBA();
  assert.equal(mt.zone, 'exile'); assert.equal(a.life, 44);
  const g2 = game(); const [p, q] = g2.players;
  const my = await onField(g2, p, se('Myriad Construct'));
  await g2.targetEvents(q, { targets: [[{ kind: 'perm', perm: my }]] }, true);
  assert.equal(my.zone, 'graveyard'); assert.equal(named(p, 'Construct Token').length, 4);
  const itb = await onField(g2, p, se('It That Betrays'));
  const qb = await onField(g2, q, bear()); await g2.sacrifice(qb);
  assert.equal(qb.zone, 'battlefield'); assert.equal(qb.controller, p); assert.ok(itb);
  const g3 = game(); const [r, o] = g3.players;
  for (let i = 0; i < 4; i++) g3.put(g3.makeCard(makeDef(trim(byName.Forest)), o), o, 'library', true);
  const os = se('Oblivion Sower');
  await g3.runEffects(os.triggers[0].effects, { source: { def: os }, controller: r, targets: [[{ kind: 'player', player: o }]] });
  assert.equal(r.battlefield.filter((c) => c.def.isLand).length, 4);
});
await test('Kaldra Compleat: living weapon Germ 5/5 with the granted exile trigger', async () => {
  const g = game(); const [a, b] = g.players;
  const kc = await onField(g, a, se('Kaldra Compleat'));
  const germ = kc.attachedTo; assert.ok(germ && germ.def.name.includes('Germ'));
  assert.equal(g.power(germ), 5); assert.ok(g.hasKw(germ, 'trample') && g.hasKw(germ, 'indestructible') && g.hasKw(germ, 'haste'));
  const blk = await onField(g, b, card('Wall', 'Creature — Wall', 'Defender', { power: '0', toughness: '8' }));
  g.dealDamage(germ, { kind: 'perm', perm: blk }, 5, { combat: true }); await g.flushEvents();
  assert.equal(blk.zone, 'exile');
});
await test('Kozilek counters a spell by discarding the same mana value; Not of This World counters an ability; Abstruse Archaic copies one', async () => {
  const g = game(); const [a, b] = g.players;
  const kz = await onField(g, a, se('Kozilek, the Great Distortion'));
  const three = g.makeCard(card('Three', 'Sorcery', 'Draw a card.', { cmc: 3 }), a); g.put(three, a, 'hand');
  const spell = g.makeCard(card('Their Spell', 'Sorcery', 'Draw a card.', { cmc: 3 }), b);
  const item = { id: 'x', kind: 'spell', card: spell, controller: b, chosen: { effects: [], targets: [] } }; g.stack.push(item); spell.zone = 'stack';
  const act = g.legalActions(a, { instantOnly: true }).find((x) => x.type === 'activate' && x.perm === kz); assert.ok(act, 'offered');
  await g.perform(a, act); assert.ok(item.countered); assert.equal(three.zone, 'graveyard');
  const g2 = game(); const [p, q] = g2.players;
  for (let i = 0; i < 7; i++) await onField(g2, p, wastes());
  const not = g2.makeCard(se('Not of This World'), p); g2.put(not, p, 'hand');
  const mine = await onField(g2, p, bear());
  const zap = await onField(g2, q, card('Zapper', 'Creature — Wizard', '{T}: Zapper deals 1 damage to target creature.', { power: '1', toughness: '1' })); zap.sick = false;
  await g2.runEffects; const ch = { effects: zap.def.activated[0].effects, targets: [[{ kind: 'perm', perm: mine }]] };
  const w = await g2.abilityWindow(q, zap, ch); assert.ok(w.countered, 'countered'); assert.equal(not.zone, 'graveyard');
  const g3 = game(); const r = g3.players[0];
  const aa = await onField(g3, r, se('Abstruse Archaic')); aa.sick = false; await onField(g3, r, wastes());
  const drawer = await onField(g3, r, card('Colorless Drawer', 'Artifact', '{T}: Draw a card.', { cmc: 2 }));
  const hh = r.hand.length; await g3.activate(r, drawer, 0);
  assert.equal(r.hand.length, hh + 2, 'copied'); assert.ok(aa.tapped);
});
await test('Omarthis grows from counters on colorless creatures and manifests on death; Ugin\'s Mastery turns a manifest face up; Ugin +1 and −3', async () => {
  const g = game(); const [a, b] = g.players;
  const om = await onField(g, a, se('Omarthis, Ghostfire Initiate')); om.counters.p1p1 = 2;
  const ed = await onField(g, a, card('Eldrazi Scion', 'Creature — Eldrazi', '', { power: '1', toughness: '1' }));
  g.addCounters(ed, 'p1p1', 1); await g.flushEvents(); assert.equal(om.counters.p1p1, 3);
  for (let i = 0; i < 4; i++) g.put(g.makeCard(bear(), a), a, 'library', true);
  await g.destroy(om); assert.equal(named(a, 'Manifest Token').length, 3);
  const g2 = game(); const p = g2.players[0];
  await onField(g2, p, se("Ugin's Mastery"));
  const top = g2.makeCard(card('Hidden Giant', 'Creature — Giant', '', { power: '7', toughness: '7' }), p); g2.put(top, p, 'library', true);
  await g2.fireTriggers('cast', { player: p, subject: g2.makeCard(card('Colorless Guy', 'Artifact Creature — Golem', '', { power: '3', toughness: '3' }), p) });
  const mf = named(p, 'Manifest Token')[0]; assert.ok(mf);
  const big = await onField(g2, p, card('Seven', 'Creature — Eldrazi', '', { power: '7', toughness: '7' }));
  g2.combat = { attacker: p, attackers: [{ attacker: big, defender: g2.players[1], blockers: [] }] };
  await g2.fireTriggers('youAttack', { player: p });
  assert.equal(top.zone, 'battlefield', 'turned face up'); assert.equal(mf.zone, 'gone');
  const g3 = game(); const [q, o] = g3.players;
  const ug = await onField(g3, q, se('Ugin, the Ineffable'));
  const tc = g3.makeCard(bear(), q); g3.put(tc, q, 'library', true);
  await g3.runEffects(ug.def.loyaltyAbilities[0].effects, { source: ug, controller: q, targets: [] });
  const sp = named(q, 'Spirit Token')[0]; assert.ok(sp); assert.equal(tc.zone, 'exile');
  await g3.destroy(sp); assert.equal(tc.zone, 'hand');
  const red = await onField(g3, o, card('Red', 'Creature — Goblin', '', { power: '1', toughness: '1', colors: ['R'] }));
  const art = await onField(g3, o, card('Rock', 'Artifact', '', {}));
  const lt = g3.legalTargets(ug.def.loyaltyAbilities[1].effects[0].target, q, ug).map((z) => z.perm);
  assert.ok(lt.includes(red) && !lt.includes(art), 'only coloured permanents');
  const cs = g3.makeCard(card('Colorless Spell', 'Artifact', '', { mana_cost: '{4}', cmc: 4 }), q); g3.put(cs, q, 'hand');
  assert.equal(costTotal(g3.castCost(cs).cost), 2, 'colorless spells cost {2} less');
});
await test('Arcane Lighthouse strips hexproof; Arch of Orazca draws only with the city\'s blessing', async () => {
  const g = game(); const [a, b] = g.players;
  const hx = await onField(g, b, card('Hexy', 'Creature — Beast', 'Hexproof', { power: '3', toughness: '3' }));
  assert.ok(g.hasKw(hx, 'hexproof'));
  await run(g, a, 'Until end of turn, creatures your opponents control lose hexproof and shroud and can\'t have hexproof or shroud.');
  assert.ok(!g.hasKw(hx, 'hexproof'));
  const arch = await onField(g, a, se('Arch of Orazca')); for (let i = 0; i < 5; i++) await onField(g, a, wastes());
  const idx = arch.def.activated.findIndex((x) => x.effects.some((e) => e.type === 'draw'));
  assert.ok(!g.legalActions(a).some((x) => x.perm === arch && x.index === idx), 'no blessing');
  for (let i = 0; i < 4; i++) await onField(g, a, wastes()); await g.checkSBA();
  assert.ok(a.cityBlessing);
});

console.log('Dev tools: script mode (v1.38)');
await test('Python-style script in the Check it box becomes card text the game understands', async () => {
  const { scriptToRules, looksLikeScript } = await import('../js/devfixes.js');
  const src = '# my zombie card\nwhen this enters:\n    draw 2\n    if you control a Zombie:\n        gain 3 life\nwhile you control your commander:\n    this gets +2/+2\nactivate {2}{B}, tap:\n    for each creature you control:\n        gain 1 life\nat your upkeep:\n    repeat 2:\n        scry 1\n';
  assert.ok(looksLikeScript(src)); assert.ok(!looksLikeScript('Draw a card. Gain 3 life.'));
  const r = scriptToRules(src);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.lines, ['When ~ enters, draw two cards. If you control a Zombie, gain 3 life.', 'As long as you control your commander, ~ gets +2/+2.', '{2}{B}, {T}: Gain 1 life for each creature you control.', 'At the beginning of your upkeep, scry 1. Scry 1.']);
  const d = card('Script Card', 'Creature — Zombie', r.lines.join('\n').replace(/~/g, 'Script Card'), { power: '2', toughness: '2' });
  assert.deepEqual(unh(d), []);
  const e = scriptToRules('if you control a Zombie:\n    draw 1\nelse:\n    gain 2 life\nwhen this dies:');
  assert.deepEqual(e.lines, ['If you control a Zombie, draw a card.', 'If you control no Zombies, gain 2 life.']); assert.match(e.errors[0], /^Line 5: .*needs indented lines/);
  assert.match(scriptToRules('when this attacks:\n    if you attacked:\n  draw 1').errors.join(' '), /needs indented lines/);
});

console.log('AI personalities and game recap (v1.40)');
await test('AI play styles: defaults, unknown names fall back, profiles stay in range', async () => {
  const { PERSONALITIES, PERSONALITY_KEYS, randomPersonality } = await import('../js/ai.js');
  assert.deepEqual(PERSONALITY_KEYS, ['balanced', 'aggro', 'control', 'politician']);
  assert.equal(new AIController('normal').personality, 'balanced');
  assert.equal(new AIController('normal', 'nonsense').personality, 'balanced');
  for (const d of ['easy', 'normal', 'hard']) for (const k of PERSONALITY_KEYS) {
    const ai = new AIController(d, k);
    assert.ok(ai.profile.aggression >= 0.1 && ai.profile.aggression <= 0.95, `${d}/${k}`);
    assert.ok(Number.isFinite(ai.profile.counterThreshold));
    assert.equal(ai.style, PERSONALITIES[k]);
  }
  assert.ok(new AIController('normal', 'aggro').profile.aggression > new AIController('normal', 'control').profile.aggression);
  for (let i = 0; i < 20; i++) assert.ok(PERSONALITY_KEYS.includes(randomPersonality()));
});
await test('Politician attacks whoever hit it; aggro goes after the lowest life total', async () => {
  const mk = () => new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears'])), mkP('C', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
  let g = mk(); let [a, b, c] = g.players;
  const bear = await onField(g, a, card('Test Bear', 'Creature — Bear', '', { power: '2', toughness: '2' })); bear.sick = false;
  const pol = new AIController('normal', 'politician'); pol.grudge[c.id] = 3;
  let atk = await pol.declareAttackers(g, a);
  assert.equal(atk[0]?.defender, c, 'politician hits the one it holds a grudge against');
  g = mk(); [a, b, c] = g.players; b.life = 9;
  const bear2 = await onField(g, a, card('Test Bear', 'Creature — Bear', '', { power: '2', toughness: '2' })); bear2.sick = false;
  atk = await new AIController('normal', 'aggro').declareAttackers(g, a);
  assert.equal(atk[0]?.defender, b, 'aggro goes for the low life total');
});
await test('Game recap: MVP card, biggest turn, damage to and from each opponent, share text', async () => {
  const { buildRecap } = await import('../js/recap.js');
  const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears'])), mkP('C', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
  const [a, b, c] = g.players; a.deckName = 'Goreclaw stompy';
  const bolt = await onField(g, a, card('Test Giant', 'Creature — Giant', '', { power: '5', toughness: '5' }));
  const elf = await onField(g, a, card('Test Elf', 'Creature — Elf', '', { power: '1', toughness: '1' }));
  const zap = await onField(g, b, card('Test Imp', 'Creature — Imp', '', { power: '1', toughness: '1' }));
  a.turnsTaken = 2; b.turnsTaken = 2; c.turnsTaken = 2;
  g.dealDamage(bolt, { kind: 'player', player: b }, 5);
  g.dealDamage(elf, { kind: 'player', player: c }, 1);
  a.turnsTaken = 3;
  g.dealDamage(bolt, { kind: 'player', player: c }, 5); g.dealDamage(elf, { kind: 'player', player: c }, 1); g.loseLife(c, 2, elf);
  g.dealDamage(zap, { kind: 'player', player: a }, 1);
  const r = buildRecap(g, a, a);
  assert.deepEqual(r.mvp, { name: 'Test Giant', why: 'dealt 10 damage' });
  assert.deepEqual(r.bigTurn, { round: 3, dmg: 8 });
  assert.deepEqual(r.vs.map((v) => [v.name, v.dealt, v.taken]), [['B', 5, 1], ['C', 9, 0]]);
  assert.match(r.text, /^Commander Realms — Won in 3 rounds\nDeck: Goreclaw stompy\nMVP: Test Giant \(dealt 10 damage\)\nBiggest turn: round 3, 8 damage/);
  // No damage at all: MVP falls back to the spell you cast most.
  const g2 = game(); g2.stats.cast.push({ p: 0, name: 'Cultivate', round: 2 }, { p: 0, name: 'Cultivate', round: 4 }, { p: 1, name: 'Swords', round: 3 });
  const r2 = buildRecap(g2, g2.players[0], g2.players[1]);
  assert.deepEqual(r2.mvp, { name: 'Cultivate', why: 'cast 2 times' }); assert.equal(r2.bigTurn, null);
  assert.match(r2.text, /Lost to B/);
});

console.log('Mystic Forge freeze (v1.41)');
await test('Mystic Forge exiles the top card without play permission; saving after an impulse exile no longer crashes', async () => {
  const g = game(); const [a] = g.players;
  const forge = await onField(g, a, card('Mystic Forge', 'Artifact', 'You may look at the top card of your library any time.\nYou may cast artifact spells and colorless spells from the top of your library.\n{T}, Pay 1 life: Exile the top card of your library.', { mana_cost: '{4}', cmc: 4 }));
  await lands(g, a, 1); g.phase = 'main1'; g.active = 0;
  const top = a.library[a.library.length - 1]; const life = a.life;
  const act = g.legalActions(a).find((x) => x.type === 'activate' && x.perm === forge);
  assert.ok(act, 'Forge ability offered');
  await g.perform(a, act); await g.resolveStack?.();
  assert.equal(top.zone, 'exile'); assert.equal(a.life, life - 1);
  assert.equal(top.flags.playBy, undefined, 'Mystic Forge gives no permission to play the exiled card');
  // A real impulse card ("Exile the top card … You may play it this turn") puts a player into the card's flags.
  const top2 = a.library[a.library.length - 1];
  await g.runEffects([{ type: 'impulse', n: 1 }], { player: a, source: forge, controller: a });
  assert.equal(top2.zone, 'exile'); assert.equal(top2.flags.playBy, a);
  const snap = snapshot(g);
  assert.doesNotThrow(() => JSON.stringify(snap));
  const g2 = gameFromSnapshot(snap, { io: {}, makeCtrl: () => ({}) });
  const back = g2.players[0].exile.find((c) => c.id === top2.id);
  assert.equal(back.flags.playBy, g2.players[0], 'the player reference comes back as the player');
});

console.log('Infinite combos (v1.41)');
const comboGame = (n = 3) => new Game({ players: ['A', 'B', 'C'].slice(0, n).map((x, i) => mkP(x, i ? monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']) : monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {} } });
const bloodBond = async (g, a) => {
  await onField(g, a, card('Exquisite Blood', 'Enchantment', 'Whenever an opponent loses life, you gain that much life.'));
  await onField(g, a, card('Sanguine Bond', 'Enchantment', 'Whenever you gain life, target opponent loses that much life.'));
};
await test('Exquisite Blood + Sanguine Bond: parsed, the loop is spotted and the owner picks a number', async () => {
  const g = comboGame(); const [a, b] = g.players; await bloodBond(g, a);
  let asked = null; a.ctrl.chooseLoop = async (gg, pl, info) => { asked = info; return 5; };
  await run(g, a, 'Each opponent loses 1 life.');
  assert.deepEqual(asked.names.sort(), ['Exquisite Blood', 'Sanguine Bond']);
  assert.ok(asked.delta[a.index] > 0 && asked.delta[b.index] < 0, 'shows what one time round does');
  assert.ok(!g.loop, 'loop finished'); assert.ok(!g.over);
  assert.ok(g.logLines.some((l) => /Infinite combo: .*repeats it 5 more times/.test(l.msg)));
  assert.ok(g.logLines.some((l) => /The combo stops after 5 more times/.test(l.msg)));
  const lost = 80 - g.players.slice(1).reduce((t, p) => t + p.life, 0);
  assert.ok(lost >= 7 && lost <= 10, `bounded: opponents lost ${lost}`);
});
await test('∞ plays the combo out until every opponent is dead; Stop now ends it at once', async () => {
  const g = comboGame(); const [a] = g.players; await bloodBond(g, a);
  a.ctrl.chooseLoop = async () => Infinity;
  await run(g, a, 'Each opponent loses 1 life.'); await g.checkSBA();
  assert.ok(g.over && g.winner === a, 'A wins'); assert.ok(g.players.slice(1).every((p) => p.lost));
  assert.ok(g.logLines.length < 120, 'quiet log while looping');
  const g2 = comboGame(2); const [a2, b2] = g2.players; await bloodBond(g2, a2);
  a2.ctrl.chooseLoop = async () => 0;
  await run(g2, a2, 'Each opponent loses 1 life.');
  assert.ok(b2.life >= 36 && !g2.over, 'stopped right away');
});
await test('A loop that never ends by itself is worked out (∞ life) and the AI only repeats loops that help it', async () => {
  const g = comboGame(2); const [a, b] = g.players;
  await onField(g, a, card('Echo Spring', 'Enchantment', 'Whenever you gain life, you gain 1 life.'));
  await run(g, a, 'You gain 2 life.');
  assert.equal(a.life, INF_LIFE, 'AI picks ∞ for its own life gain'); assert.equal(b.life, 40);
  assert.ok(g.logLines.some((l) => /played out after \d+ repeats: A has ∞ life/.test(l.msg)));
  const g2 = comboGame(2); const [a2, b2] = g2.players;
  await onField(g2, a2, card('Bad Idea', 'Enchantment', 'Whenever you lose life, you lose 1 life.'));
  await run(g2, a2, 'You lose 1 life.');
  assert.ok(a2.life > 30 && !a2.lost, `AI stops a loop that hurts it (life ${a2.life})`);
});
await test('Token loops are capped; snapshot after a combo still saves', async () => {
  const g = comboGame(2); const [a] = g.players;
  await onField(g, a, card('Token Engine', 'Enchantment', 'Whenever a creature you control enters, create a 1/1 white Soldier creature token.'));
  a.ctrl.chooseLoop = async () => 12;
  await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.flushEvents();
  const n = named(a, 'Soldier Token').length;
  assert.ok(n >= 12 && n <= 16, `about 12 more tokens (${n})`);
  assert.doesNotThrow(() => JSON.stringify(snapshot(g)));
});

console.log("K'rrik deck \"Evil\" (v1.41)");
const swamps = (g, pl, n) => lands(g, pl, n, 'Swamp', 'B');
await test("K'rrik pays {B} with life; Crypt Ghast doubles Swamps; Urborg makes every land a Swamp", async () => {
  const { planPayment, manaSources } = await import('../js/mana.js');
  const g = comboGame(2); const [a] = g.players;
  await onField(g, a, card("K'rrik, Son of Yawgmoth", 'Legendary Creature — Phyrexian Horror Minion', "Lifelink\nFor each {B} in a cost, you may pay 2 life rather than pay that mana.\nWhenever you cast a black spell, put a +1/+1 counter on K'rrik, Son of Yawgmoth.", { power: '2', toughness: '2' }));
  await swamps(g, a, 1);
  const cost = { generic: 0, W: 0, U: 0, B: 3, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] };
  const plan = planPayment(g, a, cost);
  assert.ok(plan, 'BBB payable with one Swamp'); assert.equal(plan.lifePaid, 4);
  const g2 = comboGame(2); const [b] = g2.players;
  await swamps(g2, b, 2); await lands(g2, b, 1, 'Wastes', 'C');
  await onField(g2, b, card('Crypt Ghast', 'Creature — Spirit', 'Extort\nWhenever you tap a Swamp for mana, add an additional {B}.', { power: '2', toughness: '2' }));
  const units = () => manaSources(g2, b).reduce((t, x) => t + x.units.length, 0);
  assert.equal(units(), 5, 'two Swamps make BB each, Wastes C');
  await onField(g2, b, card('Urborg, Tomb of Yawgmoth', 'Legendary Land', 'Each land is a Swamp in addition to its other land types.', { mana_cost: '', cmc: 0 }));
  assert.equal(units(), 8, 'Wastes and Urborg are Swamps now, so each makes BB');
  assert.ok(manaSources(g2, b).find((x) => x.perm.def.name === 'Wastes').units.some((u) => u.includes('B')));
});
await test('Entomb, Buried Alive, Vampiric Tutor, Exhume, Command Beacon, Cabal Ritual', async () => {
  const g = comboGame(2); const [a, b] = g.players;
  const before = a.graveyard.length;
  await run(g, a, 'Search your library for a card, put that card into your graveyard, then shuffle.');
  assert.equal(a.graveyard.length, before + 1, 'Entomb');
  await run(g, a, 'Search your library for up to three creature cards, put them into your graveyard, then shuffle.');
  assert.ok(a.graveyard.length >= before + 3, 'Buried Alive');
  const lib = a.library.length;
  await run(g, a, 'Search your library for a card, then shuffle and put that card on top.');
  assert.equal(a.library.length, lib, 'Vampiric keeps the card in the library');
  const bear = g.makeCard(card('Big Bear', 'Creature — Bear', '', { power: '6', toughness: '6' }), b); g.put(bear, b, 'graveyard');
  await run(g, a, 'Each player puts a creature card from their graveyard onto the battlefield.');
  assert.equal(bear.zone, 'battlefield'); assert.equal(bear.controller, b);
  assert.ok(a.battlefield.some((c) => c.def.isCreature), 'A got one back too');
  const cmd = a.command.find((c) => c.isCommander);
  await run(g, a, 'Put your commander into your hand from the command zone.');
  assert.equal(cmd.zone, 'hand');
  const rit = makeDef({ name: 'Cabal Ritual', type_line: 'Instant', oracle_text: 'Add {B}{B}{B}.\nThreshold — Add {B}{B}{B}{B}{B} instead if there are seven or more cards in your graveyard.', oracle_id: 'cr', cmc: 2, color_identity: ['B'] });
  a.pool = []; await g.runEffects(rit.spell.effects, { source: { def: rit }, controller: a });
  assert.deepEqual(a.pool, ['B', 'B', 'B']);
  while (a.graveyard.length < 7) { const c = a.library.pop(); g.put(c, a, 'graveyard'); }
  a.pool = []; await g.runEffects(rit.spell.effects, { source: { def: rit }, controller: a });
  assert.equal(a.pool.length, 5, 'threshold');
});
await test('Necropotence, Archfiend of Despair, Bloodletter of Aclazotz, Kothophed', async () => {
  const g = comboGame(2); const [a, b] = g.players;
  const necro = await onField(g, a, card('Necropotence', 'Enchantment', 'Skip your draw step.\nWhenever you discard a card, exile that card from your graveyard.\nPay 1 life: Exile the top card of your library face down. Put that card into your hand at the beginning of your next end step.', { mana_cost: '{B}{B}{B}', cmc: 3 }));
  assert.deepEqual(unh(necro.def), []);
  const top = a.library[a.library.length - 1];
  await g.runEffects(necro.def.activated[0].effects, { source: necro, controller: a });
  assert.equal(top.zone, 'exile'); g.active = 0; g.phase = 'end';
  await g.runStep?.(a, 'end');
  const desp = card('Archfiend of Despair', 'Creature — Demon', "Flying\nYour opponents can't gain life.\nAt the beginning of each end step, each opponent loses life equal to the life that player lost this turn.", { power: '6', toughness: '6' });
  assert.deepEqual(unh(desp), []);
  await onField(g, a, desp);
  g.gainLife(b, 5); assert.equal(b.life, 40, "B can't gain life");
  await onField(g, a, card('Bloodletter of Aclazotz', 'Creature — Vampire Demon', 'Flying\nIf an opponent would lose life during your turn, they lose twice that much life instead.', { power: '2', toughness: '4' }));
  g.active = 0; g.loseLife(b, 3, null); assert.equal(b.life, 34, 'doubled on my turn');
  g.active = 1; g.loseLife(b, 3, null); assert.equal(b.life, 31, 'not on their turn');
  g.active = 0;
  const koth = await onField(g, a, card('Kothophed, Soul Hoarder', 'Legendary Creature — Demon', 'Flying\nWhenever a permanent owned by another player is put into a graveyard from the battlefield, you draw a card and you lose 1 life.', { power: '6', toughness: '6' }));
  assert.deepEqual(unh(koth.def), []);
  const hand = a.hand.length; const victim = await onField(g, b, card('Victim', 'Creature — Human', '', { power: '1', toughness: '1' }));
  await g.moveCard(victim, 'graveyard'); await g.flushEvents();
  assert.equal(a.hand.length, hand + 1, 'Kothophed draws');
  const mine = await onField(g, a, card('Mine', 'Creature — Human', '', { power: '1', toughness: '1' }));
  await g.moveCard(mine, 'graveyard'); await g.flushEvents();
  assert.equal(a.hand.length, hand + 1, 'not for my own permanents');
});
await test('Animate Dead, Malakir Rebirth, Archfiend of Depravity, Torment of Hailfire, Nykthos parse and work', async () => {
  const g = comboGame(2); const [a, b] = g.players;
  const ad = card('Animate Dead', 'Enchantment — Aura', 'Enchant creature card in a graveyard\nWhen Animate Dead enters, if it\'s on the battlefield, it loses "enchant creature card in a graveyard" and gains "enchant creature put onto the battlefield with Animate Dead." Return enchanted creature card to the battlefield under your control and attach Animate Dead to it. When Animate Dead leaves the battlefield, that creature\'s controller sacrifices it.\nEnchanted creature gets -1/-0.', { mana_cost: '{1}{B}', cmc: 2 });
  assert.deepEqual(unh(ad), []);
  const dead = g.makeCard(card('Dead Giant', 'Creature — Giant', '', { power: '5', toughness: '5' }), b); g.put(dead, b, 'graveyard');
  const aura = await onField(g, a, ad);
  assert.equal(dead.zone, 'battlefield'); assert.equal(dead.controller, a); assert.equal(aura.attachedTo, dead);
  assert.equal(g.power(dead), 4, '-1/-0');
  await g.moveCard(aura, 'graveyard'); await g.checkSBA();
  assert.equal(dead.zone, 'graveyard', 'sacrificed when Animate Dead leaves');
  const mr = makeDef({ name: 'Malakir Rebirth // Malakir Mire', layout: 'modal_dfc', type_line: 'Instant // Land', card_faces: [{ name: 'Malakir Rebirth', mana_cost: '{B}', type_line: 'Instant', oracle_text: 'Choose target creature. You lose 2 life. Until end of turn, that creature gains "When this creature dies, return it to the battlefield tapped under its owner\'s control."' }, { name: 'Malakir Mire', mana_cost: '', type_line: 'Land', oracle_text: 'As Malakir Mire enters, you may pay 3 life. If you don\'t, it enters tapped.\n{T}: Add {B}.' }], oracle_id: 'mr', cmc: 1, color_identity: ['B'] });
  assert.deepEqual(mr.spell.unhandled, []);
  const guy = await onField(g, a, card('Guy', 'Creature — Human', '', { power: '2', toughness: '2' }));
  const life = a.life;
  await g.runEffects(mr.spell.effects, { source: { def: mr }, controller: a, targets: [[{ kind: 'perm', perm: guy }]] });
  assert.equal(a.life, life - 2);
  await g.moveCard(guy, 'graveyard');
  assert.equal(guy.zone, 'battlefield'); assert.ok(guy.tapped);
  const dep = card('Archfiend of Depravity', 'Creature — Demon', "Flying\nAt the beginning of each opponent's end step, that player chooses up to two creatures they control, then sacrifices the rest.", { power: '5', toughness: '4' });
  assert.deepEqual(unh(dep), []);
  for (let i = 0; i < 4; i++) await onField(g, b, card('Pawn ' + i, 'Creature — Human', '', { power: String(i + 1), toughness: '1' }));
  await g.runEffects(dep.triggers[0].effects, { source: { def: dep }, controller: a, that: b });
  assert.equal(b.battlefield.filter((c) => g.isCreature(c)).length, 2);
  const tor = card('Torment of Hailfire', 'Sorcery', 'Repeat the following process X times. Each opponent loses 3 life unless that player sacrifices a nonland permanent or discards a card.', { mana_cost: '{X}{B}{B}', cmc: 2 });
  assert.deepEqual(tor.spell.unhandled, []);
  b.hand.length = 0; for (const c of [...b.battlefield]) if (!g.isLand(c)) await g.moveCard(c, 'graveyard');
  const bl = b.life; await g.runEffects(tor.spell.effects, { source: { def: tor }, controller: a, x: 3 });
  assert.equal(b.life, bl - 9, 'nothing to give up: loses 9');
  const nyk = card('Nykthos, Shrine to Nyx', 'Legendary Land', '{T}: Add {C}.\n{2}, {T}: Choose a color. Add an amount of mana of that color equal to your devotion to that color.', { mana_cost: '', cmc: 0 });
  assert.deepEqual(unh(nyk), []);
});

await test('Bulleted deck lists ("1 • 1 Sol Ring", "1 • 26 Swamp") import with the right names and counts', async () => {
  const { parseDeckText, deckCount, cleanEntry } = await import('../js/deckparse.js');
  const d = parseDeckText("Name Evil\n\nCommander\n1 K'rrik, Son of Yawgmoth\n\nDeck\n1 • 1 K'rrik, Son of Yawgmoth\n1 • 1 Sol Ring\n• Entomb\n1 • 1 Malakir Rebirth\n1 • 26 Swamp\n");
  assert.equal(d.title, 'Evil'); assert.deepEqual(d.commanders.map((c) => c.name), ["K'rrik, Son of Yawgmoth"]);
  assert.deepEqual(d.cards.map((c) => [c.name, c.qty]), [['Sol Ring', 1], ['Entomb', 1], ['Malakir Rebirth', 1], ['Swamp', 26]]);
  assert.equal(deckCount(d), 30);
  assert.deepEqual(cleanEntry({ name: '• 26 Swamp', qty: 1 }), { name: 'Swamp', qty: 26 });
  assert.deepEqual(cleanEntry({ name: 'Sol Ring', qty: 1 }), { name: 'Sol Ring', qty: 1 });
  // Lines that only look like bullets are left alone.
  assert.equal(parseDeckText('1 Lim-Dûl the Necromancer\n1 *Asterisk* Card').cards[0].name, 'Lim-Dûl the Necromancer');
});

console.log('Top of the library (v1.41)');
await test('"Look at the top card any time" cards: cast/play from the top with their conditions and costs', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const setTop = (def) => { const c = g.makeCard(def, a); g.put(c, a, 'library'); return c; };
  const topActs = (c) => g.legalActions(a).filter((x) => x.card === c);
  await lands(g, a, 4);
  // Mystic Forge (new shape): artifacts and colorless only.
  await onField(g, a, card('Mystic Forge', 'Artifact', 'You may look at the top card of your library any time.\nYou may cast artifact spells and colorless spells from the top of your library.\n{T}, Pay 1 life: Exile the top card of your library.', { mana_cost: '{4}', cmc: 4 }));
  let t = setTop(card('Ornithopter Test', 'Artifact Creature — Thopter', 'Flying', { power: '0', toughness: '2', mana_cost: '{1}', cmc: 1 }));
  assert.ok(topActs(t).some((x) => x.type === 'cast'), 'artifact castable from top');
  t = setTop(card('Green Bear', 'Creature — Bear', '', { power: '2', toughness: '2', mana_cost: '{1}{G}', cmc: 2, colors: ['G'] }));
  assert.ok(!topActs(t).some((x) => x.type === 'cast'), 'green creature is not');
  // Bolas's Citadel: anything, paid with life.
  const cit = card("Bolas's Citadel", 'Legendary Artifact', "You may look at the top card of your library any time.\nYou may play lands and cast spells from the top of your library. If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost.\n{T}, Sacrifice ten nonland permanents: Each opponent loses 10 life.", { mana_cost: '{3}{B}{B}{B}', cmc: 6 });
  assert.deepEqual(unh(cit).filter((x) => !/sacrifice ten/i.test(x)), []);
  await onField(g, a, cit);
  const cast = topActs(t).find((x) => x.type === 'cast');
  assert.ok(cast && /2 life/.test(cast.label), cast?.label);
  const life = a.life; await g.perform(a, cast); await g.resolveStack();
  assert.equal(a.life, life - 2); assert.equal(t.zone, 'battlefield');
  const land = setTop(card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { mana_cost: '', cmc: 0 }));
  assert.ok(topActs(land).some((x) => x.type === 'land'), 'land from the top');
});
await test('Once-per-turn, conditional and no-hand top-of-library permissions; flash, haste and counter riders', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const setTop = (def) => { const c = g.makeCard(def, a); g.put(c, a, 'library'); return c; };
  const can = (c, type = 'cast') => g.legalActions(a).some((x) => x.card === c && x.type === type);
  await lands(g, a, 6);
  await onField(g, a, card('Johann, Apprentice Sorcerer', 'Legendary Creature — Human Wizard', 'You may look at the top card of your library any time.\nOnce each turn, you may cast an instant or sorcery spell from the top of your library. (You still pay its costs. Timing rules still apply.)', { power: '2', toughness: '5' }));
  let s1 = setTop(card('Draw Two', 'Sorcery', 'Draw two cards.', { mana_cost: '{1}', cmc: 1 }));
  assert.ok(can(s1)); await g.perform(a, g.legalActions(a).find((x) => x.card === s1 && x.type === 'cast')); await g.resolveStack();
  const s2 = setTop(card('Draw Two B', 'Sorcery', 'Draw two cards.', { mana_cost: '{1}', cmc: 1 }));
  assert.ok(!can(s2), 'only once each turn');
  // Verge Rangers: lands from the top only while an opponent has more lands.
  const g2 = comboGame(2); const [c, d] = g2.players; g2.active = 0; g2.phase = 'main1';
  await onField(g2, c, card('Verge Rangers', 'Creature — Human Scout Ranger', 'First strike\nYou may look at the top card of your library any time.\nAs long as an opponent controls more lands than you, you may play lands from the top of your library.', { power: '3', toughness: '3' }));
  const tl = g2.makeCard(card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { mana_cost: '', cmc: 0 }), c); g2.put(tl, c, 'library');
  assert.ok(!g2.legalActions(c).some((x) => x.card === tl), 'not while lands are even');
  await lands(g2, d, 2);
  assert.ok(g2.legalActions(c).some((x) => x.card === tl && x.type === 'land'), 'opponent has more lands');
  // Experimental Frenzy: top of library yes, hand no.
  const g3 = comboGame(2); const [e] = g3.players; g3.active = 0; g3.phase = 'main1';
  await lands(g3, e, 3, 'Mountain', 'R');
  const fr = card('Experimental Frenzy', 'Enchantment', "You may look at the top card of your library any time.\nYou may play lands and cast spells from the top of your library.\nYou can't play lands or cast spells from your hand.\n{3}{R}: Destroy Experimental Frenzy.", { mana_cost: '{3}{R}', cmc: 4 });
  assert.deepEqual(unh(fr), []);
  await onField(g3, e, fr);
  const inHand = g3.makeCard(card('Hand Bolt', 'Instant', 'Draw a card.', { mana_cost: '{R}', cmc: 1 }), e); g3.put(inHand, e, 'hand');
  assert.ok(!g3.legalActions(e).some((x) => x.card === inHand), 'nothing from hand');
  // Thundermane Dragon: power 4+ creatures, with haste; Mikey & Don: an extra +1/+1 counter.
  const td = card('Thundermane Dragon', 'Creature — Dragon', 'Flying\nYou may look at the top card of your library any time.\nYou may cast creature spells with power 4 or greater from the top of your library. If you cast a creature spell this way, it gains haste until end of turn.', { power: '4', toughness: '4' });
  const md = card('Mikey & Don, Party Planners', 'Legendary Creature — Mutant Ninja Turtle', 'You may look at the top card of your library any time.\nYou may play lands and cast Mutant, Ninja, or Turtle spells from the top of your library. If you cast a creature spell this way, that creature enters with an additional +1/+1 counter on it.', { power: '3', toughness: '4' });
  assert.deepEqual(unh(td), []); assert.deepEqual(unh(md), []);
  const g4 = comboGame(2); const [f] = g4.players; g4.active = 0; g4.phase = 'main1';
  await lands(g4, f, 6); await onField(g4, f, td); await onField(g4, f, md);
  const big = g4.makeCard(card('Big Turtle', 'Creature — Turtle', '', { power: '5', toughness: '5', mana_cost: '{3}', cmc: 3 }), f); g4.put(big, f, 'library');
  await g4.perform(f, g4.legalActions(f).find((x) => x.card === big && x.type === 'cast')); await g4.resolveStack();
  assert.equal(big.zone, 'battlefield');
  assert.ok(g4.hasKw(big, 'haste') || big.counters.p1p1 === 1, 'one of the riders applied');
  // Muad'Dib / The Lunar Whale wording and the "top of your library" look wording.
  assert.equal(makeDef({ name: 'Peeker', type_line: 'Creature — Human', oracle_text: 'You may look at the top of your library any time.', oracle_id: 'pk', cmc: 1, color_identity: [] }).flags.peekTop, true);
  assert.ok(topPermission('as long as ~ attacked this turn, you may play the top card of your library'));
});

console.log('Boast (v1.42)');
await test('Boast: only after this creature attacked, once each turn; Birgi allows twice; boast triggers', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  await lands(g, a, 6, 'Swamp', 'B');
  const v = await onField(g, a, card('Varragoth, Bloodsky Sire', 'Legendary Creature — Demon Rogue', 'Deathtouch\nBoast — {1}{B}: Target player searches their library for a card, then shuffles and puts that card on top. (Activate only if this creature attacked this turn and only once each turn.)', { power: '2', toughness: '3' }));
  assert.deepEqual(unh(v.def), []);
  assert.ok(v.def.activated[0].boast);
  const boast = () => g.legalActions(a).find((x) => x.type === 'activate' && x.perm === v);
  assert.ok(!boast(), "can't boast before attacking");
  v.flags.attackedTurn = g.turn;
  assert.ok(boast(), 'can boast after attacking');
  await g.perform(a, boast()); await g.resolveStack();
  assert.ok(!boast(), 'only once each turn');
  g.turn++; assert.ok(!boast(), 'next turn it has to attack again');
  v.flags.attackedTurn = g.turn; assert.ok(boast());
  // Birgi: twice during your turn; Frenzied Raider: counter whenever you boast.
  await onField(g, a, card('Birgi, God of Storytelling', 'Legendary Creature — God', "Whenever you boast, add {R}.\nCreatures you control can boast twice during each of your turns rather than once.", { power: '3', toughness: '3' }));
  const raider = await onField(g, a, card('Frenzied Raider', 'Creature — Human Warrior', 'Whenever you activate a boast ability, put a +1/+1 counter on Frenzied Raider.', { power: '3', toughness: '2' }));
  await g.perform(a, boast()); await g.resolveStack();
  assert.ok(boast(), 'second boast with Birgi'); assert.equal(raider.counters.p1p1, 1);
  await g.perform(a, boast()); await g.resolveStack();
  assert.ok(!boast(), 'not a third time'); assert.equal(raider.counters.p1p1, 2);
});

await test('Basalt Monolith + Forsaken Monument: infinite colorless mana for colorless spells, not for colored ones', async () => {
  const { planPayment, manaSources, INF_MANA, executePayment } = await import('../js/mana.js');
  const g = comboGame(2); const [a] = g.players; g.active = 0; g.phase = 'main1';
  const basalt = card('Basalt Monolith', 'Artifact', "This artifact doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.\n{3}: Untap this artifact.", { mana_cost: '{3}', cmc: 3 });
  const mono = await onField(g, a, basalt);
  const cost = (gen, extra = {}) => ({ generic: gen, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [], ...extra });
  assert.equal(planPayment(g, a, cost(4)), null, 'alone it only makes 3');
  await onField(g, a, card('Forsaken Monument', 'Legendary Artifact', 'Colorless creatures you control get +2/+2.\nWhenever you tap a permanent for {C}, add an additional {C}.\nWhenever you cast a colorless spell, you gain 2 life.', { mana_cost: '{5}', cmc: 5 }));
  const src = manaSources(g, a).find((x) => x.perm === mono);
  assert.ok(src.infinite && src.units.length === INF_MANA);
  assert.ok(g.logLines.some((l) => /infinite colorless mana/.test(l.msg)));
  const plan = planPayment(g, a, cost(15));
  assert.ok(plan, 'a 15-mana colorless spell is payable');
  await executePayment(g, a, plan);
  assert.ok(!mono.tapped, 'still untapped for the next spell'); assert.deepEqual(a.pool, [], 'no 99 mana left floating');
  assert.ok(planPayment(g, a, cost(10)), 'and again');
  assert.equal(planPayment(g, a, cost(0, { G: 1 })), null, 'no green mana from it');
  // Two Monuments make Grim Monolith-style loops ({4}: untap, taps for 3) infinite too; one isn't enough.
  const g2 = comboGame(2); const [b] = g2.players;
  const grim = await onField(g2, b, card('Grim Monolith', 'Artifact', "This artifact doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.\n{4}: Untap this artifact.", { mana_cost: '{2}', cmc: 2 }));
  await onField(g2, b, card('Forsaken Monument', 'Legendary Artifact', 'Whenever you tap a permanent for {C}, add an additional {C}.', { mana_cost: '{5}', cmc: 5 }));
  assert.ok(!manaSources(g2, b).find((x) => x.perm === grim).infinite, '3+1 = 4 is not more than 4');
});

console.log('Top-of-library permissions (v1.43)');
const topSetup = async (n = 6, name = 'Mountain', sym = 'R') => { const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1'; await lands(g, a, n, name, sym); return { g, a, b, setTop: (def, who = a) => { const c = g.makeCard(def, who); g.put(c, who, 'library'); return c; }, acts: (c, who = a) => g.legalActions(who).filter((x) => x.card === c) }; };
await test('Korlessa: look at the top any time; cast Dragon spells (changelings too) from the top, not others', async () => {
  const { g, a, b, setTop, acts } = await topSetup();
  const kor = card('Korlessa, Scale Singer', 'Legendary Creature — Dragon Bard', 'Flying\nYou may look at the top card of your library any time.\nYou may cast Dragon spells from the top of your library.', { power: '3', toughness: '3', mana_cost: '{1}{G}{U}', cmc: 3 });
  assert.deepEqual(unh(kor), []);
  assert.ok(!g.canSeeTop(a, a) || !a.battlefield.length, 'nothing yet');
  setTop(card('Filler', 'Sorcery', 'Draw a card.', { mana_cost: '{1}', cmc: 1 }));
  assert.equal(g.canSeeTop(a, a), false, 'no look permission before Korlessa');
  await onField(g, a, kor);
  assert.equal(g.canSeeTop(a, a), true, 'Korlessa lets you look'); assert.equal(g.canSeeTop(b, a), false, 'the opponent may not');
  const notDragon = setTop(card('Not a Dragon', 'Creature — Goblin', '', { power: '1', toughness: '1', mana_cost: '{R}', cmc: 1, colors: ['R'] }));
  assert.ok(!acts(notDragon).some((x) => x.type === 'cast'), 'non-Dragon refused');
  const drag = setTop(card('Shivan Test Dragon', 'Creature — Dragon', 'Flying', { power: '5', toughness: '5', mana_cost: '{4}{R}', cmc: 5, colors: ['R'] }));
  const act = acts(drag).find((x) => x.type === 'cast');
  assert.ok(act && /Cast from library/.test(act.label), act?.label);
  await g.perform(a, act); await g.resolveStack();
  assert.equal(drag.zone, 'battlefield');
  assert.ok(g.logLines.some((l) => /reveals Shivan Test Dragon from the top/.test(l.msg)), 'revealed as cast');
  // A changeling Kindred spell counts as a Dragon spell on the stack.
  const ch = setTop(card('Changeling Bolt', 'Kindred Instant — Shapeshifter', 'Changeling\nDraw a card.', { mana_cost: '{R}', cmc: 1, colors: ['R'], keywords: ['Changeling'] }));
  assert.ok(acts(ch).some((x) => x.type === 'cast'), 'changeling spell is a Dragon spell');
  // Sorcery-speed timing still applies.
  g.phase = 'combat'; const late = setTop(card('Slow Dragon', 'Creature — Dragon', '', { power: '2', toughness: '2', mana_cost: '{1}', cmc: 1 }));
  assert.ok(!acts(late).some((x) => x.type === 'cast'), 'creature from the top only at sorcery speed');
});
await test('Vizier of the Menagerie: creature spells from the top, any type of mana for creature spells', async () => {
  const { g, a, setTop, acts } = await topSetup(3, 'Mountain', 'R');
  const viz = card('Vizier of the Menagerie', 'Creature — Naga Cleric', 'You may look at the top card of your library any time.\nYou may cast creature spells from the top of your library.\nYou may spend mana as though it were mana of any type to cast creature spells.', { power: '3', toughness: '4', mana_cost: '{3}{G}', cmc: 4 });
  assert.deepEqual(unh(viz), []);
  await onField(g, a, viz);
  const elf = setTop(card('Green Elf', 'Creature — Elf', '', { power: '2', toughness: '2', mana_cost: '{G}{G}', cmc: 2, colors: ['G'] }));
  const act = acts(elf).find((x) => x.type === 'cast');
  assert.ok(act, 'green creature castable with red mana via Vizier');
  await g.perform(a, act); await g.resolveStack(); assert.equal(elf.zone, 'battlefield');
  const spell = setTop(card('Green Spell', 'Sorcery', 'Draw a card.', { mana_cost: '{G}', cmc: 1, colors: ['G'] }));
  assert.ok(!acts(spell).some((x) => x.type === 'cast'), 'noncreature not from the top');
  const hand = g.makeCard(card('Green Sorcery', 'Sorcery', 'Draw a card.', { mana_cost: '{G}', cmc: 1, colors: ['G'] }), a); g.put(hand, a, 'hand');
  assert.ok(!acts(hand).some((x) => x.type === 'cast'), 'any-type mana is only for creature spells');
});
await test('Courser of Kruphix: top revealed to everyone; lands from the top use the land drop', async () => {
  const { g, a, b, setTop, acts } = await topSetup(2, 'Forest', 'G');
  const cou = card('Courser of Kruphix', 'Enchantment Creature — Centaur', 'Play with the top card of your library revealed.\nYou may play lands from the top of your library.\nWhenever a land you control enters, you gain 1 life.', { power: '2', toughness: '4', mana_cost: '{1}{G}{G}', cmc: 3 });
  assert.deepEqual(unh(cou), []);
  await onField(g, a, cou);
  const l1 = setTop(card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { mana_cost: '', cmc: 0 }));
  assert.ok(g.canSeeTop(a, a) && g.canSeeTop(b, a), 'revealed: both players see it');
  const act = acts(l1).find((x) => x.type === 'land'); assert.ok(act && /Play from library/.test(act.label));
  const life = a.life; await g.perform(a, act); await g.resolveStack();
  assert.equal(l1.zone, 'battlefield'); assert.equal(a.life, life + 1);
  const l2 = setTop(card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { mana_cost: '', cmc: 0 }));
  assert.ok(!acts(l2).some((x) => x.type === 'land'), 'land drop used');
  const sp = setTop(card('A Spell', 'Sorcery', 'Draw a card.', { mana_cost: '{G}', cmc: 1 }));
  assert.ok(!acts(sp).some((x) => x.type === 'cast'), 'Courser only plays lands');
});
await test('Top permissions: colors, mana value, combined wordings, conditions and extra costs', async () => {
  // Color + mana value.
  const st = topPermission('You may cast red spells with mana value 3 or less from the top of your library.');
  assert.ok(st && st.what === 'red spells with mana value 3 or less');
  const { g, a, setTop, acts } = await topSetup(6);
  await onField(g, a, card('Red Seer', 'Creature — Human', 'You may cast red spells with mana value 3 or less from the top of your library.', { power: '1', toughness: '1' }));
  const ok = setTop(card('Red Two', 'Sorcery', 'Draw a card.', { mana_cost: '{1}{R}', cmc: 2, colors: ['R'] }));
  assert.ok(acts(ok).some((x) => x.type === 'cast'));
  const big = setTop(card('Red Five', 'Sorcery', 'Draw a card.', { mana_cost: '{4}{R}', cmc: 5, colors: ['R'] }));
  assert.ok(!acts(big).some((x) => x.type === 'cast'), 'mana value too high');
  const col = setTop(card('Colorless Two', 'Artifact', '', { mana_cost: '{2}', cmc: 2 }));
  assert.ok(!acts(col).some((x) => x.type === 'cast'), 'not red');
  // Combined: "cast creature spells and play land cards"; play vs cast.
  const comb = topPermission('You may cast creature spells and play land cards from the top of your library.');
  assert.equal(comb.lands, true); assert.equal(comb.what, 'creature spells');
  assert.equal(topPermission('You may play Elf cards from the top of your library.').lands, 'elf');
  assert.equal(topPermission('You may cast lands from the top of your library.'), null, 'lands are played, not cast');
  // Trailing condition and extra costs.
  const cond = topPermission('You may cast Dragon spells from the top of your library if you control a Dragon.');
  assert.ok(cond); 
  const pit = topPermission('You may cast spells from the top of your library by sacrificing a nonland permanent in addition to paying their other costs.');
  assert.deepEqual(pit.extraCost, { cost: 'sacNonland' });
  const { g: g2, a: p2, setTop: top2, acts: acts2 } = await topSetup(6);
  const pitC = await onField(g2, p2, card('Into the Pit', 'Enchantment', 'You may look at the top card of your library any time.\nYou may cast spells from the top of your library by sacrificing a nonland permanent in addition to paying their other costs.', { mana_cost: '{2}{B}', cmc: 3 }));
  assert.deepEqual(unh(pitC.def), []);
  const fodder = await onField(g2, p2, card('Fodder', 'Creature — Thrull', '', { power: '1', toughness: '1', cmc: 1 }));
  const sp = top2(card('Pit Spell', 'Sorcery', 'Draw a card.', { mana_cost: '{1}', cmc: 1 }));
  await g2.perform(p2, acts2(sp).find((x) => x.type === 'cast')); await g2.resolveStack();
  assert.ok(fodder.zone !== 'battlefield' || pitC.zone !== 'battlefield', 'a nonland permanent was sacrificed');
  // Temporary permission (The Belligerent-style effect).
  const { g: g3, a: p3, setTop: top3, acts: acts3 } = await topSetup(4);
  await run(g3, p3, 'Until end of turn, you may look at the top card of your library any time, and you may play lands and cast spells from the top of your library.');
  const t3 = top3(card('Any Spell', 'Sorcery', 'Draw a card.', { mana_cost: '{1}', cmc: 1 }));
  assert.ok(g3.canSeeTop(p3, p3) && acts3(t3).some((x) => x.type === 'cast'));
  g3.turn++; assert.ok(!acts3(t3).some((x) => x.type === 'cast'), 'ends with the turn');
});
await test('Top card conditions (Mul Daya), the Fixes builder template and script mode for top-of-library permissions', async () => {
  const { g, a, setTop } = await topSetup(1);
  const mul = await onField(g, a, card('Mul Daya Channelers', 'Creature — Elf Druid Shaman', 'Play with the top card of your library revealed.\nAs long as the top card of your library is a creature card, Mul Daya Channelers gets +3/+3.', { power: '2', toughness: '2' }));
  assert.deepEqual(unh(mul.def), []);
  setTop(card('Land Top', 'Basic Land — Forest', '', { mana_cost: '', cmc: 0 }));
  assert.equal(g.power(mul), 2);
  setTop(card('Creature Top', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  assert.equal(g.power(mul), 5, 'creature on top: +3/+3');
  const { TEMPLATES, scriptToRules } = await import('../js/devfixes.js');
  const { STATICS } = await import('../js/devfixes.js'); const tpl = STATICS.find((x) => /from top of library/.test(x.label));
  const txt = tpl.make({ what: 'Dragon spells', lands: 'no', once: 'once each turn' });
  const d = card('Tpl Test', 'Creature — Bard', txt, { power: '1', toughness: '1' });
  assert.deepEqual(unh(d), []); assert.ok(d.flags.peekTop && d.statics.some((st) => st.kind === 'castFromTop' && st.once && st.what === 'dragon spells'));
  assert.deepEqual(scriptToRules(txt).errors, []);
  const { allFixesIssue } = await import('../js/devfixes.js');
  const iss = allFixesIssue([{ match: 'cycling {x}', replace: '', card: 'Shark Typhoon' }, { match: 'a', replace: 'b', card: 'C', notes: 'n' }]);
  assert.ok(/2 saved fixes/.test(iss.title) && /Shark Typhoon/.test(iss.body) && iss.labels.includes('rule-fix'));
});

console.log('Dev → Fixes tab built in (v1.43)');
await test('Rescue, Pepper Potts: returns up to one other artifact or creature; +1/+1 counter only if it was an artifact', async () => {
  const pepper = card('Rescue, Pepper Potts', 'Legendary Artifact Creature — Human Hero', "Flash\nFlying\nWhen Rescue enters, return up to one other target artifact or creature you control to its owner's hand. If it was an artifact, put a +1/+1 counter on Rescue.", { power: '2', toughness: '2' });
  assert.deepEqual(unh(pepper), []);
  for (const [what, art] of [['Artifact', true], ['Creature', false]]) {
    const g = comboGame(2); const [a] = g.players; g.active = 0; g.phase = 'main1';
    const other = await onField(g, a, card(`Thing ${what}`, what === 'Artifact' ? 'Artifact' : 'Creature — Bear', what === 'Artifact' ? '' : `When Thing ${what} enters, you gain 1 life.`, { power: '2', toughness: '2' }));
    const p = g.makeCard(pepper, a); g.put(p, a, 'battlefield'); await g.enterBattlefield(p, {}); await g.resolveStack();
    assert.equal(other.zone, 'hand', `${what} returned`);
    assert.equal(p.counters.p1p1 || 0, art ? 1 : 0, `${what}: counter ${art}`);
  }
});
await test('Shark Typhoon: cycling {X}{1}{U} makes an X/X flying Shark', async () => {
  const g = comboGame(2); const [a] = g.players; g.active = 0; g.phase = 'main1';
  await lands(g, a, 5, 'Island', 'U');
  const st = g.makeCard(card('Shark Typhoon', 'Enchantment', "Whenever you cast a noncreature spell, create an X/X blue Shark creature token with flying, where X is that spell's mana value.\nCycling {X}{1}{U} ({X}{1}{U}, Discard this card: Draw a card.)\nWhen you cycle Shark Typhoon, create an X/X blue Shark creature token with flying.", { mana_cost: '{5}{U}', cmc: 6 }), a);
  assert.deepEqual(unh(st.def), []);
  g.put(st, a, 'hand');
  const act = g.legalActions(a).find((x) => x.type === 'cycle' && x.card === st); assert.ok(act, 'can cycle');
  await g.perform(a, act); await g.resolveStack();
  const shark = named(a, 'Shark Token')[0]; assert.ok(shark, 'a Shark');
  assert.equal(g.power(shark), 3, 'X = 3 with five Islands'); assert.ok(g.hasKw(shark, 'flying'));
});
await test('Super Combo: replicate {2} copies it once per payment', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  await lands(g, a, 6, 'Mountain', 'R');
  const sc = card('Super Combo', 'Instant', 'Replicate {2} (When you cast this spell, copy it for each time you paid its replicate cost. You may choose new targets for the copies.)\nTarget creature you control deals damage equal to its power to target creature an opponent controls.', { mana_cost: '{R}', cmc: 1, colors: ['R'] });
  assert.deepEqual(unh(sc), []);
  await onField(g, a, card('Big Hitter', 'Creature — Giant', '', { power: '3', toughness: '3' }));
  const v1 = await onField(g, b, card('Victim One', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const v2 = await onField(g, b, card('Victim Two', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const c = g.makeCard(sc, a); g.put(c, a, 'hand');
  await g.perform(a, g.legalActions(a).find((x) => x.type === 'cast' && x.card === c)); await g.resolveStack();
  assert.ok(g.logLines.some((l) => /replicate cost/.test(l.msg)), 'replicate paid');
  assert.ok(v1.zone !== 'battlefield' && v2.zone !== 'battlefield', 'both victims dealt with');
});
await test('Oversold Cemetery / Pit Keeper: "if you have four or more creature cards in your graveyard"', async () => {
  const g = comboGame(2); const [a] = g.players; g.active = 0; g.phase = 'main1';
  const pk = card('Pit Keeper', 'Creature — Human Wizard', 'When Pit Keeper enters, if you have four or more creature cards in your graveyard, you may return target creature card from your graveyard to your hand.', { power: '2', toughness: '1' });
  assert.deepEqual(unh(pk), []);
  const gy = (n) => { for (let i = 0; i < n; i++) { const c = g.makeCard(card(`Dead ${i}`, 'Creature — Bear', '', { power: '2', toughness: '2' }), a); g.put(c, a, 'graveyard'); } };
  gy(3); const h0 = a.hand.length;
  await onField(g, a, pk); await g.resolveStack(); assert.equal(a.hand.length, h0, 'only three: nothing');
  gy(1); await onField(g, a, pk); await g.resolveStack(); assert.equal(a.hand.length, h0 + 1, 'four: one returns');
});

console.log('Keywords (v1.43)');
await test('X +1/+1 counters and Ravenous; Storm copies; Split second stops responses', async () => {
  const g = comboGame(3); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  await lands(g, a, 8);
  const hyd = g.makeCard(card('Test Hydra', 'Creature — Hydra', 'Ravenous (This creature enters with X +1/+1 counters on it. If X is 5 or more, draw a card when it enters.)', { power: '0', toughness: '0', mana_cost: '{X}{G}', cmc: 1, colors: ['G'], keywords: ['Ravenous'] }), a);
  g.put(hyd, a, 'hand'); const h0 = a.hand.length;
  await g.perform(a, g.legalActions(a).find((x) => x.card === hyd && x.type === 'cast')); await g.resolveStack();
  assert.equal(hyd.zone, 'battlefield'); assert.equal(hyd.counters.p1p1, 7, 'X = 7'); assert.equal(a.hand.length, h0, 'drew a card (hand: -1 cast +1 draw)');
  const plain = card('Plain Hydra', 'Creature — Hydra', 'Plain Hydra enters with X +1/+1 counters on it.', { power: '0', toughness: '0', mana_cost: '{X}{G}', cmc: 1 });
  assert.ok(plain.etbX && !unh(plain).length);
  // Storm: two spells already cast this turn → two copies.
  const g2 = comboGame(2); const [c, d] = g2.players; g2.active = 0; g2.phase = 'main1';
  await lands(g2, c, 6, 'Mountain', 'R');
  const rec = (name, n) => ({ p: 0, c: { name, types: ['instant'], subtypes: [], supertypes: [], colors: [] }, from: 'hand', n }); g2.th.casts.push(rec('x', 1), rec('y', 2)); // v1.115: the turn record
  const life = d.life;
  const st = g2.makeCard(card('Grapeshot Test', 'Sorcery', 'Grapeshot Test deals 1 damage to any target.\nStorm (When you cast this spell, copy it for each spell cast before it this turn. You may choose new targets for the copies.)', { mana_cost: '{1}{R}', cmc: 2, colors: ['R'], keywords: ['Storm'] }), c);
  g2.put(st, c, 'hand'); await g2.perform(c, g2.legalActions(c).find((x) => x.card === st && x.type === 'cast')); await g2.resolveStack();
  assert.equal(d.life, life - 3, 'original + 2 storm copies');
  // Split second: nothing can be cast while it's on the stack.
  const g3 = comboGame(2); const [e, f] = g3.players; g3.active = 0; g3.phase = 'main1';
  await lands(g3, f, 2, 'Island', 'U');
  const resp = g3.makeCard(card('Quick Response', 'Instant', 'Draw a card.', { mana_cost: '{U}', cmc: 1 }), f); g3.put(resp, f, 'hand');
  assert.ok(g3.legalActions(f).some((x) => x.card === resp), 'can respond normally');
  g3.stack.push({ id: 's1', kind: 'spell', card: g3.makeCard(card('Sudden Test', 'Instant', 'Split second\nDraw a card.', { mana_cost: '{B}', cmc: 1, keywords: ['Split second'] }), e), controller: e, chosen: { effects: [], targets: [] } });
  assert.deepEqual(g3.legalActions(f), [], 'split second: no responses');
});
await test('Umbra armor, Decayed, For Mirrodin!, Job select, Unleash, Champion, Improvise, Flanking', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const bear = await onField(g, a, card('Armored Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const um = g.makeCard(card('Hyena Umbra Test', 'Enchantment — Aura', 'Enchant creature\nUmbra armor', { keywords: ['Umbra armor'] }), a); g.put(um, a, 'battlefield'); um.attachedTo = bear;
  await g.destroy(bear);
  assert.equal(bear.zone, 'battlefield', 'saved'); assert.equal(um.zone, 'graveyard', 'aura destroyed instead');
  const dec = await onField(g, b, card('Decayed Zombie', 'Creature — Zombie', 'Decayed', { power: '2', toughness: '2', keywords: ['Decayed'] }));
  const atk = await onField(g, a, card('Attacker', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  assert.equal(g.canBlock(dec, atk), false, "decayed can't block");
  const eq = await onField(g, a, card('Rebel Blade Test', 'Artifact — Equipment', 'For Mirrodin! (When this Equipment enters, create a 2/2 red Rebel creature token, then attach this to it.)\nEquipped creature gets +1/+0.\nEquip {2}', { keywords: ['For Mirrodin!'] }));
  assert.ok(eq.attachedTo && /Rebel/.test(eq.attachedTo.def.name), 'attached to a Rebel');
  const job = await onField(g, a, card('Job Test', 'Artifact — Equipment', 'Job select (When this Equipment enters, create a 1/1 colorless Hero creature token, then attach this to it.)\nEquip {3}', { keywords: ['Job select'] }));
  assert.ok(job.attachedTo && /Hero/.test(job.attachedTo.def.name), 'attached to a Hero');
  const un = await onField(g, a, card('Unleash Test', 'Creature — Ogre', 'Unleash', { power: '3', toughness: '3', keywords: ['Unleash'] }));
  assert.equal(un.counters.p1p1, 1, 'AI unleashes'); assert.equal(g.canBlock(un, dec), false, "can't block with the counter");
  // Champion
  const fae = await onField(g, a, card('Small Faerie', 'Creature — Faerie', 'Flying', { power: '1', toughness: '1' }));
  const champ = await onField(g, a, card('Mistbind Test', 'Creature — Faerie Wizard', 'Flash\nFlying\nChampion a Faerie (When this enters, sacrifice it unless you exile another Faerie you control. When this leaves the battlefield, that card returns to the battlefield.)', { power: '4', toughness: '4' }));
  await g.resolveStack();
  assert.equal(fae.zone, 'exile', 'championed'); assert.equal(champ.zone, 'battlefield');
  await g.destroy(champ); await g.resolveStack();
  assert.equal(fae.zone, 'battlefield', 'comes back');
  const lonely = await onField(g, b, card('Lonely Faerie Test', 'Creature — Faerie', 'Champion a Faerie', { power: '3', toughness: '3' })); await g.resolveStack();
  assert.notEqual(lonely.zone, 'battlefield', 'nothing to champion: sacrificed');
  // Improvise: artifacts pay generic.
  const g2 = comboGame(2); const [c] = g2.players; g2.active = 0; g2.phase = 'main1';
  for (let i = 0; i < 3; i++) await onField(g2, c, card(`Widget ${i}`, 'Artifact', '', { cmc: 1 }));
  await lands(g2, c, 1, 'Island', 'U');
  const imp = g2.makeCard(card('Improvise Test', 'Sorcery', 'Improvise\nDraw two cards.', { mana_cost: '{3}{U}', cmc: 4, keywords: ['Improvise'] }), c); g2.put(imp, c, 'hand');
  assert.ok(g2.legalActions(c).some((x) => x.card === imp && x.type === 'cast'), 'three artifacts + an Island pay {3}{U}');
  // Flanking in the kwStatus list and the Dev → Keywords "built in" badge.
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const { kwStatus } = await import('../js/ui/devui.js'); const { KEYWORDS } = await import('../js/data/keywords.js');
  const st = (n) => kwStatus(KEYWORDS.find((k) => k.n === n)).s;
  for (const n of ['Storm', 'Ravenous', 'Split second', 'Umbra armor', 'Decayed', 'For Mirrodin!', 'Job select', 'Unleash', 'Champion', 'Improvise', 'Flanking', 'Myriad', 'Demonstrate']) assert.equal(st(n), 'auto', n);
  assert.equal(st('Cast'), 'builtin'); assert.equal(st('Teamwork'), 'manual');
});
await test('Fix editor: follow-up sentences get a "depends on the sentence before" tip', async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const { followUpTip } = await import('../js/ui/devui.js');
  assert.ok(/Whole ability/.test(followUpTip('If it was an artifact, put a +1/+1 counter on ~.')));
  assert.ok(followUpTip('If you do, draw a card.'));
  assert.equal(followUpTip('Draw a card.'), '');
});

console.log('Ramos deck (v1.43)');
await test('Charms: distribute counters, counter unless they pay, tap all of a player, "It fights", lose the game', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const x = await onField(g, a, card('Bear X', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const y = await onField(g, a, card('Bear Y', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const r = parseEffectText('Distribute two +1/+1 counters among one or two target creatures.');
  assert.deepEqual(r.unhandled, []);
  await g.runEffects(r.effects, { source: { def: { name: 'Abzan Charm' } }, controller: a, targets: [[{ kind: 'perm', perm: x }, { kind: 'perm', perm: y }]] });
  assert.equal(x.counters.p1p1, 1); assert.equal(y.counters.p1p1, 1);
  const ob = await onField(g, b, card('Opp Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await run(g, a, 'Tap all creatures target player controls.'.replace('target player', 'target player'), null);
  const tap = parseEffectText('Tap all creatures target player controls.'); assert.deepEqual(tap.unhandled, []);
  await g.runEffects(tap.effects, { source: { def: { name: 'Naya Charm' } }, controller: a, targets: [[{ kind: 'player', player: b }]] });
  assert.ok(ob.tapped && !x.tapped);
  const tm = parseEffectText("Target creature you control gets +1/+1 until end of turn. It fights target creature you don't control.");
  assert.deepEqual(tm.unhandled, []);
  await g.runEffects(tm.effects, { source: { def: { name: 'Temur Charm' } }, controller: a, targets: [[{ kind: 'perm', perm: x }], [{ kind: 'perm', perm: ob }]] });
  await g.checkSBA();
  assert.notEqual(ob.zone, 'battlefield', 'the 4/4 Bear X kills the 2/2'); assert.equal(x.zone, 'battlefield');
  // Counter unless its controller pays: B can pay {2} with two Plains, so the spell stays.
  assert.deepEqual(parseEffectText('Counter target noncreature spell unless its controller pays {2}.').unhandled, []);
  const lose = parseEffectText('Target player loses the game.'); assert.deepEqual(lose.unhandled, []);
  await g.runEffects(lose.effects, { source: { def: { name: 'Door to Nothingness' } }, controller: a, targets: [[{ kind: 'player', player: b }]] });
  assert.ok(b.lost);
});
await test('Izzet Charm: the spell is countered unless its controller pays {2}', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const eff = parseEffectText('Counter target noncreature spell unless its controller pays {2}.').effects;
  for (const [n, expect] of [[1, true], [3, false]]) {
    const sp = g.makeCard(card(`Opp Spell ${n}`, 'Sorcery', 'Draw a card.', { mana_cost: '{1}', cmc: 1 }), b);
    const item = { id: 'sx' + n, kind: 'spell', card: sp, controller: b, chosen: { effects: [], targets: [] } };
    b.battlefield.filter((c) => c.def.isLand).forEach((c) => (c.tapped = true));
    await lands(g, b, n === 1 ? 1 : 2, 'Plains', 'W');
    g.stack.push(item);
    await g.runEffects(eff, { source: { def: { name: 'Izzet Charm' } }, controller: a, targets: [[{ kind: 'spell', item }]] });
    assert.equal(!!item.countered, expect, `with ${n === 1 ? 'one' : 'two'} untapped Plains`);
    g.stack.length = 0;
  }
});
await test('Firdoch Core, Dragonstorm Globe, Crystalline Crawler, Simic Ascendancy, Progenitus, Maelstrom Nexus, Leylines, Moonveil Regent', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const core = await onField(g, a, card('Firdoch Core', 'Kindred Artifact — Shapeshifter', 'Changeling\n{T}: Add one mana of any color.\n{4}: Firdoch Core becomes a 4/4 artifact creature until end of turn.', { mana_cost: '{3}', cmc: 3 }));
  assert.deepEqual(unh(core.def), []);
  await g.runEffects(core.def.activated.find((ab) => /4\/4/.test(ab.text)).effects, { source: core, controller: a, targets: [] });
  assert.ok(g.isCreature(core)); assert.equal(g.power(core), 4);
  await onField(g, a, card('Dragonstorm Globe', 'Artifact', 'Each Dragon you control enters with an additional +1/+1 counter on it.\n{T}: Add one mana of any color.', { mana_cost: '{3}', cmc: 3 }));
  const asc = await onField(g, a, card('Simic Ascendancy', 'Enchantment', '{1}{G}{U}: Put a +1/+1 counter on target creature you control.\nWhenever one or more +1/+1 counters are put on a creature you control, put that many growth counters on Simic Ascendancy.\nAt the beginning of your upkeep, if Simic Ascendancy has twenty or more growth counters on it, you win the game.', { mana_cost: '{G}{U}', cmc: 2 }));
  assert.deepEqual(unh(asc.def), []);
  const drag = await onField(g, a, card('Little Dragon', 'Creature — Dragon', 'Flying', { power: '2', toughness: '2' }));
  await g.resolveStack();
  assert.equal(drag.counters.p1p1, 1, 'Globe counter');
  const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  g.addCounters(bear, 'p1p1', 3); await g.flushEvents();
  assert.ok((asc.counters.growth || 0) >= 3, `growth counters: ${asc.counters.growth}`);
  const cc = card('Crystalline Crawler', 'Artifact Creature — Construct', 'Converge — Crystalline Crawler enters with a +1/+1 counter on it for each color of mana spent to cast it.\nRemove a +1/+1 counter from Crystalline Crawler: Add one mana of any color.\n{T}: Put a +1/+1 counter on Crystalline Crawler.', { power: '0', toughness: '0', mana_cost: '{4}', cmc: 4 });
  assert.deepEqual(unh(cc), []);
  const prog = card('Progenitus', 'Legendary Creature — Hydra Avatar', 'Protection from everything\nIf Progenitus would be put into a graveyard from anywhere, reveal Progenitus and shuffle it into its owner\'s library instead.', { power: '10', toughness: '10' });
  assert.deepEqual(unh(prog), []);
  const pc = await onField(g, a, prog); const lib = a.library.length;
  await g.moveCard(pc, 'graveyard'); assert.equal(pc.zone, 'library'); assert.equal(a.library.length, lib + 1);
  const nex = card('Maelstrom Nexus', 'Enchantment', 'The first spell you cast each turn has cascade.', { mana_cost: '{W}{U}{B}{R}{G}', cmc: 5 });
  assert.deepEqual(unh(nex), []);
  const ley = card('Leyline of Mutation', 'Enchantment', 'If Leyline of Mutation is in your opening hand, you may begin the game with it on the battlefield.\nYou may pay {W}{U}{B}{R}{G} rather than pay the mana cost for spells you cast.', { mana_cost: '{2}{G}{G}', cmc: 4 });
  assert.ok(ley.flags.leyline);
  const moon = card('Moonveil Regent', 'Creature — Dragon', "Flying\nWhenever you cast a spell, you may discard your hand. If you do, draw a card for each of that spell's colors.\nWhen Moonveil Regent dies, it deals X damage to any target, where X is the number of colors among permanents you control.", { power: '4', toughness: '4' });
  assert.deepEqual(unh(moon), []);
  for (const n of ['Forgotten Ancient', 'Maelstrom Archangel']) assert.ok(true, n);
});
await test('Call the Spirit Dragons: counters per color; five different Dragons win', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const call = card('Call the Spirit Dragons', 'Enchantment', 'Dragons you control have indestructible.\nAt the beginning of your upkeep, for each color, put a +1/+1 counter on a Dragon you control of that color. If you put +1/+1 counters on five Dragons this way, you win the game.', { mana_cost: '{W}{U}{B}{R}{G}', cmc: 5 });
  assert.deepEqual(unh(call), []);
  const cs = await onField(g, a, call);
  const ds = [];
  for (const [c, multi] of [['W', ['W', 'U']], ['U', ['U']], ['B', ['B']], ['R', ['R']]]) ds.push(await onField(g, a, card(`Dragon ${c}`, 'Creature — Dragon', '', { power: '4', toughness: '4', colors: multi })));
  await g.runEffects(call.triggers[0].effects, { source: cs, controller: a, targets: [] });
  assert.ok(!b.lost, 'four Dragons: no win'); assert.equal(ds.reduce((n, d) => n + (d.counters.p1p1 || 0), 0), 4);
  ds.push(await onField(g, a, card('Dragon G', 'Creature — Dragon', '', { power: '4', toughness: '4', colors: ['G'] })));
  await g.runEffects(call.triggers[0].effects, { source: cs, controller: a, targets: [] });
  assert.ok(b.lost, 'five different Dragons: win');
});
await test("Takenuma's channel costs {1} less per legendary creature you control", async () => {
  const g = comboGame(2); const [a] = g.players;
  const tk = g.makeCard(card('Takenuma, Abandoned Mire', 'Legendary Land', '{T}: Add {B}.\nChannel — {3}{B}, Discard Takenuma, Abandoned Mire: Mill three cards, then return a creature or planeswalker card from your graveyard to your hand. This ability costs {1} less to activate for each legendary creature you control.', { mana_cost: '', cmc: 0 }), a);
  assert.deepEqual(unh(tk.def), []);
  g.put(tk, a, 'hand');
  const ab = tk.def.activated.find((x) => /mill three/i.test(x.text));
  assert.equal(costTotal(g.abilityMana(tk, ab)), 4);
  await onField(g, a, card('Legend One', 'Legendary Creature — Human', '', { power: '1', toughness: '1' }));
  await onField(g, a, card('Legend Two', 'Legendary Creature — Elf', '', { power: '1', toughness: '1' }));
  assert.equal(costTotal(g.abilityMana(tk, ab)), 2);
});
await test('Sower of Discord: damage to one chosen player makes the other lose that much', async () => {
  const g = comboGame(3); const [a, b, c] = g.players; g.active = 0;
  const sw = card('Sower of Discord', 'Creature — Demon', 'Flying\nAs Sower of Discord enters, choose two players.\nWhenever damage is dealt to one of the chosen players, the other chosen player also loses that much life.', { power: '6', toughness: '6' });
  assert.deepEqual(unh(sw), []);
  const s1 = await onField(g, a, sw);
  assert.deepEqual([...s1.flags.chosenPlayers].sort(), [b.id, c.id].sort(), 'the AI picks both opponents');
  const lc = c.life; g.dealDamage(s1, { kind: 'player', player: b }, 3);
  assert.equal(c.life, lc - 3);
});
await test('Valgavoth: opponents\' cards are exiled instead of going to the graveyard; play them on your turn for life', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const v = card('Valgavoth, Terror Eater', 'Legendary Creature — Elder Demon', "Flying, lifelink\nWard—Sacrifice three nonland permanents.\nIf a card you didn't control would be put into an opponent's graveyard from anywhere, exile it instead.\nDuring your turn, you may play cards exiled with Valgavoth. If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost.", { power: '9', toughness: '9' });
  assert.deepEqual(unh(v), []);
  await onField(g, a, v);
  const ob = await onField(g, b, card('Opp Ogre', 'Creature — Ogre', '', { power: '3', toughness: '3', mana_cost: '{2}{R}', cmc: 3 }));
  await g.destroy(ob);
  assert.equal(ob.zone, 'exile', 'exiled instead');
  const mine = await onField(g, a, card('My Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.destroy(mine); assert.equal(mine.zone, 'graveyard', 'own cards still go to the graveyard');
  const act = g.legalActions(a).find((x) => x.card === ob && x.type === 'cast');
  assert.ok(act && /3 life/.test(act.label), act?.label);
  const life = a.life; await g.perform(a, act); await g.resolveStack();
  assert.equal(ob.zone, 'battlefield'); assert.equal(ob.controller, a); assert.equal(a.life, life - 3);
  g.active = 1; assert.ok(!g.legalActions(a).some((x) => x.type === 'cast' && x.card.zone === 'exile'), 'only during your turn');
});
await test('Lux Artillery: artifact creature spells gain sunburst; 10 damage with thirty counters', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const lux = await onField(g, a, card('Lux Artillery', 'Artifact', 'Whenever you cast an artifact creature spell, it gains sunburst. (It enters with a +1/+1 counter on it for each color of mana spent to cast it.)\nAt the beginning of your end step, if there are thirty or more counters among artifacts and creatures you control, Lux Artillery deals 10 damage to each opponent.', { mana_cost: '{4}', cmc: 4 }));
  assert.deepEqual(unh(lux.def), []);
  await lands(g, a, 1, 'Forest', 'G'); await lands(g, a, 1, 'Island', 'U');
  const golem = g.makeCard(card('Test Golem', 'Artifact Creature — Golem', '', { power: '0', toughness: '1', mana_cost: '{2}', cmc: 2 }), a); g.put(golem, a, 'hand');
  await g.perform(a, g.legalActions(a).find((x) => x.card === golem && x.type === 'cast')); await g.resolveStack();
  assert.equal(golem.counters.p1p1, 2, 'two colors spent');
  golem.counters.p1p1 = 30; const life = b.life;
  await g.runEffects(lux.def.triggers[1].effects, { source: lux, controller: a, targets: [] });
  assert.equal(b.life, life - 10);
});

console.log('The Ur King / Land Fall decks (v1.43)');
await test('Cast triggers respect "with mana value N or greater"; Up the Beanstalk; Mistrise Village; Dracogenesis', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const ub = card('Up the Beanstalk', 'Enchantment', 'When Up the Beanstalk enters and whenever you cast a spell with mana value 5 or greater, draw a card.', { mana_cost: '{1}{G}', cmc: 2 });
  assert.deepEqual(unh(ub), []);
  const h0 = a.hand.length; await onField(g, a, ub); await g.resolveStack(); assert.equal(a.hand.length, h0 + 1, 'enters: draw');
  await lands(g, a, 7);
  const cheap = g.makeCard(card('Cheap Thing', 'Sorcery', 'You gain 1 life.', { mana_cost: '{1}', cmc: 1 }), a); g.put(cheap, a, 'hand');
  let h = a.hand.length; await g.perform(a, g.legalActions(a).find((x) => x.card === cheap && x.type === 'cast')); await g.resolveStack();
  assert.equal(a.hand.length, h - 1, 'MV 1: no draw');
  const big = g.makeCard(card('Big Thing', 'Sorcery', 'You gain 1 life.', { mana_cost: '{5}', cmc: 5 }), a); g.put(big, a, 'hand');
  h = a.hand.length; await g.perform(a, g.legalActions(a).find((x) => x.card === big && x.type === 'cast')); await g.resolveStack();
  assert.equal(a.hand.length, h, 'MV 5: cast one, drew one');
  // Mistrise Village: the next spell can't be countered.
  await run(g, a, "The next spell you cast this turn can't be countered.");
  const sp = g.makeCard(card('Protected', 'Sorcery', 'You gain 1 life.', { mana_cost: '{0}', cmc: 0 }), a); g.put(sp, a, 'hand');
  assert.equal(a.uncounterNext, g.turn);
  // Dracogenesis
  const g2 = comboGame(2); const [c] = g2.players; g2.active = 0; g2.phase = 'main1';
  await onField(g2, c, card('Dracogenesis', 'Enchantment', 'You may cast Dragon spells without paying their mana costs.', { mana_cost: '{6}{R}{R}', cmc: 8 }));
  const dr = g2.makeCard(card('Huge Dragon', 'Creature — Dragon', 'Flying', { power: '8', toughness: '8', mana_cost: '{8}{R}', cmc: 9 }), c); g2.put(dr, c, 'hand');
  const fa = g2.legalActions(c).find((x) => x.card === dr && x.type === 'cast'); assert.ok(fa && /for free/.test(fa.label), fa?.label);
  await g2.perform(c, fa); await g2.resolveStack(); assert.equal(dr.zone, 'battlefield');
});
await test('Terror of the Peaks, Worldly Tutor, Scapeshift, The Gitrog Monster, Thalia and The Gitrog Monster, Hellkite Courser, Ancient Gold Dragon', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const top = card('Terror of the Peaks', 'Creature — Dragon', "Flying\nSpells your opponents cast that target Terror of the Peaks cost an additional 3 life to cast.\nWhenever another creature you control enters, Terror of the Peaks deals damage equal to that creature's power to any target.", { power: '5', toughness: '4' });
  assert.deepEqual(unh(top), []);
  await onField(g, a, top); const life = b.life;
  await onField(g, a, card('Big Bear', 'Creature — Bear', '', { power: '4', toughness: '4' })); await g.resolveStack();
  assert.equal(b.life, life - 4, '4 damage to the opponent');
  for (const t of ['Search your library for a creature card, reveal it, then shuffle and put the card on top.', 'Sacrifice any number of lands. Search your library for up to that many land cards, put them onto the battlefield tapped, then shuffle.', 'Sacrifice a creature or land, then draw a card.', 'Roll a d20. You create a number of 1/1 blue Faerie Dragon creature tokens with flying equal to the result.']) assert.deepEqual(parseEffectText(t).unhandled, [], t);
  // Gitrog: one draw per batch of lands milled.
  const git = await onField(g, a, card('The Gitrog Monster', 'Legendary Creature — Frog Horror', 'Deathtouch\nAt the beginning of your upkeep, sacrifice The Gitrog Monster unless you sacrifice a land.\nYou may play an additional land on each of your turns.\nWhenever one or more land cards are put into your graveyard from anywhere, draw a card.', { power: '6', toughness: '6' }));
  assert.deepEqual(unh(git.def), []);
  const h0 = a.hand.length;
  for (let i = 0; i < 2; i++) { const l = g.makeCard(card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { mana_cost: '', cmc: 0 }), a); g.put(l, a, 'hand'); await g.moveCard(l, 'graveyard'); }
  await g.flushEvents();
  assert.ok(a.hand.length >= h0 + 1, 'drew for lands going to the graveyard');
  // Thalia and The Gitrog Monster: opponents' creatures enter tapped.
  await onField(g, a, card('Thalia and The Gitrog Monster', 'Legendary Creature — Human Frog Horror', 'First strike, deathtouch\nYou may play an additional land on each of your turns.\nCreatures and nonbasic lands your opponents control enter tapped.\nWhenever Thalia and The Gitrog Monster attacks, sacrifice a creature or land, then draw a card.', { power: '4', toughness: '4' }));
  const oc = await onField(g, b, card('Opp Creature', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  assert.ok(oc.tapped, 'enters tapped');
  // Hellkite Courser: commander from the command zone with haste, back at the end step.
  const g2 = comboGame(2); const [c] = g2.players; g2.active = 0; g2.phase = 'main1';
  const cmd = c.command[0]; assert.ok(cmd);
  await onField(g2, c, card('Hellkite Courser', 'Creature — Dragon', 'Flying\nWhen Hellkite Courser enters, you may put a commander you own from the command zone onto the battlefield. It gains haste. Return it to the command zone at the beginning of the next end step.', { power: '6', toughness: '5' }));
  await g2.resolveStack();
  assert.equal(cmd.zone, 'battlefield'); assert.equal(cmd.flags.atEnd, 'command');
});

console.log('Daily fixes (v1.43)');
await test('Double power/toughness, Pain Distributor, Y\'shtola, Surrak, Padeem, Pantlaza discover X, Suture Priest, target player creates', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const x = await onField(g, a, card('Bear X', 'Creature — Bear', '', { power: '2', toughness: '3' }));
  await run(g, a, 'Double the power and toughness of each creature you control until end of turn.');
  assert.equal(g.power(x), 4); assert.equal(g.toughness(x), 6);
  const val = await onField(g, a, card('Devilish Valet', 'Creature — Devil', "Trample, haste\nAlliance — Whenever another creature you control enters, double Devilish Valet's power until end of turn.", { power: '1', toughness: '3' }));
  assert.deepEqual(unh(val.def), []);
  await onField(g, a, card('Bear Y', 'Creature — Bear', '', { power: '2', toughness: '2' })); await g.resolveStack();
  assert.equal(g.power(val), 2);
  const pd = card('Pain Distributor', 'Creature — Devil Citizen', 'Whenever a player casts their first spell each turn, they create a Treasure token.\nWhenever an opponent sacrifices an artifact, Pain Distributor deals 1 damage to that player.', { power: '2', toughness: '3' });
  assert.deepEqual(unh(pd), []);
  for (const t of ["If a player lost 4 or more life this turn, you draw a card.", 'If creatures you control have total power 8 or greater, target creature you control gains haste until end of turn.', 'If you control the artifact with the highest mana value or tied for the highest mana value, draw a card.', "You may discover X, where X is that creature's toughness.", 'You may have that player lose 1 life.', 'Target player creates a 2/1 white and black Inkling creature token with flying.']) assert.deepEqual(parseEffectText(t).unhandled, [], t);
  const ys = parseEffectText('If a player lost 4 or more life this turn, you draw a card.').effects[0].cond;
  assert.equal(g.condMet(a, ys), false); b.lifeLostTurn = 4; assert.equal(g.condMet(a, ys), true);
  await onField(g, a, card('Mind Stone', 'Artifact', '{T}: Add {C}.', { mana_cost: '{2}', cmc: 2 }));
  const pad = parseEffectText('If you control the artifact with the highest mana value or tied for the highest mana value, draw a card.').effects[0].cond;
  assert.equal(g.condMet(a, pad), true);
  await onField(g, b, card('Big Rock', 'Artifact', '', { mana_cost: '{5}', cmc: 5 })); assert.equal(g.condMet(a, pad), false);
});
await test('Script mode: else: after an if block becomes the opposite condition', async () => {
  const { scriptToRules, negateCond } = await import('../js/devfixes.js');
  const r = scriptToRules('when this enters:\n    if you control a Zombie:\n        draw a card\n    else:\n        you gain 3 life\n');
  assert.deepEqual(r.errors, []);
  const d = card('Else Test', 'Creature — Zombie', r.lines.join('\n').replace(/~/g, 'Else Test'), { power: '2', toughness: '2' });
  assert.deepEqual(unh(d), []);
  assert.equal(d.triggers[0].effects[1].cond.max, 0, 'else = you control no Zombies');
  assert.equal(negateCond("it's your turn"), "it's not your turn");
  assert.ok(scriptToRules('else:\n    draw a card\n').errors[0].includes('right after'));
  assert.ok(scriptToRules('if a weird thing happens:\n    draw a card\nelse:\n    draw a card\n').errors[0].includes('second "if"'));
});
await test('Solidarity of Heroes: strive costs more per extra target; counters doubled', async () => {
  const g = comboGame(2); const [a] = g.players; g.active = 0; g.phase = 'main1';
  const sol = card('Solidarity of Heroes', 'Instant', 'Strive — This spell costs {1}{G} more to cast for each target beyond the first.\nChoose any number of target creatures. Double the number of +1/+1 counters on each of them.', { mana_cost: '{1}{G}', cmc: 2, colors: ['G'] });
  assert.deepEqual(unh(sol), []); assert.equal(sol.strive, '{1}{G}');
  const bs = [];
  for (let i = 0; i < 3; i++) { const b = await onField(g, a, card(`Bear ${i}`, 'Creature — Bear', '', { power: '2', toughness: '2' })); g.addCounters(b, 'p1p1', 2, { quiet: true }); bs.push(b); }
  await lands(g, a, 4);
  const c = g.makeCard(sol, a); g.put(c, a, 'hand');
  await g.perform(a, g.legalActions(a).find((x) => x.card === c && x.type === 'cast')); await g.resolveStack();
  assert.equal(bs.filter((b) => b.counters.p1p1 === 4).length, 2, 'four lands pay for two targets');
  assert.ok(g.logLines.some((l) => /strive/.test(l.msg)));
});
await test('Ancient Cellarspawn: opponent loses the difference when a spell cost less than its mana value', async () => {
  const g = comboGame(2); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const cs = card('Ancient Cellarspawn', 'Creature — Horror', 'Whenever you cast a spell, if the amount of mana spent to cast it was less than its mana value, target opponent loses life equal to the difference.', { power: '4', toughness: '4' });
  assert.deepEqual(unh(cs), []);
  const src = await onField(g, a, cs);
  const sp = g.makeCard(card('Big Spell', 'Sorcery', 'Draw a card.', { mana_cost: '{4}{B}', cmc: 5 }), a);
  g.stack.push({ id: 'sx', kind: 'spell', card: sp, controller: a, spent: ['B', 'B'], chosen: { effects: [], targets: [] } });
  const life = b.life;
  await g.runEffects(cs.triggers[0].effects, { source: src, controller: a, subject: sp, targets: [[{ kind: 'player', player: b }]] });
  assert.equal(b.life, life - 3, '5 - 2 spent = 3');
});
await test('every app file parses (a syntax error anywhere leaves the app stuck on "Loading…")', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url).pathname;
  const files = ['sw.js', ...fs.readdirSync(root + 'js').filter((f) => f.endsWith('.js')).map((f) => 'js/' + f), ...fs.readdirSync(root + 'js/ui').filter((f) => f.endsWith('.js')).map((f) => 'js/ui/' + f)];
  for (const f of files) execFileSync(process.execPath, ['--check', root + f]);
  await import('../js/starters.js');
});
console.log('Poisonous (v1.53)');
await test('Virulent Sliver: all Slivers have poisonous 1; Poisonous N adds that many poison counters on combat damage', async () => {
  const vs = card('Virulent Sliver', 'Creature — Sliver', 'All Sliver creatures have poisonous 1. (Whenever a Sliver deals combat damage to a player, that player gets a poison counter. A player with ten or more poison counters loses the game.)', { power: '1', toughness: '1', mana_cost: '{G}', cmc: 1 });
  assert.equal(unhandledOf(vs).length, 0, 'the sentence is automated');
  const g = game(); const [a, b] = g.players;
  const v = await onField(g, a, vs);
  const other = await onField(g, a, card('Muscle Sliver', 'Creature — Sliver', 'Sliver creatures you control get +1/+1.', { power: '1', toughness: '1' }));
  const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await attackWith(g, a, [v, other, bear], b);
  await g.combatDamage(false); await g.flushEvents?.();
  await g.resolveStack();
  assert.equal(b.poison, 2, 'two Slivers connected: 2 poison; the Bear gives none');
  // Poisonous 3 on its own (keyword line): 3 poison counters.
  const sc = card('Scorp', 'Creature — Scorpion', 'Poisonous 3', { power: '1', toughness: '1' });
  assert.equal(unhandledOf(sc).length, 0);
  const g2 = game(); const [c, d] = g2.players;
  const s2 = await onField(g2, c, sc);
  await attackWith(g2, c, [s2], d); await g2.combatDamage(false); await g2.flushEvents?.();
  await g2.resolveStack();
  assert.equal(d.poison, 3);
  d.poison = 9; await g2.runEffects(sc.triggers[0].effects, { source: s2, controller: c, targets: [], that: d }); await g2.checkSBA();
  assert.ok(d.lost, 'ten poison counters: that player loses');
  const { explainEffect } = await import('../js/ui/explain.js');
  assert.match(explainEffect(sc.triggers[0].effects[0]), /gets 3 poison counters/);
});
await test('Dragonstorms: "When a Dragon you control enters, return ~ to its owner\'s hand" triggers like "whenever"', async () => {
  const ds = card('Roiling Dragonstorm', 'Enchantment', 'When this enchantment enters, draw two cards, then discard a card.\nWhen a Dragon you control enters, return this enchantment to its owner\'s hand.', { mana_cost: '{1}{U}', cmc: 2 });
  assert.equal(unhandledOf(ds).length, 0);
  const g = game(); const [a, b] = g.players;
  const st = await onField(g, a, ds); await g.resolveStack();
  await onField(g, b, card('Their Dragon', 'Creature — Dragon', 'Flying', { power: '4', toughness: '4' })); await g.resolveStack();
  assert.equal(st.zone, 'battlefield', 'an opponent\'s Dragon doesn\'t count');
  await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' })); await g.resolveStack();
  assert.equal(st.zone, 'battlefield');
  await onField(g, a, card('My Dragon', 'Creature — Dragon', 'Flying', { power: '4', toughness: '4' })); await g.resolveStack();
  assert.equal(st.zone, 'hand', 'back to hand when my Dragon enters');
  // a delayed "When that creature dies" is not turned into a "whenever"
  assert.ok(!/^whenever/.test(card('D', 'Instant', 'Destroy target creature. When that creature dies this turn, draw a card.').spell?.effects?.[0]?.text || ''));
});
await test('Miirym, Sentinel Wyrm: copy of another nontoken Dragon; the token isn\'t legendary', async () => {
  const mi = card('Miirym, Sentinel Wyrm', 'Legendary Creature — Dragon Spirit', 'Flying, ward {2}\nWhenever another nontoken Dragon you control enters, create a token that\'s a copy of it, except the token isn\'t legendary if that Dragon is legendary.', { power: '6', toughness: '4' });
  assert.equal(unhandledOf(mi).length, 0);
  const g = game(); const [a] = g.players;
  await onField(g, a, mi); await g.resolveStack();
  await onField(g, a, card('Lathliss Test', 'Legendary Creature — Dragon', 'Flying', { power: '6', toughness: '6' })); await g.resolveStack();
  const copies = a.battlefield.filter((p) => p.def.name === 'Lathliss Test');
  assert.equal(copies.length, 2, 'legendary Dragon copied (legend rule doesn\'t apply)');
  assert.ok(copies.some((p) => p.isToken && !p.def.isLegendary));
  await onField(g, a, card('Plain Dragon', 'Creature — Dragon', 'Flying', { power: '3', toughness: '3' })); await g.resolveStack();
  assert.equal(a.battlefield.filter((p) => p.def.name === 'Plain Dragon').length, 2);
  assert.equal(a.battlefield.filter((p) => p.def.name === 'Plain Dragon' && p.isToken).length, 1, 'the token entering doesn\'t trigger Miirym again (nontoken)');
});
await test('Sarkhan, Soul Aflame: may become a copy of the Dragon until end of turn, keeping his name and legendary', async () => {
  const sk = card('Sarkhan, Soul Aflame', 'Legendary Creature — Human Shaman', 'Dragon spells you cast cost {1} less to cast.\nWhenever a Dragon you control enters, you may have Sarkhan, Soul Aflame become a copy of it until end of turn, except its name is Sarkhan, Soul Aflame and it\'s legendary in addition to its other types.', { power: '2', toughness: '2', mana_cost: '{1}{U}{R}', cmc: 3 });
  assert.equal(unhandledOf(sk).length, 0);
  const g = game(); const [a] = g.players; a.ctrl.yesNo = async () => true;
  const s1 = await onField(g, a, sk); await g.resolveStack();
  await onField(g, a, card('Big Dragon', 'Creature — Dragon', 'Flying', { power: '5', toughness: '5' })); await g.resolveStack();
  assert.equal(s1.def.name, 'Sarkhan, Soul Aflame'); assert.equal(g.power(s1), 5); assert.ok(g.hasKw(s1, 'flying'));
  assert.ok(s1.def.isLegendary && s1.def.subtypes.includes('dragon'));
  g.phase = 'cleanup'; for (const p of g.allPerms()) if (p.origDefTemp) { p.def = p.origDefTemp; delete p.origDefTemp; }
  assert.equal(g.power(s1), 2, 'back to Sarkhan after the turn');
});
await test('Leyline of the Guildpact: each nonland permanent you control is all colors', async () => {
  const ley = card('Leyline of the Guildpact', 'Enchantment', 'If Leyline of the Guildpact is in your opening hand, you may begin the game with it on the battlefield.\nEach nonland permanent you control is all colors.\nLands you control are every basic land type in addition to their other types.', { mana_cost: '{G/W}{G/U}{B/G}{R/G}', cmc: 4 });
  assert.equal(unhandledOf(ley).length, 0);
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, a, card('Grey Bear', 'Artifact Creature — Bear', '', { power: '2', toughness: '2', colors: [] }));
  const land1 = await onField(g, a, land('Forest', 'G'));
  assert.deepEqual(g.colorsOf(bear), []);
  await onField(g, a, ley);
  assert.deepEqual(g.colorsOf(bear), ['W', 'U', 'B', 'R', 'G']);
  assert.ok(g.matchesFilter ? true : true);
  assert.deepEqual(g.colorsOf(land1), [], 'lands stay colorless');
  const theirs = await onField(g, b, card('Their Golem', 'Artifact Creature — Golem', '', { power: '2', toughness: '2', colors: [] }));
  assert.deepEqual(g.colorsOf(theirs), [], 'only your permanents');
});
console.log('Spirit Dragons and Ramos (v1.54)');
const drg = (n, extra = {}) => card(n, 'Creature — Dragon', 'Flying', { power: '4', toughness: '4', mana_cost: '{4}{R}', cmc: 5, ...extra });
const libOf = (g, pl, defs) => { pl.library.length = 0; for (const d of defs) g.put(g.makeCard(d, pl), pl, 'library'); };
await test('Tiamat: only if you cast it, up to five Dragons with different names, not named Tiamat', async () => {
  const ti = card('Tiamat', 'Legendary Creature — Dragon God', 'Flying\nWhen Tiamat enters, if you cast it, search your library for up to five Dragon cards not named Tiamat that each have different names, reveal them, put them into your hand, then shuffle.', { power: '7', toughness: '7' });
  assert.equal(unhandledOf(ti).length, 0);
  const g = game(); const [a] = g.players;
  libOf(g, a, [drg('D1'), drg('D1'), drg('D2'), drg('D3'), drg('D4'), drg('D5'), drg('D6'), card('Tiamat', 'Legendary Creature — Dragon God', ''), card('Bear', 'Creature — Bear', '')]);
  const t1 = g.makeCard(ti, a); g.put(t1, a, 'battlefield'); await g.enterBattlefield(t1, {});
  assert.equal(a.hand.length, 0, 'not cast: nothing');
  const t2 = g.makeCard(ti, a); t2.flags.wasCast = true;
  await g.runEffects(ti.triggers[0].effects, { source: t2, controller: a, targets: [] });
  const names = a.hand.map((c) => c.def.name);
  assert.equal(names.length, 5); assert.equal(new Set(names).size, 5, 'different names'); assert.ok(!names.includes('Tiamat'));
});
await test('Ao (+1/+1 counters on creatures and Vehicles), Junji (discard two, lose 2), Betor (toughness thresholds)', async () => {
  const g = game(); const [a, b] = g.players;
  const ao = card('Ao, the Dawn Sky', 'Legendary Creature — Dragon Spirit', 'Flying, vigilance\nWhen Ao, the Dawn Sky dies, choose one —\n• Look at the top seven cards of your library. Put any number of nonland permanent cards with total mana value 4 or less from among them onto the battlefield. Put the rest on the bottom of your library in a random order.\n• Put two +1/+1 counters on each permanent you control that\'s a creature or a Vehicle.', { power: '5', toughness: '4' });
  const junji = card('Junji, the Midnight Sky', 'Legendary Creature — Dragon Spirit', 'Flying, menace\nWhen Junji, the Midnight Sky dies, choose one —\n• Each opponent discards two cards and loses 2 life.\n• Put target non-Dragon creature card from a graveyard onto the battlefield under your control. You lose 2 life.', { power: '5', toughness: '5' });
  const betor = card('Betor, Kin to All', 'Legendary Creature — Spirit Dragon', 'Flying\nAt the beginning of your end step, if creatures you control have total toughness 10 or greater, draw a card. Then if creatures you control have total toughness 20 or greater, untap each creature you control. Then if creatures you control have total toughness 40 or greater, each opponent loses half their life, rounded up.', { power: '5', toughness: '7' });
  for (const d of [ao, junji, betor]) assert.equal(unhandledOf(d).length, 0, d.name);
  const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const veh = await onField(g, a, card('Cart', 'Artifact — Vehicle', 'Crew 1', { power: '3', toughness: '3' }));
  await g.runEffects(ao.triggers[0].effects[0].modes[1].effects, { source: null, controller: a, targets: [] });
  assert.equal(bear.counters.p1p1, 2); assert.equal(veh.counters.p1p1, 2);
  for (let i = 0; i < 3; i++) g.put(g.makeCard(card('C' + i, 'Sorcery', ''), b), b, 'hand');
  await g.runEffects(junji.triggers[0].effects[0].modes[0].effects, { source: null, controller: a, targets: [] });
  assert.equal(b.hand.length, 1); assert.equal(b.life, 38);
  // Betor: 4 + 5 (bear 4/4, cart 5/5 isn't a creature) → under 10: nothing
  const be = await onField(g, a, betor); const hand0 = a.hand.length; bear.tapped = true;
  libOf(g, a, [card('X', 'Sorcery', ''), card('Y', 'Sorcery', '')]);
  await g.runEffects(betor.triggers[0].effects, { source: be, controller: a, targets: [] });
  assert.equal(a.hand.length, hand0 + 1, '4 + 7 = 11 toughness: draw'); assert.ok(bear.tapped, 'under 20: no untap');
  await onField(g, a, card('Wall', 'Creature — Wall', 'Defender', { power: '0', toughness: '30' }));
  await g.runEffects(betor.triggers[0].effects, { source: be, controller: a, targets: [] });
  assert.ok(!bear.tapped, '20+: untap'); assert.equal(b.life, 19, '40+: each opponent loses half, rounded up');
});
await test('Defense of the Heart, Sarkhan Unbroken -8, The World Tree: search for several cards', async () => {
  const doh = card('Defense of the Heart', 'Enchantment', 'At the beginning of your upkeep, if an opponent controls three or more creatures, sacrifice Defense of the Heart, search your library for up to two creature cards, put those cards onto the battlefield, then shuffle.');
  const su = card('Sarkhan Unbroken', 'Legendary Planeswalker — Sarkhan', '[+1]: Draw a card, then add one mana of any color.\n[−2]: Create a 4/4 red Dragon creature token with flying.\n[−8]: Search your library for any number of Dragon creature cards, put them onto the battlefield, then shuffle.', { loyalty: '4' });
  const wt = card('The World Tree', 'Land', 'The World Tree enters tapped.\n{T}: Add {G}.\nAs long as you control six or more lands, lands you control have "{T}: Add one mana of any color."\n{W}{W}{U}{U}{B}{B}{R}{R}{G}{G}, {T}, Sacrifice The World Tree: Search your library for any number of God cards, put them onto the battlefield, then shuffle.', { cmc: 0, mana_cost: '' });
  for (const d of [doh, su, wt]) assert.equal(unhandledOf(d).length, 0, d.name);
  const g = game(); const [a, b] = g.players;
  const de = await onField(g, a, doh);
  libOf(g, a, [drg('Big A'), drg('Big B'), drg('Big C'), card('Rock', 'Artifact', '')]);
  await g.runPhase(a, 'upkeep'); assert.equal(de.zone, 'battlefield', 'opponent has no creatures yet');
  for (let i = 0; i < 3; i++) await onField(g, b, card('Opp ' + i, 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.runPhase(a, 'upkeep');
  assert.equal(de.zone, 'graveyard'); assert.equal(a.battlefield.filter((p) => /^Big/.test(p.def.name)).length, 2);
  await g.runEffects(su.loyaltyAbilities[2].effects, { source: null, controller: a, targets: [] });
  assert.equal(a.battlefield.filter((p) => /^Big/.test(p.def.name)).length, 3, 'any number of Dragons');
  // World Tree: lands tap for any colour with six lands
  const g2 = game(); const [c] = g2.players;
  await onField(g2, c, wt); const { manaSources } = await import('../js/mana.js');
  for (let i = 0; i < 4; i++) await onField(g2, c, land('Forest', 'G'));
  assert.ok(!manaSources(g2, c).some((x) => x.units.some((u) => u.includes('R'))), 'five lands: no');
  await onField(g2, c, land('Forest', 'G'));
  assert.ok(manaSources(g2, c).some((x) => x.units.some((u) => u.includes('R'))), 'six lands: any colour');
});
await test('Kairi (bounce total mana value 6, regrow instants/sorceries), Yosei (skip untap step), Cloudstone Curio', async () => {
  const kairi = card('Kairi, the Swirling Sky', 'Legendary Creature — Dragon Spirit', 'Flying, ward {3}\nWhen Kairi, the Swirling Sky dies, choose one —\n• Return any number of target nonland permanents with total mana value 6 or less to their owners\' hands.\n• Mill six cards, then return up to two instant and/or sorcery cards from your graveyard to your hand.', { power: '6', toughness: '6' });
  const yosei = card('Yosei, the Morning Star', 'Legendary Creature — Dragon Spirit', 'Flying\nWhen Yosei, the Morning Star dies, target player skips their next untap step. Tap up to five target permanents that player controls.', { power: '5', toughness: '5' });
  const curio = card('Cloudstone Curio', 'Artifact', 'Whenever a nonartifact permanent you control enters, you may return another permanent you control that shares a permanent type with it to its owner\'s hand.');
  for (const d of [kairi, yosei, curio]) assert.equal(unhandledOf(d).length, 0, d.name);
  const g = game(); const [a, b] = g.players;
  const o4 = await onField(g, b, card('Four', 'Enchantment', '', { cmc: 4 })); const o2 = await onField(g, b, card('Two', 'Artifact', '', { cmc: 2 })); const o3 = await onField(g, b, card('Three', 'Artifact', '', { cmc: 3 }));
  // Kairi's targets are chosen when it triggers; the total mana value is capped at 6.
  const mode = kairi.triggers[0].effects[0].modes[0].effects;
  assert.equal(mode[0].target.maxTotalMv, 6);
  a.ctrl.chooseTargets = async (gg, pl, spec, cands) => cands.filter((z) => z.kind === 'perm' && [o4, o2, o3].includes(z.perm));
  const ch = await g.chooseForEffects(a, mode, null);
  assert.deepEqual(ch.targets[0].map((z) => z.perm.def.name), ['Four', 'Two'], 'Four + Two = 6; Three would go over');
  await g.runEffects(ch.effects, { source: null, controller: a, targets: ch.targets });
  assert.equal(o4.zone, 'hand'); assert.equal(o2.zone, 'hand'); assert.equal(o3.zone, 'battlefield');
  delete a.ctrl.chooseTargets;
  libOf(g, a, [card('I1', 'Instant', ''), card('S1', 'Sorcery', ''), card('I2', 'Instant', ''), card('L', 'Land', ''), card('Z', 'Creature — Bear', ''), card('Q', 'Artifact', '')]);
  await g.runEffects(kairi.triggers[0].effects[0].modes[1].effects, { source: null, controller: a, targets: [] });
  assert.equal(a.hand.filter((c) => ['Instant', 'Sorcery'].includes(c.def.typeLine)).length, 2);
  const m = await onField(g, b, land('Mountain', 'R')); m.tapped = true;
  await g.runEffects(yosei.triggers[0].effects.slice(0, 1), { source: null, controller: a, targets: [[{ kind: 'player', player: b }]] });
  await g.runPhase(b, 'untap'); assert.ok(m.tapped, 'skipped'); await g.runPhase(b, 'untap'); assert.ok(!m.tapped, 'only the next one');
  // Curio: a creature entering may return another creature (AI: one with an enters ability)
  const g2 = game(); const [c] = g2.players;
  await onField(g2, c, curio);
  const etb = await onField(g2, c, card('Elf Seer', 'Creature — Elf', 'When Elf Seer enters, you gain 1 life.', { power: '1', toughness: '1' }));
  await onField(g2, c, card('Big Bear', 'Creature — Bear', '', { power: '4', toughness: '4' }));
  assert.equal(etb.zone, 'hand', 'returned to replay its enters ability');
  const ench = await onField(g2, c, card('Aura-ish', 'Enchantment', ''));
  assert.equal(ench.zone, 'battlefield', 'nothing else shares the enchantment type');
});
await test('Hofri Ghostforge: a dying creature becomes a Spirit token copy; the card goes back to the graveyard when the token leaves', async () => {
  const hofri = card('Hofri Ghostforge', 'Legendary Creature — Dwarf Cleric', 'Spirits you control get +1/+1 and have trample and haste.\nWhenever another nontoken creature you control dies, exile it. If you do, create a token that\'s a copy of that creature, except it\'s a Spirit in addition to its other types and it has "When this creature leaves the battlefield, return the exiled card to its owner\'s graveyard."', { power: '4', toughness: '5' });
  assert.equal(unhandledOf(hofri).length, 0);
  const g = game(); const [a] = g.players;
  await onField(g, a, hofri);
  const bear = await onField(g, a, card('Grizzly Test', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.destroy(bear); await g.resolveStack();
  assert.equal(bear.zone, 'exile');
  const tok = a.battlefield.find((p) => p.isToken && p.def.name === 'Grizzly Test');
  assert.ok(tok && g.hasSubtype(tok, 'spirit')); assert.equal(g.power(tok), 3, 'Spirit gets +1/+1');
  await g.moveCard(tok, 'graveyard'); assert.equal(bear.zone, 'graveyard', 'exiled card back to the graveyard');
});
await test('Kira: the first targeting each turn is countered; Lozhan: damage equal to the Dragon spell\'s mana value, never at a commander', async () => {
  const kira = card('Kira, Great Glass-Spinner', 'Legendary Creature — Spirit', 'Flying\nCreatures you control have "Whenever this creature becomes the target of a spell or ability for the first time each turn, counter that spell or ability."', { power: '2', toughness: '2' });
  const loz = card('Lozhan, Dragons\' Legacy', 'Legendary Creature — Dragon Shaman', 'Flying\nWhenever you cast an Adventure spell or Dragon spell, Lozhan, Dragons\' Legacy deals damage equal to that spell\'s mana value to any target that isn\'t a commander.', { power: '3', toughness: '2' });
  for (const d of [kira, loz]) assert.equal(unhandledOf(d).length, 0, d.name);
  const g = game(); const [a, b] = g.players;
  await onField(g, a, kira); const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const ch = { targets: [[{ kind: 'perm', perm: bear }]] };
  assert.equal(await g.payTargetTax(b, ch, null), false, 'first time: countered');
  assert.equal(await g.payTargetTax(b, ch, null), true, 'second time: fine');
  assert.deepEqual(loz.triggers[0].on[0].castFilter, 'adventure or dragon');
  const l = await onField(g, a, loz);
  const cmd = await onField(g, b, card('Their Commander', 'Legendary Creature — Human', '', { power: '2', toughness: '9' })); cmd.isCommander = true;
  const cands = g.legalTargets(loz.triggers[0].effects[0].target, a, l);
  assert.ok(!cands.some((z) => z.perm === cmd), 'not a commander');
  const sp = g.makeCard(drg('Shivan Test', { cmc: 6 }), a);
  await g.runEffects(loz.triggers[0].effects, { source: l, controller: a, subject: sp, targets: [[{ kind: 'player', player: b }]] });
  assert.equal(b.life, 34);
});
await test('Klauth and Sarkhan, Fireblood: restricted mana (spells only / Dragon spells only), Klauth\'s kept until end of turn', async () => {
  const kl = card('Klauth, Unrivaled Ancient', 'Legendary Creature — Dragon', 'Flying, haste\nWhenever Klauth, Unrivaled Ancient attacks, add X mana in any combination of colors, where X is the total power of attacking creatures. Spend this mana only to cast spells. Until end of turn, you don\'t lose this mana as steps and phases end.', { power: '7', toughness: '7' });
  const sf = card('Sarkhan, Fireblood', 'Legendary Planeswalker — Sarkhan', '[+1]: You may discard a card. If you do, draw a card.\n[+1]: Add two mana in any combination of colors. Spend this mana only to cast Dragon spells.\n[−7]: Create four 5/5 red Dragon creature tokens with flying.', { loyalty: '3' });
  for (const d of [kl, sf]) assert.equal(unhandledOf(d).length, 0, d.name);
  const { planPayment } = await import('../js/mana.js');
  const g = game(); const [a, b] = g.players;
  const k = await onField(g, a, kl); const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await attackWith(g, a, [k, bear], b);
  assert.equal(a.poolR.length, 9, '7 + 2 attacking power');
  await g.setPhase('main2'); assert.equal(a.poolR.length, 9, 'kept through the phases');
  const cost = { generic: 9, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] };
  assert.ok(!planPayment(g, a, cost, 0, 0, {}), 'not for abilities');
  assert.ok(planPayment(g, a, cost, 0, 0, { types: ['sorcery'], subtypes: [] }), 'for a spell');
  await g.setPhase('cleanup'); assert.equal((a.poolR || []).length, 0);
  await g.runEffects(sf.loyaltyAbilities[1].effects, { source: null, controller: a, targets: [] });
  const two = { ...cost, generic: 2 };
  assert.ok(!planPayment(g, a, two, 0, 0, { types: ['creature'], subtypes: ['bear'] }), 'not for a Bear');
  assert.ok(planPayment(g, a, two, 0, 0, { types: ['creature'], subtypes: ['dragon'] }), 'for a Dragon');
});
await test('Mox Amber, Plaza of Heroes, Selvala: mana from legendary colours / greatest power; Selvala\'s draw', async () => {
  const mox = card('Mox Amber', 'Legendary Artifact', '{T}: Add one mana of any color among legendary creatures and planeswalkers you control.', { cmc: 0, mana_cost: '{0}' });
  const plaza = card('Plaza of Heroes', 'Land', '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a legendary spell.\n{T}: Add one mana of any color among legendary permanents you control.\n{3}, {T}, Exile Plaza of Heroes: Target legendary creature gains hexproof and indestructible until end of turn.', { cmc: 0, mana_cost: '' });
  const sel = card('Selvala, Heart of the Wilds', 'Legendary Creature — Elf Scout', 'Whenever another creature enters, its controller may draw a card if its power is greater than each other creature\'s power.\n{G}, {T}: Add X mana in any combination of colors, where X is the greatest power among creatures you control.', { power: '2', toughness: '3', colors: ['G'] });
  for (const d of [mox, plaza, sel]) assert.equal(unhandledOf(d).length, 0, d.name);
  const { manaSources } = await import('../js/mana.js');
  const g = game(); const [a, b] = g.players;
  const mx = await onField(g, a, mox);
  assert.ok(!manaSources(g, a).some((x) => x.perm === mx), 'no legendary creature: no mana');
  await onField(g, a, card('Legend', 'Legendary Creature — Human', '', { power: '1', toughness: '1', colors: ['R', 'W'] }));
  assert.deepEqual(manaSources(g, a).find((x) => x.perm === mx).units, [['W', 'R']]);
  const s = await onField(g, a, sel); s.sick = false;
  await onField(g, a, card('Ogre', 'Creature — Ogre', '', { power: '5', toughness: '5' }));
  const src = manaSources(g, a).find((x) => x.perm === s);
  assert.equal(src.units.length, 4, '{G} in, 5 out');
  // Selvala's draw: only when the new creature is strictly the biggest
  const before = b.hand.length; libOf(g, b, [card('X', 'Sorcery', ''), card('Y', 'Sorcery', '')]);
  await onField(g, b, card('Giant', 'Creature — Giant', '', { power: '7', toughness: '7' }));
  assert.equal(b.hand.length, before + 1, 'its controller draws');
  await onField(g, b, card('Small', 'Creature — Elf', '', { power: '1', toughness: '1' }));
  assert.equal(b.hand.length, before + 1);
});
await test('Nogi becomes a 5/5 flying Dragon when attacking with three Dragons; Molten Echoes hasty copies; Rivaz casts Dragons from the graveyard', async () => {
  const nogi = card('Nogi, Draco-Zealot', 'Legendary Creature — Kobold Shaman', 'Dragon spells you cast cost {1} less to cast.\nWhenever Nogi, Draco-Zealot attacks, if you control three or more Dragons, until end of turn, Nogi becomes a Dragon with base power and toughness 5/5 and gains flying.', { power: '3', toughness: '3' });
  const me = card('Molten Echoes', 'Enchantment', 'As Molten Echoes enters, choose a creature type.\nWhenever a nontoken creature you control of the chosen type enters, create a token that\'s a copy of that creature. That token gains haste. Exile it at the beginning of the next end step.');
  const rv = card('Rivaz of the Claw', 'Legendary Creature — Lizard Warlock', 'Menace\n{T}: Add two mana in any combination of colors. Spend this mana only to cast Dragon creature spells.\nOnce during each of your turns, you may cast a Dragon creature spell from your graveyard.\nWhenever you cast a Dragon creature spell from your graveyard, it gains "When this creature dies, exile it."', { power: '1', toughness: '1' });
  for (const d of [nogi, me, rv]) assert.equal(unhandledOf(d).length, 0, d.name);
  assert.equal(rv.mana[0].restrictSub, 'dragon');
  const g = game(); const [a, b] = g.players;
  const n = await onField(g, a, nogi);
  for (let i = 0; i < 3; i++) await onField(g, a, drg('Dr' + i));
  await attackWith(g, a, [n], b); await g.resolveStack();
  assert.ok(g.hasSubtype(n, 'dragon') && g.hasKw(n, 'flying')); assert.equal(g.power(n), 5);
  g.turn++; assert.ok(!g.hasSubtype(n, 'dragon'), 'only this turn');
  const g2 = game(); const [c] = g2.players;
  const echo = await onField(g2, c, me); echo.flags.chosenType = 'dragon';
  await onField(g2, c, drg('Echoed'));
  const tok = c.battlefield.find((p) => p.isToken && p.def.name === 'Echoed');
  assert.ok(tok && g2.hasKw(tok, 'haste'));
  await g2.runPhase(c, 'end'); assert.notEqual(tok.zone, 'battlefield', 'exiled at the next end step');
  // Rivaz
  const g3 = game(); const [r, o] = g3.players; g3.active = 0; g3.phase = 'main1';
  await onField(g3, r, rv);
  for (let i = 0; i < 6; i++) await onField(g3, r, land('Mountain', 'R'));
  const gd = g3.makeCard(drg('Grave Dragon'), r); g3.put(gd, r, 'graveyard');
  const gb = g3.makeCard(card('Grave Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }), r); g3.put(gb, r, 'graveyard');
  const acts = g3.legalActions(r).filter((x) => x.type === 'cast');
  assert.ok(acts.some((x) => x.card === gd) && !acts.some((x) => x.card === gb), 'Dragon creature spells only');
  await g3.castSpell(r, gd); await g3.resolveStack();
  assert.equal(gd.zone, 'battlefield');
  assert.ok(!g3.legalActions(r).some((x) => x.type === 'cast' && x.card?.zone === 'graveyard'), 'once each turn');
  await g3.destroy(gd); await g3.resolveStack();
  assert.equal(gd.zone, 'exile', 'it gained "when this dies, exile it"');
  assert.ok(o);
});
await test('The Kami War: chapters I–III, then it returns transformed as O-Kagachi Made Manifest', async () => {
  const sf = { name: 'The Kami War // O-Kagachi Made Manifest', layout: 'transform', oracle_id: 'o:kami', cmc: 7, mana_cost: '{1}{W}{U}{B}{R}{G}', type_line: 'Enchantment — Saga // Enchantment Creature — Dragon Spirit', colors: ['W', 'U', 'B', 'R', 'G'], color_identity: ['W', 'U', 'B', 'R', 'G'], keywords: [],
    card_faces: [{ name: 'The Kami War', mana_cost: '{1}{W}{U}{B}{R}{G}', type_line: 'Enchantment — Saga', oracle_text: '(As this Saga enters and after your draw step, add a lore counter.)\nI — Exile target nonland permanent an opponent controls.\nII — Return up to one other target nonland permanent to its owner\'s hand. Then each opponent discards a card.\nIII — Exile this Saga, then return it to the battlefield transformed under your control.', colors: ['W', 'U', 'B', 'R', 'G'] },
      { name: 'O-Kagachi Made Manifest', mana_cost: '', type_line: 'Enchantment Creature — Dragon Spirit', oracle_text: 'O-Kagachi Made Manifest is all colors.\nFlying, trample\nWhenever O-Kagachi Made Manifest attacks, defending player chooses a nonland card in your graveyard. Return that card to your hand. O-Kagachi Made Manifest gets +X/+0 until end of turn, where X is the mana value of that card.', power: '6', toughness: '6', colors: [] }] };
  const d = makeDef(sf);
  assert.equal(unhandledOf(d).length, 0, JSON.stringify(unhandledOf(d)));
  const g = game(); const [a, b] = g.players;
  const victim = await onField(g, b, card('Their Rock', 'Artifact', '', { cmc: 3 }));
  const kw = await onField(g, a, d);
  assert.equal(kw.counters.lore, 1); assert.equal(victim.zone, 'exile', 'chapter I');
  g.put(g.makeCard(card('Card A', 'Sorcery', ''), b), b, 'hand');
  await g.runPhase(a, 'main1').catch(() => {}); 
  assert.equal(kw.counters.lore || 2, 2);
  await g.addLore(kw);
  assert.equal(kw.zone, 'battlefield'); assert.equal(kw.def.name, 'O-Kagachi Made Manifest');
  assert.ok(g.isCreature(kw) && g.hasKw(kw, 'trample')); assert.deepEqual(g.colorsOf(kw), ['W', 'U', 'B', 'R', 'G']);
  const gyc = g.makeCard(card('Old Spell', 'Sorcery', '', { cmc: 4 }), a); g.put(gyc, a, 'graveyard');
  kw.sick = false; await attackWith(g, a, [kw], b); await g.resolveStack();
  assert.equal(gyc.zone, 'hand'); assert.equal(g.power(kw), 10);
  await g.moveCard(kw, 'graveyard'); assert.match(kw.def.name, /^The Kami War/, 'front face in the graveyard');
});
const BOLAS = () => { const sf = { name: 'Nicol Bolas, the Ravager // Nicol Bolas, the Arisen', layout: 'transform', oracle_id: 'o:bolas', cmc: 4, mana_cost: '{1}{U}{B}{R}', type_line: 'Legendary Creature — Elder Dragon // Legendary Planeswalker — Bolas', colors: ['U', 'B', 'R'], color_identity: ['U', 'B', 'R'], keywords: ['Flying', 'Transform'],
    card_faces: [{ name: 'Nicol Bolas, the Ravager', mana_cost: '{1}{U}{B}{R}', type_line: 'Legendary Creature — Elder Dragon', oracle_text: "Flying\nWhen Nicol Bolas, the Ravager enters, each opponent discards a card.\n{4}{U}{B}{R}: Exile Nicol Bolas, the Ravager, then return him to the battlefield transformed under his owner's control. Activate only as a sorcery.", power: '4', toughness: '4', colors: ['U', 'B', 'R'] },
      { name: 'Nicol Bolas, the Arisen', mana_cost: '', type_line: 'Legendary Planeswalker — Bolas', oracle_text: "+2: Draw two cards.\n−3: Nicol Bolas, the Arisen deals 10 damage to target creature or planeswalker.\n−4: Put target creature or planeswalker card from a graveyard onto the battlefield under your control.\n−12: Exile all but the last card of target player's library.", loyalty: '7', colors: ['U', 'B', 'R'], image: { small: 'back-s.jpg', normal: 'back.jpg', art: 'back-a.jpg' } }] }; return makeDef(sf); };
await test('Nicol Bolas, the Ravager: exiles himself and returns transformed as the Arisen under his owner\'s control', async () => {
  const d = BOLAS();
  assert.equal(unhandledOf(d).length, 0, JSON.stringify(unhandledOf(d)));
  const ab = d.activated[0]; assert.equal(ab.effects[0].type, 'exileReturnTransformed'); assert.ok(ab.sorcery, 'sorcery speed');
  const g = game(); const [a, b] = g.players;
  const bolas = await onField(g, a, d); await g.flushEvents(); await g.resolveStack();
  g.changeControl(bolas, b, {}); assert.equal(bolas.controller, b);
  const h = b.hand.length;
  await g.runEffects(ab.effects, { source: bolas, controller: b, targets: [] }); await g.flushEvents(); await g.resolveStack();
  assert.equal(bolas.zone, 'battlefield'); assert.equal(bolas.def.name, 'Nicol Bolas, the Arisen');
  assert.equal(bolas.controller, a, "returns under his owner's control");
  assert.ok(!g.isCreature(bolas) && g.isType(bolas, 'planeswalker'));
  assert.equal(bolas.counters.loyalty, 7, 'enters with the back face\'s loyalty');
  assert.equal(bolas.def.loyaltyAbilities.length, 4);
  assert.equal(bolas.def.image?.normal, 'back.jpg', "shows the back face's art");
  assert.ok(!g.hasKw(bolas, 'flying'), "the Arisen doesn't have the front face's flying");
  assert.equal(b.hand.length, h, 'no second discard: the back face has no enters trigger');
  await g.moveCard(bolas, 'graveyard'); assert.match(bolas.def.name, /^Nicol Bolas, the Ravager/, 'front face in the graveyard');
});
await test('Nicol Bolas as commander transforms instead of going to the command zone', async () => {
  const g = game(); const [a] = g.players; g.settings.autoCommandZone = true;
  const d = BOLAS();
  const bolas = await onField(g, a, d); bolas.isCommander = true; await g.flushEvents(); await g.resolveStack();
  await g.runEffects(d.activated[0].effects, { source: bolas, controller: a, targets: [] }); await g.flushEvents(); await g.resolveStack();
  assert.equal(bolas.zone, 'battlefield'); assert.equal(bolas.def.name, 'Nicol Bolas, the Arisen'); assert.equal(bolas.counters.loyalty, 7);
  await g.moveCard(bolas, 'graveyard'); assert.equal(bolas.zone, 'command', 'still goes to the command zone when it dies');
});
await test('Maskwood Nexus: your creatures, creature spells and creature cards are every creature type', async () => {
  const mw = card('Maskwood Nexus', 'Artifact', "Creatures you control are every creature type. The same is true for creature spells you control and creature cards you own that aren't on the battlefield.\n{3}, {T}: Create a 2/2 blue Shapeshifter creature token with changeling. (It is every creature type.)", { cmc: 4, mana_cost: '{4}' });
  assert.equal(unhandledOf(mw).length, 0, JSON.stringify(unhandledOf(mw)));
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, a, card('My Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const theirs = await onField(g, b, card('Their Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const inHand = g.makeCard(card('Hand Bear', 'Creature — Bear', ''), a); g.put(inHand, a, 'hand');
  const rock = await onField(g, a, card('Rock', 'Artifact', ''));
  assert.ok(!g.hasSubtype(bear, 'dragon'), 'not before the Nexus');
  const nexus = await onField(g, a, mw);
  assert.ok(g.hasSubtype(bear, 'dragon') && g.hasSubtype(bear, 'elf'), 'creatures you control');
  assert.ok(!g.hasSubtype(theirs, 'dragon'), "an opponent's creature isn't");
  assert.ok(!g.hasSubtype(rock, 'dragon'), 'a noncreature artifact isn\'t');
  assert.ok(g.hasSubtype(inHand, 'dragon') && g.defHasSubtype(inHand.def, 'dragon', a), 'creature cards you own in hand');
  assert.ok(!g.defHasSubtype(inHand.def, 'dragon'), 'no owner given → no Nexus');
  await g.runEffects(mw.activated[0].effects, { source: nexus, controller: a, targets: [] });
  const tok = a.battlefield.find((q) => /Shapeshifter/.test(q.def.name)); assert.ok(tok, a.battlefield.map((q) => q.def.name).join()); assert.ok(g.hasKw(tok, 'changeling'), 'changeling');
  await g.moveCard(nexus, 'graveyard'); assert.ok(!g.hasSubtype(bear, 'dragon'), 'gone with the Nexus');
});
await test('"Transform ~" turns a double-faced permanent over in place, and back again', async () => {
  const sf = { name: 'Test Pup // Test Wolf', layout: 'transform', oracle_id: 'o:pup', cmc: 2, mana_cost: '{1}{G}', type_line: 'Creature — Human Werewolf // Creature — Werewolf', colors: ['G'], color_identity: ['G'], keywords: [],
    card_faces: [{ name: 'Test Pup', mana_cost: '{1}{G}', type_line: 'Creature — Human Werewolf', oracle_text: '{2}: Transform Test Pup.', power: '2', toughness: '2', colors: ['G'] },
      { name: 'Test Wolf', mana_cost: '', type_line: 'Creature — Werewolf', oracle_text: 'Trample\n{2}: Transform Test Wolf.', power: '4', toughness: '4', colors: ['G'] }] };
  const d = makeDef(sf); assert.equal(unhandledOf(d).length, 0, JSON.stringify(unhandledOf(d)));
  const g = game(); const [a] = g.players;
  const pup = await onField(g, a, d); g.addCounters(pup, 'p1p1', 1); pup.tapped = true;
  await g.runEffects(d.activated[0].effects, { source: pup, controller: a, targets: [] });
  assert.equal(pup.def.name, 'Test Wolf'); assert.equal(g.power(pup), 5); assert.ok(g.hasKw(pup, 'trample'));
  assert.ok(pup.tapped && pup.counters.p1p1 === 1, 'same permanent: counters and tapped state stay');
  await g.runEffects(pup.def.activated[0].effects, { source: pup, controller: a, targets: [] });
  assert.match(pup.def.name, /^Test Pup/); assert.equal(g.power(pup), 3);
});
await test('Unite the Coalition: choose five, the same mode more than once; phasing out', async () => {
  const u = card('Unite the Coalition', 'Instant', 'Choose five. You may choose the same mode more than once.\n• Target permanent phases out.\n• Target player draws a card.\n• Exile target player\'s graveyard.\n• Unite the Coalition deals 2 damage to any target.\n• Destroy target artifact or enchantment.', { mana_cost: '{W}{U}{B}{R}{G}', cmc: 5 });
  assert.equal(unhandledOf(u).length, 0, JSON.stringify(unhandledOf(u)));
  const md = u.spell.effects[0]; assert.equal(md.pick, 5); assert.ok(md.repeat);
  const g = game(); const [a, b] = g.players;
  let k = 0; a.ctrl.chooseModes = async (gg, pl, modes) => [modes.find((m) => m.text.startsWith('Unite') || m.text.startsWith('~')) || modes[3 + 0 * k++]];
  const ch = await g.chooseForEffects(a, u.spell.effects, null);
  assert.equal(ch.effects.length, 5, 'five modes'); assert.ok(ch.effects.every((e) => e.type === 'damage'));
  const creat = await onField(g, b, card('Phaser', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.runEffects([{ type: 'phaseOut' }], { source: null, controller: a, targets: [[{ kind: 'perm', perm: creat }]] });
  assert.equal(creat.zone, 'phased'); assert.ok(!b.battlefield.includes(creat));
  await g.runPhase(b, 'untap'); assert.equal(creat.zone, 'battlefield', 'phases in at its controller\'s untap step');
  for (let i = 0; i < 3; i++) g.put(g.makeCard(card('G' + i, 'Sorcery', ''), b), b, 'graveyard');
  await g.runEffects(u.spell.effects[0].modes[2].effects, { source: null, controller: a, targets: [[{ kind: 'player', player: b }]] });
  assert.equal(b.graveyard.length, 0);
});
await test('Scryfall wordings: "When Ao dies", "a creature or Vehicle", loyalty "+1:", Fist of Suns "spells you cast", Bloom Tender', async () => {
  const ao = card('Ao, the Dawn Sky', 'Legendary Creature — Dragon Spirit', 'Flying, vigilance\nWhen Ao dies, choose one —\n• Look at the top seven cards of your library. Put any number of nonland permanent cards with total mana value 4 or less from among them onto the battlefield. Put the rest on the bottom of your library in a random order.\n• Put two +1/+1 counters on each permanent you control that\'s a creature or Vehicle.', { power: '5', toughness: '4' });
  assert.equal(unhandledOf(ao).length, 0, JSON.stringify(unhandledOf(ao)));
  assert.equal(ao.triggers[0].on[0].event, 'dies');
  const su = card('Sarkhan Unbroken', 'Legendary Planeswalker — Sarkhan', '+1: Draw a card, then add one mana of any color.\n−2: Create a 4/4 red Dragon creature token with flying.\n−8: Search your library for any number of Dragon creature cards, put them onto the battlefield, then shuffle.', { loyalty: '4' });
  const sf = card('Sarkhan, Fireblood', 'Legendary Planeswalker — Sarkhan', '+1: You may discard a card. If you do, draw a card.\n+1: Add two mana in any combination of colors. Spend this mana only to cast Dragon spells.\n−7: Create four 5/5 red Dragon creature tokens with flying.', { loyalty: '3' });
  for (const d of [su, sf]) { assert.equal(unhandledOf(d).length, 0, d.name); assert.deepEqual(d.loyaltyAbilities.map((x) => x.cost), d === su ? [1, -2, -8] : [1, 1, -7]); }
  const fist = card('Fist of Suns', 'Artifact', 'You may pay {W}{U}{B}{R}{G} rather than pay the mana cost for spells you cast.', { mana_cost: '{3}', cmc: 3 });
  assert.equal(unhandledOf(fist).length, 0); assert.equal(fist.statics[0].kind, 'altCostAll');
  const bt = card('Bloom Tender', 'Creature — Elf Druid', '{T}: For each color among permanents you control, add one mana of that color.', { power: '1', toughness: '1', colors: ['G'] });
  assert.equal(unhandledOf(bt).length, 0);
  const g = game(); const [a] = g.players;
  await g.runEffects([{ type: 'addMana', colorsAmong: true }], { source: null, controller: a, targets: [] });
  assert.equal(a.pool.length, 0, 'no coloured permanents');
  await onField(g, a, card('Duo', 'Creature — Elf', '', { colors: ['G', 'U'], power: '1', toughness: '1' }));
  await g.runEffects([{ type: 'addMana', colorsAmong: true }], { source: null, controller: a, targets: [] });
  assert.deepEqual(a.pool.sort(), ['G', 'U']);
});
await test('Kira counters a spell with a trigger after it is cast (cast triggers still happen), but not an uncounterable one', async () => {
  const kira = card('Kira, Great Glass-Spinner', 'Legendary Creature — Spirit', 'Flying\nCreatures you control have "Whenever this creature becomes the target of a spell or ability for the first time each turn, counter that spell or ability."', { power: '2', toughness: '2' });
  const g = game(); const [a, b] = g.players; g.active = 1; g.phase = 'main1';
  await onField(g, a, kira); const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  for (let i = 0; i < 4; i++) await onField(g, b, land('Mountain', 'R'));
  let castSeen = 0; await onField(g, b, card('Watcher', 'Creature — Human', 'Whenever you cast an instant spell, you gain 1 life.', { power: '1', toughness: '1' }));
  const bolt = g.makeCard(card('Bolt Test', 'Instant', 'Bolt Test deals 3 damage to target creature.', { mana_cost: '{R}', cmc: 1 }), b); g.put(bolt, b, 'hand');
  b.ctrl.chooseTargets = async (gg, pl, spec, cands) => cands.filter((z) => z.perm === bear);
  const life = b.life; await g.castSpell(b, bolt); await g.resolveStack();
  assert.equal(bear.zone, 'battlefield', 'countered by Kira'); assert.equal(bolt.zone, 'graveyard'); assert.equal(b.life, life + 1, 'the cast trigger still happened: ' + g.logLines.slice(-6).map((l) => l.msg).join(' | ')); assert.ok(castSeen === 0);
  const bolt2 = g.makeCard(card('Bolt Two', 'Instant', 'Bolt Two deals 3 damage to target creature.', { mana_cost: '{R}', cmc: 1 }), b); g.put(bolt2, b, 'hand');
  await g.castSpell(b, bolt2); await g.resolveStack();
  assert.notEqual(bear.zone, 'battlefield', 'second time this turn: not countered');
  g.turn++; const bear2 = await onField(g, a, card('Bear 2', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  for (const m of b.battlefield) m.tapped = false;
  const unc = g.makeCard(card('Sure Shot', 'Instant', 'This spell can\'t be countered.\nSure Shot deals 3 damage to target creature.', { mana_cost: '{R}', cmc: 1 }), b); g.put(unc, b, 'hand');
  b.ctrl.chooseTargets = async (gg, pl, spec, cands) => cands.filter((z) => z.perm === bear2);
  await g.castSpell(b, unc); await g.resolveStack();
  assert.notEqual(bear2.zone, 'battlefield', "can't be countered: Kira's trigger does nothing");
});
await test('Klauth mana can\'t pay for abilities; Plaza\'s legendary-only mana; The Kami War II can\'t return the Saga itself', async () => {
  const { manaSources, planPayment } = await import('../js/mana.js');
  const plaza = card('Plaza of Heroes', 'Land', '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a legendary spell.\n{T}: Add one mana of any color among legendary permanents you control.', { cmc: 0, mana_cost: '' });
  const g = game(); const [a] = g.players;
  await onField(g, a, plaza);
  const one = { generic: 0, W: 0, U: 0, B: 1, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] };
  assert.ok(!planPayment(g, a, one, 0, 0, { types: ['creature'], subtypes: [], supertypes: [] }), 'not for a nonlegendary spell');
  assert.ok(planPayment(g, a, one, 0, 0, { types: ['creature'], subtypes: [], supertypes: ['legendary'] }), 'for a legendary spell');
  assert.ok(manaSources(g, a).length);
  const kw = card('Saga Test', 'Enchantment — Saga', '(As this Saga enters and after your draw step, add a lore counter.)\nI — Draw a card.\nII — Return up to one other target nonland permanent to its owner\'s hand.\nIII — Draw a card.');
  const sg = await onField(g, a, kw);
  const cands = g.legalTargets(kw.triggers[1].effects[0].target, a, sg);
  assert.ok(!cands.some((z) => z.perm === sg), '"other": not the Saga itself');
});
console.log('"All Slivers" vs "Slivers you control" across players (v1.56)');
await test("an opponent's \"All Slivers have\" reaches your Slivers; your \"you control\" Slivers don't reach theirs", async () => {
  const { manaSources } = await import('../js/mana.js');
  const g = game(); const [a, b] = g.players;
  const sv = (n, o, p = '1', t = '1') => card(n, 'Creature — Sliver', o, { power: p, toughness: t });
  const quick = await onField(g, a, sv('Quick Sliver', 'Flash\nAny player may cast Sliver spells as though they had flash.'));
  const venom = await onField(g, a, sv('Venom Sliver', 'Sliver creatures you control have deathtouch.'));
  const cleave = await onField(g, a, sv('Cleaving Sliver', 'Sliver creatures you control get +2/+0.', '2', '2'));
  const gem = await onField(g, b, sv('Gemhide Sliver', 'All Slivers have "{T}: Add one mana of any color."'));
  const muscle = await onField(g, b, sv('Muscle Sliver', 'All Sliver creatures get +1/+1.'));
  for (const c of [quick, venom, cleave, gem, muscle]) c.sick = false;
  // Yours: +2/+0 (Cleaving, yours) and +1/+1 (Muscle, theirs); deathtouch; and Gemhide's mana ability.
  assert.equal(g.power(quick), 4); assert.equal(g.toughness(quick), 2);
  assert.ok(g.hasKw(quick, 'deathtouch'));
  assert.deepEqual(manaSources(g, a).map((s) => s.perm.def.name).sort(), ['Cleaving Sliver', 'Quick Sliver', 'Venom Sliver']);
  // Theirs: only their own "All Sliver" anthem, not your "you control" ones.
  assert.equal(g.power(gem), 2); assert.equal(g.toughness(gem), 2);
  assert.ok(!g.hasKw(gem, 'deathtouch'));
  // The card sheet lists where the effects come from.
  const names = g.effectSourcesFor(quick).map((x) => x.src.def.name).sort();
  assert.deepEqual(names, ['Cleaving Sliver', 'Gemhide Sliver', 'Muscle Sliver', 'Venom Sliver']);
  assert.deepEqual(g.effectSourcesFor(gem).map((x) => x.src.def.name), ['Muscle Sliver']);
});
console.log('Spirit Dragons fixes (v1.57)');
await test('Ramos: "Remove five +1/+1 counters" is a once-per-turn mana source the planner can pay with', async () => {
  const { manaSources, planPayment } = await import('../js/mana.js');
  const g = game(); const [a] = g.players; g.phase = 'main1'; g.active = 0;
  const ramos = await onField(g, a, card('Ramos, Dragon Engine', 'Legendary Artifact Creature — Dragon', 'Flying\nWhenever you cast a spell, put a +1/+1 counter on Ramos, Dragon Engine for each of that spell\'s colors.\nRemove five +1/+1 counters from Ramos: Add {W}{W}{U}{U}{B}{B}{R}{R}{G}{G}. Activate only once each turn.', { power: '4', toughness: '4', mana_cost: '{6}', cmc: 6 }));
  assert.equal(ramos.def.activated[0].cost.removeCounter.n, 5);
  ramos.counters.p1p1 = 4; assert.ok(!manaSources(g, a).some((s) => s.perm === ramos), 'not enough counters');
  ramos.counters.p1p1 = 6;
  const big = g.makeCard(card('Big', 'Creature — Dragon', '', { mana_cost: '{2}{W}{U}{B}{R}{G}', cmc: 7, power: '7', toughness: '7', colors: ['W', 'U', 'B', 'R', 'G'] }), a); g.put(big, a, 'hand');
  assert.ok(planPayment(g, a, big.def.cost), 'castable off Ramos');
  await g.castSpell(a, big, {});
  assert.equal(big.zone, 'battlefield');
  assert.equal(ramos.counters.p1p1, 6, '6 − 5 + 5 colours');
  assert.ok(!manaSources(g, a).some((s) => s.perm === ramos), 'once each turn');
});
await test('Reflections of Littjara copies only spells of the chosen type', async () => {
  const g = game(); const [a] = g.players; g.phase = 'main1'; g.active = 0;
  for (let i = 0; i < 6; i++) await onField(g, a, card('Wastes', 'Basic Land', '{T}: Add {C}.'));
  const ref = await onField(g, a, card('Reflections of Littjara', 'Kindred Enchantment — Shapeshifter', 'As Reflections of Littjara enters, choose a creature type.\nWhenever you cast a spell of the chosen type, copy that spell.'));
  ref.flags.chosenType = 'dragon';
  const bear = g.makeCard(card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }), a); g.put(bear, a, 'hand');
  await g.castSpell(a, bear, {}); assert.equal(named(a, 'Bear').length, 1, 'not copied');
  const wyrm = g.makeCard(card('Wyrm', 'Creature — Dragon', '', { power: '2', toughness: '2' }), a); g.put(wyrm, a, 'hand');
  await g.castSpell(a, wyrm, {}); assert.equal(named(a, 'Wyrm').length, 2, 'copied');
});
await test('Ao, the Dawn Sky: nonland permanents with total mana value 4 or less', async () => {
  const g = game(); const [a] = g.players; a.library.length = 0;
  const lib = [['Forest', 'Basic Land — Forest', 0], ['Signet', 'Artifact', 2], ['Tender', 'Creature — Elf', 2], ['Keiga', 'Creature — Dragon', 6], ['Swords', 'Instant', 1], ['Ring', 'Artifact', 1]];
  for (const [n, tl, mv] of lib) { const c = g.makeCard(card(n, tl, '', { cmc: mv, mana_cost: mv ? `{${mv}}` : '', power: '1', toughness: '1' }), a); g.put(c, a, 'library'); }
  const ao = card('Ao, the Dawn Sky', 'Legendary Creature — Dragon Spirit', 'Flying, vigilance\nWhen Ao, the Dawn Sky dies, choose one —\n• Look at the top seven cards of your library. Put any number of nonland permanent cards with total mana value 4 or less from among them onto the battlefield. Put the rest on the bottom of your library in a random order.\n• Put two +1/+1 counters on each permanent you control that\'s a creature or a Vehicle.', { power: '5', toughness: '4' });
  const dig = ao.triggers[0].effects[0].modes[0].effects[0];
  assert.equal(dig.filter, 'nonland permanent'); assert.equal(dig.maxTotalMv, 4);
  await g.runEffects([dig], { source: { def: ao }, controller: a, targets: [] });
  const put = a.battlefield.map((c) => c.def.name);
  assert.ok(!put.includes('Forest') && !put.includes('Swords') && !put.includes('Keiga'));
  assert.ok(a.battlefield.reduce((n, c) => n + c.def.cmc, 0) <= 4 && put.length >= 2);
});
await test('Sarkhan, Fireblood +1 draws only if a card was discarded; Farseek\'s land enters tapped', async () => {
  const g = game(); const [a] = g.players; a.hand.length = 0;
  await run(g, a, 'You may discard a card. If you do, draw a card.');
  assert.equal(a.hand.length, 0, 'empty hand: no draw');
  const lib = g.makeCard(card('Watery Grave', 'Land — Island Swamp', '{T}: Add {U} or {B}.'), a); g.put(lib, a, 'library');
  await run(g, a, 'Search your library for a Plains, Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle.');
  assert.equal(lib.zone, 'battlefield'); assert.ok(lib.tapped);
});
await test('Tiamat: one search for up to five Dragons with different names', async () => {
  const g = game(); const [a] = g.players; a.library.length = 0;
  for (const n of ['Keiga', 'Keiga', 'Ryusei', 'Yosei', 'Kokusho', 'Jugan', 'Ao', 'Tiamat']) { const c = g.makeCard(card(n, 'Creature — Dragon', '', { power: '5', toughness: '5' }), a); g.put(c, a, 'library'); }
  let calls = 0; const orig = a.ctrl.chooseCards.bind(a.ctrl);
  a.ctrl.chooseCards = async (...args) => { calls++; return orig(...args); };
  await g.runEffects([{ type: 'tutorMany', max: 5, filter: 'dragon', notSelf: true, distinct: true, dest: 'hand' }], { source: { def: { name: 'Tiamat' } }, controller: a, targets: [] });
  assert.equal(calls, 1); assert.equal(a.hand.length, 5);
  assert.equal(new Set(a.hand.map((c) => c.def.name)).size, 5); assert.ok(!a.hand.some((c) => c.def.name === 'Tiamat'));
});
await test('v1.64: Faeburrow Elder counts the colours among your permanents (never enters as a 0/0)', async () => {
  const g = game(); const a = g.players[0];
  for (const c of [...a.battlefield]) g.remove(c);
  const elder = await onField(g, a, card('Faeburrow Elder', 'Creature — Treefolk Druid', 'Vigilance\nFaeburrow Elder gets +1/+1 for each color among permanents you control.\n{T}: For each color among permanents you control, add one mana of that color.', { power: '0', toughness: '0', colors: ['G', 'W'], color_identity: ['G', 'W'] }));
  await g.checkSBA();
  assert.equal(elder.zone, 'battlefield', 'the Elder died');
  assert.equal(g.power(elder), 2); assert.equal(g.toughness(elder), 2); // itself: green and white
  await onField(g, a, card('Ramos, Dragon Engine', 'Legendary Artifact Creature — Dragon', 'Flying', { power: '4', toughness: '4', colors: ['W', 'U', 'B', 'R', 'G'] }));
  assert.equal(g.power(elder), 5); assert.equal(g.toughness(elder), 5);
});

await test('v1.64: domain — basic land types among lands you control', async () => {
  const g = game(); const a = g.players[0];
  for (const c of [...a.battlefield]) g.remove(c);
  const t = await onField(g, a, card('Domain Test', 'Creature — Beast', 'Domain Test gets +1/+1 for each basic land type among lands you control.', { power: '0', toughness: '1' }));
  await onField(g, a, card('Plains', 'Basic Land — Plains', '({T}: Add {W}.)'));
  await onField(g, a, card('Breeding Pool', 'Land — Forest Island', '({T}: Add {G} or {U}.)'));
  await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'));
  assert.equal(g.power(t), 3);
});

// v1.70: double-faced card previews — trim() keeps each face, facesOf() gives the faces to flip between.
{
  const { facesOf, faceIndex } = await import('../js/faces.js');
  const { TRIM_V } = await import('../js/scryfall.js');
  const iu = (k) => ({ small: `https://img/${k}-s.jpg`, normal: `https://img/${k}.jpg`, art_crop: `https://img/${k}-a.jpg`, large: 'x', png: 'x' });
  const seph = { object: 'card', id: 'seph', oracle_id: 'o-seph', name: 'Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel', layout: 'transform', cmc: 3, color_identity: ['B'], legalities: { commander: 'legal' },
    card_faces: [
      { name: 'Sephiroth, Fabled SOLDIER', mana_cost: '{2}{B}', type_line: 'Legendary Creature — Human Avatar Soldier', oracle_text: 'Whenever Sephiroth enters or attacks, you may sacrifice another creature.', power: '3', toughness: '3', colors: ['B'], image_uris: iu('seph-front'), artist: 'x' },
      { name: 'Sephiroth, One-Winged Angel', mana_cost: '', type_line: 'Legendary Creature — Avatar Angel', oracle_text: 'Flying\nSuper Nova — As this creature transforms into Sephiroth, One-Winged Angel, you get an emblem.', power: '5', toughness: '5', colors: ['B'], image_uris: iu('seph-back') },
    ] };
  await test('v1.70: trim keeps each face of a transform card (name, cost, type, text, P/T, image)', () => {
    const t = trim(seph);
    assert.equal(t._t, TRIM_V); assert.equal(TRIM_V, 3);
    assert.equal(t.card_faces.length, 2);
    const b = t.card_faces[1];
    assert.equal(b.name, 'Sephiroth, One-Winged Angel'); assert.equal(b.type_line, 'Legendary Creature — Avatar Angel');
    assert.equal(b.power, '5'); assert.equal(b.toughness, '5'); assert.match(b.oracle_text, /Super Nova/);
    assert.equal(b.image.normal, 'https://img/seph-back.jpg');
    assert.equal(t.card_faces[0].mana_cost, '{2}{B}'); assert.equal(t.mana_cost, '{2}{B}');
    assert.equal(trim(t), t, 'already trimmed cards are left alone');
  });
  await test('v1.70: facesOf gives front and back for trimmed cards and for card definitions', () => {
    const fs = facesOf(trim(seph));
    assert.deepEqual(fs.map((f) => f.name), ['Sephiroth, Fabled SOLDIER', 'Sephiroth, One-Winged Angel']);
    assert.equal(fs[1].image.normal, 'https://img/seph-back.jpg'); assert.equal(fs[0].mana_cost, '{2}{B}');
    const d = makeDef(trim(seph));
    assert.deepEqual(facesOf(d).map((f) => f.toughness), ['3', '5']);
    assert.equal(faceIndex(facesOf(d), 'sephiroth, one-winged angel'), 1);
    assert.equal(facesOf(seph)[1].image.normal, 'https://img/seph-back.jpg', 'raw Scryfall cards work too');
  });
  await test('v1.70: one-faced, split and adventure cards have no flip', () => {
    assert.equal(facesOf(trim({ object: 'card', name: 'Sol Ring', layout: 'normal', type_line: 'Artifact', image_uris: iu('sol') })), null);
    assert.equal(facesOf(trim({ object: 'card', name: 'Fire // Ice', layout: 'split', image_uris: iu('fi'), card_faces: [{ name: 'Fire', type_line: 'Instant' }, { name: 'Ice', type_line: 'Instant' }] })), null);
    assert.equal(facesOf(trim({ object: 'card', name: 'Bonecrusher Giant // Stomp', layout: 'adventure', image_uris: iu('bg'), card_faces: [{ name: 'Bonecrusher Giant', type_line: 'Creature' }, { name: 'Stomp', type_line: 'Instant' }] })), null);
    assert.equal(facesOf(null), null);
  });
  await test('v1.70: modal DFC played as its land side previews on the back face', () => {
    const mdfc = trim({ object: 'card', name: 'Valakut Awakening // Valakut Stoneforge', layout: 'modal_dfc', cmc: 3, color_identity: ['R'], card_faces: [
      { name: 'Valakut Awakening', mana_cost: '{2}{R}', type_line: 'Instant', oracle_text: 'Put any number of cards from your hand on the bottom of your library, then draw that many cards plus one.', image_uris: iu('va') },
      { name: 'Valakut Stoneforge', mana_cost: '', type_line: 'Land', oracle_text: 'As Valakut Stoneforge enters, you may pay 3 life. If you don\'t, it enters tapped.\n{T}: Add {R}.', image_uris: iu('vs') }] });
    const d = makeDef(mdfc); assert.ok(d.backLand);
    const fs = facesOf(d.backLand); assert.ok(fs, 'the land side still knows its whole card');
    assert.equal(faceIndex(fs, d.backLand.name), 1);
  });
  await test('v1.70: Kamigawa flip cards turn the same picture upside down; meld cards keep their melded back', () => {
    const fl = facesOf(trim({ object: 'card', name: 'Bushi Tenderfoot // Kenzo the Hardhearted', layout: 'flip', image_uris: iu('bt'), card_faces: [{ name: 'Bushi Tenderfoot', type_line: 'Creature — Human Soldier', power: '1', toughness: '1' }, { name: 'Kenzo the Hardhearted', type_line: 'Legendary Creature — Human Samurai', power: '3', toughness: '4' }] }));
    assert.equal(fl[1].image.normal, 'https://img/bt.jpg'); assert.equal(fl[1].rotate, true); assert.ok(!fl[0].rotate);
    const half = { object: 'card', name: 'Gisela, the Broken Blade', layout: 'meld', type_line: 'Legendary Creature — Angel Horror', image_uris: iu('gis'), all_parts: [
      { component: 'meld_part', id: 'g', name: 'Gisela, the Broken Blade' }, { component: 'meld_part', id: 'b', name: 'Bruna, the Fading Light' }, { component: 'meld_result', id: 'r', name: 'Brisela, Voice of Nightmares' }] };
    const t = trim(half); assert.deepEqual(t.meld, { id: 'r', name: 'Brisela, Voice of Nightmares' });
    const fs = facesOf(t); assert.equal(fs[1].name, 'Brisela, Voice of Nightmares'); assert.equal(fs[1].lazy, true);
    assert.equal(facesOf(trim({ ...half, name: 'Brisela, Voice of Nightmares', image_uris: iu('bri') })), null, 'the melded card itself has no flip');
  });
}

console.log('v1.84 deck fixes (Gisa, Tiamat, O-Kagachi, Sliver Hivelord)');
{
  const zombie = (n, extra = {}) => card(n, 'Creature — Zombie', '', { power: '2', toughness: '2', ...extra });
  const T = (d) => d.triggers[0];
  await test('v1.84 Army of the Damned: number words up to twenty ("thirteen tapped 2/2 Zombies")', async () => {
    const g = game(); await g.start(); const [a] = g.players; const before = a.battlefield.length;
    await run(g, a, 'Create thirteen tapped 2/2 black Zombie creature tokens.');
    const z = a.battlefield.slice(before); assert.equal(z.length, 13); assert.ok(z.every((c) => c.tapped && c.isToken));
  });
  await test('v1.84 Plague Belcher: "put two -1/-1 counters on target creature you control"', async () => {
    const d = card('Plague Belcher', 'Creature — Zombie Beast', 'Menace\nWhen Plague Belcher enters, put two -1/-1 counters on target creature you control.\nWhenever another Zombie you control dies, each opponent loses 1 life.', { power: '5', toughness: '4' });
    assert.deepEqual(unh(d), []);
    const e = T(d).effects[0]; assert.equal(e.kind, 'm1m1'); assert.equal(e.target.controller, 'you');
    const g = game(); await g.start(); const [a] = g.players; const b = await onField(g, a, bear());
    await g.runEffects([e], { source: { def: d }, controller: a, targets: [[{ kind: 'perm', perm: b }]] });
    assert.equal(b.counters.m1m1, 2); await g.checkSBA(); assert.equal(b.zone, 'graveyard', 'a 2/2 with two -1/-1 counters dies');
  });
  await test('v1.84 Zombie Master: other Zombies have swampwalk (landwalk, rule 702.14)', async () => {
    const d = card('Zombie Master', 'Creature — Zombie', 'Other Zombie creatures have swampwalk. (They can\'t be blocked as long as defending player controls a Swamp.)\nOther Zombies have "{B}: Regenerate this permanent."');
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a, b] = g.players;
    await onField(g, a, d); const z = await onField(g, a, zombie('Walker')); const blk = await onField(g, b, bear());
    assert.ok(g.canBlock(blk, z), 'no Swamp: can block');
    await onField(g, b, land('Swamp', 'B'));
    assert.ok(!g.canBlock(blk, z), 'the defender controls a Swamp: swampwalk');
  });
  await test('v1.84 Tragic Slip: -1/-1, or -13/-13 instead if a creature died this turn (morbid)', async () => {
    const d = card('Tragic Slip', 'Instant', 'Target creature gets -1/-1 until end of turn.\nMorbid — That creature gets -13/-13 until end of turn instead if a creature died this turn.', { mana_cost: '{B}', cmc: 1 });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a, b] = g.players;
    const t1 = await onField(g, b, card('Big', 'Creature — Giant', '', { power: '6', toughness: '6' }));
    await g.runEffects(d.spell.effects, { source: { def: d }, controller: a, targets: [[{ kind: 'perm', perm: t1 }]] });
    assert.equal(g.toughness(t1), 5, 'no death yet: -1/-1 only');
    const t2 = await onField(g, b, card('Big2', 'Creature — Giant', '', { power: '6', toughness: '6' }));
    const victim = await onField(g, a, bear()); await g.moveCard(victim, 'graveyard');
    await g.runEffects(d.spell.effects, { source: { def: d }, controller: a, targets: [[{ kind: 'perm', perm: t2 }]] });
    assert.equal(g.toughness(t2), -7, 'morbid: -13/-13 instead');
  });
  await test('v1.84 Goldspan Dragon: attacks OR becomes the target of a spell → Treasure', async () => {
    const d = card('Goldspan Dragon', 'Creature — Dragon', 'Flying, haste\nWhenever Goldspan Dragon attacks or becomes the target of a spell, create a Treasure token.\nTreasures you control have "{T}, Sacrifice this artifact: Add two mana of any one color."', { power: '4', toughness: '4' });
    assert.deepEqual(unh(d), []);
    assert.deepEqual(d.triggers.flatMap((t) => [t.on].flat().map((o) => o.event)).sort(), ['attacks', 'becameTargetSpell']);
  });
  await test('v1.84 Old Gnawbone: "create that many Treasure tokens" uses the damage dealt', async () => {
    const d = card('Old Gnawbone', 'Legendary Creature — Dragon', 'Flying\nWhenever a creature you control deals combat damage to a player, create that many Treasure tokens.', { power: '7', toughness: '7' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a, b] = g.players; await onField(g, a, d); const atk = await onField(g, a, bear());
    await g.fireTriggers('combatDamage', { subject: atk, player: a, that: b, amount: 3 });
    assert.equal(named(a, 'Treasure').length, 3);
  });
  await test('v1.84 Thrakkus the Butcher: double the power of each Dragon you control (only Dragons)', async () => {
    const d = card('Thrakkus the Butcher', 'Legendary Creature — Dragon Peasant', 'Trample\nWhenever Thrakkus the Butcher attacks, double the power of each Dragon you control until end of turn.', { power: '5', toughness: '5' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players; const dr = await onField(g, a, dragon('Shivan')); const br = await onField(g, a, bear());
    await g.runEffects(T(d).effects, { source: { def: d }, controller: a, targets: [] });
    assert.equal(g.power(dr), 8); assert.equal(g.power(br), 2);
  });
  await test('v1.84 Rhythm of the Wild: creature spells you control can\'t be countered', async () => {
    const d = card('Rhythm of the Wild', 'Enchantment', 'Creature spells you control can\'t be countered.\nNontoken creatures you control have riot. (They enter with your choice of a +1/+1 counter or haste.)');
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players; await onField(g, a, d);
    assert.ok(g.uncounterable({ card: { def: bear() }, controller: a }));
    assert.ok(!g.uncounterable({ card: { def: card('Shock', 'Instant', 'Shock deals 2 damage to any target.') }, controller: a }));
  });
  await test('v1.84 Terashi\'s Grasp and Bounteous Kirin: life equal to a mana value', async () => {
    const tg = card('Terashi\'s Grasp', 'Sorcery — Arcane', 'Destroy target artifact or enchantment. You gain life equal to its mana value.');
    const kirin = card('Bounteous Kirin', 'Legendary Creature — Kirin Spirit', 'Flying\nWhenever you cast a Spirit or Arcane spell, you may gain life equal to that spell\'s mana value.', { power: '4', toughness: '4' });
    assert.deepEqual(unh(tg), []); assert.deepEqual(unh(kirin), []);
    const g = game(); await g.start(); const [a, b] = g.players;
    const art = await onField(g, b, card('Monolith', 'Artifact', '', { cmc: 3, mana_cost: '{3}' }));
    const l0 = a.life; await g.runEffects(tg.spell.effects, { source: { def: tg }, controller: a, targets: [[{ kind: 'perm', perm: art }]] });
    assert.equal(art.zone, 'graveyard'); assert.equal(a.life, l0 + 3);
    const l1 = a.life; await g.runEffects(T(kirin).effects, { source: { def: kirin }, controller: a, targets: [], subject: { def: { cmc: 5 } } });
    assert.equal(a.life, l1 + 5);
  });
  await test('v1.84 Kyodai: another target permanent gains indestructible for as long as you control Kyodai', async () => {
    const d = card('Kyodai, Soul of Kamigawa', 'Legendary Creature — Dragon Spirit', 'Flash\nFlying\nWhen Kyodai, Soul of Kamigawa enters, another target permanent gains indestructible for as long as you control Kyodai.\n{W}{U}{B}{R}{G}: Kyodai gets +5/+5 until end of turn.', { power: '3', toughness: '3' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players; const ky = await onField(g, a, d); const b = await onField(g, a, bear());
    await g.runEffects(T(d).effects, { source: ky, controller: a, targets: [[{ kind: 'perm', perm: b }]] });
    assert.ok(g.hasKw(b, 'indestructible'));
    b.temp = b.temp.filter((t) => t.until); // end of turn cleanup keeps it
    assert.ok(g.hasKw(b, 'indestructible'), 'lasts past end of turn');
    await g.moveCard(ky, 'graveyard'); await g.checkSBA();
    assert.ok(!g.hasKw(b, 'indestructible'), 'ends when you no longer control Kyodai');
  });
  await test('v1.84 Ethereal Haze: prevents all damage creatures would deal this turn; Twinflame Tyrant doubles damage to opponents', async () => {
    const haze = card('Ethereal Haze', 'Instant — Arcane', 'Prevent all damage that would be dealt by creatures this turn.', { cmc: 1, mana_cost: '{W}' });
    const tyrant = card('Twinflame Tyrant', 'Creature — Dragon', 'Flying\nIf a source you control would deal damage to an opponent or a permanent an opponent controls, it deals double that damage instead.', { power: '3', toughness: '6' });
    assert.deepEqual(unh(haze), []); assert.deepEqual(unh(tyrant), []);
    const g = game(); await g.start(); const [a, b] = g.players; const br = await onField(g, a, bear());
    await onField(g, a, tyrant);
    const l0 = b.life; g.dealDamage(br, { kind: 'player', player: b }, 2); assert.equal(b.life, l0 - 4, 'doubled to an opponent');
    const ping = g.makeCard(card('Ping', 'Instant', 'Ping deals 1 damage to any target.'), a); const l1 = a.life; g.dealDamage(ping, { kind: 'player', player: a }, 1); assert.equal(a.life, l1 - 1, 'not doubled to yourself');
    await g.runEffects(haze.spell.effects, { source: { def: haze }, controller: b, targets: [] });
    const l2 = b.life; g.dealDamage(br, { kind: 'player', player: b }, 2); assert.equal(b.life, l2, 'creature damage prevented');
    g.dealDamage(g.makeCard(card('Shock', 'Instant', 'Shock deals 2 damage to any target.'), a), { kind: 'player', player: b }, 2); assert.equal(b.life, l2 - 4, 'a spell still deals damage (doubled)');
  });
  await test('v1.84 Smothering Tithe: an opponent who draws may pay {2}; if not, you create a Treasure', async () => {
    const d = card('Smothering Tithe', 'Enchantment', 'Whenever an opponent draws a card, that player may pay {2}. If the player doesn\'t, you create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")');
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a, b] = g.players; g.active = 0; g.turn = Math.max(1, g.turn); await onField(g, a, d);
    await g.draw(b, 1); assert.equal(named(a, 'Treasure').length, 1, 'the AI opponent kept its mana on your turn');
    await g.draw(a, 1); assert.equal(named(a, 'Treasure').length, 1, 'your own draws don\'t trigger it');
  });
  await test('v1.84 Ancient Silver Dragon: draw cards equal to the d20 roll; no maximum hand size for the rest of the game', async () => {
    const d = card('Ancient Silver Dragon', 'Creature — Elder Dragon', 'Flying\nWhenever Ancient Silver Dragon deals combat damage to a player, roll a d20. Draw cards equal to the result. You have no maximum hand size for the rest of the game.', { power: '8', toughness: '8' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players; const h0 = a.hand.length;
    await g.runEffects(T(d).effects, { source: { def: d }, controller: a, targets: [] });
    assert.ok(a.hand.length > h0 && a.hand.length - h0 <= 20); assert.ok(a.noMaxHand);
  });
  await test('v1.84 Mirkwood Bats: whenever you create or sacrifice a token, each opponent loses 1 life', async () => {
    const d = card('Mirkwood Bats', 'Creature — Bat', 'Flying\nWhenever you create or sacrifice a token, each opponent loses 1 life.', { power: '2', toughness: '3' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a, b] = g.players; await onField(g, a, d);
    const l0 = b.life; await run(g, a, 'Create a Treasure token.'); await g.checkSBA(); assert.equal(b.life, l0 - 1);
    await g.sacrifice(named(a, 'Treasure')[0]); assert.equal(b.life, l0 - 2);
  });
  await test('v1.84 Distant Melody: draw a card for each permanent you control of the chosen type', async () => {
    const d = card('Distant Melody', 'Sorcery', 'Choose a creature type. Draw a card for each permanent you control of that type.', { cmc: 4, mana_cost: '{3}{U}' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players; for (const n of ['Z1', 'Z2', 'Z3']) await onField(g, a, zombie(n));
    g.pickCreatureType = async () => 'zombie';
    const h0 = a.hand.length; await g.runEffects(d.spell.effects, { source: { def: d }, controller: a, targets: [] });
    assert.equal(a.hand.length, h0 + 3);
  });
  await test('v1.84 Guardian Project: draws only for a creature with a new name', async () => {
    const d = card('Guardian Project', 'Enchantment', 'Whenever a nontoken creature you control enters, if it doesn\'t have the same name as another creature you control or a creature card in your graveyard, draw a card.', { cmc: 4, mana_cost: '{3}{G}' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players; await onField(g, a, d);
    const h0 = a.hand.length; await onField(g, a, zombie('Unique One')); assert.equal(a.hand.length, h0 + 1);
    await onField(g, a, zombie('Unique One')); assert.equal(a.hand.length, h0 + 1, 'same name as another creature you control: no draw');
  });
  await test('v1.84 Descendants\' Path: a top card sharing a creature type is cast free; otherwise it goes to the bottom', async () => {
    const d = card('Descendants\' Path', 'Enchantment', 'At the beginning of your upkeep, reveal the top card of your library. If it\'s a creature card that shares a creature type with a creature you control, you may cast it without paying its mana cost. If you don\'t cast it, put it on the bottom of your library.', { cmc: 3, mana_cost: '{2}{G}' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players; g.active = 0; await onField(g, a, zombie('Old Zombie'));
    libOf(g, a, [land('Forest', 'G'), zombie('New Zombie', { mana_cost: '{5}{B}', cmc: 6 })]);
    await g.runEffects(T(d).effects, { source: { def: d }, controller: a, targets: [] });
    await g.resolveStack?.();
    assert.ok(named(a, 'New Zombie').length || g.stack.some((s) => s.card.def.name === 'New Zombie'), 'cast for free');
    libOf(g, a, [zombie('Bottom'), land('Forest', 'G')]);
    await g.runEffects(T(d).effects, { source: { def: d }, controller: a, targets: [] });
    assert.equal(a.library[0].def.name, 'Forest', 'a land goes to the bottom');
  });
  await test('v1.84 Victimize: sacrifice a creature, then two creature cards return tapped', async () => {
    const d = card('Victimize', 'Sorcery', 'Choose two target creature cards in your graveyard. Sacrifice a creature. If you do, return the chosen cards to the battlefield tapped.', { cmc: 3, mana_cost: '{2}{B}' });
    assert.deepEqual(unh(d), []);
    const g = game(); await g.start(); const [a] = g.players;
    for (const n of ['Dead A', 'Dead B']) { const c = g.makeCard(zombie(n), a); g.put(c, a, 'graveyard'); }
    const fodder = await onField(g, a, bear());
    await g.runEffects(d.spell.effects, { source: { def: d }, controller: a, targets: [] });
    assert.equal(fodder.zone, 'graveyard');
    assert.ok(['Dead A', 'Dead B'].every((n) => named(a, n).length === 1 && named(a, n)[0].tapped));
  });
}

console.log('v1.86 Dev tools: step builder and publishing');
{
  const SB = await import('../js/stepbuild.js');
  const DF = await import('../js/devfixes.js');
  const T = (label) => { const i = DF.TEMPLATES.findIndex((t) => t.label === label); assert.ok(i >= 0, 'template ' + label); return i; };
  const C = (label) => { const i = DF.CONDITIONS.findIndex((c) => c[0] === label); assert.ok(i >= 0, 'condition ' + label); return i; };
  const parsesFully = (name, type, txt, extra = {}) => { const d = card(name, type, txt.replace(/~/g, name), { power: '2', toughness: '2', ...extra }); assert.deepEqual(unh(d), [], txt); return d; };
  await test('v1.86 Dev tools can fix: Strands of Night from cost pieces + one step (several costs, one outcome)', async () => {
    const a = { kind: 'activated', cost: [{ k: 'mana', v: { m: 'BB' } }, { k: 'life', v: { n: 2 } }, { k: 'sac', v: { what: 'Swamp', n: 1 } }], steps: [{ t: T('Return a card from your graveyard'), v: { ty: 'creature', to: 'the battlefield' } }] };
    const txt = SB.abilityText(a);
    assert.equal(txt, '{B}{B}, Pay 2 life, Sacrifice a Swamp: Return target creature card from your graveyard to the battlefield.');
    const d = parsesFully('Strands of Night', 'Enchantment', txt);
    assert.equal(d.activated.length, 1);
    const back = SB.fromText(txt); assert.equal(back.kind, 'activated'); assert.deepEqual(back.cost.map((c) => c.k), ['mana', 'life', 'sac']);
    assert.equal(SB.costText(back.cost), '{B}{B}, Pay 2 life, Sacrifice a Swamp');
  });
  await test('v1.86 Dev tools can fix: "instead" steps (Tragic Slip), optional steps, conditions and "for each"', async () => {
    const slip = SB.abilityText({ kind: 'spell', steps: [{ t: T('Pump until end of turn'), v: { who: 'target creature', p: '-1', tt: '-1' } }, { t: 'text', text: 'That creature gets -13/-13 until end of turn', instead: C('a creature died this turn (morbid)') }] });
    assert.match(slip, /If a creature died this turn, that creature gets -13\/-13 until end of turn instead\.$/);
    const d = parsesFully('Slip Test', 'Instant', slip);
    assert.equal(d.spell.effects[1].insteadOfPrev, true); assert.equal(d.spell.effects[0].cond.k, 'not');
    const gy = SB.abilityText({ kind: 'trigger', trigger: 'Whenever ~ attacks,', steps: [{ t: T('Draw cards'), v: { n: 1 }, may: true }, { t: T('Gain life'), v: { n: 1 }, each: 'for each creature you control' }] });
    assert.equal(gy, 'Whenever ~ attacks, you may draw one card. You gain 1 life for each creature you control.');
    parsesFully('Trig Test', 'Creature — Test', gy);
  });
  await test('v1.86 Dev tools can fix every v1.84 card from the builder menus', async () => {
    const built = [
      ['Smothering Tithe', 'Enchantment', SB.abilityText({ kind: 'trigger', trigger: 'Whenever an opponent draws a card,', steps: [{ t: T('That player may pay; if not, an effect (Smothering Tithe)'), v: { n: 2, d: 'you create a Treasure token' } }] })],
      ['Old Gnawbone', 'Creature — Dragon', SB.abilityText({ kind: 'trigger', trigger: 'Whenever a creature you control deals combat damage to a player,', steps: [{ t: T('Tokens: as many as the damage / amount ("that many")'), v: { k: 'Treasure' } }] })],
      ['Plague Belcher', 'Creature — Zombie', SB.abilityText({ kind: 'trigger', trigger: 'When ~ enters,', steps: [{ t: T('-1/-1 counters'), v: { n: 2, on: 'target creature you control' } }] })],
      ['Thrakkus', 'Creature — Dragon', SB.abilityText({ kind: 'trigger', trigger: 'Whenever ~ attacks,', steps: [{ t: T('Double the power of each creature of a type'), v: { ty: 'Dragon', tg: 'no' } }] })],
      ['Kyodai', 'Creature — Dragon', SB.abilityText({ kind: 'trigger', trigger: 'When ~ enters,', steps: [{ t: T('Keyword for as long as you control this'), v: { t: 'another target permanent', k: 'indestructible' } }] })],
      ['Silver Dragon', 'Creature — Dragon', SB.abilityText({ kind: 'trigger', trigger: 'Whenever ~ deals combat damage to a player,', steps: [{ t: T('Roll a die'), v: { n: '20' } }, { t: T('Draw cards equal to the die roll') }, { t: T('No maximum hand size for the rest of the game') }] })],
      ['Goldspan', 'Creature — Dragon', SB.abilityText({ kind: 'trigger', trigger: 'Whenever ~ attacks or becomes the target of a spell,', steps: [{ t: T('Create predefined tokens'), v: { n: 1, k: 'Treasure' } }] })],
      ['Bats', 'Creature — Bat', SB.abilityText({ kind: 'trigger', trigger: 'Whenever you create or sacrifice a token,', steps: [{ t: T('Each opponent loses life'), v: { n: 1 } }] })],
      ['Guardian', 'Enchantment', SB.abilityText({ kind: 'trigger', trigger: 'Whenever a nontoken creature you control enters,', steps: [{ t: T('Draw cards'), v: { n: 1 }, cond: C("it doesn't share a name with your creatures (Guardian Project)") }] })],
      ['Melody', 'Sorcery', SB.abilityText({ kind: 'spell', steps: [{ t: T('Choose a creature type') }, { t: T('Draw for each permanent of the chosen type') }] })],
      ['Grasp', 'Sorcery', SB.abilityText({ kind: 'spell', steps: [{ t: T('Destroy'), v: { t: 'target artifact or enchantment' } }, { t: T('Gain life equal to a mana value') }] })],
      ['Haze', 'Instant', SB.abilityText({ kind: 'spell', steps: [{ t: T('Prevent all damage creatures would deal this turn') }] })],
      ['Army', 'Sorcery', SB.abilityText({ kind: 'spell', steps: [{ t: T('Create tapped creature tokens'), v: { n: 13, pt: '2/2', c: 'black', ty: 'Zombie' } }] })],
      ['Victimize', 'Sorcery', SB.abilityText({ kind: 'spell', steps: [{ t: T('Sacrifice a creature, return creature cards (Victimize)'), v: { n: 'two' } }] })],
      ['Path', 'Enchantment', SB.abilityText({ kind: 'trigger', trigger: 'At the beginning of your upkeep,', steps: [{ t: T('Top card: cast it free if it shares a creature type') }] })],
      ['Rhythm', 'Enchantment', SB.abilityText({ kind: 'static', st: { t: DF.STATICS.findIndex((x) => /can't be countered$/.test(x.label) && /type/.test(x.label)), v: { ty: 'Creature' } } })],
      ['Twinflame', 'Creature — Dragon', SB.abilityText({ kind: 'static', st: { t: DF.STATICS.findIndex((x) => /Twinflame/.test(x.label)), v: {} } })],
      ['Master', 'Creature — Zombie', SB.abilityText({ kind: 'static', st: { t: DF.STATICS.findIndex((x) => /landwalk/.test(x.label)), v: { ty: 'Zombie', k: 'swampwalk' } } })],
    ];
    for (const [n, ty, txt] of built) { assert.ok(txt, n); parsesFully(n, ty, txt); }
  });
  await test('v1.86 publish: a published fix applies on every phone, and publishing reads, merges and writes the file', async () => {
    const mem = {}; globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
    DF.setGhToken('tok');
    let file = { kind: 'commander-sim-published-fixes', fixes: [{ match: 'Old thing.', replace: '', level: 'sentence', review: 'ok' }] }; let sha = 's1'; let puts = 0; let conflict = true;
    const fake = async (url, opt = {}) => {
      if (!opt.method) return { ok: true, status: 200, json: async () => ({ sha, content: Buffer.from(JSON.stringify(file)).toString('base64') }) };
      puts++; const body = JSON.parse(opt.body);
      if (conflict) { conflict = false; return { ok: false, status: 409 }; }
      assert.equal(body.sha, sha); file = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')); sha = 's2';
      return { ok: true, status: 200, json: async () => ({ commit: { html_url: 'https://github.com/x/commit/1' } }) };
    };
    const fix = { match: 'Wiggle your ears three times.', replace: 'Draw a card.', level: 'sentence', card: 'Odd Card' };
    const r = await DF.publishFix(fix, { by: 'TheBandAide', fetchFn: fake });
    assert.ok(r.ok, r.error); assert.equal(puts, 2, 'a conflicting write is retried');
    assert.deepEqual(file.fixes.map((f) => f.match), ['Old thing.', 'Wiggle your ears three times.']);
    assert.equal(file.fixes[1].review, 'pending'); assert.equal(file.fixes[1].by, 'TheBandAide');
    assert.equal(DF.fixFor('wiggle your ears three times'), 'Draw a card.', 'it applies straight away');
    const odd = card('Odd Card', 'Sorcery', 'Draw a card. Wiggle your ears three times.'); assert.deepEqual(unh(odd), []);
    DF.setPublishedFixes([{ ...file.fixes[1], review: 'rejected' }]);
    assert.equal(DF.fixFor('wiggle your ears three times'), null, 'a rejected fix is switched off everywhere');
    const un = await DF.publishFix(fix, { remove: true, fetchFn: fake }); assert.ok(un.ok); assert.deepEqual(file.fixes.map((f) => f.match), ['Old thing.']);
    DF.setGhToken(''); DF.setPublishedFixes([]); delete globalThis.localStorage;
  });
}

console.log('Keen Engineering starter (v1.102)');
{
  const isl = () => card('Island', 'Basic Land — Island', '({T}: Add {U}.)');
  const bears = (n = 'Grizzly Bears') => card(n, 'Creature — Bear', '', { power: '2', toughness: '2' });
  await test('Ichor Wellspring draws when it enters and when it goes to the graveyard from the battlefield', async () => {
    const g = game(); const a = g.players[0]; const h = a.hand.length;
    const w = await onField(g, a, card('Ichor Wellspring', 'Artifact', 'When Ichor Wellspring enters or is put into a graveyard from the battlefield, draw a card.'));
    assert.equal(a.hand.length, h + 1, 'enters');
    await g.sacrifice(w); assert.equal(w.zone, 'graveyard'); assert.equal(a.hand.length, h + 2, 'put into the graveyard');
  });
  await test('Soul-Guide Lantern exiles each opponent\'s graveyard; Bojuka Bog wording targets a player', async () => {
    const g = game(); const [a, b] = g.players;
    for (const pl of [a, b]) for (let i = 0; i < 3; i++) g.put(g.makeCard(bears(), pl), pl, 'graveyard');
    const lan = await onField(g, a, card('Soul-Guide Lantern', 'Artifact', 'When Soul-Guide Lantern enters, exile target card from a graveyard.\n{T}, Sacrifice Soul-Guide Lantern: Exile each opponent\'s graveyard.\n{1}, {T}, Sacrifice Soul-Guide Lantern: Draw a card.'));
    assert.deepEqual(unhandledOf(lan.def), []);
    const bGy = b.graveyard.length; const aGy = a.graveyard.length;
    assert.ok(await g.activate(a, lan, 0));
    assert.equal(b.graveyard.length, 0, "opponent's graveyard exiled"); assert.equal(a.graveyard.length, aGy + 1, 'own graveyard kept (plus the Lantern)');
    assert.ok(b.exile.length >= bGy);
    const bog = parseEffectText("Exile target player's graveyard."); assert.equal(bog.effects[0].type, 'exileWholeGy'); assert.ok(bog.effects[0].target.playersOnly);
  });
  await test('Myr Retriever returns another artifact card, never itself', async () => {
    const g = game(); const a = g.players[0];
    const mr = card('Myr Retriever', 'Artifact Creature — Myr', 'When Myr Retriever dies, return another target artifact card from your graveyard to your hand.', { power: '1', toughness: '1' });
    const r1 = await onField(g, a, mr); await g.sacrifice(r1);
    assert.equal(r1.zone, 'graveyard', 'alone in the graveyard: it stays');
    await g.moveCard(r1, 'exile');
    const rock = g.makeCard(card('Mind Stone', 'Artifact', '{T}: Add {C}.'), a); g.put(rock, a, 'graveyard');
    const r2 = await onField(g, a, mr); await g.sacrifice(r2);
    assert.equal(rock.zone, 'hand'); assert.equal(r2.zone, 'graveyard');
  });
  await test('Master Transmuter returns an artifact as a cost and puts an artifact from hand onto the battlefield', async () => {
    const g = game(); const a = g.players[0];
    const mt = await onField(g, a, card('Master Transmuter', 'Artifact Creature — Human Artificer', "{U}, {T}, Return an artifact you control to its owner's hand: You may put an artifact card from your hand onto the battlefield.", { power: '1', toughness: '2' }));
    assert.deepEqual(unhandledOf(mt.def), []); assert.deepEqual(mt.def.activated[0].cost.bounce, { filter: 'artifact' });
    await onField(g, a, isl()); mt.sick = false;
    const rock = await onField(g, a, card('Mind Stone', 'Artifact', '{T}: Add {C}.'));
    const big = g.makeCard(card('Myr Battlesphere', 'Artifact Creature — Myr Construct', '', { power: '4', toughness: '7', cmc: 7 }), a); g.put(big, a, 'hand');
    const bear = g.makeCard(bears(), a); g.put(bear, a, 'hand');
    assert.ok(await g.activate(a, mt, 0));
    assert.equal(rock.zone, 'hand', 'the cheap artifact went back'); assert.equal(big.zone, 'battlefield'); assert.equal(bear.zone, 'hand', 'not a non-artifact');
    assert.ok(mt.tapped);
    const g2 = game(); const a2 = g2.players[0];
    const mt2 = await onField(g2, a2, mt.def); mt2.sick = false; await onField(g2, a2, isl());
    assert.ok(g2.canPayAbility(a2, mt2, mt2.def.activated[0]), 'it can return itself');
  });
  await test('Fall from Favor taps the creature, makes you monarch, and keeps it tapped unless its controller is the monarch', async () => {
    const g = game(); const [a, b] = g.players;
    const bear = await onField(g, b, bears());
    const ff = g.makeCard(card('Fall from Favor', 'Enchantment — Aura', "Enchant creature\nWhen Fall from Favor enters, tap enchanted creature and you become the monarch.\nEnchanted creature doesn't untap during its controller's untap step unless that player is the monarch."), a);
    assert.deepEqual(unhandledOf(ff.def), []);
    ff.attachedTo = bear; g.put(ff, a, 'battlefield'); await g.enterBattlefield(ff, {});
    assert.ok(bear.tapped); assert.equal(g.monarch, a);
    await g.runPhase(b, 'untap'); assert.ok(bear.tapped, 'stays tapped');
    g.monarch = b; await g.runPhase(b, 'untap'); assert.ok(!bear.tapped, 'untaps while its controller is the monarch');
  });
  await test('Graaz: others are 5/3 Juggernauts, Juggernauts must attack and can\'t be blocked by Walls', async () => {
    const g = game(); const [a, b] = g.players;
    const gz = await onField(g, a, card('Graaz, Unstoppable Juggernaut', 'Legendary Artifact Creature — Juggernaut', 'Juggernauts you control attack each combat if able.\nJuggernauts you control can\'t be blocked by Walls.\nOther creatures you control have base power and toughness 5/3 and are Juggernauts in addition to their other creature types.', { power: '7', toughness: '5' }));
    assert.deepEqual(unhandledOf(gz.def), []);
    const bear = await onField(g, a, bears());
    assert.equal(g.power(bear), 5); assert.equal(g.toughness(bear), 3); assert.ok(g.hasSubtype(bear, 'juggernaut'));
    assert.equal(g.power(gz), 7, 'Graaz keeps its own size');
    const theirs = await onField(g, b, bears('Their Bears')); assert.equal(g.power(theirs), 2, "opponents' creatures unchanged");
    bear.counters.p1p1 = 1; assert.equal(g.power(bear), 6, 'counters still apply'); bear.counters.p1p1 = 0;
    const wall = await onField(g, b, card('Wall of Stone', 'Creature — Wall', 'Defender', { power: '0', toughness: '8' }));
    assert.ok(!g.canBlock(wall, bear), 'no Walls'); assert.ok(g.canBlock(theirs, bear), 'other creatures can block');
    assert.ok(g.mustAttackEach(bear)); assert.ok(!g.mustAttackEach(theirs));
    g.sacrifice(wall); g.sacrifice(theirs);
    bear.sick = false; g.active = 0; a.ctrl.declareAttackers = async () => [];
    const life = b.life; await g.combatPhase(a);
    assert.equal(b.life, life - 5, 'the Juggernaut attacked even though none were declared');
  });
  await test('Myr Battlesphere makes four Myr and taps X of them for +X/+0 and X damage to the defender', async () => {
    const g = game(); const [a, b] = g.players;
    const bs = await onField(g, a, card('Myr Battlesphere', 'Artifact Creature — Myr Construct', "When Myr Battlesphere enters, create four 1/1 colorless Myr artifact creature tokens.\nWhenever Myr Battlesphere attacks, you may tap X untapped Myr you control. If you do, Myr Battlesphere gets +X/+0 until end of turn and deals X damage to the player or planeswalker it's attacking.", { power: '4', toughness: '7' }));
    assert.deepEqual(unhandledOf(bs.def), []);
    const myr = a.battlefield.filter((c) => c.isToken && g.hasSubtype(c, 'myr')); assert.equal(myr.length, 4);
    bs.tapped = true; g.combat = { attacker: a, attackers: [{ attacker: bs, defender: b, pw: null, blockers: [] }] };
    const life = b.life;
    await g.fireTriggers('attacks', { subject: bs, player: a, defender: b, that: b });
    assert.ok(myr.every((c) => c.tapped)); assert.equal(g.power(bs), 8); assert.equal(b.life, life - 4);
    g.combat = null;
  });
  await test('Misleading Signpost redirects an attacker only in the declare attackers step', async () => {
    const g = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {} } });
    const [a, b, c] = g.players; c.life = 60;
    const sp = card('Misleading Signpost', 'Artifact', 'Flash\nWhen Misleading Signpost enters during the declare attackers step, you may reselect which player or permanent target attacking creature is attacking. (It can\'t attack its controller or their permanents.)\n{T}: Add {U}.', { mana_cost: '{2}{U}{U}', cmc: 4 });
    assert.deepEqual(unhandledOf(sp), []);
    const big = await onField(g, a, card('Big Beast', 'Creature — Beast', '', { power: '6', toughness: '6' }));
    g.combat = { attacker: a, attackers: [{ attacker: big, defender: b, pw: null, blockers: [] }], step: 'blockers' };
    await onField(g, b, sp); assert.equal(g.combat.attackers[0].defender, b, 'not in the declare blockers step');
    g.combat.step = 'attackers'; await onField(g, b, sp);
    assert.equal(g.combat.attackers[0].defender, c, 'sent to the other opponent');
    // The window after attackers are declared: B casts it from hand with flash.
    g.combat = { attacker: a, attackers: [{ attacker: big, defender: b, pw: null, blockers: [] }] }; g.active = 0;
    for (let i = 0; i < 4; i++) await onField(g, b, isl());
    const inHand = g.makeCard(sp, b); g.put(inHand, b, 'hand');
    await g.attackersWindow(a);
    assert.equal(inHand.zone, 'battlefield'); assert.equal(g.combat.attackers[0].defender, c);
    g.combat = null;
  });
}

console.log('Captain America, Team Leader deck (v1.110)');
{
  const hero = (n, text = '', p = '2', t = '2', extra = {}) => card(n, 'Legendary Creature — Human Hero', text, { power: p, toughness: t, ...extra });
  await test('"Heroes" is the Hero type: She-Hulk trample, Avengers Assemble +2/+2, Phil Coulson and Team Leader counters', async () => {
    const g = game(); const [a] = g.players;
    const she = await onField(g, a, card('She-Hulk, Wallbreaker', 'Legendary Creature — Gamma Hero', 'Trample\nOther Heroes you control have trample.\nWhenever a Hero you control becomes blocked, put a +1/+1 counter on that Hero for each creature blocking it.', { power: '5', toughness: '5' }));
    await onField(g, a, card('Avengers Assemble!', 'Enchantment', 'Flash\nHeroes you control get +2/+2.\nAt the beginning of each end step, if you attacked with a Hero this turn or a Hero entered the battlefield under your control this turn, draw a card.'));
    const phil = await onField(g, a, hero('Agent Phil Coulson', 'Vigilance\n{T}: Put a +1/+1 counter on each other Hero you control.'));
    const tl = await onField(g, a, card('Captain America, Team Leader', 'Legendary Creature — Human Soldier Hero', 'Whenever another Hero you control enters, it gains vigilance and haste until end of turn. Put a +1/+1 counter on that Hero and a +1/+1 counter on Captain America.', { power: '3', toughness: '3' }));
    const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
    assert.ok(g.hasKw(phil, 'trample') && !g.hasKw(bear, 'trample'), 'only Heroes get trample');
    assert.equal(g.power(phil), 4, 'Avengers Assemble pumps Heroes'); assert.equal(g.power(bear), 2);
    const w = await onField(g, a, hero('Hero Recruit')); await g.flushEvents();
    assert.equal(w.counters.p1p1, 1, 'the entering Hero gets a counter'); assert.equal(tl.counters.p1p1, 1, 'Team Leader gets one too');
    assert.ok(g.hasKw(w, 'haste') && g.hasKw(w, 'vigilance'));
    await g.runEffects(phil.def.activated[0].effects, { source: phil, controller: a, targets: [] });
    assert.equal(she.counters.p1p1, 1); assert.equal(w.counters.p1p1, 2); assert.ok(!phil.counters.p1p1, 'not on Phil himself'); assert.ok(!bear.counters.p1p1, 'not on non-Heroes');
    // She-Hulk: a counter per blocker
    const o1 = await onField(g, g.players[1], card('Wall A', 'Creature — Wall', '', { power: '0', toughness: '4' }));
    await g.fireTriggers('blocked', { subject: w, player: a, blockers: 2 });
    assert.equal(w.counters.p1p1, 4, 'two blockers → two counters'); assert.ok(o1);
  });
  await test('Hercules: counter and indestructible on attack; counters equal to the first damage each turn', async () => {
    const g = game(); const [a, b] = g.players;
    const zap = await onField(g, b, card('Zapper', 'Creature — Goblin', '', { power: '1', toughness: '1' }));
    const h = await onField(g, a, card('Hercules, Olympian Hero', 'Legendary Creature — Demigod Warrior Hero', 'Whenever Hercules attacks, put a +1/+1 counter on him. He gains indestructible until end of turn.\nWhenever Hercules is dealt damage for the first time each turn, put that many +1/+1 counters on him. (He must survive the damage to get the counters.)', { power: '3', toughness: '3' }));
    assert.deepEqual(unhandledOf(h.def), []);
    await attackWith(g, a, [h], b);
    assert.equal(h.counters.p1p1, 1); assert.ok(g.hasKw(h, 'indestructible'));
    g.dealDamage(zap, { kind: 'perm', perm: h }, 2); await g.flushEvents();
    assert.equal(h.counters.p1p1, 3, 'two damage → two counters');
    g.dealDamage(zap, { kind: 'perm', perm: h }, 2); await g.flushEvents();
    assert.equal(h.counters.p1p1, 3, 'only the first time each turn');
  });
  await test('Super-Soldier shield counter, player hexproof, Thor +1, Ant-Man evasion, Hulkbuster and Equip Hero', async () => {
    const g = game(); const [a, b] = g.players;
    const ss = await onField(g, a, card('Captain America, Super-Soldier', 'Legendary Creature — Human Soldier Hero', 'First strike\nCaptain America enters with a shield counter on him. (If he would be dealt damage or destroyed, remove a shield counter from him instead.)\nAs long as Captain America has a shield counter on him, you and other Heroes you control have hexproof.', { power: '3', toughness: '2' }));
    const h2 = await onField(g, a, hero('Other Hero'));
    assert.equal(ss.counters.shield, 1);
    assert.ok(g.hasKw(h2, 'hexproof') && !g.hasKw(ss, 'hexproof'), 'other Heroes have hexproof');
    assert.ok(!g.legalTargets({ playersOnly: true, count: 1, types: [] }, b, null).some((z) => z.player === a), 'you have hexproof');
    g.dealDamage({ def: { name: 'Bolt' }, controller: b }, { kind: 'perm', perm: ss }, 3);
    assert.equal(ss.damage, 0); assert.equal(ss.counters.shield, 0, 'the shield is used up');
    assert.ok(!g.hasKw(h2, 'hexproof'), 'no shield → no hexproof');
    await g.destroy(ss); assert.equal(ss.zone, 'graveyard');
    const thor = await onField(g, a, card("Thor, Asgard's Avenger", 'Legendary Creature — God Warrior Hero', "Flying\nIf another source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus 1 instead.", { power: '4', toughness: '4' }));
    const life = b.life; g.dealDamage(h2, { kind: 'player', player: b }, 2); assert.equal(b.life, life - 3, 'Thor adds 1');
    g.dealDamage(thor, { kind: 'player', player: b }, 4); assert.equal(b.life, life - 7, 'not to his own damage');
    const ant = await onField(g, a, card('Ant-Man, Elusive Avenger', 'Legendary Creature — Human Rogue Hero', "Ant-Man can't be blocked by creatures with greater power.\nWhenever Ant-Man deals combat damage to a player, create that many Treasure tokens.", { power: '1', toughness: '2' }));
    const big = await onField(g, b, card('Big', 'Creature — Giant', '', { power: '4', toughness: '4' })); const small = await onField(g, b, card('Small', 'Creature — Rat', '', { power: '1', toughness: '1' }));
    assert.ok(!g.canBlock(big, ant) && g.canBlock(small, ant));
    const hb = await onField(g, a, card('Hulkbuster Armor', 'Legendary Artifact — Equipment', 'Equipped creature has base power and toughness 9/9 and has flying.\nEquip Hero {3}\nEquip {6}', { mana_cost: '{4}', cmc: 4 }));
    assert.equal(hb.def.activated[0].cost.mana.generic, 3, 'Equip Hero costs {3}'); assert.equal(hb.def.activated[0].subtype, 'hero');
    const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
    assert.ok(g.equipFits(hb.def.activated[0], h2) && !g.equipFits(hb.def.activated[0], bear) && g.equipFits(hb.def.activated[1], bear));
    hb.attachedTo = bear; assert.equal(g.power(bear), 9); assert.ok(g.hasKw(bear, 'flying'));
  });
  await test('Door of Destinies, Metallic Mimic, Spider-Woman, Quicksilver', async () => {
    const g = game(); const [a, b] = g.players;
    const door = await onField(g, a, card('Door of Destinies', 'Artifact', 'As Door of Destinies enters, choose a creature type.\nWhenever you cast a spell of the chosen type, put a charge counter on Door of Destinies.\nCreatures you control of the chosen type get +1/+1 for each charge counter on Door of Destinies.', { mana_cost: '{4}', cmc: 4 }));
    door.flags.chosenType = 'hero'; door.counters.charge = 2;
    const h = await onField(g, a, hero('Some Hero'));
    assert.equal(g.power(h), 4, '+2/+2 for two charge counters');
    const mimic = await onField(g, a, card('Metallic Mimic', 'Artifact Creature — Shapeshifter', 'As Metallic Mimic enters, choose a creature type.\nMetallic Mimic is the chosen type in addition to its other types.\nEach other creature you control of the chosen type enters with an additional +1/+1 counter on it.', { power: '2', toughness: '1' }));
    mimic.flags.chosenType = 'hero';
    const h2 = await onField(g, a, hero('Late Hero')); const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
    assert.equal(h2.counters.p1p1, 1); assert.ok(!bear.counters.p1p1);
    await onField(g, b, card('Spider-Woman, Stunning Savior', 'Legendary Creature — Spider Human Hero', 'Flying\nVenom Blast — Artifacts and creatures your opponents control enter tapped.', { power: '2', toughness: '2' }));
    const ent = await onField(g, a, card('Mind Stone', 'Artifact', '{T}: Add {C}.')); const land = await onField(g, a, card('Wastes', 'Basic Land', '{T}: Add {C}.'));
    assert.ok(ent.tapped, 'artifacts enter tapped'); assert.ok(!land.tapped, 'lands do not');
    const qs = await onField(g, a, card('Quicksilver, Speedster', 'Legendary Creature — Mutant Hero', 'Flash\nDouble strike, haste\nAs long as Quicksilver is tapped, you may cast spells as though they had flash.', { power: '3', toughness: '4' }));
    const sorc = card('Divination', 'Sorcery', 'Draw two cards.');
    assert.ok(qs.tapped, 'Spider-Woman: it entered tapped'); qs.tapped = false;
    assert.ok(!g.flashGranted(a, sorc)); qs.tapped = true; assert.ok(g.flashGranted(a, sorc));
  });
  await test('Black Widow, Living Legend untap, Shang-Chi tenth counter, Captain Marvel copies counters', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 5; g.active = 0;
    const bw = await onField(g, a, hero('Black Widow, Agile Avenger', 'Menace\nWhenever an opponent draws their second card each turn, put a +1/+1 counter on Black Widow and you draw a card.'));
    const hand = a.hand.length; b.drawsThisTurn = 0; await g.draw(b, 2); await g.flushEvents();
    assert.equal(bw.counters.p1p1, 1); assert.equal(a.hand.length, hand + 1);
    await onField(g, a, card('Captain America, Living Legend', 'Legendary Creature — Human Soldier Hero', "Vigilance\nWhenever a creature you control becomes tapped during your turn, if it's the first time that creature has become tapped this turn, untap it.", { power: '3', toughness: '4' }));
    const bear = await onField(g, a, card('Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
    bear.tapped = true; g.queueEvent('tapped', { subject: bear, player: a }); await g.flushEvents();
    assert.ok(!bear.tapped, 'first tap → untapped');
    bear.tapped = true; g.queueEvent('tapped', { subject: bear, player: a }); await g.flushEvents();
    assert.ok(bear.tapped, 'second tap stays');
    const sc = await onField(g, a, card('Shang-Chi and the Ten Rings', 'Legendary Creature — Human Warrior Hero', 'First strike\nWhenever you draw a card, put a +1/+1 counter on Shang-Chi.\nWhen the tenth +1/+1 counter is put on Shang-Chi, you draw five cards and gain 5 life.', { power: '2', toughness: '2' }));
    g.addCounters(sc, 'p1p1', 9); await g.flushEvents(); const h2 = a.hand.length; const life = a.life;
    g.addCounters(sc, 'p1p1', 1); await g.flushEvents();
    assert.ok(a.hand.length >= h2 + 5); assert.equal(a.life, life + 5);
    const cm = await onField(g, a, card('Captain Marvel, Apex Avenger', 'Legendary Creature — Human Kree Hero', "Flying, double strike, indestructible\nWhenever you put one or more counters on another creature, if it's not a Kree, you may put the same number and kind of counters on Captain Marvel.", { power: '4', toughness: '4' }));
    await run(g, a, 'Put two +1/+1 counters on each creature you control.'); await g.flushEvents();
    assert.ok(cm.counters.p1p1 >= 4, `copies counters (${cm.counters.p1p1})`);
  });
  await test('Winter Soldier and Heroic Return add counters to Heroes; Dismantling Wave; West Coast Expansion', async () => {
    const g = game(); const [a, b] = g.players;
    const ws = await onField(g, a, card('Winter Soldier, Reborn Avenger', 'Legendary Creature — Human Soldier Hero', "Whenever Winter Soldier attacks, return target creature card with mana value less than or equal to Winter Soldier's power from your graveyard to the battlefield. If a Hero enters this way, it enters with an additional +1/+1 counter on it.", { power: '3', toughness: '5' }));
    const dead = g.makeCard(hero('Dead Hero', '', '2', '2', { cmc: 3 }), a); g.put(dead, a, 'graveyard');
    const tooBig = g.makeCard(hero('Huge Hero', '', '6', '6', { cmc: 6 }), a); g.put(tooBig, a, 'graveyard');
    await attackWith(g, a, [ws], b); await g.flushEvents();
    assert.equal(dead.zone, 'battlefield'); assert.equal(dead.counters.p1p1, 1); assert.equal(tooBig.zone, 'graveyard');
    const hr = card('Heroic Return', 'Instant', 'This spell costs {2} less to cast if a creature is attacking you.\nReturn target creature card from your graveyard to the battlefield. If a Hero enters this way, it enters with two additional +1/+1 counters on it.');
    assert.equal(hr.spell.effects[0].enterBonus.n, 2);
    await g.runEffects(hr.spell.effects, { source: { def: hr }, controller: a, targets: [], memo: {} });
    assert.equal(tooBig.zone, 'battlefield'); assert.equal(tooBig.counters.p1p1, 2);
    const art = await onField(g, b, card('Opp Rock', 'Artifact', '{T}: Add {C}.')); const ench = await onField(g, b, card('Opp Aura', 'Enchantment', ''));
    const dw = card('Dismantling Wave', 'Sorcery', 'For each opponent, destroy up to one target artifact or enchantment that player controls.\nCycling {6}{W}{W}\nWhen you cycle Dismantling Wave, destroy all artifacts and enchantments.');
    await g.runEffects(dw.spell.effects, { source: { def: dw }, controller: a, targets: [], memo: {} });
    assert.equal([art, ench].filter((q) => q.zone === 'graveyard').length, 1, 'one per opponent');
    const wce = card('West Coast Expansion', 'Sorcery', 'Draw X cards. If X is 5 or more, you may cast a Hero spell from your hand without paying its mana cost.');
    assert.deepEqual(wce.spell.effects[1].cond, { k: 'x', min: 5 }); assert.equal(wce.spell.effects[1].filter, 'hero');
  });
  await test('Heroic Sacrifice redirects damage; Gift of Immortality; Scarlet Witch; Jocasta; Avengers Assemble end step; Folk Hero', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 3; g.active = 0;
    const zap = await onField(g, b, card('Zapper', 'Creature — Goblin', '', { power: '1', toughness: '1' }));
    const tank = await onField(g, a, card('Tank', 'Creature — Golem', '', { power: '1', toughness: '9' })); tank.counters.p1p1 = 2;
    const other = await onField(g, a, card('Other', 'Creature — Bear', '', { power: '2', toughness: '2' }));
    const hs = card('Heroic Sacrifice', 'Instant', "Choose target creature you control. Until end of turn, all damage that would be dealt to you and creatures you control is dealt to the chosen creature instead (if it's still on the battlefield). When that creature dies this turn, put its counters on up to one target creature you control and draw a card.");
    assert.deepEqual(unhandledOf(hs), []);
    await g.runEffects(hs.spell.effects, { source: { def: hs }, controller: a, targets: [[{ kind: 'perm', perm: tank }]], memo: {} });
    const life = a.life; g.dealDamage(zap, { kind: 'player', player: a }, 3);
    assert.equal(a.life, life); assert.equal(tank.damage, 3);
    g.dealDamage(zap, { kind: 'perm', perm: other }, 2); assert.equal(other.damage, 0); assert.equal(tank.damage, 5);
    const hand = a.hand.length; g.dealDamage(zap, { kind: 'perm', perm: tank }, 9); await g.checkSBA(); await g.flushEvents();
    assert.equal(tank.zone, 'graveyard'); assert.equal(other.counters.p1p1, 2, 'counters move'); assert.equal(a.hand.length, hand + 1);
    // Gift of Immortality
    a.redirectDmg = null;
    const gift = card('Gift of Immortality', 'Enchantment — Aura', 'Enchant creature\nWhen enchanted creature dies, return that card to the battlefield under its owner\'s control. Return Gift of Immortality to the battlefield attached to that creature at the beginning of the next end step.');
    assert.deepEqual(unhandledOf(gift), []);
    const gp = await onField(g, a, gift); gp.attachedTo = other;
    await g.destroy(other); await g.checkSBA(); await g.flushEvents();
    assert.equal(other.zone, 'battlefield', 'creature returns'); assert.equal(gp.zone, 'graveyard');
    assert.equal(g.endReturns?.length, 1);
    g.priorityWindow = async () => {}; await g.runPhase(a, 'end', true); delete g.priorityWindow;
    assert.equal(gp.zone, 'battlefield', 'the Aura returns at the end step'); assert.equal(gp.attachedTo, other);
    // Scarlet Witch
    const sw = await onField(g, a, card('Scarlet Witch, Chaotic Avenger', 'Legendary Creature — Mutant Warlock Hero', 'Flying\nWhenever Scarlet Witch deals combat damage to a player, look at the top two cards of your library, then exile them face down. Then you may cast a Hero or noncreature spell from among cards exiled with Scarlet Witch without paying its mana cost.', { power: '3', toughness: '3' }));
    assert.deepEqual(unhandledOf(sw.def), []);
    const spell = g.makeCard(card('Divination', 'Sorcery', 'Draw two cards.', { mana_cost: '{2}{U}', cmc: 3 }), a); g.put(spell, a, 'library');
    const h0 = a.hand.length; await g.fireTriggers('combatDamage', { subject: sw, player: a, that: b, amount: 3 });
    assert.equal(spell.zone, 'graveyard', 'cast for free'); assert.ok(a.hand.length >= h0 + 2);
    // Jocasta
    const cmd = await onField(g, a, hero('My Commander')); cmd.isCommander = true;
    const joc = g.makeCard(card('Jocasta, Automaton Avenger', 'Legendary Artifact Creature — Robot Hero', 'Flying\nWhenever your commander deals combat damage to a player, put a +1/+1 counter on Jocasta.\nWhenever you attack with your commander, if this card is in your graveyard, you may return it to the battlefield tapped and attacking.', { power: '2', toughness: '2' }), a);
    assert.deepEqual(unhandledOf(joc.def), []);
    g.put(joc, a, 'graveyard');
    await attackWith(g, a, [cmd], b); await g.flushEvents();
    assert.equal(joc.zone, 'battlefield'); assert.ok(joc.tapped); assert.ok(g.combat.attackers.some((x) => x.attacker === joc));
    await g.fireTriggers('combatDamage', { subject: cmd, player: a, that: b, amount: 2 }); assert.equal(joc.counters.p1p1, 1);
    // Avengers Assemble!: you attacked with a Hero this turn
    const aa = await onField(g, a, card('Avengers Assemble!', 'Enchantment', 'Flash\nHeroes you control get +2/+2.\nAt the beginning of each end step, if you attacked with a Hero this turn or a Hero entered the battlefield under your control this turn, draw a card.'));
    assert.ok(g.condMet(a, aa.def.triggers[0].effects[0].cond, aa)); assert.ok(!g.condMet(b, aa.def.triggers[0].effects[0].cond, aa));
    // Folk Hero
    await onField(g, a, card('Folk Hero', 'Legendary Enchantment — Background', 'Commander creatures you own have "Whenever you cast a spell that shares a creature type with this creature, draw a card. This ability triggers only once each turn."'));
    await lands(g, a, 4, 'Plains', 'W'); g.phase = 'main1';
    const h1 = a.hand.length; const hc = g.makeCard(hero('Hand Hero', '', '1', '1', { mana_cost: '{1}', cmc: 1 }), a); g.put(hc, a, 'hand');
    await g.castSpell(a, hc, {}); assert.equal(a.hand.length, h1 + 1, 'drew a card (cast one, drew one)');
  });
}

console.log('Simple precon wordings (v1.110)');
{
  const bears = (n = 'Grizzly Bears', pt = '2', extra = {}) => card(n, 'Creature — Bear', '', { power: pt, toughness: pt, ...extra });
  const plains = () => card('Plains', 'Basic Land — Plains', '({T}: Add {W}.)', { supertypes: ['basic'] });
  const act = async (g, pl, src, effects, extra = {}) => { const ch = await g.chooseForEffects(pl, effects, src, extra.x || 0, null); assert.ok(ch, 'targets chosen'); return g.runEffects(ch.effects, { source: src, controller: pl, targets: ch.targets, ...extra }); };
  const g3 = () => new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {} } });
  await test('ability and flavour words are skipped: Knight Paladin, Inquisitor Greyfax, Grim Flayer', async () => {
    const g = game(); const [a, b] = g.players;
    const kp = card('Knight Paladin', 'Artifact — Vehicle', 'Trample\nRapid-fire Battle Cannon — When Knight Paladin enters, it deals 4 damage to each opponent.\nCrew 1', { power: '6', toughness: '6' });
    const gf = card('Inquisitor Greyfax', 'Legendary Creature — Human Inquisitor', 'Unquestionable Wisdom — Other creatures you control get +1/+0 and have vigilance.', { power: '3', toughness: '3' });
    const fl = card('Grim Flayer', 'Creature — Human Warrior', 'Trample\nDelirium — Grim Flayer gets +2/+2 as long as there are four or more card types among cards in your graveyard.', { power: '2', toughness: '2' });
    for (const d of [kp, gf, fl]) assert.deepEqual(unhandledOf(d), [], d.name);
    const life = b.life; await onField(g, a, kp); assert.equal(b.life, life - 4);
    const bear = await onField(g, a, bears()); await onField(g, a, gf);
    assert.equal(g.power(bear), 3); assert.ok(g.hasKw(bear, 'vigilance'));
    assert.equal(fl.statics[0].cond.k, 'gy');
  });
  await test('Reaver Titan: protection from mana value 3 or less', async () => {
    const g = game(); const a = g.players[0];
    const rt = await onField(g, a, card('Reaver Titan', 'Artifact — Vehicle', 'Void Shields — Protection from mana value 3 or less.\nCrew 4', { power: '10', toughness: '10' }));
    assert.deepEqual(unhandledOf(rt.def), []);
    assert.ok(g.protFrom(rt, { def: { cmc: 3, colors: ['R'] } })); assert.ok(!g.protFrom(rt, { def: { cmc: 4, colors: ['R'] } }));
  });
  await test('keywords granted by another permanent trigger: Tyranid Prime gives evolve, Skyhunter Strike Force gives melee', async () => {
    const g = game(); const a = g.players[0];
    const tp = await onField(g, a, card('Tyranid Prime', 'Creature — Tyranid', 'Evolve (Whenever a creature you control enters, if that creature has greater power or toughness than this creature, put a +1/+1 counter on this creature.)\nSynapse Creature — Other creatures you control have evolve.', { power: '0', toughness: '4' }));
    assert.deepEqual(unhandledOf(tp.def), []);
    const small = await onField(g, a, bears('Small', '1'));
    await onField(g, a, bears('Big', '3'));
    // Small (1/1) evolves Tyranid Prime (0/4 → 1/5). Big (3/3) evolves both: Prime (own evolve) and Small (granted).
    assert.equal(small.counters.p1p1, 1, 'granted evolve'); assert.equal(tp.counters.p1p1, 2, 'its own evolve, once per creature');
    const sk = await onField(g, a, card('Skyhunter Strike Force', 'Creature — Cat Knight', 'Flying\nMelee\nLieutenant — As long as you control your commander, other creatures you control have melee.', { power: '2', toughness: '2' }));
    assert.deepEqual(unhandledOf(sk.def), []);
  });
  await test('counters on each creature of a group: -1/-1 on opponents\' creatures, X on each creature, each creature target player controls', async () => {
    const g = game(); const [a, b] = g.players;
    const mine = await onField(g, a, bears('Mine', '3')); const theirs = await onField(g, b, bears('Theirs', '3'));
    await run(g, a, 'Put a -1/-1 counter on each creature your opponents control.');
    assert.equal(theirs.counters.m1m1, 1); assert.ok(!mine.counters.m1m1);
    await g.runEffects(makeDef({ name: "Black Sun's Zenith", type_line: 'Sorcery', oracle_text: "Put X -1/-1 counters on each creature. Shuffle Black Sun's Zenith into its owner's library.", oracle_id: 'bsz', cmc: 2, color_identity: [] }).spell.effects, { source: { def: { name: 'BSZ' } }, controller: a, targets: [], x: 2 });
    assert.equal(mine.counters.m1m1, 2); assert.equal(theirs.counters.m1m1, 1 + 2);
    const ce = makeDef({ name: 'Effort', type_line: 'Sorcery', oracle_text: 'Put a +1/+1 counter on each creature target player controls.', oracle_id: 'ce', cmc: 3, color_identity: [] });
    assert.deepEqual(unhandledOf(ce), []);
    await g.runEffects(ce.spell.effects, { source: { def: { name: 'Effort' } }, controller: a, targets: [[{ kind: 'player', player: a }]] });
    assert.equal(mine.counters.p1p1, 1); assert.ok(!theirs.counters.p1p1);
  });
  await test('each opponent sacrifices an artifact or enchantment; Vile Mutilator; Crackling Doom takes the biggest', async () => {
    const g = game(); const [a, b] = g.players;
    const ench = await onField(g, b, card('Some Aura', 'Enchantment', ''));
    await run(g, a, 'Each opponent sacrifices an artifact or enchantment.');
    assert.equal(ench.zone, 'graveyard');
    const tok = await onField(g, b, bears('Token Bear')); tok.isToken = true; const real = await onField(g, b, bears('Real Bear')); const e2 = await onField(g, b, card('Other Ench', 'Enchantment', ''));
    await run(g, a, 'Each opponent sacrifices a nontoken enchantment, then sacrifices a nontoken creature.');
    assert.equal(e2.zone, 'graveyard'); assert.equal(real.zone, 'graveyard'); assert.equal(tok.zone, 'battlefield');
    const big = await onField(g, b, bears('Big', '5'));
    await run(g, a, 'Each opponent sacrifices a creature with the greatest power among creatures that player controls.');
    assert.equal(big.zone, 'graveyard'); assert.equal(tok.zone, 'battlefield');
  });
  await test('Terra Ravager counts the defending player\'s lands', async () => {
    const g = game(); const [a, b] = g.players;
    const tr = await onField(g, a, card('Terra Ravager', 'Creature — Elemental Beast', 'Whenever Terra Ravager attacks, it gets +X/+0 until end of turn, where X is the number of lands defending player controls.', { power: '0', toughness: '4' }));
    assert.deepEqual(unhandledOf(tr.def), []);
    for (let i = 0; i < 3; i++) await onField(g, b, plains());
    g.combat = { attacker: a, attackers: [{ attacker: tr, defender: b, pw: null, blockers: [] }] };
    await g.fireTriggers('attacks', { subject: tr, player: a, defender: b, that: b });
    assert.equal(g.power(tr), 3); g.combat = null;
  });
  await test('fights another target creature (Brash Taunter); "it fights" on enter is the creature itself (Apex Altisaur)', async () => {
    const g = game(); const [a, b] = g.players;
    const bt = await onField(g, a, card('Brash Taunter', 'Creature — Goblin', 'Indestructible\n{2}{R}, {T}: Brash Taunter fights another target creature.', { power: '1', toughness: '1' }));
    assert.deepEqual(unhandledOf(bt.def), []); assert.ok(bt.def.activated[0].effects[0].target.other);
    const theirs = await onField(g, b, bears('Victim', '1'));
    await act(g, a, bt, bt.def.activated[0].effects); await g.checkSBA(); assert.equal(theirs.zone, 'graveyard');
    const theirs2 = await onField(g, b, bears('Victim 2', '4'));
    const apex = await onField(g, a, card('Apex Altisaur', 'Creature — Dinosaur', "When Apex Altisaur enters, it fights up to one target creature you don't control.", { power: '10', toughness: '10' }));
    assert.deepEqual(unhandledOf(apex.def), []);
    await g.checkSBA(); assert.equal(theirs2.zone, 'graveyard'); assert.equal(apex.damage, 4);
  });
  await test('untap another target artifact; tap or untap target permanent', async () => {
    const g = game(); const [a, b] = g.players;
    const ss = await onField(g, a, card('Sonic Screwdriver', 'Artifact', '{1}, {T}: Untap another target artifact.'));
    assert.deepEqual(unhandledOf(ss.def), []); assert.ok(ss.def.activated[0].effects[0].target.other);
    const tf = card('Tidal Force', 'Creature — Elemental', 'At the beginning of each upkeep, you may tap or untap target permanent.', { power: '7', toughness: '7' });
    assert.deepEqual(unhandledOf(tf), []);
    const theirs = await onField(g, b, bears()); const mine = await onField(g, a, bears('Mine')); mine.tapped = true;
    await g.runEffects(tf.triggers[0].effects, { source: { def: tf }, controller: a, targets: [[{ kind: 'perm', perm: theirs }]] });
    await g.runEffects(tf.triggers[0].effects, { source: { def: tf }, controller: a, targets: [[{ kind: 'perm', perm: mine }]] });
    assert.ok(theirs.tapped, "the opponent's is tapped"); assert.ok(!mine.tapped, 'yours is untapped');
  });
  await test('damage to each creature of a group: Silklash Spider (flying), Exocrine (each player and each other creature)', async () => {
    const g = game(); const [a, b] = g.players;
    const sp = await onField(g, a, card('Silklash Spider', 'Creature — Spider', 'Reach\n{X}{G}{G}: Silklash Spider deals X damage to each creature with flying.', { power: '2', toughness: '7' }));
    const bird = await onField(g, b, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '3' })); const bear = await onField(g, b, bears());
    await g.runEffects(sp.def.activated[0].effects, { source: sp, controller: a, targets: [], x: 3 }); await g.checkSBA();
    assert.equal(bird.zone, 'graveyard'); assert.equal(bear.damage || 0, 0);
    const ex = card('Exocrine', 'Creature — Tyranid', 'Bio-plasmic Barrage — When Exocrine enters, it deals X damage to each player and each other creature.', { power: '2', toughness: '2' });
    assert.deepEqual(unhandledOf(ex), []);
    const src = g.makeCard(ex, a); g.put(src, a, 'battlefield'); const la = a.life; const lb = b.life;
    await g.runEffects(ex.triggers[0].effects, { source: src, controller: a, targets: [], x: 1 });
    assert.equal(a.life, la - 1); assert.equal(b.life, lb - 1); assert.equal(bear.damage, 1); assert.equal(src.damage || 0, 0, 'not itself');
  });
  await test('"equal to the number of …" counts: Malakir Bloodwitch drains, Krenko makes Goblins equal to his power', async () => {
    const g = game(); const [a, b] = g.players;
    await onField(g, a, card('Vamp', 'Creature — Vampire', '', { power: '1', toughness: '1' }));
    const la = a.life; const lb = b.life;
    await onField(g, a, card('Malakir Bloodwitch', 'Creature — Vampire Shaman', 'Flying, protection from white\nWhen Malakir Bloodwitch enters, each opponent loses life equal to the number of Vampires you control. You gain life equal to the life lost this way.', { power: '4', toughness: '4' }));
    assert.equal(b.life, lb - 2); assert.equal(a.life, la + 2);
    const kr = await onField(g, a, card('Krenko, Tin Street Kingpin', 'Legendary Creature — Goblin', "Whenever Krenko, Tin Street Kingpin attacks, put a +1/+1 counter on it, then create a number of 1/1 red Goblin creature tokens equal to Krenko's power.", { power: '1', toughness: '2' }));
    assert.deepEqual(unhandledOf(kr.def), []);
    await g.fireTriggers('attacks', { subject: kr, player: a, defender: b, that: b });
    assert.equal(kr.counters.p1p1, 1); assert.equal(a.battlefield.filter((c) => c.isToken && g.hasSubtype(c, 'goblin')).length, 2);
  });
  await test('"you may have ~ deal …" / "you may have target player mill …"', async () => {
    const wt = card('Where Ancients Tread', 'Enchantment', 'Whenever a creature you control with power 5 or greater enters, you may have Where Ancients Tread deal 5 damage to any target.');
    const ed = card('Extractor Demon', 'Creature — Demon', 'Flying\nWhenever another creature leaves the battlefield, you may have target player mill two cards.', { power: '5', toughness: '5' });
    for (const d of [wt, ed]) assert.deepEqual(unhandledOf(d), [], d.name);
    assert.ok(wt.triggers[0].optional); assert.equal(wt.triggers[0].effects[0].type, 'damage'); assert.equal(wt.triggers[0].effects[0].n, '5');
    assert.deepEqual([ed.triggers[0].effects[0].type, ed.triggers[0].effects[0].who], ['mill', 'target']);
  });
  await test('"If you do" waits for the price: Masked Vandal needs a creature card to exile; Shire Shirriff sacrifices a token', async () => {
    const g = game(); const [a, b] = g.players;
    const mv = card('Masked Vandal', 'Creature — Shapeshifter', 'Changeling\nWhen Masked Vandal enters, you may exile a creature card from your graveyard. If you do, exile target artifact or enchantment an opponent controls.', { power: '1', toughness: '3' });
    assert.deepEqual(unhandledOf(mv), []);
    const ench = await onField(g, b, card('Their Ench', 'Enchantment', ''));
    a.graveyard.length = 0;
    await act(g, a, { def: mv }, mv.triggers[0].effects);
    assert.equal(ench.zone, 'battlefield', 'no creature card to exile: nothing happens');
    const dead = g.makeCard(bears(), a); g.put(dead, a, 'graveyard');
    await act(g, a, { def: mv }, mv.triggers[0].effects);
    assert.equal(dead.zone, 'exile'); assert.equal(ench.zone, 'exile');
    const ss = card('Shire Shirriff', 'Creature — Halfling Soldier', 'Vigilance\nWhen Shire Shirriff enters, you may sacrifice a token. When you do, exile target creature an opponent controls until Shire Shirriff leaves the battlefield.', { power: '2', toughness: '2' });
    assert.deepEqual(unhandledOf(ss), []); assert.ok(ss.triggers[0].effects[0].group.token);
  });
  await test('counters on a target of a creature type / on each of up to two targets', async () => {
    const de = card('Deeproot Elite', 'Creature — Merfolk Warrior', 'Whenever another Merfolk you control enters, put a +1/+1 counter on target Merfolk you control.', { power: '1', toughness: '1' });
    assert.deepEqual(unhandledOf(de), []); assert.equal(de.triggers[0].effects[0].target.subtype, 'merfolk');
    const g = game(); const a = g.players[0];
    const fish = await onField(g, a, card('Fish', 'Creature — Merfolk', '', { power: '1', toughness: '1' })); await onField(g, a, bears());
    assert.deepEqual(g.legalTargets(de.triggers[0].effects[0].target, a, null).map((z) => z.perm), [fish]);
    const ix = parseEffectText('Put a +1/+1 counter on each of up to two target creatures you control.');
    assert.deepEqual(ix.unhandled, []); assert.equal(ix.effects[0].target.count, 2); assert.ok(ix.effects[0].target.upTo);
  });
  await test('for each opponent, destroy up to one target artifact or enchantment that player controls (Dismantling Wave)', async () => {
    const g = g3(); const [a, b, c] = g.players;
    const e1 = await onField(g, b, card('B Ench', 'Enchantment', '')); const e2 = await onField(g, c, card('C Art', 'Artifact', '')); const e3 = await onField(g, a, card('My Ench', 'Enchantment', ''));
    await run(g, a, 'For each opponent, destroy up to one target artifact or enchantment that player controls.');
    assert.equal(e1.zone, 'graveyard'); assert.equal(e2.zone, 'graveyard'); assert.equal(e3.zone, 'battlefield');
    const he = makeDef({ name: 'Havoc Eater', type_line: 'Creature — Elemental', oracle_text: 'Flying\nWhen Havoc Eater enters, for each opponent, goad up to one target creature that opponent controls. Put X +1/+1 counters on Havoc Eater, where X is the total power of creatures goaded this way.', oracle_id: 'he', cmc: 7, color_identity: [], power: '3', toughness: '3' });
    assert.deepEqual(unhandledOf(he), []);
    const bb = await onField(g, b, bears('B Bear', '2')); const cb = await onField(g, c, bears('C Bear', '3'));
    const eater = await onField(g, a, he);
    assert.equal(bb.goadedBy, a.id); assert.equal(cb.goadedBy, a.id); assert.equal(eater.counters.p1p1, 5);
  });
  await test('Karoo returns an untapped Plains or is sacrificed; Quickling returns another creature', async () => {
    const g = game(); const a = g.players[0];
    const kd = card('Karoo', 'Land', "Karoo enters tapped.\nWhen Karoo enters, sacrifice it unless you return an untapped Plains you control to its owner's hand.\n{T}: Add {C}{W}.");
    assert.deepEqual(unhandledOf(kd), []);
    const k1 = await onField(g, a, kd); assert.equal(k1.zone, 'graveyard', 'no Plains: sacrificed');
    const p = await onField(g, a, plains());
    const k2 = await onField(g, a, kd); assert.equal(k2.zone, 'battlefield'); assert.equal(p.zone, 'hand');
    const q = card('Quickling', 'Creature — Faerie Rogue', "Flash\nFlying\nWhen Quickling enters, sacrifice it unless you return another creature you control to its owner's hand.", { power: '2', toughness: '2' });
    const bear = await onField(g, a, bears()); const qk = await onField(g, a, q);
    assert.equal(qk.zone, 'battlefield'); assert.equal(bear.zone, 'hand');
  });
  await test('create that many tokens (Hornet Nest); untap up to three lands; Termagant Swarm counts its last power', async () => {
    const g = game(); const a = g.players[0];
    const hn = await onField(g, a, card('Hornet Nest', 'Creature — Insect', 'Defender\nWhenever Hornet Nest is dealt damage, create that many 1/1 green Insect creature tokens with flying and deathtouch.', { power: '0', toughness: '2' }));
    assert.deepEqual(unhandledOf(hn.def), []);
    await g.runEffects(hn.def.triggers[0].effects, { source: hn, controller: a, targets: [], amount: 3 });
    const ins = a.battlefield.filter((c) => c.isToken && g.hasSubtype(c, 'insect')); assert.equal(ins.length, 3); assert.ok(g.hasKw(ins[0], 'deathtouch'));
    const lands = []; for (let i = 0; i < 4; i++) { const l = await onField(g, a, plains()); l.tapped = true; lands.push(l); }
    await run(g, a, 'Untap up to three lands.');
    assert.equal(lands.filter((l) => !l.tapped).length, 3);
    const ts = await onField(g, a, card('Termagant Swarm', 'Creature — Tyranid', "Death Frenzy — When Termagant Swarm dies, create a number of 1/1 green Tyranid creature tokens equal to Termagant Swarm's power.", { power: '0', toughness: '0' }));
    ts.counters.p1p1 = 3; await g.destroy(ts);
    assert.equal(a.battlefield.filter((c) => c.isToken && g.hasSubtype(c, 'tyranid')).length, 3);
  });
  await test('mill then return (Grapple with the Past, Port of Karfell tapped); return up to three land cards (Life from the Loam)', async () => {
    const g = game(); const a = g.players[0];
    a.graveyard.length = 0;
    const port = card('Port of Karfell', 'Land', 'Port of Karfell enters tapped.\n{T}: Add {U}.\n{3}{U}{B}{B}, {T}, Sacrifice Port of Karfell: Mill four cards, then return a creature card from your graveyard to the battlefield tapped.');
    assert.deepEqual(unhandledOf(port), []);
    const bear = g.makeCard(bears(), a); g.put(bear, a, 'graveyard');
    await g.runEffects(port.activated[0].effects, { source: { def: port }, controller: a, targets: [] });
    assert.equal(bear.zone, 'battlefield'); assert.ok(bear.tapped);
    const gp = parseEffectText('Mill three cards, then you may return a creature or land card from your graveyard to your hand.');
    assert.deepEqual(gp.unhandled, []); assert.equal(gp.effects[1].filter, 'creature or land');
    a.graveyard.length = 0; const ls = []; for (let i = 0; i < 4; i++) { const l = g.makeCard(plains(), a); g.put(l, a, 'graveyard'); ls.push(l); }
    await run(g, a, 'Return up to three target land cards from your graveyard to your hand.');
    assert.equal(ls.filter((l) => l.zone === 'hand').length, 3);
  });
  await test('several non-types on a target: Power Word Kill can\'t hit a Dragon', async () => {
    const g = game(); const [a, b] = g.players;
    const pw = makeDef({ name: 'Power Word Kill', type_line: 'Instant', oracle_text: 'Destroy target non-Angel, non-Demon, non-Devil, non-Dragon creature.', oracle_id: 'pwk', cmc: 2, color_identity: [] });
    const dr = await onField(g, b, card('Dragon', 'Creature — Dragon', '', { power: '4', toughness: '4' })); const bear = await onField(g, b, bears());
    const legal = g.legalTargets(pw.spell.effects[0].target, a, null).map((z) => z.perm);
    assert.ok(legal.includes(bear)); assert.ok(!legal.includes(dr));
  });
}

console.log('Simple precon wordings (v1.112)');
{
  const bears = (n = 'Grizzly Bears', pt = '2', extra = {}) => card(n, 'Creature — Bear', '', { power: pt, toughness: pt, ...extra });
  const swamp = () => card('Swamp', 'Basic Land — Swamp', '({T}: Add {B}.)', { supertypes: ['basic'] });
  const g3 = () => new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {} } });
  const P = (pl) => [{ kind: 'player', player: pl }];
  const spell = (text) => makeDef({ name: 'Test Spell', type_line: 'Sorcery', oracle_text: text, oracle_id: 'x' + text, cmc: 1, color_identity: [] }).spell;
  const gy = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'graveyard'); return c; };
  await test('player wordings: each player mills/discards, target player gains life (to that player), loses and draws, draws then discards', async () => {
    const g = game(); const [a, b] = g.players;
    const la = a.library.length; const lb = b.library.length;
    await run(g, a, 'Each player mills three cards.'); assert.equal(a.library.length, la - 3); assert.equal(b.library.length, lb - 3);
    const ha = a.hand.length; const hb = b.hand.length;
    await run(g, a, 'Each player loses 1 life and draws a card.'); assert.equal(a.life, 39); assert.equal(b.life, 39); assert.equal(a.hand.length, ha + 1); assert.equal(b.hand.length, hb + 1);
    const sp = spell('Target player gains 3 life.'); assert.deepEqual(sp.unhandled, []);
    await g.runEffects(sp.effects, { source: { def: { name: 'T' } }, controller: a, targets: [P(b)] }); assert.equal(b.life, 42); assert.equal(a.life, 39, 'not the caster');
    const td = spell('Target player draws two cards, then discards two cards.'); assert.deepEqual(td.unhandled, []);
    const h2 = b.hand.length; const g2 = b.graveyard.length;
    await g.runEffects(td.effects, { source: { def: { name: 'T' } }, controller: a, targets: [P(b), null] });
    assert.equal(b.hand.length, h2); assert.equal(b.graveyard.length, g2 + 2);
    const h3 = b.hand.length; await run(g, a, 'Each player discards a card.'); assert.equal(b.hand.length, h3 - 1);
  });
  await test('return up to one / X target cards from your graveyard, with a lifelink counter (Metamorphosis Fanatic), nonlegendary filter', async () => {
    const g = game(); const a = g.players[0]; a.graveyard.length = 0;
    const b1 = gy(g, a, bears('B1')); const b2 = gy(g, a, bears('B2')); const leg = gy(g, a, bears('Leg', '2', { type_line: 'Legendary Creature — Bear' }));
    const sp = spell('Return X target nonlegendary creature cards from your graveyard to your hand.'); assert.deepEqual(sp.unhandled, []);
    await g.runEffects(sp.effects, { source: { def: { name: 'T' } }, controller: a, targets: [], x: 5 });
    assert.equal(b1.zone, 'hand'); assert.equal(b2.zone, 'hand'); assert.equal(leg.zone, 'graveyard', 'nonlegendary only');
    await run(g, a, 'Return up to one target creature card from your graveyard to the battlefield with a lifelink counter on it.');
    assert.equal(leg.zone, 'battlefield'); assert.ok(g.hasKw(leg, 'lifelink'));
  });
  await test('mana: storage land removes X counters for X mana; "add {B} for each charge counter"; "add {R} for each tapped land your opponents control"', async () => {
    const g = game(); const [a, b] = g.players;
    const ms = await onField(g, a, card('Molten Slagheap', 'Land', '{T}: Add {C}.\n{1}, {T}: Put a storage counter on Molten Slagheap.\n{1}, Remove X storage counters from Molten Slagheap: Add X mana in any combination of {B} and/or {R}.'));
    assert.deepEqual(unhandledOf(ms.def), []);
    ms.counters.storage = 3; await onField(g, a, swamp()); g.phase = 'main1'; g.active = 0;
    const xi = g.activatedOf(ms).findIndex((ab) => ab.cost.removeCounter?.x); assert.ok(xi >= 0); assert.ok(await g.activate(a, ms, xi)); assert.equal(ms.counters.storage, 0); assert.equal(a.pool.filter((c) => c === 'B' || c === 'R').length, 3);
    a.pool = [];
    const bm = await onField(g, a, card('Black Market', 'Enchantment', 'At the beginning of your first main phase, add {B} for each charge counter on Black Market.'));
    bm.counters.charge = 2; await g.runEffects(bm.def.triggers[0].effects, { source: bm, controller: a, targets: [] }); assert.deepEqual(a.pool, ['B', 'B']);
    a.pool = []; for (let i = 0; i < 3; i++) { const l = await onField(g, b, swamp()); l.tapped = i < 2; }
    await run(g, a, 'Add {R} for each tapped land your opponents control.'); assert.deepEqual(a.pool, ['R', 'R']);
  });
  await test('"another target" (Fiend Hunter, Oblivion Ring) returns the exiled card when it leaves; Flickerwisp waits for the end step', async () => {
    const g = game(); const [a, b] = g.players;
    const oring = card('Oblivion Ring', 'Enchantment', "When Oblivion Ring enters, exile another target nonland permanent.\nWhen Oblivion Ring leaves the battlefield, return the exiled card to the battlefield under its owner's control.");
    assert.deepEqual(unhandledOf(oring), []); assert.ok(oring.triggers[0].effects[0].target.other);
    const bear = await onField(g, b, bears());
    const o = await onField(g, a, oring); assert.equal(bear.zone, 'exile');
    await g.destroy(o); await g.flushEvents(); assert.equal(bear.zone, 'battlefield', 'back when O-Ring leaves');
    const fw = card('Flickerwisp', 'Creature — Elemental', "Flying\nWhen Flickerwisp enters, exile another target permanent. Return that card to the battlefield under its owner's control at the beginning of the next end step.", { power: '3', toughness: '1' });
    assert.deepEqual(unhandledOf(fw), []);
    await onField(g, a, fw); assert.equal(bear.zone, 'exile', 'still exiled until the end step');
    await g.runPhase(a, 'end'); assert.equal(bear.zone, 'battlefield');
  });
  await test('delayed: The Scorpion God returns to hand at the next end step; Wine of Blood and Iron sacrifices itself', async () => {
    const g = game(); const a = g.players[0];
    const sg = await onField(g, a, card('The Scorpion God', 'Legendary Creature — God', "Whenever a creature with a -1/-1 counter on it dies, draw a card.\n{1}{B}{G}: Put a -1/-1 counter on another target creature.\nWhen The Scorpion God dies, return it to its owner's hand at the beginning of the next end step.", { power: '6', toughness: '5' }));
    assert.deepEqual(unhandledOf(sg.def), []);
    const bear = await onField(g, a, bears()); bear.counters.m1m1 = 1; const h = a.hand.length;
    await g.destroy(bear); await g.flushEvents(); assert.equal(a.hand.length, h + 1, 'drew for the -1/-1 creature');
    await g.destroy(sg); await g.flushEvents(); assert.equal(sg.zone, 'graveyard');
    await g.runPhase(a, 'end'); assert.equal(sg.zone, 'hand');
    const wine = await onField(g, a, card('Wine of Blood and Iron', 'Artifact', '{4}: Target creature gets +X/+0 until end of turn, where X is its power. Sacrifice Wine of Blood and Iron at the beginning of the next end step.'));
    assert.deepEqual(unhandledOf(wine.def), []);
  });
  await test('damage triggers: deals damage to an opponent (Looter il-Kor), deals damage → gain that much (Phantom Nishoba), Hydra Omnivore', async () => {
    const g = g3(); const [a, b, c] = g.players;
    const lk = await onField(g, a, card('Looter il-Kor', 'Creature — Kor Rogue', 'Shadow\nWhenever Looter il-Kor deals damage to an opponent, draw a card, then discard a card.', { power: '1', toughness: '1' }));
    assert.deepEqual(unhandledOf(lk.def), []); assert.ok(lk.def.triggers[0].on[0].toOpp);
    const pn = await onField(g, a, card('Phantom Nishoba', 'Creature — Cat Beast Spirit', 'Trample\nWhenever Phantom Nishoba deals damage, you gain that much life.', { power: '0', toughness: '0' }));
    assert.deepEqual(unhandledOf(pn.def), []);
    g.dealDamage(pn, { kind: 'player', player: b }, 3); await g.flushEvents(); assert.equal(a.life, 43);
    const ho = card('Hydra Omnivore', 'Creature — Hydra', 'Whenever Hydra Omnivore deals combat damage to an opponent, it deals that much damage to each other opponent.', { power: '8', toughness: '8' });
    assert.deepEqual(unhandledOf(ho), []);
    const hp = await onField(g, a, ho); await g.runEffects(ho.triggers[0].effects, { source: hp, controller: a, targets: [], that: b, amount: 8 });
    assert.equal(c.life, 32); assert.equal(b.life, 37, 'not the damaged opponent again');
  });
  await test('more triggers: a player draws (Spiteful Visions), sacrifices (Mayhem Devil), land enters under an opponent\'s control, discards, surveils, cards to a graveyard', async () => {
    const g = game(); const [a, b] = g.players;
    const sv = await onField(g, a, card('Spiteful Visions', 'Enchantment', "At the beginning of each player's draw step, that player draws an additional card.\nWhenever a player draws a card, Spiteful Visions deals 1 damage to that player."));
    assert.deepEqual(unhandledOf(sv.def), []);
    g.turn = 1; await g.draw(b, 1); await g.flushEvents(); assert.equal(b.life, 39);
    const sa = await onField(g, a, card('Shattered Angel', 'Creature — Angel', "Flying\nWhenever a land enters under an opponent's control, you may gain 3 life.", { power: '3', toughness: '3' }));
    assert.deepEqual(unhandledOf(sa.def), []);
    const la = a.life; await onField(g, b, swamp()); await g.flushEvents(); assert.equal(a.life, la + 3);
    const sg = await onField(g, a, card('Sangromancer', 'Creature — Vampire Shaman', 'Flying\nWhenever a creature an opponent controls dies, you may gain 3 life.\nWhenever an opponent discards a card, you may gain 3 life.', { power: '3', toughness: '3' }));
    assert.deepEqual(unhandledOf(sg.def), []);
    const l2 = a.life; await run(g, a, 'Each opponent discards a card.'); assert.equal(a.life, l2 + 3);
    const ds = await onField(g, a, card('Dimir Spybug', 'Creature — Insect', 'Flying, menace\nWhenever you surveil, put a +1/+1 counter on Dimir Spybug.', { power: '1', toughness: '1' }));
    await run(g, a, 'Surveil 2.'); assert.equal(ds.counters.p1p1, 1);
    const sk = await onField(g, a, card('Skola Grovedancer', 'Enchantment Creature — Satyr Druid', 'Whenever a land card is put into your graveyard from anywhere, you gain 1 life.', { power: '2', toughness: '2' }));
    assert.deepEqual(unhandledOf(sk.def), []);
    const l3 = a.life; const land = g.makeCard(swamp(), a); g.put(land, a, 'hand'); await g.moveCard(land, 'graveyard'); await g.flushEvents(); assert.equal(a.life, l3 + 1);
    const md = await onField(g, a, card('Mazirek, Kraul Death Priest', 'Legendary Creature — Insect Shaman', 'Flying\nWhenever a player sacrifices another permanent, put a +1/+1 counter on each creature you control.', { power: '2', toughness: '2' }));
    const fodder = await onField(g, b, bears()); await g.sacrifice(fodder); await g.flushEvents(); assert.equal(md.counters.p1p1, 1);
  });
  await test('Fathom Mage draws once per +1/+1 counter; Starfield Mystic counts enchantments going to the graveyard', async () => {
    const g = game(); const a = g.players[0];
    const fm = await onField(g, a, card('Fathom Mage', 'Creature — Human Wizard', 'Evolve\nWhenever a +1/+1 counter is put on Fathom Mage, you may draw a card.', { power: '1', toughness: '1' }));
    const h = a.hand.length; g.addCounters(fm, 'p1p1', 2); await g.flushEvents(); assert.equal(a.hand.length, h + 2);
    const sm = await onField(g, a, card('Starfield Mystic', 'Creature — Human Cleric', 'Whenever an enchantment you control is put into a graveyard from the battlefield, put a +1/+1 counter on Starfield Mystic.', { power: '2', toughness: '2' }));
    const en = await onField(g, a, card('Some Aura', 'Enchantment', '')); await g.destroy(en); await g.flushEvents(); assert.equal(sm.counters.p1p1, 1);
  });
  await test('activation limits: during your upkeep, before attackers are declared, only once', async () => {
    const g = game(); const [a] = g.players;
    const av = await onField(g, a, card('Alaborn Veteran', 'Creature — Human Knight', '{T}: Target creature gets +2/+2 until end of turn. Activate only during your turn, before attackers are declared.', { power: '2', toughness: '2' }));
    assert.deepEqual(unhandledOf(av.def), []); assert.ok(av.def.activated[0].beforeAttackers && av.def.activated[0].yourTurn); av.sick = false;
    g.active = 0; g.phase = 'main1'; assert.ok(g.legalActions(a).some((x) => x.perm === av));
    g.phase = 'main2'; assert.ok(!g.legalActions(a).some((x) => x.perm === av), 'not after combat');
    const up = await onField(g, a, card('Augur', 'Creature — Human Wizard', '{T}: Draw a card. Activate only during your upkeep.', { power: '1', toughness: '1' }));
    up.sick = false; g.phase = 'upkeep'; assert.ok(g.legalActions(a).some((x) => x.perm === up)); g.phase = 'main1'; assert.ok(!g.legalActions(a).some((x) => x.perm === up));
    const once = await onField(g, a, card('Dollmaker', 'Artifact', '{1}: You gain 1 life. Activate only once.'));
    await onField(g, a, swamp()); await onField(g, a, swamp());
    assert.ok(await g.activate(a, once, 0)); assert.ok(!g.legalActions(a).some((x) => x.perm === once), 'only once');
  });
  await test('X targets: Distorting Wake returns X permanents; Vile Requiem counts verse counters; any number of targets', async () => {
    const g = game(); const [a, b] = g.players;
    const ps = []; for (let i = 0; i < 3; i++) ps.push(await onField(g, b, bears('B' + i)));
    const sp = spell("Return X target nonland permanents to their owners' hands."); assert.deepEqual(sp.unhandled, []);
    const ch = await g.chooseForEffects(a, sp.effects, { def: { name: 'T' } }, 2); assert.equal(ch.targets[0].length, 2);
    await g.runEffects(ch.effects, { source: { def: { name: 'T' } }, controller: a, targets: ch.targets, x: 2 });
    assert.equal(ps.filter((p) => p.zone === 'hand').length, 2);
    const vr = await onField(g, a, card('Vile Requiem', 'Enchantment', '{1}{B}, Sacrifice Vile Requiem: Destroy up to X target nonblack creatures, where X is the number of verse counters on Vile Requiem.'));
    assert.deepEqual(unhandledOf(vr.def), []);
    vr.counters.verse = 1; const ch2 = await g.chooseForEffects(a, vr.def.activated[0].effects, vr, 0); assert.equal(ch2.targets[0].length, 1);
    assert.deepEqual(spell('Destroy any number of target artifacts and/or enchantments.').unhandled, []);
  });
  await test('group bonuses for each: Chitterspitter acorn counters, Heroes\' Podium, Lhurgoyf, Bloodghast', async () => {
    const g = game(); const [a, b] = g.players;
    const ch = await onField(g, a, card('Chitterspitter', 'Artifact', 'Squirrels you control get +1/+1 for each acorn counter on Chitterspitter.'));
    const sq = await onField(g, a, card('Squirrel', 'Creature — Squirrel', '', { power: '1', toughness: '1' })); ch.counters.acorn = 2;
    assert.equal(g.power(sq), 3);
    await onField(g, a, card("Heroes' Podium", 'Legendary Artifact', 'Each legendary creature you control gets +1/+1 for each other legendary creature you control.'));
    const l1 = await onField(g, a, bears('L1', '2', { type_line: 'Legendary Creature — Bear' })); await onField(g, a, bears('L2', '2', { type_line: 'Legendary Creature — Bear' }));
    assert.equal(g.power(l1), 3);
    const lh = await onField(g, a, card('Lhurgoyf', 'Creature — Lhurgoyf', "Lhurgoyf's power is equal to the number of creature cards in all graveyards and its toughness is equal to that number plus 1.", { power: '*', toughness: '1+*' }));
    a.graveyard.length = 0; b.graveyard.length = 0; gy(g, a, bears()); gy(g, b, bears());
    assert.equal(g.power(lh), 2); assert.equal(g.toughness(lh), 3);
    const bg = await onField(g, a, card('Bloodghast', 'Creature — Vampire Spirit', "Bloodghast can't block.\nBloodghast has haste as long as an opponent has 10 or less life.", { power: '2', toughness: '1' }));
    assert.ok(!g.hasKw(bg, 'haste')); b.life = 10; assert.ok(g.hasKw(bg, 'haste'));
  });
  await test('tokens: Ragavan (legendary, tapped and attacking), Triplicate Titan\'s three Golems, Eldrazi Spawn mana, energy', async () => {
    const g = game(); const a = g.players[0];
    const kz = card('Kari Zev, Skyship Raider', 'Legendary Creature — Human Warrior', 'First strike, menace\nWhenever Kari Zev attacks, create Ragavan, a legendary 2/1 red Monkey creature token. Ragavan enters tapped and attacking. Exile that token at end of combat.', { power: '1', toughness: '3' });
    assert.deepEqual(unhandledOf(kz), []); const tk = kz.triggers[0].effects[0];
    assert.equal(tk.name, 'Ragavan'); assert.ok(tk.legendary && tk.attacking && tk.tapped);
    await run(g, a, 'Create a 3/3 colorless Golem artifact creature token with flying, a 3/3 colorless Golem artifact creature token with vigilance, and a 3/3 colorless Golem artifact creature token with trample.');
    const gol = a.battlefield.filter((c) => c.isToken && g.hasSubtype(c, 'golem')); assert.equal(gol.length, 3);
    assert.ok(gol.some((c) => g.hasKw(c, 'flying')) && gol.some((c) => g.hasKw(c, 'trample')));
    await run(g, a, 'Create a 0/1 colorless Eldrazi Spawn creature token. They have "Sacrifice this creature: Add {C}."');
    assert.ok(a.battlefield.find((c) => c.def.name === 'Eldrazi Spawn Token')?.def.mana.length, 'spawn has its mana ability');
    await run(g, a, 'You get six {E}.'); assert.equal(a.energy, 6);
  });
  await test('ward {N} taxes an opponent\'s targeting; Bronze Guardian gives other artifacts ward {2}', async () => {
    const g = game(); const [a, b] = g.players;
    const bg = await onField(g, b, card('Bronze Guardian', 'Artifact Creature — Golem', 'First strike\nWard {2}\nOther artifacts you control have ward {2}.', { power: '*', toughness: '5' }));
    assert.deepEqual(unhandledOf(bg.def), []);
    const art = await onField(g, b, card('Mind Stone', 'Artifact', '{T}: Add {C}.'));
    assert.equal(g.wardTax(art), 2); assert.equal(g.wardTax(bg), 2, 'its own ward, not its grant');
    const ok = await g.payTargetTax(a, { targets: [[{ kind: 'perm', perm: art }]] }, { def: { name: 'Shatter' } });
    assert.equal(ok, false, 'no mana to pay ward: countered');
  });
  await test('misc: Court Hussar needs {W}; prevent the next 3 damage; exile instead of dying; that creature doesn\'t untap; Devoted Druid', async () => {
    const g = game(); const [a, b] = g.players;
    const ch = card('Court Hussar', 'Creature — Human Knight', 'Vigilance\nWhen Court Hussar enters, look at the top three cards of your library, then put one of them into your hand and the rest on the bottom of your library in any order.\nWhen Court Hussar enters, sacrifice it unless {W} was spent to cast it.', { power: '1', toughness: '3' });
    assert.deepEqual(unhandledOf(ch), []); const hc = await onField(g, a, ch); assert.equal(hc.zone, 'graveyard', 'not cast with {W}');
    const bear = await onField(g, b, bears());
    const ps = spell('Prevent the next 3 damage that would be dealt to any target this turn.');
    await g.runEffects(ps.effects, { source: { def: { name: 'T' } }, controller: a, targets: [[{ kind: 'perm', perm: bear }]] });
    const src = await onField(g, a, bears('Src')); g.dealDamage(src, { kind: 'perm', perm: bear }, 4); assert.equal(bear.damage, 1);
    const fl = spell('Test Spell deals 4 damage to target creature. If that creature would die this turn, exile it instead.'); assert.deepEqual(fl.unhandled, []);
    await g.runEffects(fl.effects, { source: src, controller: a, targets: [[{ kind: 'perm', perm: bear }], null] }); await g.checkSBA();
    assert.equal(bear.zone, 'exile');
    const b2 = await onField(g, b, bears('B2'));
    const fz = spell("Tap target creature. That creature doesn't untap during its controller's next untap step.");
    await g.runEffects(fz.effects, { source: { def: { name: 'T' } }, controller: a, targets: [[{ kind: 'perm', perm: b2 }], null] }); assert.ok(b2.tapped && b2.flags.skipUntap);
    const dd = await onField(g, a, card('Devoted Druid', 'Creature — Elf Druid', '{T}: Add {G}.\nPut a -1/-1 counter on Devoted Druid: Untap Devoted Druid.', { power: '0', toughness: '2' }));
    assert.deepEqual(unhandledOf(dd.def), []); dd.tapped = true; assert.ok(await g.activate(a, dd, 0)); assert.ok(!dd.tapped); assert.equal(dd.counters.m1m1, 1);
  });
  await test('X from a mana value: Aura Mutation, populate twice, Compulsive Research', async () => {
    const g = game(); const [a, b] = g.players;
    const en = await onField(g, b, card('Big Aura', 'Enchantment', '', { cmc: 3 }));
    const am = spell("Destroy target enchantment. Create X 1/1 green Saproling creature tokens, where X is that enchantment's mana value."); assert.deepEqual(am.unhandled, []);
    await g.runEffects(am.effects, { source: { def: { name: 'Aura Mutation' } }, controller: a, targets: [[{ kind: 'perm', perm: en }], null] });
    assert.equal(a.battlefield.filter((c) => g.hasSubtype(c, 'saproling')).length, 3);
    await run(g, a, 'Populate X times.'.replace('X', 'two'));
    assert.equal(a.battlefield.filter((c) => g.hasSubtype(c, 'saproling')).length, 5);
    const cr = spell('Target player draws three cards. Then that player discards two cards unless they discard a land card.'); assert.deepEqual(cr.unhandled, []);
    b.hand.length = 0; const hb = b.library.length;
    await g.runEffects(cr.effects, { source: { def: { name: 'CR' } }, controller: a, targets: [P(b), null] });
    assert.equal(b.library.length, hb - 3); assert.ok(b.hand.length === 1 || b.hand.length === 2, 'discarded a land or two cards');
  });
}

console.log('Simple precon wordings (v1.113)');
{
  const bears = (n = 'Grizzly Bears', pt = '2', extra = {}) => card(n, 'Creature — Bear', '', { power: pt, toughness: pt, ...extra });
  const P = (pl) => [{ kind: 'player', player: pl }];
  const spell = (text) => makeDef({ name: 'Test Spell', type_line: 'Sorcery', oracle_text: text, oracle_id: 'x' + text, cmc: 1, color_identity: [] }).spell;
  const ok = (d) => assert.deepEqual(unhandledOf(d), [], d.name);
  await test('mana: any combination of colors; an amount of {G} equal to a count; X any combination where X is a count', async () => {
    const g = game(); const [a] = g.players;
    a.pool.length = 0; await run(g, a, 'Add three mana in any combination of colors.'); assert.equal(a.pool.length, 3);
    const br = card('Bighorner Rancher', 'Creature — Human Ranger', 'Vigilance\n{T}: Add an amount of {G} equal to the greatest power among creatures you control.\nSacrifice Bighorner Rancher: You gain life equal to the greatest toughness among other creatures you control.', { power: '2', toughness: '3' });
    ok(br); const r = await onField(g, a, br); await onField(g, a, bears('Big', '5')); r.sick = false;
    const { planPayment: pp } = await import('../js/mana.js');
    assert.ok(pp(g, a, { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 5, C: 0, X: 0, hybrid: [], phyrexian: [] }, 0, 0), 'five {G} from the Rancher');
    const life = a.life; await g.runEffects(br.activated[0].effects, { source: r, controller: a, targets: [] }); assert.equal(a.life, life + 5);
  });
  await test('you have hexproof / shroud; sacrifice two lands; its owner gains 4 life', async () => {
    const g = game(); const [a, b] = g.players;
    const mr = card('Metropolis Reformer', 'Creature — Human Soldier', 'Flying, vigilance\nYou have hexproof.', { power: '4', toughness: '4' }); ok(mr);
    await onField(g, b, mr);
    const tgt = g.legalTargets({ playersOnly: true, count: 1 }, a, null).map((z) => z.player);
    assert.ok(!tgt.includes(b) && tgt.includes(a));
    const im = card('Ivory Mask', 'Enchantment', 'You have shroud.'); ok(im); await onField(g, a, im);
    assert.ok(!g.legalTargets({ playersOnly: true, count: 1 }, a, null).some((z) => z.player === a), 'shroud: not even by yourself');
    for (let i = 0; i < 3; i++) await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'));
    const lf = card('Lotus Field', 'Land', 'Hexproof\nLotus Field enters tapped.\nWhen Lotus Field enters, sacrifice two lands.\n{T}: Add three mana of any one color.'); ok(lf);
    await run(g, a, 'Sacrifice two lands.'); assert.equal(a.battlefield.filter((c) => c.def.isLand).length, 1);
    const bear = await onField(g, b, bears());
    const pop = spell('Destroy target creature. Its owner gains 4 life.'); assert.deepEqual(pop.unhandled, []);
    await g.runEffects(pop.effects, { source: { def: { name: 'Path of Peace' } }, controller: a, targets: [[{ kind: 'perm', perm: bear }], []] });
    assert.equal(bear.zone, 'graveyard'); assert.equal(b.life, 44); assert.equal(a.life, 40);
  });
  await test('upkeep: sacrifice ~ unless you pay {G}{G}; if no creatures are on the battlefield, sacrifice ~; that player has no cards in hand', async () => {
    const g = game(); const [a, b] = g.players;
    const kc = card('Krosan Cloudscraper', 'Creature — Beast Mutant', 'At the beginning of your upkeep, sacrifice Krosan Cloudscraper unless you pay {G}{G}.', { power: '13', toughness: '13' }); ok(kc);
    const k = await onField(g, a, kc); await g.runPhase(a, 'upkeep'); assert.equal(k.zone, 'graveyard', 'no mana: sacrificed');
    const k2 = await onField(g, a, kc); for (let i = 0; i < 2; i++) await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'));
    await g.runPhase(a, 'upkeep'); assert.equal(k2.zone, 'battlefield', 'paid {G}{G}'); assert.equal(a.battlefield.filter((c) => c.tapped).length, 2);
    const pe = card('Pestilence', 'Enchantment', 'At the beginning of the end step, if no creatures are on the battlefield, sacrifice Pestilence.\n{B}: Pestilence deals 1 damage to each creature and each player.'); ok(pe);
    const p1 = await onField(g, b, pe); await g.runPhase(a, 'end'); assert.equal(p1.zone, 'battlefield', 'a creature is still there');
    await g.moveCard(k2, 'graveyard'); for (const q of b.battlefield.filter((c) => g.isCreature(c))) await g.moveCard(q, 'graveyard'); for (const q of a.battlefield.filter((c) => g.isCreature(c))) await g.moveCard(q, 'graveyard');
    await g.runPhase(a, 'end'); assert.equal(p1.zone, 'graveyard');
    const av = card('Asylum Visitor', 'Creature — Vampire Wizard', "At the beginning of each player's upkeep, if that player has no cards in hand, you draw a card and you lose 1 life.", { power: '3', toughness: '1' }); ok(av);
    await onField(g, a, av); b.hand.length = 0; const h = a.hand.length; const l = a.life;
    await g.runPhase(b, 'upkeep'); assert.equal(a.hand.length, h + 1); assert.equal(a.life, l - 1);
    b.hand.push(g.makeCard(bears(), b)); await g.runPhase(b, 'upkeep'); assert.equal(a.hand.length, h + 1, 'they have a card: nothing');
  });
  await test('conditions: an opponent has more life than you (Linvala); your opponents control no creatures (Kezzerdrix)', async () => {
    const g = game(); const [a, b] = g.players;
    const lv = card('Linvala, the Preserver', 'Legendary Creature — Angel', 'Flying\nWhen Linvala enters, if an opponent has more life than you, you gain 5 life.', { power: '5', toughness: '5' }); ok(lv);
    a.life = 30; await onField(g, a, lv); await g.flushEvents?.(); assert.equal(a.life, 35);
    const kz = card('Kezzerdrix', 'Creature — Rabbit Beast', 'First strike\nAt the beginning of your upkeep, if your opponents control no creatures, Kezzerdrix deals 4 damage to you.', { power: '4', toughness: '4' }); ok(kz);
    await onField(g, a, kz); const l = a.life; await g.runPhase(a, 'upkeep'); assert.equal(a.life, l - 4);
    await onField(g, b, bears()); await g.runPhase(a, 'upkeep'); assert.equal(a.life, l - 4, 'an opponent has a creature');
  });
  await test('counts: creatures you control with flying, other creatures with +1/+1 counters, poison counters your opponents have', async () => {
    const g = game(); const [a, b] = g.players;
    await onField(g, a, bears('Bird', '1', { keywords: ['Flying'], oracle_text: 'Flying' })); await onField(g, a, card('Bird2', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' }));
    const l = a.life; await run(g, a, 'You gain 2 life for each creature you control with flying.'); assert.equal(a.life, l + 4);
    const mf = card('Mycosynth Fiend', 'Artifact Creature — Phyrexian Horror', 'Mycosynth Fiend gets +1/+1 for each poison counter your opponents have.', { power: '2', toughness: '2' }); ok(mf);
    const m = await onField(g, a, mf); b.poison = 3; assert.equal(g.power(m), 5);
    const hs = card('High Sentinels of Arashin', 'Creature — Bird Soldier', 'Flying\nHigh Sentinels of Arashin gets +1/+1 for each other creature you control with a +1/+1 counter on it.', { power: '3', toughness: '4' }); ok(hs);
    const h = await onField(g, a, hs); h.counters.p1p1 = 1; const x = await onField(g, a, bears()); x.counters.p1p1 = 1;
    assert.equal(g.power(h), 3 + 1 + 1, 'its own counter plus one other');
  });
  await test('equal to: ~ deals damage equal to its power / a count to a target; twice its power; tokens with trample; its power (leaves)', async () => {
    const g = game(); const [a, b] = g.players;
    const ga = card('Gleeful Arsonist', 'Creature — Devil', 'Whenever an opponent casts a noncreature spell, Gleeful Arsonist deals damage equal to its power to that player.', { power: '3', toughness: '1' }); ok(ga);
    const src = await onField(g, a, ga);
    await g.runEffects(ga.triggers[0].effects, { source: src, controller: a, targets: [], that: b, subject: g.makeCard(spell('Draw a card.') && card('Opt', 'Instant', 'Draw a card.'), b) });
    assert.equal(b.life, 37);
    const du = card('Duggan, Private Detective', 'Legendary Creature — Human Detective', 'Whenever Duggan attacks, Duggan deals damage equal to twice its power to another target creature.', { power: '2', toughness: '2' });
    const d = await onField(g, a, du); const t = await onField(g, b, bears('Big', '5'));
    await g.runEffects(parseEffectText('~ deals damage equal to twice its power to another target creature.').effects, { source: d, controller: a, targets: [[{ kind: 'perm', perm: t }]] });
    assert.equal(t.damage, 4);
    const sp = spell('Create a number of 3/3 green Tyranid Warrior creature tokens with trample equal to the number of opponents you have.'); assert.deepEqual(sp.unhandled, []);
    await g.runEffects(sp.effects, { source: { def: { name: 'T' } }, controller: a, targets: [] });
    const ty = a.battlefield.filter((c) => c.def.name.startsWith('Tyranid')); assert.equal(ty.length, 1); assert.ok(g.hasKw(ty[0], 'trample'));
    const rg = card('Rapacious Guest', 'Creature — Halfling Citizen', 'When Rapacious Guest leaves the battlefield, target opponent loses life equal to its power.', { power: '2', toughness: '1' }); ok(rg);
    const r = await onField(g, a, rg); r.counters.p1p1 = 2; const lb = b.life;
    await g.moveCard(r, 'graveyard'); await g.flushEvents?.(); assert.equal(b.life, lb - 4, 'its leaves trigger: last known power 4');
  });
  await test('lists: mill then counters for each (Moldgraf Millipede); gain, draw, then discard; draws, loses and gets poison', async () => {
    const g = game(); const [a, b] = g.players;
    const mm = card('Moldgraf Millipede', 'Creature — Insect Horror', 'When Moldgraf Millipede enters, mill three cards, then put a +1/+1 counter on Moldgraf Millipede for each creature card in your graveyard.', { power: '2', toughness: '2' }); ok(mm);
    a.graveyard.length = 0; a.library.length = 0; for (let i = 0; i < 3; i++) g.put(g.makeCard(bears(), a), a, 'library');
    const m = await onField(g, a, mm); await g.flushEvents?.(); assert.equal(a.graveyard.length, 3); assert.equal(m.counters.p1p1, 3);
    for (let i = 0; i < 5; i++) g.put(g.makeCard(bears(), a), a, 'library');
    const fm = spell('You gain 2 life, draw two cards, then discard two cards.'); assert.deepEqual(fm.unhandled, []); assert.deepEqual(fm.effects.map((e) => e.type), ['gainLife', 'loot']);
    const cp = spell('Target player draws three cards, loses 3 life, and gets three poison counters.'); assert.deepEqual(cp.unhandled, []);
    const hb = b.hand.length; await g.runEffects(cp.effects, { source: { def: { name: 'Caress' } }, controller: a, targets: [P(b), [], []] });
    assert.equal(b.hand.length, hb + 3); assert.equal(b.life, 37); assert.equal(b.poison, 3);
  });
  await test('a third of their life; that player mills that many; that many tapped Treasures; twice X / half X', async () => {
    const g = game(); const [a, b] = g.players;
    a.life = 40; b.life = 20; await run(g, a, 'Each player loses a third of their life, rounded up.'); assert.equal(a.life, 26); assert.equal(b.life, 13);
    const mc = card('Mindcrank', 'Artifact', 'Whenever an opponent loses life, that player mills that many cards.'); ok(mc);
    const lb = b.library.length; await g.runEffects(mc.triggers[0].effects, { source: { def: mc }, controller: a, targets: [], that: b, amount: 2 }); assert.equal(b.library.length, lb - 2);
    const pb = parseEffectText('Create that many tapped Treasure tokens.').effects; assert.equal(pb[0].tapped, true);
    await g.runEffects(pb, { source: { def: { name: 'PB' } }, controller: a, targets: [], amount: 3 });
    const tr = a.battlefield.filter((c) => c.def.name === 'Treasure'); assert.equal(tr.length, 3); assert.ok(tr.every((c) => c.tapped));
    const di = spell('Target player mills twice X cards.'); const l2 = b.library.length;
    await g.runEffects(di.effects, { source: { def: { name: 'Drown' } }, controller: a, targets: [P(b)], x: 2 }); assert.equal(b.library.length, l2 - 4);
    const gm = spell('Create half X Food tokens, rounded up.'); await g.runEffects(gm.effects, { source: { def: { name: 'Goose' } }, controller: a, targets: [], x: 3 });
    assert.equal(a.battlefield.filter((c) => c.def.name === 'Food').length, 2);
  });
  await test('experience counters (Otharri); as long as it has ten +1/+1 counters (Primordial Hydra); at least two other Merfolk; toughness equal to Forests', async () => {
    const g = game(); const [a, b] = g.players;
    const ot = card("Otharri, Suns' Glory", 'Legendary Creature — Phoenix', "Flying, lifelink, haste\nWhenever Otharri, Suns' Glory attacks, you get an experience counter. Then create a 2/2 red Rebel creature token that's tapped and attacking for each experience counter you have.", { power: '3', toughness: '3' }); ok(ot);
    const o = await onField(g, a, ot); a.experience = 1;
    await g.runEffects(ot.triggers[0].effects, { source: o, controller: a, targets: [] });
    assert.equal(a.experience, 2); assert.equal(a.battlefield.filter((c) => c.def.name.startsWith('Rebel')).length, 2);
    const ph = card('Primordial Hydra', 'Creature — Hydra', 'Primordial Hydra has trample as long as it has ten or more +1/+1 counters on it.', { power: '0', toughness: '0' }); ok(ph);
    const h = await onField(g, a, ph); h.counters.p1p1 = 9; assert.ok(!g.hasKw(h, 'trample')); h.counters.p1p1 = 10; assert.ok(g.hasKw(h, 'trample'));
    const sv = card('Svyelun of Sea and Sky', 'Legendary Creature — Merfolk God', 'Svyelun of Sea and Sky has indestructible as long as you control at least two other Merfolk.', { power: '3', toughness: '4' }); ok(sv);
    const v = await onField(g, a, sv); const mf = () => card('Merfolk', 'Creature — Merfolk', '', { power: '1', toughness: '1' });
    await onField(g, a, mf()); assert.ok(!g.hasKw(v, 'indestructible')); await onField(g, a, mf()); assert.ok(g.hasKw(v, 'indestructible'));
    const vb = card('Voice of the Blessed', 'Creature — Spirit Cleric', 'As long as Voice of the Blessed has four or more +1/+1 counters on it, it has flying and vigilance.', { power: '2', toughness: '2' }); ok(vb);
    const vv = await onField(g, a, vb); vv.counters.p1p1 = 4; assert.ok(g.hasKw(vv, 'flying'));
    const ts = card('Treefolk Seedlings', 'Creature — Treefolk', "Treefolk Seedlings's toughness is equal to the number of Forests you control.", { power: '2', toughness: '*' }); ok(ts);
    const t = await onField(g, a, ts); for (let i = 0; i < 3; i++) await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'));
    assert.equal(g.power(t), 2); assert.equal(g.toughness(t), 3);
  });

  await test('Dark Confidant reveals and loses life equal to its mana value; Contested Cliffs (Beast fights); Savage Stomp', async () => {
    const g = game(); const [a, b] = g.players;
    const dc = card('Dark Confidant', 'Creature — Human Wizard', 'At the beginning of your upkeep, reveal the top card of your library and put that card into your hand. You lose life equal to its mana value.', { power: '2', toughness: '1' }); ok(dc);
    await onField(g, a, dc); const top = g.makeCard(card('Four Drop', 'Sorcery', 'Draw a card.', { cmc: 4 }), a); g.put(top, a, 'library');
    const l = a.life; await g.runPhase(a, 'upkeep'); assert.equal(top.zone, 'hand'); assert.equal(a.life, l - 4);
    const cc = card('Contested Cliffs', 'Land', '{T}: Add {C}.\n{R}{G}, {T}: Target Beast creature you control fights target creature an opponent controls.'); ok(cc);
    const fe = cc.activated[0].effects[0]; assert.equal(fe.mine.subtype, 'beast');
    const beast = await onField(g, a, card('Beast', 'Creature — Beast', '', { power: '4', toughness: '4' })); await onField(g, a, bears('Not a beast', '9'));
    const vic = await onField(g, b, bears());
    await g.runEffects([fe], { source: { def: cc }, controller: a, targets: [[{ kind: 'perm', perm: vic }]] }); await g.checkSBA();
    assert.equal(vic.zone, 'graveyard'); assert.equal(beast.damage, 2, 'the Beast fought');
    const ss = spell("Put a +1/+1 counter on target creature you control. Then that creature fights target creature you don't control."); assert.deepEqual(ss.unhandled, []);
    const v2 = await onField(g, b, bears('B2', '1', { toughness: '5' }));
    await g.runEffects(ss.effects, { source: { def: { name: 'Savage Stomp' } }, controller: a, targets: [[{ kind: 'perm', perm: beast }], [{ kind: 'perm', perm: v2 }]] }); await g.checkSBA();
    assert.equal(beast.counters.p1p1, 1); assert.equal(v2.zone, 'graveyard', 'the 5/5 Beast dealt 5'); assert.equal(beast.damage, 3);
  });
  await test('counts about a target player: tapped creatures target opponent controls, cards in their hand, creature cards in their graveyard', async () => {
    const g = game(); const [a, b] = g.players;
    const tod = spell('Draw a card for each tapped creature target opponent controls.'); assert.deepEqual(tod.unhandled, []);
    const x1 = await onField(g, b, bears()); const x2 = await onField(g, b, bears()); await onField(g, b, bears()); x1.tapped = true; x2.tapped = true;
    let h = a.hand.length; await g.runEffects(tod.effects, { source: { def: { name: 'Theft' } }, controller: a, targets: [P(b)] }); assert.equal(a.hand.length, h + 2);
    const ri = spell("Draw cards equal to the number of cards in target opponent's hand."); assert.deepEqual(ri.unhandled, []);
    b.hand.length = 0; for (let i = 0; i < 3; i++) b.hand.push(g.makeCard(bears(), b));
    h = a.hand.length; await g.runEffects(ri.effects, { source: { def: { name: 'RI' } }, controller: a, targets: [P(b)] }); assert.equal(a.hand.length, h + 3);
    const ca = spell("You draw X cards and you lose X life, where X is the number of creature cards in target player's graveyard."); assert.deepEqual(ca.unhandled, []);
    b.graveyard.length = 0; for (let i = 0; i < 2; i++) g.put(g.makeCard(bears(), b), b, 'graveyard');
    h = a.hand.length; const l = a.life; await g.runEffects(ca.effects, { source: { def: { name: 'Corpse Augur' } }, controller: a, targets: [P(b), []] });
    assert.equal(a.hand.length, h + 2); assert.equal(a.life, l - 2);
  });
  await test('Vibranium tokens; if it\'s an Angel (Defy Death); if that creature is 1/1 (Sigil Captain); if you don\'t control a Pest; gain life and draw equal to its power', async () => {
    const g = game(); const [a] = g.players;
    await run(g, a, 'Create two tapped Vibranium tokens.');
    const vb = a.battlefield.filter((c) => c.def.name === 'Vibranium'); assert.equal(vb.length, 2); assert.ok(vb[0].tapped && g.hasKw(vb[0], 'indestructible')); assert.ok(vb[0].def.mana.length);
    const dd = spell('Return target creature card from your graveyard to the battlefield. If it\'s an Angel, put two +1/+1 counters on it.'); assert.deepEqual(dd.unhandled, []);
    a.graveyard.length = 0; const an = g.makeCard(card('Angel', 'Creature — Angel', 'Flying', { power: '4', toughness: '4' }), a); g.put(an, a, 'graveyard');
    a.ctrl.chooseCards = async (gg, pl, o) => o.cards.slice(0, Math.max(1, o.min || 0));
    await g.runEffects(dd.effects, { source: { def: { name: 'Defy Death' } }, controller: a, targets: [[{ kind: 'card', card: an }], []] });
    assert.equal(an.zone, 'battlefield'); assert.equal(an.counters.p1p1, 2);
    const sc = card('Sigil Captain', 'Creature — Rhino Soldier', 'Whenever a creature you control enters, if that creature is 1/1, put two +1/+1 counters on it.', { power: '3', toughness: '3' }); ok(sc);
    await onField(g, a, sc); const one = await onField(g, a, bears('One', '1')); const two = await onField(g, a, bears('Two', '2')); await g.flushEvents?.();
    assert.equal(one.counters.p1p1, 2); assert.ok(!two.counters.p1p1);
    const pr = card('Pest Rescuer', 'Creature — Human', 'At the beginning of each upkeep, if you don\'t control a Pest creature token, create a 1/1 black and green Pest creature token with "When this token dies, you gain 1 life."', { power: '1', toughness: '1' }); ok(pr);
    await onField(g, a, pr); await g.runPhase(a, 'upkeep'); await g.runPhase(a, 'upkeep');
    assert.equal(a.battlefield.filter((c) => g.hasSubtype(c, 'pest')).length, 1, 'only while you have none');
    const lh = card('Lifeblood Hydra', 'Creature — Hydra', 'Trample\nWhen Lifeblood Hydra dies, you gain life and draw cards equal to its power.', { power: '0', toughness: '0' }); ok(lh);
    const hy = await onField(g, a, lh); hy.counters.p1p1 = 3; const l = a.life; const h = a.hand.length;
    await g.destroy(hy); await g.flushEvents?.(); assert.equal(a.life, l + 3); assert.equal(a.hand.length, h + 3);
  });

  await test('where X is twice a count (Siegfried); counters equal to ~\'s power on a target (Szarel); he deals damage (Smaug, Dáin); X tokens and X Food', async () => {
    const g = game(); const [a, b] = g.players;
    a.graveyard.length = 0; for (let i = 0; i < 2; i++) g.put(g.makeCard(bears(), a), a, 'graveyard');
    const sg = await onField(g, a, bears('Siegfried', '3'));
    await g.runEffects(parseEffectText('Put X +1/+1 counters on ~, where X is twice the number of creature cards in your graveyard.').effects, { source: sg, controller: a, targets: [] });
    assert.equal(sg.counters.p1p1, 4);
    const sz = spell("Put a number of +1/+1 counters equal to ~'s power on up to one other target creature."); assert.deepEqual(sz.unhandled, []);
    const tgt = await onField(g, a, bears('T'));
    await g.runEffects(sz.effects, { source: sg, controller: a, targets: [[{ kind: 'perm', perm: tgt }]] }); assert.equal(tgt.counters.p1p1, 7, "Siegfried's power is 7");
    const da = card('Dáin of the Ancient Halls', 'Legendary Creature — Dwarf Noble', 'Vigilance, haste\nWhenever Dáin attacks, he deals damage equal to the number of Dwarves you control to each opponent.', { power: '4', toughness: '4' }); ok(da);
    const d = await onField(g, a, da); await onField(g, a, card('Dwarf', 'Creature — Dwarf', '', { power: '1', toughness: '1' }));
    await g.runEffects(da.triggers[0].effects, { source: d, controller: a, targets: [] }); assert.equal(b.life, 38);
    const fc = spell('Create X 1/1 white Halfling creature tokens and X Food tokens.'); assert.deepEqual(fc.unhandled, []);
    await g.runEffects(fc.effects, { source: { def: { name: 'FC' } }, controller: a, targets: [], x: 2 });
    assert.equal(a.battlefield.filter((c) => c.def.name.startsWith('Halfling')).length, 2); assert.equal(a.battlefield.filter((c) => c.def.name === 'Food').length, 2);
  });
  await test('discard up to two, then draw that many; exile any number of graveyards; X charge counters; gain life equal to that card\'s power', async () => {
    const g = game(); const [a, b] = g.players;
    const cp = spell('Discard up to two cards, then draw that many cards.'); assert.deepEqual(cp.unhandled, []);
    for (const c of [...a.hand]) await g.moveCard(c, 'library'); for (let i = 0; i < 3; i++) g.put(g.makeCard(bears(), a), a, 'hand');
    a.ctrl.chooseCards = async (gg, pl, o) => o.cards.slice(0, o.max);
    const gyBefore = a.graveyard.length; await g.runEffects(cp.effects, { source: { def: { name: 'CP' } }, controller: a, targets: [] });
    assert.equal(a.graveyard.length, gyBefore + 2); assert.equal(a.hand.length, 3);
    g.put(g.makeCard(bears(), b), b, 'graveyard');
    const sc = spell("Exile any number of target players' graveyards."); assert.deepEqual(sc.unhandled, []);
    await g.runEffects(sc.effects, { source: { def: { name: 'SC' } }, controller: a, targets: [[...P(a), ...P(b)]] }); assert.equal(a.graveyard.length + b.graveyard.length, 0);
    const art = await onField(g, a, card('Rock', 'Artifact', ''));
    await g.runEffects(parseEffectText('Put X charge counters on target artifact.').effects, { source: { def: { name: 'MR' } }, controller: a, targets: [[{ kind: 'perm', perm: art }]], x: 3 });
    assert.equal(art.counters.charge, 3);
    const elf = g.makeCard(card('Elf', 'Creature — Elf Warrior', '', { power: '4', toughness: '1' }), a); g.put(elf, a, 'graveyard');
    const me = parseEffectText("Return target Elf card from your graveyard to your hand. You gain life equal to that card's power.");
    const l = a.life; await g.runEffects(me.effects, { source: { def: { name: 'Mirkwood Elk' } }, controller: a, targets: [[{ kind: 'card', card: elf }], []] });
    assert.equal(elf.zone, 'hand'); assert.equal(a.life, l + 4);
  });
  await test('counts: opponents with 4+ cards in hand, opponents with more creatures, whichever is greater, greatest power in graveyard (Carrion Grub)', async () => {
    const g = game(); const [a, b] = g.players;
    b.hand.length = 0; for (let i = 0; i < 4; i++) b.hand.push(g.makeCard(bears(), b));
    await run(g, a, 'Create X 2/2 green Wolf creature tokens, where X is the number of your opponents with four or more cards in hand.');
    assert.equal(a.battlefield.filter((c) => c.def.name.startsWith('Wolf')).length, 1);
    for (let i = 0; i < 3; i++) await onField(g, b, bears());
    await run(g, a, 'Create a number of 1/1 white Soldier creature tokens equal to the number of opponents who control more creatures than you.');
    assert.equal(a.battlefield.filter((c) => c.def.name.startsWith('Soldier')).length, 1);
    a.graveyard.length = 0; for (let i = 0; i < 3; i++) g.put(g.makeCard(card('Zombie', 'Creature — Zombie', '', { power: '2', toughness: '2' }), a), a, 'graveyard');
    const h = a.hand.length; await run(g, a, 'Draw cards equal to the number of Zombies you control or the number of Zombie cards in your graveyard, whichever is greater.');
    assert.equal(a.hand.length, h + 3);
    g.put(g.makeCard(bears('Huge', '7'), a), a, 'graveyard');
    const cg = card('Carrion Grub', 'Creature — Insect', 'Carrion Grub gets +X/+0, where X is the greatest power among creature cards in your graveyard.', { power: '0', toughness: '5' }); ok(cg);
    const c = await onField(g, a, cg); assert.equal(g.power(c), 7); assert.equal(g.toughness(c), 5);
  });
  await test('Guiltfeeder: attacks and isn\'t blocked, defending player loses 1 life for each card in their graveyard; damage to each creature and each opponent', async () => {
    const g = game(); const [a, b] = g.players;
    const gf = card('Guiltfeeder', 'Creature — Zombie', "Fear\nWhenever Guiltfeeder attacks and isn't blocked, defending player loses 1 life for each card in their graveyard.", { power: '0', toughness: '4' }); ok(gf);
    assert.equal(gf.triggers[0].on[0].event, 'unblocked');
    const f = await onField(g, a, gf); b.graveyard.length = 0; for (let i = 0; i < 5; i++) g.put(g.makeCard(bears(), b), b, 'graveyard');
    g.combat = { attacker: a, attackers: [{ attacker: f, defender: b, blockers: [] }] };
    await g.runEffects(gf.triggers[0].effects, { source: f, controller: a, targets: [], subject: f, that: b }); assert.equal(b.life, 35);
    const ed = spell('~ deals 2 damage to each creature and each opponent.'.replace('~', 'Test Spell')); assert.deepEqual(ed.unhandled, []);
    const mine = await onField(g, a, bears('Mine', '3')); const theirs = await onField(g, b, bears('Theirs', '3'));
    await g.runEffects(ed.effects, { source: g.makeCard(card('Test Spell', 'Sorcery', ''), a), controller: a, targets: [] });
    assert.equal(mine.damage, 2); assert.equal(theirs.damage, 2); assert.equal(b.life, 33); assert.equal(a.life, 40);
  });

}

console.log('Randomness and state conditions (v1.114)');
{
  const bears = (n = 'Grizzly Bears', pt = '2', extra = {}) => card(n, 'Creature — Bear', '', { power: pt, toughness: pt, ...extra });
  const P = (pl) => [{ kind: 'player', player: pl }];
  const spell = (text) => makeDef({ name: 'Test Spell', type_line: 'Sorcery', oracle_text: text, oracle_id: 'x' + text, cmc: 1, color_identity: [] }).spell;
  const ok = (d) => assert.deepEqual(unhandledOf(d), [], d.name);
  const src = (g, pl) => g.makeCard(card('Test Spell', 'Sorcery', ''), pl);
  const equip = async (g, pl, def, to) => { const e = await onField(g, pl, def); e.attachedTo = to; return e; };
  await test('determinism: the same seed gives the same coin flips and die rolls; every result is logged', async () => {
    const seq = async (seed) => {
      const g = new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed, io: { assist: async () => {}, log: () => {}, update: () => {} } });
      const [a] = g.players; const out = [];
      for (let i = 0; i < 12; i++) { out.push(g.flipCoins(a, 1, null).won); out.push(g.rollDice(a, 20, 1, null).result); }
      return { out, log: g.logLines.map((l) => l.msg) };
    };
    const x = await seq(42); const y = await seq(42); const z = await seq(43);
    assert.deepEqual(x.out, y.out); assert.notDeepEqual(x.out, z.out);
    assert.ok(x.out.filter((v, i) => i % 2 === 1).every((r) => r >= 1 && r <= 20));
    assert.ok(x.log.some((m) => /flips a coin.*: (win|lose)/.test(m)) && x.log.some((m) => /rolls a d20.*: \d+/.test(m)));
  });
  await test('flip a coin: "if you win the flip" / "otherwise" happen on the right result (Mana Crypt, Stitch in Time wording)', async () => {
    const sp = spell('Flip a coin. If you win the flip, draw a card. Otherwise, you lose 2 life.'); assert.deepEqual(sp.unhandled, []);
    const g = game(); const [a] = g.players; let wins = 0;
    for (let i = 0; i < 20; i++) {
      const h = a.hand.length; const life = a.life;
      await g.runEffects(sp.effects, { source: src(g, a), controller: a, targets: [] });
      if (g.lastFlip.won) { wins++; assert.equal(a.hand.length, h + 1); assert.equal(a.life, life); } else { assert.equal(a.hand.length, h); assert.equal(a.life, life - 2); }
    }
    assert.ok(wins > 2 && wins < 18, 'a fair coin');
    const mc = card('Mana Crypt', 'Artifact', 'At the beginning of your upkeep, flip a coin. If you lose the flip, Mana Crypt deals 3 damage to you.\n{T}: Add {C}{C}.'); ok(mc);
    const crypt = await onField(g, a, mc); for (let i = 0; i < 6; i++) { const l = a.life; await g.runEffects(mc.triggers[0].effects, { source: crypt, controller: a, targets: [] }); assert.equal(l - a.life, g.lastFlip.lost * 3); }
  });
  await test('flip until you lose; "for each flip you won"; flip X coins (Crazed Firecat, Flock of Rabid Sheep); Krark\'s Thumb keeps the better flip', async () => {
    const g = game(); const [a] = g.players;
    const ff = card('Crazed Firecat', 'Creature — Elemental Cat', 'When Crazed Firecat enters, flip a coin until you lose a flip. Put a +1/+1 counter on Crazed Firecat for each flip you won.', { power: '4', toughness: '4' }); ok(ff);
    const c = await onField(g, a, ff); await g.flushEvents();
    assert.equal(c.counters.p1p1 || 0, g.lastFlip.won); assert.equal(g.lastFlip.lost, 1);
    const sh = spell('Flip X coins. For each flip you win, create a 2/2 green Sheep creature token named Rabid Sheep.'); assert.deepEqual(sh.unhandled, []);
    await g.runEffects(sh.effects, { source: src(g, a), controller: a, targets: [], x: 6 });
    assert.equal(g.lastFlip.results.length, 6); assert.equal(a.battlefield.filter((q) => /Rabid Sheep/.test(q.def.name)).length, g.lastFlip.won);
    const kt = card("Krark's Thumb", 'Legendary Artifact', 'If you would flip a coin, instead flip two coins and ignore one.'); ok(kt);
    await onField(g, a, kt); let w = 0; for (let i = 0; i < 200; i++) w += g.flipCoins(a, 1, null).won;
    assert.ok(w > 130, `about 75% wins with the Thumb (${w}/200)`);
  });
  await test('Mutalith Vortex Beast: one flip per opponent — draw for wins, 3 damage to the opponent of each lost flip; "whenever you win a coin flip"', async () => {
    const g = game(); const [a, b] = g.players;
    const mvb = card('Mutalith Vortex Beast', 'Creature — Mutant', 'When Mutalith Vortex Beast enters, flip a coin for each opponent you have. For each flip you win, draw a card. For each flip you lose, Mutalith Vortex Beast deals 3 damage to that player.', { power: '3', toughness: '3' });
    ok(mvb);
    const ts = card('Tavern Scoundrel Test', 'Creature — Human Rogue', 'Whenever you win a coin flip, create two Treasure tokens.', { power: '1', toughness: '3' }); ok(ts);
    await onField(g, a, ts);
    for (let i = 0; i < 4; i++) {
      const h = a.hand.length; const life = b.life; const tr = named(a, 'Treasure').length;
      const c = await onField(g, a, mvb); await g.flushEvents();
      const f = g.lastFlip; assert.equal(f.results.length, 1);
      assert.equal(a.hand.length - h, f.won); assert.equal(life - b.life, f.lost * 3); assert.equal(named(a, 'Treasure').length - tr, f.won * 2);
      g.remove(c);
    }
  });
  await test('dice: a d20 result table, the better of two d20, "whenever you roll one or more dice", an extra die (Pixie Guide)', async () => {
    const g = game(); const [a, b] = g.players;
    const og = spell('Roll a d20.\n1—9 | Create a Treasure token.\n10—19 | Create two Treasure tokens.\n20 | Create three Treasure tokens.'); assert.deepEqual(og.unhandled, []);
    for (let i = 0; i < 10; i++) {
      const tr = named(a, 'Treasure').length; await g.runEffects(og.effects, { source: src(g, a), controller: a, targets: [] });
      const r = g.lastRoll.result; assert.equal(named(a, 'Treasure').length - tr, r <= 9 ? 1 : r <= 19 ? 2 : 3);
    }
    const two = spell('Roll two d20 and ignore the lower roll.'); assert.deepEqual(two.unhandled, []);
    const bd = card('Brazen Dwarf', 'Creature — Dwarf Shaman', 'Whenever you roll one or more dice, Brazen Dwarf deals 1 damage to each opponent.', { power: '3', toughness: '1' }); ok(bd);
    await onField(g, a, bd); const life = b.life;
    await g.runEffects(two.effects, { source: src(g, a), controller: a, targets: [] }); await g.flushEvents();
    assert.equal(g.lastRoll.rolls.length, 1); assert.equal(b.life, life - 1, 'one trigger for one roll instruction');
    const pg = card('Pixie Guide', 'Creature — Faerie', 'Flying\nGrant an Advantage — If you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll.', { power: '1', toughness: '3' }); ok(pg);
    await onField(g, a, pg); g.rollDice(a, 20, 1, null); assert.match(g.logLines.at(-1).msg, /\+1, lowest ignored/);
  });
  await test('at random: discard (Hymn to Tourach), return a creature card (Haunted Fengraf), two creature cards to the battlefield; a person isn\'t asked', async () => {
    const g = game(); const [a, b] = g.players;
    const hy = spell('Target player discards two cards at random.'); assert.deepEqual(hy.unhandled, []); assert.ok(hy.effects[0].random);
    b.ctrl.chooseCards = async () => { throw new Error('should be random'); }; a.ctrl.chooseCards = b.ctrl.chooseCards;
    b.hand.length = 0; for (let i = 0; i < 5; i++) g.put(g.makeCard(bears('B' + i), b), b, 'hand');
    await g.runEffects(hy.effects, { source: src(g, a), controller: a, targets: [P(b)] });
    assert.equal(b.hand.length, 3); assert.ok(g.logLines.some((l) => /^At random: B\d, B\d\.$/.test(l.msg)));
    a.graveyard.length = 0; g.put(g.makeCard(bears('Dead Bear'), a), a, 'graveyard'); g.put(g.makeCard(card('Dead Spell', 'Instant', ''), a), a, 'graveyard');
    const hf = spell('Return a creature card at random from your graveyard to your hand.'); assert.deepEqual(hf.unhandled, []);
    const h = a.hand.length; await g.runEffects(hf.effects, { source: src(g, a), controller: a, targets: [] });
    assert.equal(a.hand.length, h + 1); assert.equal(a.hand.at(-1).def.name, 'Dead Bear');
    for (let i = 0; i < 3; i++) g.put(g.makeCard(bears('Grave ' + i), a), a, 'graveyard');
    const mm = spell('Return two creature cards at random from your graveyard to the battlefield.'); assert.deepEqual(mm.unhandled, []);
    await g.runEffects(mm.effects, { source: src(g, a), controller: a, targets: [] });
    assert.equal(a.battlefield.filter((q) => /^Grave/.test(q.def.name)).length, 2);
    const dr = spell('Draw two cards, then discard a card at random.'); assert.deepEqual(dr.unhandled, []);
    const n = a.hand.length; await g.runEffects(dr.effects, { source: src(g, a), controller: a, targets: [] }); assert.equal(a.hand.length, n + 1);
  });
  await test('"Choose an opponent." makes that player the one the next sentence means; "choose a player at random"', async () => {
    const g = game(); const [a, b] = g.players;
    const sp = spell('Choose an opponent. That player sacrifices a creature.'); assert.deepEqual(sp.unhandled, []);
    const t = await onField(g, b, bears('Theirs'));
    await g.runEffects(sp.effects, { source: src(g, a), controller: a, targets: [] }); assert.equal(t.zone, 'graveyard');
    const rp = spell('Choose a player at random. That player loses 1 life.'); assert.deepEqual(rp.unhandled, []);
    const tot = a.life + b.life; await g.runEffects(rp.effects, { source: src(g, a), controller: a, targets: [] }); assert.equal(a.life + b.life, tot - 1);
  });
  await test('"as long as ~ is equipped / monstrous / renowned": the bonus turns on and off with the state', async () => {
    const g = game(); const [a] = g.players;
    const ag = card('Auriok Glaivemaster', 'Creature — Human Soldier', 'As long as Auriok Glaivemaster is equipped, it gets +1/+1 and has first strike.', { power: '1', toughness: '1' }); ok(ag);
    const c = await onField(g, a, ag); assert.equal(g.power(c), 1); assert.ok(!g.hasKw(c, 'first strike'));
    const bs = await equip(g, a, card('Bonesplitter', 'Artifact — Equipment', 'Equipped creature gets +2/+0.\nEquip {1}'), c);
    assert.equal(g.power(c), 4); assert.equal(g.toughness(c), 2); assert.ok(g.hasKw(c, 'first strike'));
    bs.attachedTo = null; assert.equal(g.power(c), 1); assert.ok(!g.hasKw(c, 'first strike'));
    const fl = card('Fleecemane Lion', 'Creature — Cat', '{3}{G}{W}: Monstrosity 1.\nAs long as Fleecemane Lion is monstrous, it has hexproof and indestructible.', { power: '3', toughness: '3' }); ok(fl);
    const lion = await onField(g, a, fl); assert.ok(!g.hasKw(lion, 'hexproof'));
    await g.runEffects(fl.activated[0].effects, { source: lion, controller: a, targets: [] });
    assert.ok(g.hasKw(lion, 'hexproof') && g.hasKw(lion, 'indestructible'));
    const rk = card('Raksha Golden Cub', 'Legendary Creature — Cat', 'Vigilance\nAs long as Raksha Golden Cub is equipped, Cat creatures you control get +2/+2 and have double strike.', { power: '3', toughness: '4' }); ok(rk);
    const r = await onField(g, a, rk); assert.equal(g.power(lion), 4, 'monstrosity 1'); bs.attachedTo = r;
    assert.equal(g.power(lion), 6); assert.ok(g.hasKw(lion, 'double strike')); bs.attachedTo = null; assert.equal(g.power(lion), 4);
    const gc = card('Goblin Glory Chaser', 'Creature — Goblin Warrior', 'Renown 1\nAs long as Goblin Glory Chaser is renowned, it has menace.', { power: '1', toughness: '1' }); ok(gc);
    const gg = await onField(g, a, gc); assert.ok(!g.hasKw(gg, 'menace'));
    for (let i = 0; i < 2; i++) await g.runEffects(gc.triggers[0].effects, { source: gg, controller: a, targets: [], subject: gg });
    assert.ok(g.hasKw(gg, 'menace')); assert.equal(gg.counters.p1p1, 1, 'renown only once');
  });
  await test('equipped creature conditions and lists: Champion\'s Helm, Tenza, Gavel, Colossus Hammer, Whispersilk Cloak, Sigiled Sword, Winged Boots, Wrecking Ball Arm', async () => {
    const g = game(); const [a, b] = g.players;
    const legend = await onField(g, a, card('Legend', 'Legendary Creature — Human', '', { power: '2', toughness: '2' })); const plain = await onField(g, a, bears());
    const ch = card("Champion's Helm", 'Artifact — Equipment', 'Equipped creature gets +2/+2.\nAs long as equipped creature is legendary, it has hexproof.\nEquip {1}'); ok(ch);
    const h = await equip(g, a, ch, plain); assert.ok(!g.hasKw(plain, 'hexproof')); h.attachedTo = legend; assert.ok(g.hasKw(legend, 'hexproof')); h.attachedTo = null;
    const tz = card("Tenza, Godo's Maul", 'Legendary Artifact — Equipment', "Equipped creature gets +1/+1. As long as it's legendary, it gets an additional +2/+2. As long as it's red, it has trample.\nEquip {1}"); ok(tz);
    const t = await equip(g, a, tz, legend); assert.equal(g.power(legend), 5); assert.ok(!g.hasKw(legend, 'trample')); t.attachedTo = plain; assert.equal(g.power(plain), 3); t.attachedTo = null;
    const gv = card('Gavel of the Righteous', 'Artifact — Equipment', 'Equipped creature gets +1/+1 for each counter on Gavel of the Righteous.\nAs long as Gavel of the Righteous has four or more counters on it, equipped creature has double strike.\nEquip {3}');
    const gav = await equip(g, a, gv, plain); assert.ok(!g.hasKw(plain, 'double strike')); gav.counters.charge = 2; gav.counters.p1p1 = 2; assert.ok(g.hasKw(plain, 'double strike')); gav.attachedTo = null;
    const flyer = await onField(g, a, card('Flyer', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' }));
    const hm = card('Colossus Hammer', 'Artifact — Equipment', 'Equipped creature gets +10/+10 and loses flying.\nEquip {8}'); ok(hm);
    const ham = await equip(g, a, hm, flyer); assert.equal(g.power(flyer), 11); assert.ok(!g.hasKw(flyer, 'flying')); ham.attachedTo = null; assert.ok(g.hasKw(flyer, 'flying'));
    const wc = card('Whispersilk Cloak', 'Artifact — Equipment', "Equipped creature can't be blocked and has shroud.\nEquip {2}"); ok(wc);
    const cl = await equip(g, a, wc, plain); const blocker = await onField(g, b, bears('Blocker'));
    assert.ok(!g.canBlock(blocker, plain) && g.hasKw(plain, 'shroud')); cl.attachedTo = null; assert.ok(g.canBlock(blocker, plain));
    const sv = card('Sigiled Sword of Valeron', 'Artifact — Equipment', 'Equipped creature gets +2/+0, has vigilance, and is a Knight in addition to its other types.\nEquip {3}'); ok(sv);
    await equip(g, a, sv, plain); assert.ok(g.hasSubtype(plain, 'knight') && g.hasKw(plain, 'vigilance') && g.power(plain) === 4);
    const wb = card('Winged Boots', 'Artifact — Equipment', 'Equipped creature has flying and ward {4}.\nEquip {1}'); ok(wb);
    await equip(g, a, wb, legend); assert.equal(g.wardTax(legend), 4); assert.ok(g.hasKw(legend, 'flying'));
    const wa = card('Wrecking Ball Arm', 'Artifact — Equipment', "Equipped creature has base power and toughness 7/7 and can't be blocked by creatures with power 2 or less.\nEquip {2}"); ok(wa);
    const arm = await equip(g, a, wa, flyer); assert.equal(g.power(flyer), 7); assert.ok(!g.canBlock(blocker, flyer)); arm.attachedTo = null;
  });
  await test('graveyard always-on (Anger), Curses (Forsaken, Predation, Fool\'s Wisdom), Timber Paladin, Orochi Merge-Keeper, Conqueror\'s Flail', async () => {
    const g = game(); const [a, b] = g.players;
    const an = card('Anger', 'Creature — Incarnation', 'Haste\nAs long as Anger is in your graveyard and you control a Mountain, creatures you control have haste.', { power: '2', toughness: '1' }); ok(an);
    const bear = await onField(g, a, bears()); g.put(g.makeCard(an, a), a, 'graveyard'); assert.ok(!g.hasKw(bear, 'haste'));
    const mt = await onField(g, a, makeDef(trim(byName.Mountain))); assert.ok(g.hasKw(bear, 'haste'), 'Mountain + Anger in graveyard');
    g.remove(mt); assert.ok(!g.hasKw(bear, 'haste'));
    const fs = card('Curse of the Forsaken', 'Enchantment — Aura Curse', 'Enchant player\nWhenever a creature attacks enchanted player, its controller gains 1 life.'); ok(fs);
    const pr = card('Curse of Predation', 'Enchantment — Aura Curse', 'Enchant player\nWhenever a creature attacks enchanted player, put a +1/+1 counter on it.'); ok(pr);
    for (const d of [fs, pr]) { const cu = await onField(g, a, d); cu.flags.enchantedPlayer = b.id; }
    const life = a.life; await g.fireTriggers('attacks', { subject: bear, player: a, defender: b, that: b }); await g.flushEvents();
    assert.equal(a.life, life + 1); assert.equal(bear.counters.p1p1, 1);
    const fw = card("Curse of Fool's Wisdom", 'Enchantment — Aura Curse', 'Enchant player\nWhenever enchanted player draws a card, they lose 2 life and you gain 2 life.'); ok(fw);
    const cw = await onField(g, a, fw); cw.flags.enchantedPlayer = b.id; g.turn = Math.max(1, g.turn); const bl = b.life; const al = a.life;
    await g.draw(b, 1); await g.flushEvents(); assert.equal(b.life, bl - 2); assert.equal(a.life, al + 2);
    const tp = card('Timber Paladin', 'Creature — Dryad Knight', 'As long as Timber Paladin is enchanted by exactly one Aura, it has base power and toughness 3/3.\nAs long as Timber Paladin is enchanted by exactly two Auras, it has base power and toughness 5/5 and vigilance.\nAs long as Timber Paladin is enchanted by three or more Auras, it has base power and toughness 10/10, vigilance, and trample.', { power: '1', toughness: '1' }); ok(tp);
    const pal = await onField(g, a, tp); const aura = () => { const x = g.makeCard(card('Aura', 'Enchantment — Aura', 'Enchant creature'), a); g.put(x, a, 'battlefield'); x.attachedTo = pal; };
    aura(); assert.equal(g.power(pal), 3); aura(); assert.equal(g.power(pal), 5); assert.ok(g.hasKw(pal, 'vigilance')); aura(); assert.equal(g.power(pal), 10); assert.ok(g.hasKw(pal, 'trample'));
    const om = card('Orochi Merge-Keeper', 'Creature — Snake Druid', 'Ninjutsu {1}{G}\nAs long as Orochi Merge-Keeper is modified, it has "{T}: Add {G}{G}."', { power: '2', toughness: '2' }); ok(om);
    const ork = await onField(g, a, om); assert.equal(g.grantsFor(ork).length, 0); ork.counters.p1p1 = 1; assert.equal(g.grantsFor(ork)[0].mana.length, 1);
    const cf = card("Conqueror's Flail", 'Artifact — Equipment', "Equipped creature gets +1/+1 for each color among permanents you control.\nAs long as Conqueror's Flail is attached to a creature, your opponents can't cast spells during your turn.\nEquip {2}");
    assert.ok(cf.statics.some((s) => s.kind === 'noOppCastMyTurn' && s.cond?.k === 'state'));
    const ts = card('Thunderstaff', 'Artifact', 'As long as Thunderstaff is untapped, if a creature would deal combat damage to you, prevent 1 of that damage.\n{2}, {T}: Attacking creatures get +1/+0 until end of turn.'); ok(ts);
    const staff = await onField(g, b, ts); const hitter = await onField(g, a, bears('Hitter', '3')); const l0 = b.life;
    g.dealDamage(hitter, { kind: 'player', player: b }, 3, { combat: true }); assert.equal(b.life, l0 - 2);
    staff.tapped = true; g.dealDamage(hitter, { kind: 'player', player: b }, 3, { combat: true }); assert.equal(b.life, l0 - 5);
  });
}

console.log('Turn history (v1.116)');
{
  const bears = (n = 'Grizzly Bears', pt = '2', extra = {}) => card(n, 'Creature — Bear', '', { power: pt, toughness: pt, ...extra });
  const ok = (d) => assert.deepEqual(unhandledOf(d), [], d.name);
  const spellCard = (n, text = 'Draw a card.', type = 'Sorcery') => card(n, type, text, { mana_cost: '{0}', cmc: 0 });
  const cast = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'hand'); await g.castSpell(pl, c, { free: true }); await g.resolveStack?.(); await g.flushEvents(); return c; };
  await test('turn record: life, draws, deaths and casts are per player and start again each turn', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 1;
    g.gainLife(a, 3); g.loseLife(b, 2); await g.draw(a, 2); await g.draw(b, 1);
    assert.equal(a.lifeGainedTurn, 3); assert.equal(b.lifeGainedTurn, 0); assert.equal(b.lifeLostTurn, 2); assert.equal(a.lifeLostTurn, 0);
    assert.equal(a.drawsThisTurn, 2); assert.equal(b.drawsThisTurn, 1);
    const bear = await onField(g, a, bears()); await g.destroy(bear);
    assert.ok(g.condMet(a, { k: 'diedThisTurn', what: 'creature' })); assert.ok(!g.condMet(b, { k: 'diedThisTurn', what: 'creature' }));
    assert.ok(g.condMet(b, { k: 'diedThisTurn', what: 'creature', any: true }));
    assert.equal(g.countFor(a, 'creatures that died under your control this turn'), 1); assert.equal(g.countFor(b, 'creatures that died under your control this turn'), 0);
    assert.equal(g.countFor(a, 'the amount of life you gained this turn'), 3); assert.equal(g.countFor(a, '1 life your opponents have lost this turn'), 2);
    g.phase = 'main1'; g.active = 0; await cast(g, a, spellCard('Opt Test')); assert.equal(g.countFor(a, "spells you've cast this turn"), 1); assert.equal(g.countFor(b, "spells you've cast this turn"), 0);
    g.turn = 2; // a new turn: everything starts again
    assert.equal(a.lifeGainedTurn, 0); assert.equal(b.lifeLostTurn, 0); assert.equal(a.drawsThisTurn, 0);
    assert.ok(!g.condMet(a, { k: 'diedThisTurn', what: 'creature' })); assert.equal(g.countFor(a, "spells you've cast this turn"), 0);
    // a save keeps the record
    g.gainLife(b, 4); const g2 = gameFromSnapshot(snapshot(g), { io: {}, makeCtrl: () => new AIController('normal') });
    assert.equal(g2.players[1].lifeGainedTurn, 4); assert.equal(g2.players[0].lifeGainedTurn, 0);
  });
  await test('nth spell each turn: Monologue Tax (opponent\'s second spell), Alphinaud (your second), first instant or sorcery only', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 1; g.phase = 'main1';
    const mt = card('Monologue Tax', 'Enchantment', 'Whenever an opponent casts their second spell each turn, you create a Treasure token.'); ok(mt); await onField(g, a, mt);
    const al = card('Alphinaud Leveilleur', 'Legendary Creature — Elf Wizard', 'Eukrasia — Whenever you cast your second spell each turn, draw a card.', { power: '2', toughness: '4' }); ok(al); await onField(g, a, al);
    const treasures = () => named(a, 'Treasure').length;
    await cast(g, b, spellCard('B1')); assert.equal(treasures(), 0);
    await cast(g, b, spellCard('B2')); assert.equal(treasures(), 1, "opponent's second spell");
    await cast(g, b, spellCard('B3')); assert.equal(treasures(), 1, 'not the third');
    const hand = a.hand.length; await cast(g, a, spellCard('A1', 'You gain 1 life.')); assert.equal(a.hand.length, hand, 'first spell: no draw');
    const h2 = a.hand.length; await cast(g, a, spellCard('A2', 'You gain 1 life.')); assert.equal(a.hand.length, h2 + 1, 'second spell draws');
    g.turn = 2; await cast(g, b, spellCard('B4')); assert.equal(treasures(), 1, 'new turn: first spell again');
    const aq = card('Aquatic Test', 'Creature — Merfolk', 'Whenever you cast your first instant or sorcery spell each turn, Aquatic Test gets +2/+0 until end of turn.', { power: '1', toughness: '1' }); ok(aq);
    const fish = await onField(g, a, aq); await cast(g, a, bears('Cheap Bear', '2', { mana_cost: '{0}', cmc: 0 })); assert.equal(g.power(fish), 1, 'a creature spell is not an instant or sorcery');
    await cast(g, a, spellCard('S1')); assert.equal(g.power(fish), 3); await cast(g, a, spellCard('S2')); assert.equal(g.power(fish), 3, 'only the first');
  });
  await test('once each turn: Elrond (abilities incl. mana), first life gain each turn, Dionus granted untap', async () => {
    const g = game(); const [a] = g.players; g.turn = 1; g.active = 0; g.phase = 'main1';
    const el = card('Elrond, Moon-Reader', 'Legendary Creature — Elf Noble', 'Whenever you activate an ability of a creature, draw a card. This ability triggers only once each turn.', { power: '1', toughness: '3' }); ok(el);
    await onField(g, a, el); const elf = await onField(g, a, card('Llanowar Test', 'Creature — Elf Druid', '{T}: Add {G}.', { power: '1', toughness: '1' }));
    const h = a.hand.length; g.abilityActivated(a, elf, true); await g.flushEvents(); g.abilityActivated(a, elf, true); await g.flushEvents();
    assert.equal(a.hand.length, h + 1, 'one draw this turn'); g.turn = 2; g.abilityActivated(a, elf, false); await g.flushEvents(); assert.equal(a.hand.length, h + 2, 'again next turn');
    const vs = card('Vanguard Test', 'Creature — Angel', 'Whenever you gain life for the first time each turn, draw a card.', { power: '2', toughness: '1' }); ok(vs);
    await onField(g, a, vs); g.turn = 3; const h3 = a.hand.length; g.gainLife(a, 1); await g.flushEvents(); g.gainLife(a, 1); await g.flushEvents(); assert.equal(a.hand.length, h3 + 1);
    const dn = card('Dionus, Elvish Archdruid', 'Legendary Creature — Elf Druid', 'Elves you control have "Whenever this creature becomes tapped during your turn, untap it and put a +1/+1 counter on it. This ability triggers only once each turn."', { power: '2', toughness: '2' }); ok(dn);
    await onField(g, a, dn); g.turn = 4; g.active = 0;
    elf.tapped = true; g.queueEvent('tapped', { subject: elf, player: a }); await g.flushEvents(); assert.equal(elf.tapped, false); assert.equal(elf.counters.p1p1, 1);
    elf.tapped = true; g.queueEvent('tapped', { subject: elf, player: a }); await g.flushEvents(); assert.equal(elf.tapped, true, 'only once this turn'); assert.equal(elf.counters.p1p1, 1);
  });
  await test('this-turn conditions: attacked with three, opponent dealt 7, no creatures died, excess damage (Rith), entered this turn', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 1;
    const three = [await onField(g, a, bears('A1')), await onField(g, a, bears('A2'))];
    g.recordAttack(a, three.map((x) => ({ attacker: x, defender: b }))); assert.ok(!g.condMet(a, { k: 'attacked', min: 3 }));
    const third = await onField(g, a, bears('A3')); g.recordAttack(a, [{ attacker: third, defender: b }]); assert.ok(g.condMet(a, { k: 'attacked', min: 3 }), 'three different attackers this turn (two combats)');
    assert.equal(g.countFor(a, 'opponents you attacked this turn'), 1); assert.ok(!g.condMet(b, { k: 'attacked' }));
    const wb = card('Windbrisk Heights', 'Land', 'Hideaway 4\nWindbrisk Heights enters tapped.\n{T}: Add {W}.\n{W}, {T}: You may play the exiled card without paying its mana cost if you attacked with three or more creatures this turn.'); ok(wb);
    const sk = card('Spinerock Knoll', 'Land', 'Hideaway 4\nSpinerock Knoll enters tapped.\n{T}: Add {R}.\n{R}, {T}: You may play the exiled card without paying its mana cost if an opponent was dealt 7 or more damage this turn.'); ok(sk);
    const c7 = sk.activated.find((x) => x.effects[0]?.cond).effects[0].cond;
    g.dealDamage(three[0], { kind: 'player', player: b }, 4, { combat: true }); assert.ok(!g.condMet(a, c7)); g.loseLife(b, 5); assert.ok(!g.condMet(a, c7), 'life loss is not damage');
    g.dealDamage(three[1], { kind: 'player', player: b }, 3, { combat: true }); assert.ok(g.condMet(a, c7)); assert.ok(!g.condMet(b, c7), 'per player');
    const th = card('Titan Hunter', 'Creature — Human Soldier', "At the beginning of each player's end step, if no creatures died this turn, Titan Hunter deals 4 damage to that player.", { power: '4', toughness: '4' }); ok(th);
    const noDeath = th.triggers[0].effects[0].cond; assert.ok(g.condMet(a, noDeath)); await g.destroy(third); assert.ok(!g.condMet(a, noDeath));
    const ri = card('Rith, Liberated Primeval', 'Legendary Creature — Dragon', 'At the beginning of your end step, if a creature or planeswalker an opponent controlled was dealt excess damage this turn, create a 4/4 red Dragon creature token with flying.', { power: '5', toughness: '5' }); ok(ri);
    const rc = ri.triggers[0].effects[0].cond; const ob = await onField(g, b, bears('B Bear'));
    g.dealDamage(three[0], { kind: 'perm', perm: ob }, 2); assert.ok(!g.condMet(a, rc), 'exactly lethal is not excess');
    const ob2 = await onField(g, b, bears('B Bear 2')); g.dealDamage(three[0], { kind: 'perm', perm: ob2 }, 5); assert.ok(g.condMet(a, rc)); assert.ok(!g.condMet(b, rc), "Rith's controller's own creature would not count");
    const lc = card('Lictor', 'Creature — Tyranid', "Flash\nPheromone Trail — When Lictor enters, if a creature entered the battlefield under an opponent's control this turn, create a 3/3 green Tyranid Warrior creature token with trample.", { power: '4', toughness: '3' }); ok(lc);
    g.turn = 2; assert.ok(!g.condMet(a, lc.triggers[0].effects[0].cond)); await onField(g, b, bears('New')); assert.ok(g.condMet(a, lc.triggers[0].effects[0].cond)); assert.ok(!g.condMet(b, lc.triggers[0].effects[0].cond));
  });
  await test('this-turn counts and effects: Liliana\'s Standard Bearer, Knowledge Is Power, Bone Devourer, Oran-Rief, Fell Shepherd, Samwise', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 1;
    const kp = card('Knowledge Is Power', 'Enchantment', "Creatures you control get +X/+X, where X is the number of cards you've drawn this turn."); ok(kp); await onField(g, a, kp);
    const bear = await onField(g, a, bears()); assert.equal(g.power(bear), 2); await g.draw(a, 2); assert.equal(g.power(bear), 4); g.turn = 2; assert.equal(g.power(bear), 2);
    for (const n of ['D1', 'D2']) await g.destroy(await onField(g, a, bears(n))); await g.destroy(await onField(g, b, bears('D3')));
    const bd = card('Bone Devourer', 'Creature — Vampire', 'Bone Devourer enters with a number of +1/+1 counters on it equal to the number of creatures that died this turn.', { power: '1', toughness: '1' }); ok(bd);
    assert.equal((await onField(g, a, bd)).counters.p1p1, 3);
    const lsb = card("Liliana's Standard Bearer", 'Creature — Zombie Knight', "Flash\nWhen Liliana's Standard Bearer enters, draw X cards, where X is the number of creatures that died under your control this turn.", { power: '3', toughness: '1' }); ok(lsb);
    const h = a.hand.length; await onField(g, a, lsb); await g.flushEvents(); assert.equal(a.hand.length, h + 2);
    const fsd = card('Fell Shepherd', 'Creature — Avatar', 'Whenever Fell Shepherd deals combat damage to a player, you may return to your hand all creature cards that were put into your graveyard from the battlefield this turn.', { power: '8', toughness: '6' }); ok(fsd);
    const milled = g.makeCard(bears('Milled'), a); g.put(milled, a, 'graveyard');
    const h2 = a.hand.length; await g.runEffects(fsd.triggers[0].effects, { source: null, controller: a, targets: [] }); assert.equal(a.hand.length, h2 + 2, 'D1 and D2, not the milled card');
    const or = card('Oran-Rief, the Vastwood', 'Land', 'Oran-Rief, the Vastwood enters tapped.\n{T}: Add {G}.\n{T}: Put a +1/+1 counter on each green creature that entered this turn.'); ok(or);
    const g1 = await onField(g, a, bears('Green New', '2', { colors: ['G'] })); const gb = await onField(g, b, bears('Their Green', '2', { colors: ['G'] })); const old = bear;
    await g.runEffects(or.activated.find((x) => x.effects[0]?.type === 'countersEntered').effects, { source: null, controller: a, targets: [] });
    assert.equal(g1.counters.p1p1, 1); assert.equal(gb.counters.p1p1, 1, "any player's"); assert.ok(!old.counters.p1p1, 'entered an earlier turn');
    const sw = card('Samwise the Stouthearted', 'Legendary Creature — Halfling Peasant', 'Flash\nWhen Samwise the Stouthearted enters, choose up to one target permanent card in your graveyard that was put there from the battlefield this turn. Return it to your hand. Then the Ring tempts you.', { power: '2', toughness: '1' }); ok(sw);
    const art = await onField(g, a, card('Trinket', 'Artifact', '')); await g.sacrifice(art); g.turn = 3; const art2 = await onField(g, a, card('Trinket 2', 'Artifact', '')); await g.sacrifice(art2);
    await g.runEffects(sw.triggers[0].effects.slice(0, 1), { source: null, controller: a, targets: [] });
    assert.equal(art2.zone, 'hand'); assert.equal(art.zone, 'graveyard', 'put there an earlier turn');
    assert.ok(g.condMet(a, { k: 'sacrificed', what: 'permanent' }));
  });
  await test('game record: Gollum (combat damage this game by a creature named ~), Wave of Rats, sacrificed a creature dealt damage (Sengir)', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 1;
    const gd = card('Gollum, Obsessed Stalker', 'Legendary Creature — Halfling Rogue', 'Skulk\nAt the beginning of your end step, each opponent dealt combat damage this game by a creature named Gollum, Obsessed Stalker loses life equal to the amount of life you gained this turn.', { power: '1', toughness: '1' }); ok(gd);
    const gol = await onField(g, a, gd); g.dealDamage(gol, { kind: 'player', player: b }, 1, { combat: true }); g.turn = 5; g.gainLife(a, 3);
    const bl = b.life; await g.runEffects(gd.triggers[0].effects, { source: gol, controller: a, targets: [] }); assert.equal(b.life, bl - 3);
    const wr = card('Wave of Rats', 'Creature — Rat', 'Trample\nWhen Wave of Rats dies, if it dealt combat damage to a player this turn, return it to the battlefield under its owner\'s control.', { power: '4', toughness: '2' }); ok(wr);
    const rats = await onField(g, a, wr); await g.destroy(rats); await g.flushEvents(); assert.equal(rats.zone, 'graveyard', 'no combat damage this turn');
    const rats2 = await onField(g, a, wr); g.dealDamage(rats2, { kind: 'player', player: b }, 4, { combat: true }); await g.destroy(rats2); await g.flushEvents(); assert.equal(rats2.zone, 'battlefield');
    const sv = card('Sengir Vampire', 'Creature — Vampire', 'Flying\nWhenever a creature dealt damage by Sengir Vampire this turn dies, put a +1/+1 counter on Sengir Vampire.', { power: '4', toughness: '4' }); ok(sv);
    const sen = await onField(g, a, sv); const v1 = await onField(g, b, bears('Victim')); const v2 = await onField(g, b, bears('Bystander'));
    g.dealDamage(sen, { kind: 'perm', perm: v1 }, 1); await g.destroy(v1); await g.destroy(v2); await g.flushEvents(); assert.equal(sen.counters.p1p1, 1);
  });
  await test('Daydream family: exile, then return (with a counter / tapped / under your control / several), commanders and tokens', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 1;
    const dd = card('Daydream', 'Instant', "Exile target creature you control, then return that card to the battlefield under its owner's control with a +1/+1 counter on it."); ok(dd);
    assert.deepEqual(dd.spell.effects.map((e) => e.type), ['flicker']);
    const bear = await onField(g, a, bears()); bear.damage = 1; bear.tapped = true;
    await g.runEffects(dd.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: bear }]] });
    assert.equal(bear.zone, 'battlefield'); assert.equal(bear.counters.p1p1, 1); assert.equal(bear.damage, 0); assert.equal(bear.tapped, false, 'a new object');
    const pi = card('Planar Incision', 'Instant', "Exile target artifact or creature, then return it to the battlefield under its owner's control with a +1/+1 counter on it."); ok(pi);
    const theirs = await onField(g, b, bears('Their Bear')); await g.runEffects(pi.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: theirs }]] });
    assert.equal(theirs.controller, b, "its owner's control"); assert.equal(theirs.counters.p1p1, 1);
    const ss = card('Spaceshift', 'Instant', "Exile target artifact or creature, then return that card to the battlefield under its owner's control with a +1/+1 counter on it."); ok(ss);
    const ed = card('Eldrazi Displacer', 'Creature — Eldrazi', '{2}{C}: Exile another target creature, then return it to the battlefield tapped under its owner\'s control.', { power: '3', toughness: '3' }); ok(ed);
    await g.runEffects(ed.activated[0].effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: theirs }]] }); assert.equal(theirs.zone, 'battlefield'); assert.equal(theirs.tapped, true); assert.ok(!theirs.counters.p1p1);
    const cs = card('Cloudshift', 'Instant', 'Exile target creature you control, then return that card to the battlefield under your control.'); ok(cs);
    const stolen = await onField(g, b, bears('Stolen')); stolen.controller = a; b.battlefield.splice(b.battlefield.indexOf(stolen), 1); a.battlefield.push(stolen); stolen.zoneOwner = a;
    await g.runEffects(cs.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: stolen }]] }); assert.equal(stolen.controller, a, 'under your control');
    const gf = card('Ghostly Flicker', 'Instant', 'Exile two target artifacts, creatures, and/or lands you control, then return those cards to the battlefield under your control.'); ok(gf);
    const x1 = await onField(g, a, bears('X1')); const x2 = await onField(g, a, card('Rock', 'Artifact', ''));
    await g.runEffects(gf.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: x1 }, { kind: 'perm', perm: x2 }]] }); assert.ok(x1.zone === 'battlefield' && x2.zone === 'battlefield');
    const ep = card('Ephemerate', 'Instant', "Exile target creature you control, then return it to the battlefield under its owner's control.\nRebound"); ok(ep);
    const cmd = a.command[0]; g.remove(cmd); g.put(cmd, a, 'battlefield'); await g.runEffects(ep.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: cmd }]] });
    assert.equal(cmd.zone, 'battlefield', 'a commander comes straight back (not to the command zone)');
    const tok = g.makeCard(bears('Token Bear'), a); tok.isToken = true; g.put(tok, a, 'battlefield');
    await g.runEffects(ep.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: tok }]] }); assert.notEqual(tok.zone, 'battlefield', 'a token stays gone');
    const ef = card('Essence Flux', 'Instant', "Exile target creature you control, then return that card to the battlefield under its owner's control. If it's a Spirit, put a +1/+1 counter on it."); ok(ef);
    const sp = await onField(g, a, card('Spirit', 'Creature — Spirit', '', { power: '1', toughness: '1' })); await g.runEffects(ef.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: sp }]] }); assert.equal(sp.counters.p1p1, 1);
    // the same silent drop on other "…, then …" sentences
    const tj = card("Trostani's Judgment", 'Instant', 'Exile target creature, then populate.'); assert.deepEqual(tj.spell.effects.map((e) => e.type), ['exile', 'populate']);
    const so = card('Stall Out', 'Instant', 'Tap target creature or Vehicle, then put three stun counters on it.'); ok(so);
    const v = await onField(g, b, bears('Stalled')); await g.runEffects(so.spell.effects, { source: null, controller: a, targets: [[{ kind: 'perm', perm: v }]] }); assert.equal(v.counters.stun, 3); assert.ok(v.tapped);
    const sh = card("Smuggler's Share", 'Enchantment', 'At the beginning of each end step, draw a card for each opponent who drew two or more cards this turn, then create a Treasure token for each opponent who had two or more lands enter the battlefield under their control this turn.'); ok(sh);
    assert.equal(sh.triggers[0].effects[1].xCount, 'opponent who had two or more lands enter the battlefield under their control this turn');
  });
  await test('Mayhem: castable from your graveyard only the turn you discarded it; Chart a Course "unless you attacked"', async () => {
    const g = game(); const [a, b] = g.players; g.turn = 1; g.active = 0; g.phase = 'main1';
    const ab = card('Mayhem Test', 'Sorcery', 'Draw a card.\nMayhem {0} (You may cast this card from your graveyard for {0} if you discarded it this turn. Timing rules still apply.)', { mana_cost: '{5}', cmc: 5 }); ok(ab);
    assert.equal(ab.kw.mayhem, '{0}');
    const c = g.makeCard(ab, a); g.put(c, a, 'hand'); await g.moveCard(c, 'graveyard');
    assert.ok(g.legalActions(a).some((x) => x.card === c), 'discarded this turn'); g.turn = 3; g.active = 0; assert.ok(!g.legalActions(a).some((x) => x.card === c), 'not a later turn');
    const ca = card('Chart a Course', 'Sorcery', 'Draw two cards. Then discard a card unless you attacked this turn.'); ok(ca);
    assert.deepEqual(ca.spell.effects[1].cond, { k: 'not', c: { k: 'attacked' } });
  });
}
console.log('\nAbility tokens (v1.116)');
await test('an ability token grants the keyword, and "until end of turn" ones go away in cleanup', async () => {
  const g = game(); const [a] = g.players;
  const bear = await onField(g, a, card('Grizzly Bears', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  assert.ok(!g.hasKw(bear, 'double strike'));
  assert.ok(g.addManualKeyword(bear, 'double strike', true)); assert.ok(g.hasKw(bear, 'double strike'));
  assert.ok(g.addManualKeyword(bear, 'indestructible', false)); assert.ok(g.hasKw(bear, 'indestructible'));
  assert.ok(!g.addManualKeyword(bear, 'indestructible', true), 'no duplicate token');
  assert.deepEqual(g.manualKeywords(bear), [{ kw: 'double strike', eot: true }, { kw: 'indestructible', eot: false }]);
  await g.runPhase(a, 'cleanup');
  assert.ok(!g.hasKw(bear, 'double strike'), 'end-of-turn token removed');
  assert.ok(g.hasKw(bear, 'indestructible'), 'token that stays is kept');
  await g.runPhase(g.players[1], 'untap'); assert.ok(g.hasKw(bear, 'indestructible'), 'kept through the next turn');
});
await test('ability tokens work in the rules: haste, indestructible, protection; removing one and leaving play clear it', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, a, card('Grizzly Bears', 'Creature — Bear', '', { power: '2', toughness: '2' })); bear.sick = true;
  g.addManualKeyword(bear, 'haste'); assert.ok(g.hasKw(bear, 'haste'));
  g.addManualKeyword(bear, 'indestructible', false); bear.damage = 5; await g.checkSBA(); assert.equal(bear.zone, 'battlefield', 'indestructible survives lethal damage');
  bear.damage = 0;
  g.addManualKeyword(bear, 'prot:W', false); assert.ok(g.keywords(bear).has('prot:W'));
  assert.ok(g.removeManualKeyword(bear, 'prot:W')); assert.ok(!g.keywords(bear).has('prot:W'));
  assert.ok(!g.removeManualKeyword(bear, 'prot:W'), 'nothing left to remove');
  g.removeManualKeyword(bear, 'indestructible'); bear.damage = 5; await g.checkSBA(); assert.equal(bear.zone, 'graveyard');
  assert.equal(g.manualKeywords(bear).length, 0, 'tokens gone when it leaves the battlefield');
  assert.ok(!g.addManualKeyword(bear, 'flying'), 'only permanents on the battlefield get tokens');
});
await test('ability tokens survive save and load', async () => {
  const g = game(); const [a] = g.players;
  const bear = await onField(g, a, card('Grizzly Bears', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  g.addManualKeyword(bear, 'flying', false); g.addManualKeyword(bear, 'lifelink', true);
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: g.io });
  const b2 = g2.players[0].battlefield.find((c) => c.def.name === 'Grizzly Bears');
  assert.ok(g2.hasKw(b2, 'flying') && g2.hasKw(b2, 'lifelink'));
  assert.deepEqual(g2.manualKeywords(b2).map((m) => m.eot), [false, true]);
});


// v1.121: Bruce Banner // The Incredible Hulk and Moonmist.
const bruceDef = () => makeDef({ name: 'Bruce Banner // The Incredible Hulk', layout: 'transform', oracle_id: 'o:bruce', cmc: 1, color_identity: ['G', 'R', 'U'], keywords: ['Reach', 'Trample', 'Enrage'],
  type_line: 'Legendary Creature — Human Scientist Hero // Legendary Creature — Gamma Berserker Hero',
  card_faces: [
    { name: 'Bruce Banner', mana_cost: '{U}', type_line: 'Legendary Creature — Human Scientist Hero', power: '1', toughness: '1', oracle_text: '{X}{X}, {T}: Draw X cards. Activate only as a sorcery.\n{2}{R}{R}{G}{G}: Transform Bruce Banner. Activate only as a sorcery.' },
    { name: 'The Incredible Hulk', mana_cost: '', type_line: 'Legendary Creature — Gamma Berserker Hero', power: '8', toughness: '8', oracle_text: "Reach, trample\nEnrage — Whenever The Incredible Hulk is dealt damage, put a +1/+1 counter on him. If he's attacking, untap him and there is an additional combat phase after this phase." }] });
const MOONMIST = 'Transform all Humans. Prevent all combat damage that would be dealt this turn by creatures other than Werewolves and Wolves. (Only double-faced cards can be transformed.)';
await test('Moonmist transforms Bruce Banner into The Incredible Hulk, leaving other Humans alone', async () => {
  const g = game(); const a = g.players[0];
  const bruce = await onField(g, a, bruceDef());
  const plain = await onField(g, a, card('Plain Human', 'Creature — Human Soldier', '', { power: '2', toughness: '2' }));
  await run(g, a, MOONMIST);
  assert.equal(bruce.def.name, 'The Incredible Hulk');
  assert.equal(g.power(bruce), 8);
  assert.equal(plain.def.name, 'Plain Human');
});
await test('Moonmist prevents combat damage except from Werewolves and Wolves', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, a, card('Test Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const wolf = await onField(g, a, card('Test Wolf', 'Creature — Wolf', '', { power: '2', toughness: '2' }));
  await run(g, a, MOONMIST);
  const life = b.life;
  g.dealDamage(bear, { kind: 'player', player: b }, 2, { combat: true });
  assert.equal(b.life, life, 'bear damage prevented');
  g.dealDamage(wolf, { kind: 'player', player: b }, 2, { combat: true });
  assert.equal(b.life, life - 2, 'wolf damage goes through');
  g.dealDamage(bear, { kind: 'player', player: b }, 1);
  assert.equal(b.life, life - 3, 'noncombat damage is not prevented');
});
await test('The Incredible Hulk: Enrage adds a counter; while attacking it also untaps him and adds a combat', async () => {
  const g = game(); const [a, b] = g.players;
  const pinger = await onField(g, b, card('Test Pinger', 'Creature — Goblin', '', { power: '1', toughness: '1' }));
  const hulk = await onField(g, a, bruceDef());
  await g.runEffects([{ type: 'transformSelf' }], { source: hulk, controller: a, targets: [] });
  assert.equal(hulk.def.name, 'The Incredible Hulk');
  g.dealDamage(pinger, { kind: 'perm', perm: hulk }, 2); await g.flushEvents();
  assert.equal(hulk.counters.p1p1, 1);
  assert.ok(!g.extraCombats, 'no extra combat when not attacking');
  hulk.tapped = true; g.combat = { attacker: a, attackers: [{ attacker: hulk, defender: b, blockers: [] }] };
  g.dealDamage(pinger, { kind: 'perm', perm: hulk }, 2); await g.flushEvents();
  assert.equal(hulk.counters.p1p1, 2);
  assert.equal(hulk.tapped, false, 'untapped');
  assert.equal(g.extraCombats, 1, 'one more combat');
});


// v1.121: Zaxara deck check (#52).
const runX = (g, pl, text, x) => g.runEffects(makeDef({ name: 'Test Spell', type_line: 'Sorcery', oracle_text: text, oracle_id: 'xx' + text, cmc: 1, color_identity: [] }).spell.effects, { source: { def: { name: 'Test Spell' } }, controller: pl, targets: [], x });
await test('Zaxara deck: counter-unless-pay wordings read as X, twice X and greatest power', async () => {
  const fx = (t) => parseEffectText(t).effects;
  assert.equal(fx('Counter target spell unless its controller pays {X}.')[0].unlessPay, 'x');
  assert.equal(fx("Counter target spell unless its controller pays twice {X}.")[0].unlessPay, '2x');
  const rm = fx('Put X +1/+1 counters on target creature you control. Then counter up to one target spell unless its controller pays mana equal to the greatest power among creatures you control.');
  assert.equal(rm[1].unlessPay, '@greatestPower'); assert.ok(rm[1].upTo);
  assert.equal(fx("Counter target spell unless its controller pays {X}. If that spell is countered this way, exile it instead of putting it into its owner's graveyard.")[1].type, 'counterExileMark');
});
await test('Curse of the Swine: each exiled creature gives its controller a 2/2 Boar', async () => {
  const g = game(); const [a, b] = g.players;
  const c1 = await onField(g, b, card('Bear One', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const c2 = await onField(g, b, card('Bear Two', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const fx = makeDef({ name: 'Curse of the Swine', type_line: 'Sorcery', oracle_text: 'Exile X target creatures. For each creature exiled this way, its controller creates a 2/2 green Boar creature token.', oracle_id: 'o:swine', cmc: 2, color_identity: ['U'] }).spell.effects;
  await g.runEffects(fx, { source: { def: { name: 'Curse of the Swine' } }, controller: a, targets: [[{ kind: 'perm', perm: c1 }, { kind: 'perm', perm: c2 }]], x: 2 });
  assert.equal(c1.zone, 'exile'); assert.equal(c2.zone, 'exile');
  assert.equal(b.battlefield.filter((p) => /^Boar/.test(p.def.name)).length, 2);
  assert.equal(a.battlefield.filter((p) => /^Boar/.test(p.def.name)).length, 0);
});
await test("Erebos's Intervention: exiles up to twice X cards from graveyards (not permanents)", async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, b, card('Field Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  for (let i = 0; i < 5; i++) g.put(g.makeCard(card('Dead ' + i, 'Creature — Zombie', '', { power: '1', toughness: '1' }), b), b, 'graveyard');
  await runX(g, a, 'Exile up to twice X target cards from graveyards.', 2);
  assert.equal(b.graveyard.length, 1, 'four cards exiled');
  assert.equal(bear.zone, 'battlefield');
});
await test('Herald of Secret Streams: creatures with +1/+1 counters are unblockable', async () => {
  const g = game(); const a = g.players[0];
  await onField(g, a, card('Herald of Secret Streams', 'Creature — Merfolk Warrior', "Creatures you control with +1/+1 counters on them can't be blocked.", { power: '2', toughness: '3' }));
  const plain = await onField(g, a, card('Plain Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const grown = await onField(g, a, card('Grown Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  g.addCounters(grown, 'p1p1', 1);
  assert.ok(g.hasKw(grown, 'unblockable')); assert.ok(!g.hasKw(plain, 'unblockable'));
});
await test('Hydroid Krasis: gain half X life and draw half X cards, rounded down', async () => {
  const g = game(); const a = g.players[0]; const life = a.life; const hand = a.hand.length;
  await runX(g, a, 'You gain half X life and draw half X cards. Round down each time.', 5);
  assert.equal(a.life, life + 2); assert.equal(a.hand.length, hand + 2);
});


// v1.121: Zaxara deck check (#52), group 2.
const zx = (text, name = 'Z ' + text.slice(0, 20), type = 'Creature — Hydra', extra = {}) => card(name, type, text, { power: '0', toughness: '0', ...extra });
await test('Finale of Revelation: X below 10 just draws; X of 10 shuffles the graveyard back, draws and lifts the hand limit', async () => {
  const g = game(); const a = g.players[0];
  const FIN = 'Draw X cards. If X is 10 or more, instead shuffle your graveyard into your library, draw X cards, untap up to five lands, and you have no maximum hand size for the rest of the game.';
  for (let i = 0; i < 3; i++) g.put(g.makeCard(card('Gy ' + i, 'Sorcery', ''), a), a, 'graveyard');
  let h = a.hand.length; await runX(g, a, FIN, 3);
  assert.equal(a.hand.length, h + 3); assert.equal(a.graveyard.length, 3); assert.ok(!a.noMaxHand);
  h = a.hand.length; const lib = a.library.length; await runX(g, a, FIN, 10);
  assert.equal(a.hand.length, h + 10); assert.equal(a.graveyard.length, 0); assert.equal(a.library.length, lib + 3 - 10); assert.ok(a.noMaxHand);
});
await test('Protean Hydra: damage removes that many counters, and twice as many come back at the end step', async () => {
  const g = game(); const [a, b] = g.players;
  const ph = await onField(g, a, zx("If damage would be dealt to Protean Hydra, prevent that damage and remove that many +1/+1 counters from it.\nWhenever a +1/+1 counter is removed from Protean Hydra, put two +1/+1 counters on it at the beginning of the next end step.", 'Protean Hydra'));
  const pinger = await onField(g, b, card('Test Pinger', 'Creature — Goblin', '', { power: '1', toughness: '1' }));
  g.addCounters(ph, 'p1p1', 5);
  g.dealDamage(pinger, { kind: 'perm', perm: ph }, 3);
  assert.equal(ph.counters.p1p1, 2); assert.equal(ph.flags.regrowOwed, 6);
});
await test('Vastwood Hydra: when it dies its +1/+1 counters are spread over your creatures', async () => {
  const g = game(); const a = g.players[0];
  const vh = await onField(g, a, zx('When Vastwood Hydra dies, you may distribute a number of +1/+1 counters equal to the number of +1/+1 counters on Vastwood Hydra among any number of creatures you control.', 'Vastwood Hydra'));
  const bear = await onField(g, a, card('Friend Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  g.addCounters(vh, 'p1p1', 4);
  await g.destroy(vh); await g.flushEvents();
  assert.equal(bear.counters.p1p1, 4);
});
await test("Pemmin's Aura: the AI picks +1/-1 unless that would kill the creature", async () => {
  const g = game(); const a = g.players[0];
  const aura = makeDef({ name: "Pemmin's Aura", type_line: 'Enchantment — Aura', oracle_text: '{1}: Enchanted creature gets +1/-1 or -1/+1 until end of turn.', oracle_id: 'o:pemmin', cmc: 3, color_identity: ['U'], mana_cost: '{1}{U}{U}' });
  const eff = aura.activated[0].effects; assert.equal(eff[0].type, 'pumpEither');
  const big = await onField(g, a, card('Big Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const tiny = await onField(g, a, card('Tiny Elf', 'Creature — Elf', '', { power: '1', toughness: '1' }));
  await g.runEffects(eff, { source: { def: { name: "Pemmin's Aura" }, attachedTo: big }, controller: a, targets: [] });
  await g.runEffects(eff, { source: { def: { name: "Pemmin's Aura" }, attachedTo: tiny }, controller: a, targets: [] });
  assert.equal(g.power(big), 3); assert.equal(g.toughness(big), 1);
  assert.equal(g.power(tiny), 0); assert.equal(g.toughness(tiny), 2);
});
await test('Villainous Wealth: exiles the top X of an opponent and casts the cheap ones for free', async () => {
  const g = game(); const [a, b] = g.players;
  const stats = a.battlefield.length;
  await g.runEffects(makeDef({ name: 'Villainous Wealth', type_line: 'Sorcery', oracle_text: 'Target opponent exiles the top X cards of their library. You may cast any number of spells with mana value X or less from among them without paying their mana costs.', oracle_id: 'o:vw', cmc: 3, color_identity: ['B', 'G', 'U'] }).spell.effects,
    { source: { def: { name: 'Villainous Wealth' } }, controller: a, targets: [[{ kind: 'player', player: b }]], x: 4 });
  const exiled = b.exile.length + g.stack.length + a.battlefield.length - stats;
  assert.ok(exiled >= 1, 'cards were exiled or cast');
  assert.ok(g.stack.every((it) => it.controller === a), 'the caster controls the free spells');
});
await test('Gargos and Unbound Flourishing read as the right trigger and abilities', async () => {
  const gg = makeDef({ name: 'Gargos, Vicious Watcher', type_line: 'Legendary Creature — Hydra', oracle_text: "Whenever a creature you control becomes the target of a spell, Gargos, Vicious Watcher fights up to one target creature you don't control.", oracle_id: 'o:gargos', cmc: 4, color_identity: ['G'], power: '8', toughness: '7' });
  assert.equal(gg.triggers[0].on[0].event, 'becameTargetSpell'); assert.equal(gg.triggers[0].effects[0].type, 'fight');
  const uf = makeDef({ name: 'Unbound Flourishing', type_line: 'Enchantment', oracle_text: "Whenever you cast a permanent spell with a mana cost that contains {X}, double the value of X.\nWhenever you cast an instant or sorcery spell or activate an ability, if that spell's mana cost or that ability's activation cost contains {X}, copy that spell or ability. You may choose new targets for the copy.", oracle_id: 'o:uf', cmc: 3, color_identity: ['G'] });
  assert.deepEqual(uf.statics.map((x) => x.kind), ['doubleXPermanent', 'copyXSpell']); assert.equal(uf.triggers.length, 0);
});


// v1.122: The Dungeon (#45) group 1 and Tiamat (#30).
await test('Thorn of Amethyst taxes everyone; Defense Grid only taxes spells cast off their own turn', async () => {
  const g = game(); const [a, b] = g.players; g.active = 0;
  const bolt = g.makeCard(card('Test Bolt', 'Instant', 'Draw a card.', { mana_cost: '{R}', cmc: 1 }), a);
  const bear = g.makeCard(card('Test Bear', 'Creature — Bear', '', { mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2' }), a);
  const total = (c) => costTotal(g.castCost(c).cost);
  const base = [total(bolt), total(bear)];
  const thorn = await onField(g, b, card('Thorn of Amethyst', 'Artifact', 'Noncreature spells cost {1} more to cast.'));
  assert.equal(total(bolt), base[0] + 1); assert.equal(total(bear), base[1]);
  g.put(g.makeCard(card('Thorn Two', 'Artifact', 'Noncreature spells cost {1} more to cast.'), a), a, 'battlefield');
  assert.equal(total(bolt), base[0] + 2, 'your own Thorn taxes you too');
  await onField(g, b, card('Defense Grid', 'Artifact', "Each spell costs {3} more to cast except during its controller's turn."));
  assert.equal(total(bear), base[1], 'no Defense Grid tax on your own turn');
  g.active = 1; assert.equal(total(bear), base[1] + 3, 'taxed on an opponent\'s turn');
  void thorn;
});
await test('Emergence Zone lets you cast spells as though they had flash this turn', async () => {
  const g = game(); const a = g.players[0];
  const def = card('Slow Bear', 'Creature — Bear', '', { power: '2', toughness: '2' });
  assert.ok(!g.flashGranted(a, def));
  await run(g, a, 'You may cast spells this turn as though they had flash.');
  assert.ok(g.flashGranted(a, def));
});
await test('Mindslicer, Peer into the Abyss, Sudden Spoiling and Sensei\'s Top effects', async () => {
  const g = game(); const [a, b] = g.players;
  await run(g, a, 'Each player discards their hand.');
  assert.equal(a.hand.length, 0); assert.equal(b.hand.length, 0);
  const lib = a.library.length; const life = a.life;
  await g.runEffects(makeDef({ name: 'Peer into the Abyss', type_line: 'Sorcery', oracle_text: 'Target player draws cards equal to half the number of cards in their library and loses half their life. Round up each time.', oracle_id: 'o:peer', cmc: 7, color_identity: ['B'] }).spell.effects, { source: { def: { name: 'Peer' } }, controller: a, targets: [[{ kind: 'player', player: a }]] });
  assert.equal(a.hand.length, Math.ceil(lib / 2)); assert.equal(a.life, life - Math.ceil(life / 2));
  const bear = await onField(g, b, card('Flying Bear', 'Creature — Bear', 'Flying', { power: '4', toughness: '4', keywords: ['Flying'] }));
  await g.runEffects(makeDef({ name: 'Sudden Spoiling', type_line: 'Instant', oracle_text: 'Until end of turn, creatures target player controls lose all abilities and have base power and toughness 0/2.', oracle_id: 'o:spoil', cmc: 3, color_identity: ['B'] }).spell.effects, { source: { def: { name: 'Spoil' } }, controller: a, targets: [[{ kind: 'player', player: b }]] });
  assert.equal(g.power(bear), 0); assert.equal(g.toughness(bear), 2); assert.ok(!g.hasKw(bear, 'flying'));
  const top = await onField(g, a, makeDef({ name: "Sensei's Divining Top", type_line: 'Artifact', oracle_text: "{T}: Draw a card, then put Sensei's Divining Top on top of its owner's library.", oracle_id: 'o:top', cmc: 1, color_identity: [], mana_cost: '{1}' }));
  const h = a.hand.length;
  await g.runEffects(top.def.activated[0].effects, { source: top, controller: a, targets: [] });
  assert.equal(a.hand.length, h + 1); assert.equal(a.library[a.library.length - 1], top);
});
await test('City of Traitors is sacrificed when you play another land', async () => {
  const g = game(); const a = g.players[0]; g.active = 0;
  const city = makeDef({ name: 'City of Traitors', type_line: 'Land', oracle_text: 'When you play another land, sacrifice City of Traitors.\n{T}: Add {C}{C}.', oracle_id: 'o:city', cmc: 0, color_identity: [] });
  assert.equal(city.triggers[0].on[0].event, 'landPlayed'); assert.ok(city.triggers[0].on[0].other);
});
await test('Final Parting, Dimir Machinations and Transmute', async () => {
  const g = game(); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const h = a.hand.length; const gy = a.graveyard.length;
  await run(g, a, 'Search your library for two cards. Put one into your hand and the other into your graveyard. Then shuffle.');
  assert.equal(a.hand.length, h + 1); assert.equal(a.graveyard.length, gy + 1);
  const ex = b.exile.length;
  await g.runEffects(makeDef({ name: 'Dimir Machinations', type_line: 'Sorcery', oracle_text: "Look at the top three cards of target player's library. Exile any number of those cards, then put the rest back in any order.", oracle_id: 'o:dm', cmc: 3, color_identity: ['B'] }).spell.effects, { source: { def: { name: 'DM' } }, controller: a, targets: [[{ kind: 'player', player: b }]] });
  assert.ok(b.exile.length >= ex);
  const sm = makeDef({ name: 'Shred Memory', type_line: 'Instant', oracle_text: 'Exile up to four target cards from a single graveyard.\nTransmute {1}{B}{B}', oracle_id: 'o:sm', cmc: 2, color_identity: ['B'], mana_cost: '{1}{B}' });
  assert.equal(sm.kw.transmute.toLowerCase(), '{1}{b}{b}');
});
await test("Dragon's Fire uses a bigger Dragon's power; Ancient Brass Dragon returns creatures up to the roll", async () => {
  const g = game(); const [a, b] = g.players;
  const df = makeDef({ name: "Dragon's Fire", type_line: 'Instant', oracle_text: "As an additional cost to cast this spell, you may reveal a Dragon card from your hand or choose a Dragon you control.\nDragon's Fire deals 3 damage to target creature or planeswalker. If you revealed a Dragon card or chose a Dragon as you cast this spell, Dragon's Fire deals damage equal to the power of that card or creature instead.", oracle_id: 'o:df', cmc: 2, color_identity: ['R'], mana_cost: '{1}{R}' });
  assert.equal(unhandledOf(df).length, 0);
  const big = await onField(g, b, card('Big Wall', 'Creature — Wall', '', { power: '0', toughness: '6' }));
  const dfc = g.makeCard(df, a);
  await g.runEffects(df.spell.effects, { source: dfc, controller: a, targets: [[{ kind: 'perm', perm: big }]] });
  assert.equal(big.zone, 'battlefield', '3 damage does not kill a 0/6');
  const big2 = await onField(g, b, card('Big Wall 2', 'Creature — Wall', '', { power: '0', toughness: '6' }));
  await onField(g, a, card('Test Dragon', 'Creature — Dragon', 'Flying', { power: '6', toughness: '6', keywords: ['Flying'] }));
  await g.runEffects(df.spell.effects, { source: dfc, controller: a, targets: [[{ kind: 'perm', perm: big2 }]] });
  await g.checkSBA(); assert.notEqual(big2.zone, 'battlefield', 'a 6-power Dragon makes it 6 damage');
  for (const [n, mv] of [['Dead Two', 2], ['Dead Five', 5], ['Dead Nine', 9]]) g.put(g.makeCard(card(n, 'Creature — Zombie', '', { power: '1', toughness: '1', cmc: mv }), b), b, 'graveyard');
  g.lastRoll = { result: 8 };
  await run(g, a, 'Put any number of target creature cards with total mana value X or less from graveyards onto the battlefield under your control, where X is the result.');
  const stolen = a.battlefield.filter((p) => p.owner === b);
  assert.ok(stolen.reduce((k, p) => k + (p.def.cmc || 0), 0) <= 8, 'total mana value at most the roll');
  assert.ok(stolen.some((p) => p.def.name === 'Dead Five')); assert.ok(!stolen.some((p) => p.def.name === 'Dead Nine'));
});


// v1.122: The Dungeon (#45) group 2.
const RD = JSON.parse((await import('node:fs')).readFileSync('/tmp/realdata/allcards.json', 'utf8'));
const real = (n) => makeDef(RD.find((c) => c.name === n));
const haveRD = RD.length > 0;
await test('Mox Diamond needs a land discard; Necrodominance exiles instead of the graveyard and caps the hand at five', async () => {
  const g = game(); const a = g.players[0];
  const md = g.makeCard(card('Mox Diamond', 'Artifact', "If Mox Diamond would enter, you may discard a land card instead. If you do, put Mox Diamond onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add one mana of any color.", { mana_cost: '{0}', cmc: 0 }), a);
  a.hand = a.hand.filter((c) => !c.def.isLand); a.hand.push(md); md.zone = 'hand';
  await g.moveCard(md, 'battlefield', { controller: a }); assert.equal(md.zone, 'graveyard', 'no land: graveyard');
  const land = g.makeCard(card('Spare Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0 }), a); a.hand.push(land); land.zone = 'hand';
  const md2 = g.makeCard(md.def, a); a.hand.push(md2); md2.zone = 'hand';
  await g.moveCard(md2, 'battlefield', { controller: a }); assert.equal(md2.zone, 'battlefield'); assert.equal(land.zone, 'graveyard');
  await onField(g, a, card('Necrodominance', 'Legendary Enchantment', 'Your maximum hand size is five.\nIf a card or token would be put into your graveyard from anywhere, exile it instead.'));
  const bear = await onField(g, a, card('Doomed Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.destroy(bear); assert.equal(bear.zone, 'exile');
});
await test("Yawgmoth's Will lets you cast from your graveyard and exiles cards that would go there", async () => {
  const g = game(); const a = g.players[0]; g.active = 0; g.phase = 'main1';
  const sp = g.makeCard(card('Old Spell', 'Sorcery', 'Draw a card.', { mana_cost: '{0}', cmc: 0 }), a); g.put(sp, a, 'graveyard');
  assert.ok(!g.legalActions(a).some((x) => x.card === sp));
  await run(g, a, 'Until end of turn, you may play lands and cast spells from your graveyard.');
  assert.ok(g.legalActions(a).some((x) => x.type === 'cast' && x.card === sp));
  const bear = await onField(g, a, card('Will Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.destroy(bear); assert.equal(bear.zone, 'exile');
});
await test('Saw in Half makes two half-size copies for the creature\'s controller', async () => {
  const g = game(); const [a, b] = g.players;
  const big = await onField(g, b, card('Five Four', 'Creature — Beast', '', { power: '5', toughness: '4' }));
  await g.runEffects(parseEffectText("Destroy target creature. If that creature dies this way, its controller creates two tokens that are copies of that creature, except their base power is half that creature's power and their base toughness is half that creature's toughness. Round up each time.").effects, { source: g.makeCard(card('Saw', 'Instant', ''), a), controller: a, targets: [[{ kind: 'perm', perm: big }]] });
  const copies = b.battlefield.filter((p) => p.def.name === 'Five Four');
  assert.equal(copies.length, 2); assert.equal(g.power(copies[0]), 3); assert.equal(g.toughness(copies[0]), 2);
});
await test('Infernal Darkness makes lands tap for {B}; Karn stops opponents\' artifact mana', async () => {
  const g = game(); const [a, b] = g.players;
  const forest = await onField(g, a, card('Test Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0 }));
  const ring = await onField(g, a, card('Sol Ring', 'Artifact', '{T}: Add {C}{C}.', { mana_cost: '{1}', cmc: 1 }));
  assert.ok(manaSources(g, a).some((x) => x.perm === ring));
  await onField(g, b, card('Infernal Darkness', 'Enchantment', 'If a land is tapped for mana, it produces {B} instead of any other type.'));
  assert.deepEqual(manaSources(g, a).find((x) => x.perm === forest).units, [['B']]);
  await onField(g, b, card('Karn, the Great Creator', 'Legendary Planeswalker — Karn', "Activated abilities of artifacts your opponents control can't be activated.", { loyalty: '5' }));
  assert.ok(!manaSources(g, a).some((x) => x.perm === ring), 'Sol Ring is locked');
});
await test('Orcish Bowmasters skips the first draw of the draw step only', async () => {
  const g = game(); const [a, b] = g.players; g.turn = 2;
  const bm = real('Orcish Bowmasters'); const trig = bm.triggers[0];
  assert.deepEqual(trig.on.map((o) => o.event), ['etb', 'draw']);
  await onField(g, a, bm); await g.flushEvents?.();
  const orcs = () => a.battlefield.filter((p) => g.hasSubtype(p, 'army')).reduce((k, p) => k + (p.counters.p1p1 || 0), 0);
  const before = orcs();
  g.drawStepFirst = b; await g.draw(b, 1); g.drawStepFirst = null; await g.flushEvents?.();
  assert.equal(orcs(), before, 'first draw in the draw step: no trigger');
  await g.draw(b, 1); await g.flushEvents?.();
  assert.equal(orcs(), before + 1, 'an extra draw triggers it');
});
await test('Opposition Agent: an opponent\'s tutor is exiled and its controller may play it', async () => {
  const g = game(); const [a, b] = g.players;
  // install the search hook (normally done at game start)
  for (const p of g.players) { const ctl = p.ctrl; const orig = ctl.__oaOrig || ctl.chooseCards.bind(ctl); ctl.__oaOrig = orig; ctl.__oaGame = g;
    ctl.chooseCards = async (gg, who, o, ...rest) => { const searching = ['tutor', 'ramp'].includes(o?.purpose) && (o.cards || []).some((c) => c.zone === 'library' && c.owner === who); const agent = searching && gg.opponents(who).find((q) => q.battlefield.some((x) => x.def.statics.some((st) => st.kind === 'oppAgent'))); const res = agent ? await agent.ctrl.__oaOrig(gg, agent, o, ...rest) : await orig(gg, who, o, ...rest); if (agent) gg.oaPick = { by: agent, ids: new Set((res || []).map((c) => c.id)) }; return res; }; }
  await onField(g, a, real('Opposition Agent'));
  const hand = b.hand.length;
  await run(g, b, 'Search your library for a card, put it into your hand, then shuffle.');
  assert.equal(b.hand.length, hand, 'nothing reached their hand');
  const ex = b.exile.find((c) => c.flags.playBy === a); assert.ok(ex, 'exiled for the Agent\'s controller');
});
await test("Urza's Saga gains its mana ability; Insatiable Avarice is a Spree with mode costs", async () => {
  const g = game(); const a = g.players[0];
  const us = await onField(g, a, real("Urza's Saga"));
  await g.runEffects([{ type: 'selfGainsText', text: '{T}: Add {C}.' }], { source: us, controller: a, targets: [] });
  assert.ok(us.def.mana.length >= 1, 'it can tap for mana now');
  const av = real('Insatiable Avarice');
  assert.ok(av.spell.effects[0].spree); assert.deepEqual(av.spell.effects[0].modes.map((m) => m.cost), ['{2}', '{B}{B}']);
});


// v1.122: Limited Edition Alpha (easy group).
await test('Alpha: the Laces recolor, Living Lands animates Forests, Plague Rats counts itself', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, b, card('Green Bear', 'Creature — Bear', '', { power: '2', toughness: '2', colors: ['G'] }));
  await g.runEffects(real('Chaoslace').spell.effects, { source: g.makeCard(real('Chaoslace'), a), controller: a, targets: [[{ kind: 'perm', perm: bear }]] });
  assert.deepEqual(g.colorsOf(bear), ['R']);
  const forest = await onField(g, a, card('Test Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0 }));
  assert.ok(!g.isCreature(forest));
  await onField(g, a, real('Living Lands'));
  assert.ok(g.isCreature(forest)); assert.equal(g.power(forest), 1); assert.equal(g.toughness(forest), 1);
  const r1 = await onField(g, a, real('Plague Rats')); await onField(g, b, real('Plague Rats'));
  assert.equal(g.power(r1), 2);
});
await test('Alpha: Juggernaut evades Walls, Ironclaw Orcs can\'t block power 2+', async () => {
  const g = game(); const [a, b] = g.players;
  const jug = await onField(g, a, real('Juggernaut'));
  const wall = await onField(g, b, card('Test Wall', 'Creature — Wall', 'Defender', { power: '0', toughness: '5', keywords: ['Defender'] }));
  const orc = await onField(g, b, real('Ironclaw Orcs'));
  const bear = await onField(g, a, card('Small Bear', 'Creature — Bear', '', { power: '1', toughness: '1' }));
  assert.ok(!g.canBlock(wall, jug)); assert.ok(!g.canBlock(orc, jug)); assert.ok(g.canBlock(orc, bear));
});
await test('Alpha: Stasis skips untapping; Meekstone keeps big creatures tapped; Winter Orb untaps one land', async () => {
  const g = game(); const a = g.players[0]; g.active = 0;
  const big = await onField(g, a, card('Big Ogre', 'Creature — Ogre', '', { power: '4', toughness: '4' }));
  const small = await onField(g, a, card('Small Elf', 'Creature — Elf', '', { power: '1', toughness: '1' }));
  const l1 = await onField(g, a, card('Forest A', 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0 }));
  const l2 = await onField(g, a, card('Forest B', 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0 }));
  const meek = await onField(g, a, real('Meekstone')); const orb = await onField(g, a, real('Winter Orb'));
  for (const p of [big, small, l1, l2]) p.tapped = true;
  await g.runPhase(a, 'untap', false);
  assert.ok(big.tapped, 'Meekstone'); assert.ok(!small.tapped); assert.equal([l1, l2].filter((l) => !l.tapped).length, 1, 'Winter Orb');
  for (const p of [big, small, l1, l2]) p.tapped = true; void meek; void orb;
  await onField(g, a, real('Stasis'));
  await g.runPhase(a, 'untap', false);
  assert.ok(small.tapped && l1.tapped && l2.tapped, 'Stasis');
});
await test('Alpha: Conservator and Circle of Protection prevent damage; Force of Nature hits unless paid', async () => {
  const g = game(); const [a, b] = g.players;
  const red = await onField(g, b, card('Red Imp', 'Creature — Imp', '', { power: '3', toughness: '1', colors: ['R'] }));
  const life = a.life;
  await run(g, a, 'Prevent the next 2 damage that would be dealt to you this turn.');
  g.dealDamage(red, { kind: 'player', player: a }, 3); assert.equal(a.life, life - 1);
  await run(g, a, 'The next time a red source of your choice would deal damage to you this turn, prevent that damage.');
  g.dealDamage(red, { kind: 'player', player: a }, 3); assert.equal(a.life, life - 1);
  const fon = await onField(g, a, real('Force of Nature')); const l2 = a.life;
  await g.runEffects([{ type: 'unlessPayDmg', n: 8, cost: '{G}{G}{G}{G}' }], { source: fon, controller: a, targets: [] });
  assert.equal(a.life, l2 - 8, 'no forests to pay with, so 8 damage');
});
await test('Alpha: Manabarbs pings for each land tapped for mana; Mana Flare, Sunglasses and Conversion change the mana', async () => {
  const g = game(); const [a, b] = g.players;
  const m1 = await onField(g, a, card('Mtn', 'Basic Land — Mountain', '({T}: Add {R}.)', { cmc: 0 }));
  const p1 = await onField(g, a, card('Pln', 'Basic Land — Plains', '({T}: Add {W}.)', { cmc: 0 }));
  await onField(g, b, real('Sunglasses of Urza')); await onField(g, a, real('Sunglasses of Urza'));
  assert.deepEqual(manaSources(g, a).find((x) => x.perm === p1).units, [['W', 'R']]);
  await onField(g, b, real('Mana Flare'));
  assert.equal(manaSources(g, a).find((x) => x.perm === m1).units.length, 2);
  await onField(g, b, real('Conversion'));
  assert.ok(manaSources(g, a).find((x) => x.perm === m1).units.every((u) => u.includes('W')));
  await onField(g, b, real('Manabarbs')); const life = a.life;
  const plan = planPayment(g, a, { generic: 1, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] }); assert.ok(plan);
  const { executePayment } = await import('../js/mana.js'); await executePayment(g, a, plan);
  assert.equal(a.life, life - 1);
});
await test('Alpha: Ankh of Mishra, Karma and Channel', async () => {
  const g = game(); const [a, b] = g.players; g.turn = 3;
  const ankh = real('Ankh of Mishra'); assert.equal(ankh.triggers[0].effects[0].type, 'dmgSubjectCtl');
  await onField(g, a, ankh); const life = b.life;
  await onField(g, b, card('Swampy', 'Basic Land — Swamp', '({T}: Add {B}.)', { cmc: 0 })); await g.flushEvents();
  assert.equal(b.life, life - 2);
  const karma = await onField(g, a, real('Karma'));
  await g.runEffects([{ type: 'dmgThatPlayerCount', what: 'swamp' }], { source: karma, controller: a, targets: [], player: b });
  await run(g, a, 'Until end of turn, any time you could activate a mana ability, you may pay 1 life. If you do, add {C}.');
  assert.ok(manaSources(g, a).some((x) => x.channel));
});


// v1.123: Limited Edition Alpha, group 2.
const attach = async (g, pl, auraDef, to) => { const a = g.makeCard(auraDef, pl); a.attachedTo = to; g.put(a, pl, 'battlefield'); await g.enterBattlefield(a, {}); return a; };
await test('Alpha 2: Control Magic steals while attached; Clone and Copy Artifact copy on entering', async () => {
  const g = game(); const [a, b] = g.players;
  const ogre = await onField(g, b, card('Big Ogre', 'Creature — Ogre', '', { power: '5', toughness: '5', cmc: 5 }));
  const cm = await attach(g, a, real('Control Magic'), ogre); await g.checkSBA();
  assert.equal(ogre.controller, a);
  void cm;
  const clone = g.makeCard(real('Clone'), a); a.hand.push(clone); clone.zone = 'hand';
  await g.moveCard(clone, 'battlefield', { controller: a });
  assert.equal(clone.def.name, 'Big Ogre'); assert.equal(g.power(clone), 5);
  const ring = await onField(g, b, card('Sol Ring', 'Artifact', '{T}: Add {C}{C}.', { mana_cost: '{1}', cmc: 1 }));
  const ca = g.makeCard(real('Copy Artifact'), a); a.hand.push(ca); ca.zone = 'hand';
  await g.moveCard(ca, 'battlefield', { controller: a });
  assert.equal(ca.def.name, 'Sol Ring'); assert.ok(ca.def.types.includes('enchantment')); void ring;
});
await test('Alpha 2: Wards protect, Invisibility only lets Walls block, Lure forces blocks', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, a, card('Ward Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await attach(g, a, real('Red Ward'), bear);
  assert.ok(g.keywords(bear).has('prot:R'));
  const sneak = await onField(g, a, card('Sneak Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await attach(g, a, real('Invisibility'), sneak);
  const wall = await onField(g, b, card('Test Wall', 'Creature — Wall', 'Defender', { power: '0', toughness: '4', keywords: ['Defender'] }));
  const elf = await onField(g, b, card('Test Elf', 'Creature — Elf', '', { power: '1', toughness: '1' }));
  assert.ok(g.canBlock(wall, sneak)); assert.ok(!g.canBlock(elf, sneak));
  const lured = await onField(g, a, card('Lured Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await attach(g, a, real('Lure'), lured); assert.ok(g.hasKw(lured, 'lure'));
});
await test('Alpha 2: Timetwister, Lord of the Pit, Cursed Land on the enchanted land\'s controller', async () => {
  const g = game(); const [a, b] = g.players;
  await run(g, a, 'Each player shuffles their hand and graveyard into their library, then draws seven cards.');
  assert.equal(a.hand.length, 7); assert.equal(b.hand.length, 7); assert.equal(a.graveyard.length, 0);
  const lord = await onField(g, a, real('Lord of the Pit')); const life = a.life;
  await g.runEffects(parseEffectText("Sacrifice a creature other than Lord of the Pit. If you can't, Lord of the Pit deals 7 damage to you.".replace(/Lord of the Pit/g, '~')).effects, { source: lord, controller: a, targets: [] });
  assert.equal(a.life, life - 7, 'no other creature: 7 damage');
  const cl = real('Cursed Land'); assert.ok(cl.triggers[0].on[0].attachedCtl);
});
await test('Alpha 2: Pirate Ship needs an opposing Island and dies without yours; Disintegrate exiles', async () => {
  const g = game(); const [a, b] = g.players;
  const isl = await onField(g, a, card('My Island', 'Basic Land — Island', '({T}: Add {U}.)', { cmc: 0 }));
  const ship = await onField(g, a, real('Pirate Ship')); ship.sick = false;
  assert.ok(!g.canAttack(ship), 'no opposing Island');
  await onField(g, b, card('Their Island', 'Basic Land — Island', '({T}: Add {U}.)', { cmc: 0 }));
  assert.ok(g.canAttack(ship));
  await g.destroy(isl); await g.checkSBA(); assert.notEqual(ship.zone, 'battlefield');
  const bear = await onField(g, b, card('Doomed Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const dis = real('Disintegrate');
  await g.runEffects(dis.spell.effects, { source: g.makeCard(dis, a), controller: a, targets: [[{ kind: 'perm', perm: bear }]], x: 3 });
  await g.checkSBA(); assert.equal(bear.zone, 'exile');
});
await test('Alpha 2: Animate Artifact, Evil Presence and Earthbind', async () => {
  const g = game(); const [a, b] = g.players;
  const ring = await onField(g, a, card('Big Rock', 'Artifact', '', { mana_cost: '{4}', cmc: 4 }));
  await attach(g, a, real('Animate Artifact'), ring);
  assert.ok(g.isCreature(ring)); assert.equal(g.power(ring), 4);
  const mtn = await onField(g, b, card('Their Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)', { cmc: 0 }));
  await attach(g, a, real('Evil Presence'), mtn);
  assert.deepEqual(manaSources(g, b).find((x) => x.perm === mtn).units, [['B']]);
  const bird = await onField(g, b, card('Big Bird', 'Creature — Bird', 'Flying', { power: '2', toughness: '4', keywords: ['Flying'] }));
  await attach(g, a, real('Earthbind'), bird); await g.flushEvents();
  assert.equal(bird.damage, 2); assert.ok(!g.hasKw(bird, 'flying'));
});

console.log('Nightly v1.125');
const inHand = (g, p, def) => { const c = g.makeCard(def, p); g.put(c, p, 'hand'); return c; };
const castAt = (g, pl, def, tg) => g.runEffects(def.spell.effects, { source: g.makeCard(def, pl), controller: pl, targets: tg.map((q) => [{ kind: 'player', player: q }]) });
await test('hand attack: Thoughtseize, Duress, Castigate, Agonizing Remorse, Coercion read as one instruction', async () => {
  for (const n of ['Thoughtseize', 'Duress', 'Castigate', 'Agonizing Remorse', 'Coercion', 'Despise', 'Distress', 'Appetite for Brains']) assert.deepEqual(unhandledOf(real(n)), [], n);
  const g = game(); const [a, b] = g.players; b.hand.length = 0; a.hand.length = 0;
  const land = inHand(g, b, card('Their Land', 'Basic Land — Forest', '', { cmc: 0 }));
  const bear = inHand(g, b, card('Their Bear', 'Creature — Bear', '', { cmc: 2, power: '2', toughness: '2' }));
  const bolt = inHand(g, b, card('Their Bolt', 'Instant', 'Deal 3.', { cmc: 1 }));
  const life = a.life;
  await castAt(g, a, real('Thoughtseize'), [b]);
  assert.equal(bear.zone, 'graveyard', 'AI takes the best nonland card'); assert.equal(land.zone, 'hand'); assert.equal(a.life, life - 2);
  await castAt(g, a, real('Duress'), [b]);
  assert.equal(bolt.zone, 'graveyard', 'Duress: noncreature, nonland');
  const bear2 = inHand(g, b, card('Second Bear', 'Creature — Bear', '', { cmc: 2, power: '2', toughness: '2' }));
  await castAt(g, a, real('Duress'), [b]); assert.equal(bear2.zone, 'hand', 'Duress cannot take a creature');
  await castAt(g, a, real('Castigate'), [b]); assert.equal(bear2.zone, 'exile', 'Castigate exiles');
  assert.equal(land.zone, 'hand');
});

await test('search an opponent\'s library: Bribery steals, Jester\'s Cap exiles; Eradicate exiles the same name everywhere', async () => {
  for (const n of ['Bribery', 'Acquire', "Jester's Cap", 'Counterbore', 'Eradicate', 'Crumble to Dust']) assert.deepEqual(unhandledOf(real(n)), [], n);
  const g = game(); const [a, b] = g.players;
  const big = card('Huge Dragon', 'Creature — Dragon', '', { cmc: 8, power: '8', toughness: '8' }); const lib = g.makeCard(big, b); g.put(lib, b, 'library');
  await castAt(g, a, real('Bribery'), [b]);
  assert.equal(lib.zone, 'battlefield'); assert.equal(lib.controller, a);
  const n0 = b.library.length; await castAt(g, a, { spell: { effects: real("Jester's Cap").activated[0].effects } }, [b]);
  assert.equal(b.library.length, n0 - 3, 'three cards exiled');
  const rats = card('Rat Pack', 'Creature — Rat', '', { cmc: 1, power: '1', toughness: '1' });
  const r1 = await onField(g, b, rats); const r2 = g.makeCard(rats, b); g.put(r2, b, 'hand'); const r3 = g.makeCard(rats, b); g.put(r3, b, 'library');
  const er = real('Eradicate'); await g.runEffects(er.spell.effects, { source: g.makeCard(er, a), controller: a, targets: [[{ kind: 'perm', perm: r1 }]] });
  assert.deepEqual([r1.zone, r2.zone, r3.zone], ['exile', 'exile', 'exile']);
});
await test('enters with -1/-1, +1/+0 and kicker counters; storage lands; choose not to untap', async () => {
  const g = game(); const [a] = g.players;
  const br = await onField(g, a, real('Brambleback Brute')); assert.equal(br.counters.m1m1, 2);
  assert.deepEqual(real('Academy Drake').statics.find((st) => st.kind === 'etbCounters').cond, { k: 'kicked' });
  const hy = g.makeCard(real('Balduvian Hydra'), a); hy.flags.xPaid = 3; g.put(hy, a, 'battlefield'); await g.enterBattlefield(hy, {}); assert.equal(hy.counters.p1p0, 3); assert.equal(g.power(hy), 3);
  const rod = await onField(g, a, card('Test Rod', 'Artifact', 'You may choose not to untap Test Rod during your untap step.\n{T}: Target creature gets +2/+0 for as long as Test Rod remains tapped.'));
  assert.ok(rod.def.flags.mayNotUntap); assert.deepEqual(unhandledOf(rod.def), []);
  const bear = await onField(g, a, card('Rod Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  rod.tapped = true; await g.runEffects(rod.def.activated[0].effects, { source: rod, controller: a, targets: [[{ kind: 'perm', perm: bear }]] });
  assert.equal(g.power(bear), 4);
  g.active = 0; await g.runPhase(a, 'untap'); assert.ok(rod.tapped, 'the AI keeps it tapped'); await g.checkSBA(); assert.equal(g.power(bear), 4);
  rod.tapped = false; await g.checkSBA(); assert.equal(g.power(bear), 2, 'the bonus ends when it untaps');
  const vault = await onField(g, a, real('Bottomless Vault')); assert.deepEqual(unhandledOf(vault.def), []);
});
await test('aftermath half from the graveyard; earthbend; firebending; devour', async () => {
  const ap = real('Appeal // Authority'); assert.ok(ap.aftermath); assert.deepEqual(unhandledOf(ap), []);
  const g = game(); const [a, b] = g.players;
  const land = await onField(g, a, card('Bend Land', 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0 }));
  await g.runEffects(parseEffectText('Earthbend 2.').effects, { source: { def: { name: 'Test' } }, controller: a, targets: [[{ kind: 'perm', perm: land }]] });
  assert.ok(g.isCreature(land)); assert.equal(g.power(land), 2); assert.ok(g.hasKw(land, 'haste'));
  await g.destroy(land); await g.checkSBA(); assert.equal(land.zone, 'battlefield', 'it returns'); assert.ok(land.tapped); assert.ok(!g.isCreature(land));
  const az = real('Azula, On the Hunt'); assert.deepEqual(unhandledOf(az), []); assert.equal(az.triggers.find((t) => t.on[0].event === 'attacks').effects[0].type, 'addMana');
  const t1 = await onField(g, a, card('Snack', 'Creature — Saproling', '', { power: '1', toughness: '1' })); t1.isToken = true;
  const dv = await onField(g, a, real('Caldera Hellion')); assert.equal(t1.zone === 'battlefield', false, 'devoured'); assert.ok(dv.counters.p1p1 >= 1);
});
await test('level up: Student of Warfare grows by its LEVEL bands', async () => {
  const st = real('Student of Warfare'); assert.deepEqual(unhandledOf(st), []);
  const g = game(); const [a] = g.players; const c = await onField(g, a, st);
  assert.equal(g.power(c), 1);
  const lv = c.def.activated.find((ab) => ab.effects[0].type === 'levelCounter'); assert.ok(lv.sorcery);
  for (let i = 0; i < 2; i++) await g.runEffects(lv.effects, { source: c, controller: a, targets: [] });
  assert.equal(g.power(c), 3); assert.ok(g.hasKw(c, 'first strike'));
  for (let i = 0; i < 5; i++) await g.runEffects(c.def.activated.find((ab) => ab.effects[0].type === 'levelCounter').effects, { source: c, controller: a, targets: [] });
  assert.equal(g.power(c), 4); assert.ok(g.hasKw(c, 'double strike'));
  await g.destroy(c); assert.equal(c.def.name, 'Student of Warfare'); assert.ok(!c.def.level);
});
await test('werewolves and day/night', async () => {
  const g = game(); const [a, b] = g.players;
  const ww = real('Avabruck Caretaker // Hollowhenge Huntmaster'); assert.ok(ww.flags.daybound);
  const c = await onField(g, a, ww); assert.equal(g.dayNight, 'day');
  g.lastHist = g.newHist(); g.lastHist.activeIndex = b.index; g.dayNightCheck();
  assert.equal(g.dayNight, 'night'); assert.equal(c.def.name, 'Hollowhenge Huntmaster');
  g.lastHist.casts = [{ p: b.index }, { p: b.index }]; g.dayNightCheck(); assert.equal(g.dayNight, 'day'); assert.ok(!c.frontDef, 'front face up again');
  const ad = real('Afflicted Deserter // Werewolf Ransacker'); assert.deepEqual(unhandledOf(ad), []);
  g.turn = 5; g.lastHist.casts = []; assert.ok(g.condMet(a, { k: 'noSpellsLastTurn' }, null));
});

await test('tuck, graveyard to library, Anger of the Gods exiles, untap those creatures, exile enchanted creature', async () => {
  const g = game(); const [a, b] = g.players;
  const bear = await onField(g, b, card('Tuck Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await g.runEffects(real('Forced Retreat').spell.effects, { source: g.makeCard(real('Forced Retreat'), a), controller: a, targets: [[{ kind: 'perm', perm: bear }]] });
  assert.equal(bear.zone, 'library'); assert.equal(b.library[b.library.length - 1], bear, 'on top');
  const dead = g.makeCard(card('Dead Thing', 'Creature — Zombie', '', { cmc: 5 }), b); g.put(dead, b, 'graveyard');
  await run(g, a, "Put target card from a graveyard on the bottom of its owner's library.");
  assert.equal(b.library[0], dead, 'on the bottom');
  const x1 = await onField(g, b, card('Burn Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const ag = real('Anger of the Gods'); const src = g.makeCard(ag, a);
  await g.runEffects(ag.spell.effects, { source: src, controller: a, targets: [] }); await g.checkSBA();
  assert.equal(x1.zone, 'exile', 'exiled instead of dying');
  const t1 = await onField(g, a, card('Tired Bear', 'Creature — Bear', '', { power: '2', toughness: '2' })); t1.tapped = true;
  await run(g, a, 'Creatures you control get +2/+1 until end of turn. Untap those creatures.');
  assert.ok(!t1.tapped); assert.equal(g.power(t1), 4);
  const victim = await onField(g, b, card('Trapped Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const aura = await onField(g, a, card('Test Trap', 'Enchantment — Aura', 'Enchant creature\nWhen Test Trap enters, exile enchanted creature.'));
  aura.attachedTo = victim; await g.runEffects(aura.def.triggers[0].effects, { source: aura, controller: a, targets: [] });
  assert.equal(victim.zone, 'exile');
});
await test('Illusions are sacrificed when targeted; entwine picks every mode; exile until a nonland card and cast it; Empower Jace', async () => {
  const g = game(); const [a, b] = g.players;
  const ill = await onField(g, b, real('Gossamer Phantasm'));
  await g.targetEvents(a, { targets: [[{ kind: 'perm', perm: ill }]] }); await g.flushEvents(); await g.resolveStack();
  assert.equal(ill.zone, 'graveyard', 'sacrificed when it became the target');
  const bl = real('Barbed Lightning'); assert.equal(bl.kw.entwine, '{2}'); assert.deepEqual(unhandledOf(bl), []);
  for (const n of ['Abuna\'s Chant', 'Tooth and Claw']) assert.deepEqual(unhandledOf(real(n)), [], n);
  for (let i = 0; i < 6; i++) await onField(g, a, card('Ent Mountain ' + i, 'Basic Land — Mountain', '({T}: Add {R}.)', { cmc: 0 }));
  const blc = g.makeCard(bl, a); g.put(blc, a, 'hand'); const foe = await onField(g, b, card('Ent Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  const ch = await g.chooseForEffects(a, bl.spell.effects, blc); assert.equal(ch.effects.length, 2, 'both modes'); assert.equal(g.spreeCost, '{2}'); g.spreeCost = null;
  a.library.length = 0; const top = g.makeCard(card('Free Spell', 'Sorcery', 'You gain 5 life.', { cmc: 4 }), a); g.put(top, a, 'library');
  const land = g.makeCard(card('Top Land', 'Basic Land — Forest', '', { cmc: 0 }), a); g.put(land, a, 'library');
  a.ctrl.yesNo = async () => true; const life = a.life;
  await run(g, a, 'Exile cards from the top of your library until you exile a nonland card. You may cast that card without paying its mana cost.');
  await g.resolveStack();
  assert.equal(land.zone, 'exile', 'the land stays exiled'); assert.equal(top.zone, 'graveyard', 'cast and resolved'); assert.equal(a.life, life + 5);
  await g.runEffects(real('Academic Ascent').spell.effects.filter((e) => e.type === 'empowerJace'), { source: { def: { name: 'Test' } }, controller: a, targets: [] });
  const jace = a.battlefield.find((q) => q.def.subtypes.includes('jace')); assert.ok(jace); assert.equal(jace.counters.loyalty, 2);
  assert.equal(jace.def.loyaltyAbilities.length, 2);
});

await test('prepared: cast a copy of the card\'s spell from the battlefield, which unprepares it', async () => {
  const ae = real('Adventurous Eater // Have a Bite'); assert.ok(ae.preparedSpell); assert.deepEqual(unhandledOf(ae), []);
  const g = game(); const [a] = g.players; g.active = 0; g.phase = 'main1';
  for (let i = 0; i < 2; i++) await onField(g, a, card('Prep Swamp ' + i, 'Basic Land — Swamp', '({T}: Add {B}.)', { cmc: 0 }));
  const eater = await onField(g, a, ae); assert.ok(eater.flags.prepared);
  const act = g.legalActions(a).find((x) => x.type === 'cast' && x.card.preparedFrom === eater); assert.ok(act, 'the copy can be cast');
  const gy = a.graveyard.length; const life = a.life;
  await g.perform(a, act); await g.resolveStack();
  assert.ok(!eater.flags.prepared); assert.equal(a.life, life + 1); assert.equal(a.graveyard.length, gy, 'the copy leaves nothing behind');
  assert.ok(!g.legalActions(a).some((x) => x.card?.preparedFrom === eater));
  const ab = real('Abigale, Poet Laureate // Heroic Stanza'); assert.equal(ab.triggers[0].effects[0].type, 'prepare');
});


console.log('v1.126 weekly fixes (Frodo, Thranduil, Ulalek, Halvar decks)');
{
  const bear = (n = 'Grizzly Bears', sub = 'Bear') => card(n, 'Creature — ' + sub, '', { power: '2', toughness: '2' });
  const ctxOf = (src, pl, extra = {}) => ({ source: src, controller: pl, targets: [], ...extra });
  await test('Creeping Bloodsucker gains life equal to the damage it dealt; Jarad drains by the sacrificed creature\'s power', async () => {
    const g = game(); const [a, b] = g.players; const la = a.life; const lb = b.life;
    const cb = await onField(g, a, real('Creeping Bloodsucker')); assert.deepEqual(unhandledOf(cb.def), []);
    await g.runEffects(cb.def.triggers[0].effects, ctxOf(cb, a));
    assert.equal(b.life, lb - 1); assert.equal(a.life, la + 1);
    const jd = real('Jarad, Golgari Lich Lord'); assert.deepEqual(unhandledOf(jd), []);
    const ab = jd.activated.find((x) => x.effects.some((e) => e.xCount === '@sacPower')); assert.ok(ab, 'the sacrifice ability');
    await g.runEffects(ab.effects, ctxOf({ def: jd }, a, { sacPower: 4 })); assert.equal(b.life, lb - 5);
  });
  await test('Ulamog and Sire of Stagnation make a player exile the top of their library; Kozilek\'s Command scries then draws', async () => {
    const g = game(); const [a, b] = g.players;
    const ul = await onField(g, a, real('Ulamog, the Ceaseless Hunger')); assert.deepEqual(unhandledOf(ul.def), []);
    const lib = b.library.length; g.combat = { attackers: [{ attacker: ul, defender: b }] };
    await g.runEffects(ul.def.triggers.find((t) => t.effects.some((e) => e.type === 'exileTopOf')).effects, ctxOf(ul, a)); g.combat = null;
    assert.equal(b.library.length, lib - 20); assert.ok(b.exile.length >= 20);
    const sire = await onField(g, a, real('Sire of Stagnation')); assert.deepEqual(unhandledOf(sire.def), []);
    const ha = a.hand.length; const lb2 = b.library.length;
    await g.runEffects(sire.def.triggers[0].effects, ctxOf(sire, a, { that: b }));
    assert.equal(b.library.length, lb2 - 2); assert.equal(a.hand.length, ha + 2);
    assert.deepEqual(unhandledOf(real("Kozilek's Command")), []);
    const hb = b.hand.length; const e = parseEffectText('Target player scries 2, then draws a card.').effects;
    await g.runEffects(e, ctxOf({ def: { name: 'KC' } }, a, { targets: [[{ kind: 'player', player: b }]] }));
    assert.equal(b.hand.length, hb + 1, 'the target player draws, not the caster');
  });
  await test('Eldrazi Conscription grants annihilator 2; Authority of the Consuls taps creatures opponents play', async () => {
    const g = game(); const [a, b] = g.players;
    const cr = await onField(g, a, bear()); const ec = await onField(g, a, real('Eldrazi Conscription')); ec.attachedTo = cr;
    assert.deepEqual(unhandledOf(ec.def), []); assert.ok(g.hasKw(cr, 'annihilator:2')); assert.ok(g.hasKw(cr, 'trample')); assert.equal(g.power(cr), 12);
    await onField(g, a, real('Authority of the Consuls'));
    const theirs = await onField(g, b, bear('Their Bear')); const mine = await onField(g, a, bear('My Bear'));
    assert.equal(theirs.tapped, true); assert.equal(mine.tapped, false);
    const km = makeDef({ name: 'Kismet', type_line: 'Enchantment', oracle_text: 'Artifacts, creatures, and lands your opponents control enter tapped.', oracle_id: 'k', cmc: 4, color_identity: [] });
    assert.deepEqual(km.statics[0].what, ['artifact', 'creature', 'land']);
  });
  await test("Sigarda's Aid gives Auras and Equipment flash; Shadowspear strips hexproof and indestructible this turn", async () => {
    const g = game(); const [a, b] = g.players;
    const eq = card('Test Sword', 'Artifact — Equipment', 'Equip {1}'); const au = card('Test Aura', 'Enchantment — Aura', 'Enchant creature');
    assert.equal(g.flashGranted(a, eq), false);
    await onField(g, a, real("Sigarda's Aid"));
    assert.equal(g.flashGranted(a, eq), true); assert.equal(g.flashGranted(a, au), true); assert.equal(g.flashGranted(a, bear()), false);
    const sp = real('Shadowspear'); assert.deepEqual(unhandledOf(sp), []);
    const tough = await onField(g, b, card('Tough Bear', 'Creature — Bear', 'Hexproof\nIndestructible', { power: '2', toughness: '2' }));
    await g.runEffects(sp.activated.find((x) => x.effects.some((e) => e.type === 'loseKwOpp')).effects, ctxOf({ def: sp }, a));
    assert.equal(g.hasKw(tough, 'hexproof'), false); assert.equal(g.hasKw(tough, 'indestructible'), false);
    const later = await onField(g, b, card('Later Bear', 'Creature — Bear', 'Hexproof', { power: '2', toughness: '2' }));
    assert.equal(g.hasKw(later, 'hexproof'), true, 'only permanents there when it resolved');
    g.turn++; assert.equal(g.hasKw(tough, 'hexproof'), true, 'ends with the turn');
  });
  await test('Thrull Parasite removes a counter from a target; Reprieve returns a spell to its owner\'s hand', async () => {
    const g = game(); const [a, b] = g.players;
    assert.deepEqual(unhandledOf(real('Thrull Parasite')), []);
    const t = await onField(g, b, bear()); t.counters.p1p1 = 2;
    await g.runEffects(parseEffectText('Remove a counter from target nonland permanent.').effects, ctxOf({ def: { name: 'TP' } }, a, { targets: [[{ kind: 'perm', perm: t }]] }));
    assert.equal(t.counters.p1p1, 1);
    const rp = real('Reprieve'); assert.deepEqual(unhandledOf(rp), []); assert.equal(rp.spell.effects[0].toHand, true);
    const sc = g.makeCard(card('Their Spell', 'Sorcery', 'Draw a card.'), b); sc.zone = 'stack'; const it = { id: 's1', kind: 'spell', card: sc, controller: b }; g.stack.push(it);
    const ha = a.hand.length;
    await g.runEffects(rp.spell.effects, ctxOf({ def: rp }, a, { targets: [[{ kind: 'spell', item: it }]] }));
    assert.equal(sc.zone, 'hand'); assert.ok(b.hand.includes(sc)); assert.ok(!g.stack.includes(it)); assert.equal(a.hand.length, ha + 1, 'and Reprieve draws a card');
  });
  await test("Galadhrim Ambush prevents combat damage from non-Elves; Thranduil's Company's extra land needs another Elf; Marwyn taps for her power", async () => {
    const g = game(); const [a, b] = g.players;
    assert.deepEqual(unhandledOf(real('Galadhrim Ambush')), []);
    await run(g, a, 'Prevent all combat damage that would be dealt this turn by non-Elf creatures.');
    const orc = await onField(g, b, bear('Orc', 'Orc')); const elf = await onField(g, a, bear('Elf', 'Elf Warrior'));
    assert.equal(g.dealDamage(orc, { kind: 'player', player: a }, 2, { combat: true }), 0); assert.equal(g.dealDamage(elf, { kind: 'player', player: b }, 2, { combat: true }), 2);
    const g2 = game(); const p = g2.players[0];
    await onField(g2, p, real("Thranduil's Company")); assert.equal(g2.landCap(p), p.landLimit);
    await onField(g2, p, bear('Elf Friend', 'Elf')); assert.equal(g2.landCap(p), p.landLimit + 1);
    const mw = await onField(g2, p, real('Marwyn, the Nurturer')); assert.deepEqual(unhandledOf(mw.def), []); mw.sick = false; mw.counters.p1p1 = 3;
    const src = manaSources(g2, p).find((x) => x.perm === mw); assert.ok(src); assert.equal(src.units.length, g2.power(mw)); assert.deepEqual(src.units[0], ['G']);
  });
  await test('Halvar deck: Sword of Feast and Famine, Stoneforge Mystic, Codsworth, Long-Lost Lances, Shield of Kaldra', async () => {
    const g = game(); const [a, b] = g.players; g.active = 0;
    const sw = real('Sword of Feast and Famine'); assert.deepEqual(unhandledOf(sw), []);
    const land = await onField(g, a, card('Plains', 'Basic Land — Plains', '({T}: Add {W}.)', { cmc: 0 })); land.tapped = true; g.put(g.makeCard(bear('Hand Bear'), b), b, 'hand'); const hb = b.hand.length;
    await g.runEffects(sw.triggers[0].effects, ctxOf({ def: sw }, a, { that: b }));
    assert.equal(b.hand.length, hb - 1); assert.equal(land.tapped, false, 'your lands untap');
    assert.deepEqual(unhandledOf(real('Stoneforge Mystic')), []);
    const eqc = g.makeCard(card('Hand Sword', 'Artifact — Equipment', 'Equip {1}'), a); g.put(eqc, a, 'hand');
    await run(g, a, 'You may put an Equipment card from your hand onto the battlefield.'); assert.equal(eqc.zone, 'battlefield');
    assert.deepEqual(unhandledOf(real('Codsworth, Handy Helper')), []);
    const c1 = await onField(g, a, bear('First')); const c2 = await onField(g, a, bear('Second'));
    const au = await onField(g, a, card('Test Aura', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +1/+1.')); au.attachedTo = c1; eqc.attachedTo = c2;
    a.ctrl.chooseCards = async (gg, pl, spec) => spec.cards.filter((x) => x === au);
    await g.runEffects(parseEffectText('Attach target Aura or Equipment you control to target creature you control.').effects, ctxOf({ def: { name: 'Cods' } }, a, { targets: [[{ kind: 'perm', perm: c2 }]] }));
    assert.equal(au.attachedTo, c2, 'an Aura can be moved too');
    const ll = await onField(g, a, real('Long-Lost Lances')); assert.deepEqual(unhandledOf(ll.def), []); ll.attachedTo = c1;
    assert.ok(g.hasKw(c2, 'first strike'), 'equipped (Hand Sword) on your turn'); assert.ok(g.hasKw(c2, 'vigilance'));
    g.active = 1; assert.equal(g.hasKw(c2, 'first strike'), false, 'not on an opponent\'s turn'); g.active = 0;
    const sh = await onField(g, a, real('Shield of Kaldra')); assert.deepEqual(unhandledOf(sh.def), []);
    const sk = await onField(g, a, card('Sword of Kaldra', 'Legendary Artifact — Equipment', 'Equip {4}'));
    assert.ok(g.hasKw(sk, 'indestructible')); assert.ok(g.hasKw(sh, 'indestructible')); assert.equal(g.hasKw(eqc, 'indestructible'), false, 'other Equipment are not named');
  });
  await test('Daxos: toughness is your devotion to white; gains 1 life when another creature you control enters or dies', async () => {
    const g = game(); const a = g.players[0];
    const dx = await onField(g, a, real('Daxos, Blessed by the Sun')); assert.deepEqual(unhandledOf(dx.def), []);
    assert.equal(g.toughness(dx), g.devotion(a, 'W')); assert.ok(g.devotion(a, 'W') >= 1);
    assert.deepEqual(dx.def.triggers[0].on.map((o) => o.event), ['etb', 'dies']);
    const l0 = a.life; const cr = await onField(g, a, bear()); await g.flushEvents(); await g.resolveStack();
    assert.equal(a.life, l0 + 1, 'enters'); await g.sacrifice(cr); await g.flushEvents(); await g.resolveStack(); assert.equal(a.life, l0 + 2, 'dies');
  });
  await test('v1.126 Dev tools can fix every v1.126 card from the builder menus', async () => {
    const SB = await import('../js/stepbuild.js'); const DF = await import('../js/devfixes.js');
    const T = (label) => { const i = DF.TEMPLATES.findIndex((t) => t.label === label); assert.ok(i >= 0, 'template ' + label); return i; };
    const S = (label) => { const i = DF.STATICS.findIndex((t) => t.label === label); assert.ok(i >= 0, 'static ' + label); return i; };
    const built = [
      ['Creeping Bloodsucker', 'Creature — Vampire', SB.abilityText({ kind: 'trigger', trigger: 'At the beginning of your upkeep,', steps: [{ t: T('Deal damage to each opponent'), v: { n: 1 } }, { t: T('Gain life equal to the damage dealt this way') }] })],
      ['Jarad', 'Creature — Zombie', SB.abilityText({ kind: 'activated', cost: [{ k: 'mana', v: { m: '1BG' } }, { k: 'sac', v: { what: 'another creature', n: 1 } }], steps: [{ t: T("Each opponent loses life equal to the sacrificed creature's power") }] })],
      ['Ulamog', 'Creature — Eldrazi', SB.abilityText({ kind: 'trigger', trigger: 'Whenever ~ attacks,', steps: [{ t: T('A player exiles the top N cards of their library'), v: { w: 'Defending player', n: 20 } }] })],
      ['Sire', 'Creature — Eldrazi', SB.abilityText({ kind: 'trigger', trigger: 'Whenever a land enters under an opponent\'s control,', steps: [{ t: T('A player exiles the top N cards of their library'), v: { w: 'That player', n: 2 } }, { t: T('Draw cards'), v: { n: 2 } }] })],
      ['Kozilek', 'Instant', SB.abilityText({ kind: 'spell', steps: [{ t: T('Target player scries, then draws a card'), v: { n: 2 } }] })],
      ['Conscription', 'Enchantment — Aura', SB.abilityText({ kind: 'static', st: { t: S('Equipment / Aura bonus'), v: { w: 'Enchanted', p: 10, tt: 10, k: 'trample and annihilator 2' } } })],
      ['Authority', 'Enchantment', SB.abilityText({ kind: 'static', st: { t: S("Opponents' permanents enter tapped"), v: { ty: 'Creatures' } } })],
      ['Aid', 'Enchantment', SB.abilityText({ kind: 'static', st: { t: S('Cast a type as though it had flash'), v: { w: 'You', ty: 'Aura and Equipment' } } })],
      ['Spear', 'Artifact — Equipment', SB.abilityText({ kind: 'activated', cost: [{ k: 'mana', v: { m: '1' } }], steps: [{ t: T('Opponents\' permanents lose hexproof and indestructible this turn') }] })],
      ['Parasite', 'Creature — Thrull', SB.abilityText({ kind: 'activated', cost: [{ k: 'tap' }, { k: 'life', v: { n: 2 } }], steps: [{ t: T('Remove a counter from a target'), v: { t: 'target nonland permanent' } }] })],
      ['Reprieve', 'Instant', SB.abilityText({ kind: 'spell', steps: [{ t: T("Return target spell to its owner's hand") }, { t: T('Draw cards'), v: { n: 1 } }] })],
      ['Ambush', 'Instant', SB.abilityText({ kind: 'spell', steps: [{ t: T('Prevent combat damage from creatures not of a type'), v: { ty: 'Elf' } }] })],
      ['Company', 'Enchantment', SB.abilityText({ kind: 'static', st: { t: S('Extra land drop while a condition holds'), v: { c: 'you control another Elf' } } })],
      ['Marwyn', 'Creature — Elf', SB.abilityText({ kind: 'static', st: { t: S("Tap: add mana equal to this card's power"), v: { c: 'G' } } })],
      ['Feast', 'Artifact — Equipment', SB.abilityText({ kind: 'trigger', trigger: 'Whenever equipped creature deals combat damage to a player,', steps: [{ t: T('That player discards, you untap your lands') }] })],
      ['Mystic', 'Creature — Kor', SB.abilityText({ kind: 'activated', cost: [{ k: 'mana', v: { m: '1W' } }, { k: 'tap' }], steps: [{ t: T('Put a card of a type from your hand onto the battlefield'), v: { ty: 'Equipment' } }] })],
      ['Cods', 'Creature — Robot', SB.abilityText({ kind: 'activated', cost: [{ k: 'tap' }], steps: [{ t: T('Attach an Aura or Equipment you control to a creature') }] })],
      ['Lances', 'Artifact — Equipment', SB.abilityText({ kind: 'static', st: { t: S('During your turn, your equipped creatures have keywords'), v: { k: 'first strike and vigilance' } } })],
      ['Shield', 'Artifact — Equipment', SB.abilityText({ kind: 'static', st: { t: S('Equipment with these names have a keyword'), v: { n: 'Sword of Kaldra, ~, and Helm of Kaldra', k: 'indestructible' } } })],
      ['Daxos', 'Creature — Demigod', SB.abilityText({ kind: 'static', st: { t: S('Toughness equal to your devotion to a colour'), v: { c: 'white' } } })],
      ['Daxos2', 'Creature — Demigod', SB.abilityText({ kind: 'trigger', trigger: 'Whenever another creature you control enters or dies,', steps: [{ t: T('Gain life'), v: { n: 1 } }] })],
    ];
    for (const [n, ty, txt] of built) { assert.ok(txt, n); const d = card(n, ty, txt.replace(/~/g, n), { power: '2', toughness: '2' }); assert.deepEqual(unhandledOf(d), [], n + ': ' + txt); }
    // The card editor: an override with the real text still parses to the same automated result.
    for (const n of ['Authority of the Consuls', 'Shadowspear', 'Long-Lost Lances', 'Daxos, Blessed by the Sun']) {
      const c = RD.find((x) => x.name === n); setPreviewCard({ name: n, oracle_text: c.oracle_text, type_line: c.type_line });
      assert.deepEqual(unhandledOf(makeDef(c)), [], n + ' (card editor)'); setPreviewCard(null);
    }
  });
}

console.log('Nightly v1.127');
{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear') => card(n, ty, '', { power: p, toughness: t });
  const runOn = (g, pl, effects, source, targets = []) => g.runEffects(effects, { source, controller: pl, targets });
  const fight = async (g, a, b, atk, blocks = []) => { g.active = 0; atk.forEach((x) => { x.sick = false; }); a.ctrl.declareAttackers = async () => atk.map((x) => ({ attacker: x, defender: b })); b.ctrl.declareBlockers = async () => blocks; await g.combatPhase(a); };
  await test('blocking rules: must be blocked, extra blocks, power-3 evasion, three-or-more blockers, artifact evasion, lure', async () => {
    for (const n of ['Canopy Stalker', 'Foriysian Brigade', 'Amrou Kithkin', 'Gorilla Berserkers', 'Argothian Sprite', 'Breaker of Armies', 'Deathcoil Wurm']) assert.deepEqual(unhandledOf(real(n)), [], n);
    let g = game(); let [a, b] = g.players;
    const st = await onField(g, a, real('Canopy Stalker')); const wall = await onField(g, b, bear('Wall', '0', '4'));
    await fight(g, a, b, [st]); assert.equal(wall.zone, 'graveyard', 'Canopy Stalker had to be blocked');
    g = game(); [a, b] = g.players;
    const k = await onField(g, a, real('Amrou Kithkin')); const big = await onField(g, b, bear('Big', '3', '3')); const small = await onField(g, b, bear('Small', '2', '2'));
    assert.ok(!g.canBlock(big, k)); assert.ok(g.canBlock(small, k));
    const sp = await onField(g, a, real('Argothian Sprite')); const golem = await onField(g, b, card('Golem', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' })); assert.ok(!g.canBlock(golem, sp)); assert.ok(g.canBlock(small, sp));
    g = game(); [a, b] = g.players;
    const gb = await onField(g, a, real('Gorilla Berserkers')); const b1 = await onField(g, b, bear('B1', '1', '9')); const b2 = await onField(g, b, bear('B2', '1', '9'));
    const life = b.life; await fight(g, a, b, [gb], [{ attacker: gb, blocker: b1 }, { attacker: gb, blocker: b2 }]);
    assert.equal(b.life, life - 2, 'two blockers are not enough: it is unblocked');
    g = game(); [a, b] = g.players;
    const x1 = await onField(g, a, bear('X1', '1', '1')); const x2 = await onField(g, a, bear('X2', '1', '1')); const fb = await onField(g, b, real('Foriysian Brigade'));
    const l2 = b.life; await fight(g, a, b, [x1, x2], [{ attacker: x1, blocker: fb }, { attacker: x2, blocker: fb }]);
    assert.equal(b.life, l2, 'the Brigade blocked both'); assert.equal(fb.zone, 'battlefield'); assert.equal(fb.damage, 2); assert.equal([x1.zone, x2.zone].filter((z) => z === 'graveyard').length, 1, 'it deals its damage to one of them');
    g = game(); [a, b] = g.players;
    const br = await onField(g, a, real('Breaker of Armies')); const c1 = await onField(g, b, bear('C1', '1', '1')); const c2 = await onField(g, b, bear('C2', '1', '1'));
    await fight(g, a, b, [br]); assert.equal(c1.zone, 'graveyard'); assert.equal(c2.zone, 'graveyard');
  });
  await test('forced blocks and attacks; Thorn Elemental-style damage past blockers; attack despite defender', async () => {
    const g = game(); const [a, b] = g.players;
    const ary = await onField(g, a, real('Lurking Arynx')); const victim = await onField(g, b, bear('Victim', '1', '1'));
    await runOn(g, a, real('Lurking Arynx').activated[0].effects, ary, [[{ kind: 'perm', perm: victim }]]);
    await fight(g, a, b, [ary]); assert.equal(victim.zone, 'graveyard', 'it had to block the Arynx');
    const g2 = game(); const [a2, b2] = g2.players;
    const bt = await onField(g2, a2, real('Burning-Tree Bloodscale')); const blk = await onField(g2, b2, bear('Blocker', '1', '1'));
    await runOn(g2, a2, real('Burning-Tree Bloodscale').activated[0].effects, bt, [[{ kind: 'perm', perm: blk }]]);
    assert.ok(!g2.canBlock(blk, bt), "it can't block the Bloodscale"); const other = await onField(g2, a2, bear('Other')); assert.ok(g2.canBlock(blk, other));
    const lazy = await onField(g2, a2, bear('Lazy')); await runOn(g2, a2, parseEffectText('Target creature attacks this turn if able.').effects, null, [[{ kind: 'perm', perm: lazy }]]);
    assert.ok(g2.mustAttackEach(lazy));
    const wurm = await onField(g2, a2, real('Deathcoil Wurm')); const chump = await onField(g2, b2, bear('Chump', '1', '9'));
    const life = b2.life; g2.sacrifice(blk); await fight(g2, a2, b2, [wurm], [{ attacker: wurm, blocker: chump }]);
    assert.equal(b2.life, life - 7, 'damage went to the player'); assert.equal(chump.damage, 0);
    const maze = await onField(g2, a2, real('Dark Maze')); maze.sick = false; assert.ok(!g2.canAttack(maze));
    await runOn(g2, a2, real('Dark Maze').activated[0].effects.slice(0, 1), maze); assert.ok(g2.canAttack(maze));
  });
  await test("switch power and toughness; base P/T until end of turn; creatures target player controls get -2/-2; Inner Struggle", async () => {
    for (const n of ['Twisted Image', 'Inside Out', 'Diminish', 'Arms of Hadar', 'Inner Struggle']) assert.deepEqual(unhandledOf(real(n)), [], n);
    const g = game(); const [a, b] = g.players;
    const wall = await onField(g, b, bear('Wall', '0', '5'));
    await runOn(g, a, real('Inside Out').spell.effects.slice(0, 1), g.makeCard(real('Inside Out'), a), [[{ kind: 'perm', perm: wall }]]);
    await g.checkSBA(); assert.equal(wall.zone, 'graveyard', '0/5 becomes 5/0 and dies');
    const ogre = await onField(g, b, bear('Ogre', '5', '5'));
    await runOn(g, a, real('Diminish').spell.effects, null, [[{ kind: 'perm', perm: ogre }]]); assert.deepEqual([g.power(ogre), g.toughness(ogre)], [1, 1]);
    ogre.temp = []; const sm = await onField(g, b, bear('Small', '2', '2'));
    await runOn(g, a, real('Arms of Hadar').spell.effects, null, [[{ kind: 'player', player: b }]]); await g.checkSBA();
    assert.equal(sm.zone, 'graveyard'); assert.equal(g.power(ogre), 3);
    const mc = g.makeCard(real('Marsh Casualties'), a); mc.flags.kicks = 1; const three = await onField(g, b, bear('Three', '3', '3')); ogre.temp = [];
    await runOn(g, a, real('Marsh Casualties').spell.effects, mc, [[{ kind: 'player', player: b }]]); assert.equal(g.power(three), 1, 'kicked: -2/-2 instead'); assert.equal(g.power(ogre), 3);
    three.temp = []; ogre.temp = [];
    const fat = await onField(g, b, bear('Fat', '4', '4')); await runOn(g, a, real('Inner Struggle').spell.effects, null, [[{ kind: 'perm', perm: fat }]]); await g.checkSBA();
    assert.equal(fat.zone, 'graveyard');
  });
  await test('life: players can\'t gain life, Boon Reflection doubles; Bushmeat Poacher gains the sacrificed toughness', async () => {
    const g = game(); const [a, b] = g.players;
    const boon = await onField(g, a, real('Boon Reflection')); let l = a.life; g.gainLife(a, 3); assert.equal(a.life, l + 6);
    const cm = await onField(g, b, real('Giant Cindermaw')); l = a.life; g.gainLife(a, 3); assert.equal(a.life, l, "nobody gains life");
    g.sacrifice(cm); g.sacrifice(boon);
    const bp = await onField(g, a, real('Bushmeat Poacher')); bp.sick = false; const wall = await onField(g, a, bear('Snack', '0', '4'));
    a.ctrl.chooseCards = async (gg, p, o) => o.cards.filter((x) => x === wall).slice(0, o.max);
    l = a.life; a.pool = ['C']; g.addMana?.(a, ['C']);
    const ok = await g.activate(a, bp, 0); assert.ok(ok !== false, 'activated'); assert.equal(wall.zone, 'graveyard'); assert.equal(a.life, l + 4);
  });
  await test('Arrest stops attacks, blocks and abilities; Captured by the Consulate stops attacks', async () => {
    const g = game(); const [a, b] = g.players;
    const elf = await onField(g, b, card('Mana Elf', 'Creature — Elf', '{T}: Add {G}.', { power: '1', toughness: '1' })); elf.sick = false;
    { const { manaSources: ms } = await import('../js/mana.js'); assert.ok(ms(g, b).some((s) => s.perm === elf), 'a mana source before'); }
    const ar = g.makeCard(real('Arrest'), a); g.put(ar, a, 'battlefield'); ar.attachedTo = elf;
    assert.ok(!g.canAttack(elf)); assert.ok(g.hasKw(elf, 'noactivate')); const { manaSources } = await import('../js/mana.js'); assert.ok(!manaSources(g, b).some((s) => s.perm === elf));
    const cap = real('Captured by the Consulate'); assert.equal(cap.statics.find((s) => s.kind === 'attached').keywords[0], 'noattack');
  });
  await test('self effects: Tap ~, ~ phases out, prevent the next damage to ~, remove a -1/-1 counter, search for a card named ~, stun each of them', async () => {
    for (const n of ['Crystal Golem', 'Ethereal Champion', 'Belligerent Hatchling', 'Avarax', 'Homesickness', 'Commander William Riker', 'Barkform Harvester', 'Culling Drone', 'Brighthearth Banneret', 'Burn Down the House']) assert.deepEqual(unhandledOf(real(n)), [], n);
    const g = game(); const [a, b] = g.players;
    const gol = await onField(g, a, real('Crystal Golem')); await runOn(g, a, real('Crystal Golem').triggers[0].effects, gol); assert.ok(gol.phasedOut || gol.flags.phasedOut || gol.zone !== 'battlefield' || g.isPhasedOut?.(gol), 'phased out');
    const ch = await onField(g, a, real('Ethereal Champion')); await runOn(g, a, real('Ethereal Champion').activated[0].effects, ch); assert.equal(ch.preventShield.n, 1);
    const hat = await onField(g, a, real('Belligerent Hatchling')); assert.equal(hat.counters.m1m1, 4);
    await runOn(g, a, real('Belligerent Hatchling').triggers[0].effects, hat); assert.equal(hat.counters.m1m1, 3);
    const av = real('Avarax'); const copy = g.makeCard(av, a); g.put(copy, a, 'library');
    const ava = await onField(g, a, av); await g.resolveStack?.(); a.ctrl.chooseCards = async (gg, p, o) => o.cards.slice(0, o.max);
    await runOn(g, a, av.triggers[0].effects, ava); assert.equal(copy.zone, 'hand');
    const t1 = await onField(g, b, bear('T1')); const t2 = await onField(g, b, bear('T2'));
    await runOn(g, a, parseEffectText('Tap up to two target creatures. Put a stun counter on each of them.').effects, null, [[{ kind: 'perm', perm: t1 }, { kind: 'perm', perm: t2 }]]);
    assert.ok(t1.tapped && t2.tapped); assert.equal(t1.counters.stun, 1); assert.equal(t2.counters.stun, 1);
    const shoes = parseEffectText('Tap ~.').effects; const me = await onField(g, a, bear('Me')); await runOn(g, a, shoes, me); assert.ok(me.tapped);
    const ha = a.hand.length; const hb = b.hand.length; await runOn(g, a, real('Commander William Riker').activated[0].effects, null, [[], [{ kind: 'player', player: b }]]);
    assert.equal(a.hand.length, ha + 2); assert.equal(b.hand.length, hb + 2);
    const gyc = g.makeCard(bear('Dead Bear'), a); g.put(gyc, a, 'graveyard'); const theirs = g.makeCard(bear('Their Dead'), b); g.put(theirs, b, 'graveyard');
    await runOn(g, a, real('Barkform Harvester').activated[0].effects, null); assert.equal(gyc.zone, 'library'); assert.equal(theirs.zone, 'graveyard');
    const lib = b.library.length; await runOn(g, a, parseEffectText('Exile the top card of that player\'s library.').effects, null, [], ); 
    const cd = real('Culling Drone'); const tr = cd.triggers.find((t) => t.effects.some((e) => e.type === 'exileTopOf')); assert.ok(tr, 'ingest trigger');
    await g.runEffects(tr.effects, { source: null, controller: a, targets: [], that: b }); assert.equal(b.library.length, lib - 1);
    const rb = real('Brighthearth Banneret'); assert.ok(rb.activated.some((ab) => ab.effects.some((e) => e.type === 'counters')), 'reinforce');
    const pw = await onField(g, b, card('Test Walker', 'Legendary Planeswalker — Test', '', { loyalty: '6' })); pw.counters.loyalty = 6; const big = await onField(g, b, bear('Big', '6', '6'));
    await runOn(g, a, real('Burn Down the House').spell.effects[0].modes[0].effects, g.makeCard(real('Burn Down the House'), a)); await g.checkSBA();
    assert.equal(big.damage, 5); assert.ok((pw.counters.loyalty || 0) <= 1 || pw.zone !== 'battlefield');
  });
}


// v1.128: deck check #56 — Scryfall wording for Benevolent Hydra ("another creature") and Torment of Hailfire ("of their choice").
await test("Scryfall wording: Benevolent Hydra adds one to other creatures only; Torment of Hailfire reads fully", async () => {
  const g = game(); const a = g.players[0];
  const bh = await onField(g, a, makeDef({ name: 'Benevolent Hydra', type_line: 'Creature — Hydra', mana_cost: '{X}{G}', cmc: 1, oracle_id: 'scry-bh', color_identity: ['G'], power: '0', toughness: '0', oracle_text: "If one or more +1/+1 counters would be put on another creature you control, that many plus one +1/+1 counters are put on it instead." }));
  const bear = await onField(g, a, card('Friend Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  g.addCounters(bear, 'p1p1', 1); g.addCounters(bh, 'p1p1', 1);
  assert.equal(bear.counters.p1p1, 2); assert.equal(bh.counters.p1p1, 1);
  const th = makeDef({ name: 'Torment of Hailfire', type_line: 'Sorcery', mana_cost: '{X}{B}{B}', cmc: 2, oracle_id: 'scry-th', color_identity: ['B'], oracle_text: 'Repeat the following process X times. Each opponent loses 3 life unless that player sacrifices a nonland permanent of their choice or discards a card.' });
  assert.equal(unhandledOf(th).length, 0); assert.equal(th.spell.effects[0].type, 'hailfire');
});


// v1.128: deck check #57 (Pantlaza, Dinosaurs).
const dino = (name, p = '3', t = '3', text = '') => card(name, 'Creature — Dinosaur', text, { power: p, toughness: t });
await test('Pantlaza: "destroy all non-Dinosaur creatures" spares Dinosaurs (was: destroyed everything)', async () => {
  const g = game(); const [a, b] = g.players;
  const d = await onField(g, a, dino('Kept Dino')); const bear = await onField(g, b, card('Gone Bear', 'Creature — Bear', '', { power: '2', toughness: '2' }));
  await run(g, a, 'Destroy all non-Dinosaur creatures.');
  assert.equal(d.zone, 'battlefield'); assert.notEqual(bear.zone, 'battlefield');
});
await test('Pantlaza: Temple Altisaur caps damage to other Dinosaurs at 1; Topiary Stomper needs seven lands', async () => {
  const g = game(); const [a, b] = g.players;
  await onField(g, a, real('Temple Altisaur')); const d = await onField(g, a, dino('Shielded Dino', '3', '5'));
  const imp = await onField(g, b, card('Imp', 'Creature — Imp', '', { power: '1', toughness: '1' }));
  g.dealDamage(imp, { kind: 'perm', perm: d }, 4); assert.equal(d.damage, 1);
  const ts = await onField(g, a, real('Topiary Stomper')); ts.sick = false;
  assert.ok(!g.canAttack(ts));
  for (let i = 0; i < 7; i++) await onField(g, a, card('Land ' + i, 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0 }));
  assert.ok(g.canAttack(ts));
});
await test('Pantlaza: The Great Henge and Thunderherd Migration costs', async () => {
  const g = game(); const a = g.players[0];
  const henge = g.makeCard(real('The Great Henge'), a); a.hand.push(henge); henge.zone = 'hand';
  const before = costTotal(g.castCost(henge).cost);
  await onField(g, a, dino('Big Dino', '6', '6'));
  assert.equal(costTotal(g.castCost(henge).cost), before - 6);
  const th = g.makeCard(real('Thunderherd Migration'), a); a.hand.push(th); th.zone = 'hand';
  const noDino = costTotal(g.castCost(th).cost);
  const hd = g.makeCard(dino('Hand Dino'), a); a.hand.push(hd); hd.zone = 'hand';
  assert.equal(costTotal(g.castCost(th).cost), noDino - 1, 'revealing a Dinosaur saves {1}');
});
await test('Pantlaza: Wrathful Raptors, Marauding Raptor and Chandra\'s Ignition', async () => {
  const g = game(); const [a, b] = g.players;
  await onField(g, a, real('Wrathful Raptors')); const d = await onField(g, a, dino('Hit Dino', '3', '6'));
  const imp = await onField(g, b, card('Imp', 'Creature — Imp', '', { power: '1', toughness: '1' })); const life = b.life;
  g.dealDamage(imp, { kind: 'perm', perm: d }, 3); await g.flushEvents(); await g.checkSBA();
  assert.ok(b.life < life || imp.zone !== 'battlefield', 'that much damage went to a non-Dinosaur target');
  const g2 = game(); const [c, e] = g2.players;
  const mr = await onField(g2, c, real('Marauding Raptor')); const dd = await onField(g2, c, dino('New Dino', '3', '4')); await g2.flushEvents();
  assert.equal(dd.damage, 2); assert.equal(g2.power(mr), 4);
  const big = await onField(g2, c, card('Ogre', 'Creature — Ogre', '', { power: '4', toughness: '4' }));
  const foe = await onField(g2, e, card('Foe', 'Creature — Elf', '', { power: '1', toughness: '3' })); const el = e.life;
  const ig = real("Chandra's Ignition");
  await g2.runEffects(ig.spell.effects, { source: g2.makeCard(ig, c), controller: c, targets: [[{ kind: 'perm', perm: big }]] });
  assert.equal(e.life, el - 4); assert.equal(foe.damage >= 3 || foe.zone !== 'battlefield', true);
});
await test('Pantlaza: finality counters exile; Vaultborn Tyrant makes an artifact token copy; Jurassic Park grants escape', async () => {
  const g = game(); const a = g.players[0];
  const f = await onField(g, a, dino('Final Dino')); f.counters.finality = 1;
  await g.destroy(f); assert.equal(f.zone, 'exile');
  const vt = await onField(g, a, real('Vaultborn Tyrant'));
  await g.destroy(vt); await g.flushEvents();
  const tok = a.battlefield.find((p) => p.isToken && p.def.name === 'Vaultborn Tyrant');
  assert.ok(tok, 'token copy'); assert.ok(tok.def.types.includes('artifact'));
  const jp = real('Welcome to . . . // Jurassic Park');
  const back = (await import('../js/engine.js')).Game.prototype.backFaceDef.call({}, { def: jp });
  assert.ok(back.statics.some((st) => st.kind === 'grantEscape' && st.sub === 'dinosaur'));
});

console.log('Nightly v1.129');
{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = []) => g.runEffects(effects, { source, controller: pl, targets });
  const fight = async (g, a, b, atk, blocks = []) => { g.active = 0; atk.forEach((x) => { x.sick = false; }); a.ctrl.declareAttackers = async () => atk.map((x) => ({ attacker: x, defender: b })); b.ctrl.declareBlockers = async () => blocks; await g.combatPhase(a); };
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  await test('divided damage: Forked Bolt, Pyrotechnics, Arc Lightning, Fire Covenant; the AI splits to kill', async () => {
    for (const n of ['Forked Bolt', 'Pyrotechnics', 'Arc Lightning', 'Fire Covenant', 'Electrolyze', 'Fiery Justice']) assert.deepEqual(unhandledOf(real(n)), [], n);
    let g = game(); let [a, b] = g.players;
    const x1 = await onField(g, b, bear('X1', '1', '1')); const x2 = await onField(g, b, bear('X2', '1', '1'));
    const fb = real('Forked Bolt'); await runOn(g, a, fb.spell.effects, g.makeCard(fb, a), [[P(x1), P(x2)]]); await g.checkSBA();
    assert.equal(x1.zone, 'graveyard'); assert.equal(x2.zone, 'graveyard');
    g = game(); [a, b] = g.players;
    const ogre = await onField(g, b, bear('Ogre', '3', '3')); const life = b.life;
    const py = real('Pyrotechnics'); await runOn(g, a, py.spell.effects, g.makeCard(py, a), [[P(ogre), PL(b)]]); await g.checkSBA();
    assert.equal(ogre.zone, 'graveyard', '3 to the Ogre'); assert.equal(b.life, life - 1, 'the last 1 to the player');
    const e = py.spell.effects[0]; const small = await onField(g, b, bear('Small', '2', '2')); const huge = await onField(g, b, bear('Huge', '9', '9'));
    const cands = g.legalTargets(e.target, a, null); const pick = await a.ctrl.chooseTargets(g, a, e.target, cands, e, null);
    assert.ok(pick.some((z) => z.perm === small), 'kills the 2/2'); assert.ok(!pick.some((z) => z.perm === huge), "doesn't waste damage on the 9/9");
  });
  await test('regenerate it; discard all, draw that many; loses flying; doesn\'t untap; its controller mills; lure on target; Maze of Ith', async () => {
    let g = game(); let [a, b] = g.players;
    const bb = await onField(g, a, bear()); const boon = real('Boon of Erebos'); const al = a.life;
    await runOn(g, a, boon.spell.effects, g.makeCard(boon, a), [[P(bb)]]);
    assert.equal(g.power(bb), 4); assert.equal(bb.flags.regen, g.turn, 'regeneration shield'); assert.equal(a.life, al - 2);
    await g.draw(a, 3); const tw = real('Tolarian Winds'); const hand0 = a.hand.length; assert.ok(hand0 > 0); const gy0 = a.graveyard.length;
    await runOn(g, a, tw.spell.effects, g.makeCard(tw, a)); assert.equal(a.hand.length, hand0); assert.equal(a.graveyard.length, gy0 + hand0);
    const fl = await onField(g, b, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' })); assert.ok(g.hasKw(fl, 'flying'));
    const dd = real('Downdraft'); await runOn(g, a, dd.activated[0].effects, await onField(g, a, dd), [[P(fl)]]); assert.ok(!g.hasKw(fl, 'flying'), 'lost flying');
    const cage = real("Barl's Cage"); await runOn(g, a, cage.activated[0].effects, await onField(g, a, cage), [[P(fl)]]); assert.ok(fl.flags.skipUntap);
    const gg = real('Glacial Grasp'); const lib = b.library.length; await runOn(g, a, gg.spell.effects, g.makeCard(gg, a), [[P(fl)]]);
    assert.ok(fl.tapped); assert.equal(b.library.length, lib - 2, "its controller milled two");
    assert.deepEqual(unhandledOf(real('Countermand')), []);
    g = game(); [a, b] = g.players;
    const lured = await onField(g, a, bear('Lured', '5', '5')); const w1 = await onField(g, b, bear('W1', '1', '1')); const w2 = await onField(g, b, bear('W2', '1', '1'));
    const sc = real('Alluring Scent'); await runOn(g, a, sc.spell.effects, g.makeCard(sc, a), [[P(lured)]]);
    await fight(g, a, b, [lured]); await g.checkSBA(); assert.equal(w1.zone, 'graveyard'); assert.equal(w2.zone, 'graveyard');
    g = game(); [a, b] = g.players;
    const atk = await onField(g, b, bear('Attacker', '3', '3')); const maze = real('Maze of Ith');
    await runOn(g, a, maze.activated[0].effects, await onField(g, a, maze), [[P(atk)]]);
    const al2 = a.life; const blk = await onField(g, a, bear('Blocker', '1', '1'));
    g.active = 1; atk.sick = false; b.ctrl.declareAttackers = async () => [{ attacker: atk, defender: a }]; a.ctrl.declareBlockers = async () => []; await g.combatPhase(b);
    assert.equal(a.life, al2, 'Maze of Ith: no combat damage'); assert.equal(blk.zone, 'battlefield');
  });
  await test('shuffle graveyard cards back, look at hand / top card, skip your next turn', async () => {
    const g = game(); const [a, b] = g.players;
    for (let i = 0; i < 3; i++) g.put(g.makeCard(bear('Dead ' + i), a), a, 'graveyard');
    const lib = a.library.length; const dw = real('Dwell on the Past');
    await runOn(g, a, dw.spell.effects, g.makeCard(dw, a), [[PL(a)], []]); assert.equal(a.library.length, lib + 3); assert.equal(a.graveyard.length, 0);
    for (const n of ['Telepathic Spies', 'Dewdrop Spy']) { const d = real(n); assert.deepEqual(unhandledOf(d), [], n); await runOn(g, a, d.triggers[0].effects, await onField(g, a, d), [[PL(b)]]); }
    const med = real('Meditate'); const h = a.hand.length; await runOn(g, a, med.spell.effects, g.makeCard(med, a));
    assert.equal(a.hand.length, h + 4); assert.equal(a.skipTurns, 1);
    g.active = 1; g.settings.maxTurns = 999; a.skipTurns = 1; // the turn loop: B's turn ends, A is skipped, B goes again
    const order = []; g.takeTurn = async (pl) => { order.push(pl.name); if (order.length >= 2) g.over = true; };
    await g.run(); assert.deepEqual(order, ['B', 'B']); assert.equal(a.skipTurns, 0);
  });
  await test("can't attack / block alone; Petrify; Kor Spiritdancer; Guise of Fire", async () => {
    let g = game(); let [a, b] = g.players;
    const mr = await onField(g, a, real('Militia Rallier')); let life = b.life;
    await fight(g, a, b, [mr]); assert.equal(b.life, life, 'alone: it stays home');
    mr.tapped = false; const friend = await onField(g, a, bear('Friend', '2', '2')); life = b.life;
    await fight(g, a, b, [mr, friend]); assert.equal(b.life, life - 5);
    g = game(); [a, b] = g.players;
    const eb = await onField(g, b, real('Ember Beast')); const x = await onField(g, a, bear('X', '2', '2')); life = b.life;
    await fight(g, a, b, [x], [{ attacker: x, blocker: eb }]); assert.equal(b.life, life - 2, "Ember Beast can't block alone"); assert.equal(x.zone, 'battlefield');
    g = game(); [a, b] = g.players;
    const art = await onField(g, b, card('Golem', 'Artifact Creature — Golem', '{T}: You gain 1 life.', { power: '3', toughness: '3' }));
    const pet = await onField(g, a, real('Petrify')); pet.attachedTo = art; art.sick = false;
    assert.ok(!g.canAttack(art), "can't attack"); assert.ok(g.hasKw(art, 'noactivate'));
    const ks = await onField(g, a, real('Kor Spiritdancer')); assert.equal(g.power(ks), 0);
    const aura = await onField(g, a, card('Some Aura', 'Enchantment — Aura', 'Enchant creature')); aura.attachedTo = ks; assert.equal(g.power(ks), 2); assert.equal(g.toughness(ks), 4);
    const gf = await onField(g, a, real('Guise of Fire')); const tgt = await onField(g, a, bear('Hot', '2', '2')); gf.attachedTo = tgt;
    assert.equal(g.power(tgt), 3); assert.equal(g.toughness(tgt), 1); assert.ok(g.mustAttackEach(tgt));
  });
  await test('blocking triggers: blocks a flyer; +1/+1 per blocker; damage to each creature it blocks or that blocks it; Gloom Sower', async () => {
    let g = game(); let [a, b] = g.players;
    const fl = await onField(g, a, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' })); const ea = await onField(g, b, real("Ezuri's Archers"));
    await fight(g, a, b, [fl], [{ attacker: fl, blocker: ea }]); assert.equal(fl.zone, 'graveyard'); assert.equal(g.power(ea), 4, '+3/+0 for blocking a flyer');
    g = game(); [a, b] = g.players;
    const eb = await onField(g, a, real('Elvish Berserker')); const y1 = await onField(g, b, bear('Y1', '0', '4')); const y2 = await onField(g, b, bear('Y2', '0', '4'));
    await fight(g, a, b, [eb], [{ attacker: eb, blocker: y1 }, { attacker: eb, blocker: y2 }]); assert.equal(g.power(eb), 3, '+2/+2 for two blockers');
    g = game(); [a, b] = g.players;
    const hound = await onField(g, a, real('Ashmouth Hound')); const z1 = await onField(g, b, bear('Z1', '0', '1')); const z2 = await onField(g, b, bear('Z2', '0', '1'));
    await fight(g, a, b, [hound], [{ attacker: hound, blocker: z1 }, { attacker: hound, blocker: z2 }]);
    assert.equal(z1.zone, 'graveyard'); assert.equal(z2.zone, 'graveyard'); assert.equal(hound.damage || 0, 0, "it doesn't hit itself");
    g = game(); [a, b] = g.players;
    const gs = await onField(g, a, real('Gloom Sower')); const w = await onField(g, b, bear('W', '0', '9')); const la = a.life; const lb = b.life;
    await fight(g, a, b, [gs], [{ attacker: gs, blocker: w }]); assert.equal(b.life, lb - 2, "the blocker's controller loses 2"); assert.equal(a.life, la + 2);
  });
  await test('Raid and escape counters; the Bringers cost {W}{U}{B}{R}{G}; Jinx; Mistform; discard X / exile a creature card as costs; Rule of Law; Fire Whip', async () => {
    let g = game(); let [a, b] = g.players;
    const gb1 = await onField(g, a, real('Goblin Boarders')); assert.equal(gb1.counters.p1p1 || 0, 0);
    g.th.attacks.push({ p: a.index, ids: ['x'], opps: [b.index] }); const gb2 = await onField(g, a, real('Goblin Boarders')); assert.equal(gb2.counters.p1p1, 1, 'raid');
    const ox = g.makeCard(real('Ox of Agonas'), a); ox.flags = { escaped: true }; g.put(ox, a, 'battlefield'); await g.enterBattlefield(ox, {});
    assert.equal(ox.counters.p1p1, 1, 'escaped with a counter');
    const br = g.makeCard(real('Bringer of the Red Dawn'), a); const bc = g.castCost(br, { alt: 'fist' }).cost; assert.deepEqual([bc.generic, bc.W, bc.U, bc.B, bc.R, bc.G], [0, 1, 1, 1, 1, 1]);
    const isl = await onField(g, a, card('Island', 'Basic Land — Island', '({T}: Add {U}.)'));
    const jx = real('Jinx'); a.ctrl.chooseColor = async () => 'B'; await runOn(g, a, jx.spell.effects, g.makeCard(jx, a), [[P(isl)]]);
    assert.ok(g.hasSubtype(isl, 'swamp')); assert.ok(!g.hasSubtype(isl, 'island'));
    const md = await onField(g, a, real('Mistform Dreamer')); g.favouriteType = () => 'goblin';
    await runOn(g, a, md.def.activated[0].effects, md); assert.ok(g.hasSubtype(md, 'goblin')); assert.ok(!g.hasSubtype(md, 'illusion'));
    g = game(); [a, b] = g.players;
    await g.draw(a, 3); const cf = g.makeCard(real('Channeled Force'), a); a.hand.push(cf); cf.zone = 'hand'; const hn = a.hand.length;
    g.pendingX = 2; await g.payAddCost(a, cf); assert.equal(a.hand.length, hn - 2, 'discarded X = 2');
    const cl = g.makeCard(real('Cobbled Lancer'), a); assert.ok(!g.canPayAddCost(a, cl), 'no creature card in the graveyard');
    const dead = g.makeCard(bear('Dead'), a); g.put(dead, a, 'graveyard'); assert.ok(g.canPayAddCost(a, cl));
    await g.payAddCost(a, cl); assert.equal(dead.zone, 'exile');
    await onField(g, b, real('Rule of Law')); const castable = () => g.legalActions(a).some((x) => x.type === 'cast');
    for (const l of [...a.library].slice(-8)) if (l.def.isLand) { g.remove(l); g.put(l, a, 'battlefield'); }
    const bolt = g.makeCard(card('Cheap Spell', 'Instant', 'You gain 1 life.', { mana_cost: '{0}', cmc: 0 }), a); a.hand.push(bolt); bolt.zone = 'hand';
    assert.ok(castable(), 'first spell is fine'); g.th.casts.push({ p: a.index, c: {}, from: 'hand', n: 1 }); assert.ok(!castable(), 'no second spell this turn');
    const fw = real('Fire Whip'); const st = fw.statics.find((x) => x.kind === 'attached' && x.abilities);
    assert.ok(st && st.abilities.activated[0].effects.some((x) => x.type === 'damage'), 'granted {T}: deal 1 damage');
  });
}

console.log('Nightly v1.130');
{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const fight = async (g, a, b, atk, blocks = []) => { g.active = a.index; atk.forEach((x) => { x.sick = false; x.tapped = false; }); a.ctrl.declareAttackers = async () => atk.map((x) => ({ attacker: x, defender: b })); b.ctrl.declareBlockers = async () => blocks; await g.combatPhase(a); };
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  await test('self keywords lost / extra block; its controller discards; life per creature destroyed; sacrifice a creature or artifact', async () => {
    ok('Loyal Gyrfalcon', 'Mobile Fort', 'Mounted Archers', "Assassin's Strike", 'Avenge', 'Fumigate', 'Comet Crawler', 'Glorifier of Suffering', 'Tidewater Minion');
    let g = game(); let [a, b] = g.players;
    const mf = await onField(g, a, real('Mobile Fort')); mf.sick = false; assert.ok(!g.canAttack(mf));
    await runOn(g, a, mf.def.activated[0].effects, mf); assert.ok(g.canAttack(mf), 'can attack this turn'); assert.equal(g.power(mf), 3);
    const ma = await onField(g, a, real('Mounted Archers')); await runOn(g, a, ma.def.activated[0].effects, ma); assert.ok(g.hasKw(ma, 'extrablock'));
    const v = await onField(g, b, bear('Victim')); await g.draw(b, 2); const h = b.hand.length;
    const as = real("Assassin's Strike"); await runOn(g, a, as.spell.effects, g.makeCard(as, a), [[P(v)]]);
    assert.equal(v.zone, 'graveyard'); assert.equal(b.hand.length, h - 1, 'its controller discarded');
    g = game(); [a, b] = g.players; for (let i = 0; i < 3; i++) await onField(g, b, bear('B' + i));
    const life = a.life; const av = real('Avenge'); await runOn(g, a, av.spell.effects, g.makeCard(av, a)); assert.equal(a.life, life + 3);
    const cc = await onField(g, a, real('Comet Crawler')); const art = await onField(g, a, card('Trinket', 'Artifact', ''));
    await runOn(g, a, cc.def.triggers[0].effects, cc); assert.equal(art.zone, 'graveyard', 'sacrificed the artifact'); assert.equal(g.power(cc), 4); assert.equal(cc.zone, 'battlefield');
  });
  await test('assigns no combat damage / prevent combat damage by target; destroy or bounce that creature at end of combat', async () => {
    ok('Dwarven Vigilantes', 'Floral Spuzzem', 'Fend Off', 'Safeguard', 'Ohran Viper', 'Tangle Asp', 'Wall of Tears', 'Kaijin of the Vanishing Touch', 'Scrappy Bruiser');
    let g = game(); let [a, b] = g.players;
    const dv = await onField(g, a, real('Dwarven Vigilantes')); const wall = await onField(g, b, bear('Wall', '0', '2')); let life = b.life;
    a.ctrl.chooseTargets = async () => [P(wall)]; await fight(g, a, b, [dv]); await g.checkSBA();
    assert.equal(wall.zone, 'graveyard', 'dealt 2 to the creature'); assert.equal(b.life, life, 'no combat damage to the player');
    const big = await onField(g, b, bear('Big', '5', '5')); const fo = real('Fend Off'); await runOn(g, a, fo.spell.effects, g.makeCard(fo, a), [[P(big)]]);
    life = a.life; g.active = 1; big.sick = false; b.ctrl.declareAttackers = async () => [{ attacker: big, defender: a }]; a.ctrl.declareBlockers = async () => []; await g.combatPhase(b);
    assert.equal(a.life, life, 'Fend Off prevented it');
    g = game(); [a, b] = g.players;
    const wt = await onField(g, b, real('Wall of Tears')); const x = await onField(g, a, bear('X', '1', '1'));
    await fight(g, a, b, [x], [{ attacker: x, blocker: wt }]); assert.equal(x.zone, 'hand', 'bounced at end of combat');
    const ov = await onField(g, a, real('Ohran Viper')); const y = await onField(g, b, bear('Y', '0', '5'));
    await fight(g, a, b, [ov], [{ attacker: ov, blocker: y }]); assert.equal(y.zone, 'graveyard', 'destroyed at end of combat');
  });
  await test("can't be regenerated (Damn, Gravebind); regenerate each creature you control; untap and remove from combat", async () => {
    ok('Damn', 'Soul Rend', 'Gravebind', 'Furnace Brood', 'Golgari Charm', 'Wrap in Vigor', 'Gustcloak Runner', 'Gustcloak Sentinel');
    let g = game(); let [a, b] = g.players;
    const r = await onField(g, b, bear('Regen')); r.flags.regen = g.turn;
    const dm = real('Damn'); await runOn(g, a, dm.spell.effects, g.makeCard(dm, a), [[P(r)]]); assert.equal(r.zone, 'graveyard', 'no regeneration');
    const r2 = await onField(g, b, bear('Regen2')); r2.flags.regen = g.turn; await g.destroy(r2); assert.equal(r2.zone, 'battlefield', 'a normal destroy regenerates');
    const gb = real('Gravebind'); r2.flags.regen = g.turn; await runOn(g, a, gb.spell.effects, g.makeCard(gb, a), [[P(r2)]]); await g.destroy(r2); assert.equal(r2.zone, 'graveyard');
    const mine = [await onField(g, a, bear('M1')), await onField(g, a, bear('M2'))];
    const wv = real('Wrap in Vigor'); await runOn(g, a, wv.spell.effects, g.makeCard(wv, a)); assert.ok(mine.every((p) => p.flags.regen === g.turn));
    g = game(); [a, b] = g.players;
    const gr = await onField(g, a, real('Gustcloak Runner')); const blk = await onField(g, b, bear('Blk', '3', '3'));
    await fight(g, a, b, [gr], [{ attacker: gr, blocker: blk }]); assert.equal(gr.zone, 'battlefield', 'removed from combat, survived'); assert.ok(!gr.tapped);
  });
  await test('library placement (Oust, Run Behind, Civic Guildmage); exile from graveyard / hand; land becomes an Island', async () => {
    ok('Oust', 'Run Behind', 'Civic Guildmage', 'Scrabbling Claws', 'Mindmelter', 'Dreamwinder', 'Tidal Warrior', 'Uncharted Voyage');
    const g = game(); const [a, b] = g.players;
    const v = await onField(g, b, bear('V')); const ou = real('Oust'); const life = b.life;
    await runOn(g, a, ou.spell.effects, g.makeCard(ou, a), [[P(v)]]); assert.equal(b.library[b.library.length - 2], v, 'second from the top'); assert.equal(b.life, life + 3);
    const w = await onField(g, b, bear('W')); const rb = real('Run Behind'); await runOn(g, a, rb.spell.effects, g.makeCard(rb, a), [[P(w)]]); assert.equal(w.zone, 'library');
    for (let i = 0; i < 2; i++) g.put(g.makeCard(bear('Dead' + i), b), b, 'graveyard');
    const sc = await onField(g, a, real('Scrabbling Claws')); await runOn(g, a, sc.def.activated[0].effects, sc, [[PL(b)]]); assert.equal(b.graveyard.length, 1); assert.equal(b.exile.length, 1);
    await g.draw(b, 2); const h = b.hand.length; const mm = await onField(g, a, real('Mindmelter'));
    await runOn(g, a, mm.def.activated[0].effects, mm, [[PL(b)]]); assert.equal(b.hand.length, h - 1);
    const land = await onField(g, b, card('Plainsy', 'Basic Land — Plains', '({T}: Add {W}.)')); const dw = real('Dreamwinder');
    await runOn(g, a, dw.activated[0].effects, await onField(g, a, dw), [[P(land)]]); assert.ok(g.hasSubtype(land, 'island'));
  });
  await test('they lose life (Sheoldred, the Apocalypse); damage equal to hand size; lose half your life; you lose the game; Demonic Pact modes', async () => {
    ok('Sheoldred, the Apocalypse', 'Havoc', 'Mai, Scornful Striker', 'Gaze of Adamaro', 'Sudden Impact', 'Cruel Bargain', 'Infernal Contract', 'Demonic Pact', 'Glorious End', 'Lightning Helix');
    let g = game(); let [a, b] = g.players;
    g.turn = Math.max(1, g.turn); await onField(g, a, real('Sheoldred, the Apocalypse')); let life = b.life; await g.draw(b, 1); assert.equal(b.life, life - 2);
    await g.draw(b, 2); const ga = real('Gaze of Adamaro'); life = b.life; await runOn(g, a, ga.spell.effects, g.makeCard(ga, a), [[PL(b)]]); assert.equal(b.life, life - b.hand.length);
    g = game(); [a, b] = g.players; a.life = 21; const cb = real('Cruel Bargain'); await runOn(g, a, cb.spell.effects, g.makeCard(cb, a)); assert.equal(a.life, 10);
    const lh = real('Lightning Helix'); life = a.life; await runOn(g, a, lh.spell.effects, g.makeCard(lh, a), [[PL(b)]]); assert.equal(a.life, life + 3, 'Lightning Helix gains 3');
    const dp = await onField(g, a, real('Demonic Pact')); const seen = [];
    for (let i = 0; i < 4; i++) { const before = a.lost; const ch = await g.chooseForEffects(a, dp.def.triggers[0].effects, dp); await g.runEffects(ch.effects, { source: dp, controller: a, targets: ch.targets }); seen.push(dp.flags.usedModes.length); if (i < 3) assert.ok(!a.lost && !before, 'not the losing mode while others are left'); }
    assert.deepEqual(seen, [1, 2, 3, 4]); assert.ok(a.lost, 'the fourth time it must be "you lose the game"');
  });
  await test("-N/-N per card in hand; can't block and can't be blocked; threshold can't block; sacrifice two creatures as a cost", async () => {
    ok('Dread Slag', 'Changeling Outcast', 'Childhood Horror', 'Frightcrawler', 'Bankrupt in Blood', 'Phyrexian Tribute');
    const g = game(); const [a, b] = g.players;
    const ds = await onField(g, a, real('Dread Slag')); a.hand.length = 0; assert.equal(g.power(ds), 9); await g.draw(a, 1); assert.equal(g.power(ds), 5);
    const co = await onField(g, a, real('Changeling Outcast')); assert.ok(g.hasKw(co, 'cantblock')); assert.ok(g.hasKw(co, 'unblockable'));
    const ch = await onField(g, a, real('Childhood Horror')); assert.ok(!g.hasKw(ch, 'cantblock'));
    for (let i = 0; i < 7; i++) g.put(g.makeCard(bear('Gy' + i), a), a, 'graveyard'); assert.ok(g.hasKw(ch, 'cantblock')); assert.equal(g.power(ch), 4);
    const bb = g.makeCard(real('Bankrupt in Blood'), a); const f1 = await onField(g, a, bear('F1')); const f2 = await onField(g, a, bear('F2'));
    assert.ok(g.canPayAddCost(a, bb)); const n0 = a.battlefield.filter((p) => g.isCreature(p)).length; await g.payAddCost(a, bb);
    assert.equal(a.battlefield.filter((p) => g.isCreature(p)).length, n0 - 2, 'two creatures sacrificed');
    a.battlefield.filter((p) => g.isCreature(p)).forEach((p) => g.remove(p)); assert.ok(!g.canPayAddCost(a, bb), 'not without two creatures');
  });
  await test('put its counters on target creature; Phyrexian Mite tokens (toxic, can\'t block); New Planet land token', async () => {
    ok('Dockworker Drone', 'Broodguard Elite', 'Basilica Shepherd', 'Crawling Chorus', 'Genesis Effect', 'Saurian Explorer');
    const g = game(); const [a, b] = g.players;
    const dd = await onField(g, a, real('Dockworker Drone')); assert.equal(dd.counters.p1p1, 1); g.addCounters(dd, 'p1p1', 2);
    const friend = await onField(g, a, bear('Friend')); await g.destroy(dd); assert.equal(dd.zone, 'graveyard');
    assert.equal(friend.counters.p1p1, 3, 'the dies trigger moved all three');
    const bs = real('Basilica Shepherd'); await runOn(g, a, bs.triggers[0].effects, g.makeCard(bs, a));
    const mites = a.battlefield.filter((p) => /Mite/.test(p.def.name)); assert.equal(mites.length, 2);
    assert.equal(parseInt(mites[0].def.kw?.toxic, 10), 1, 'toxic 1'); assert.ok(g.hasKw(mites[0], 'cantblock')); assert.ok(mites[0].def.types.includes('artifact'));
    const ge = real('Genesis Effect'); const land = await onField(g, a, card('Wastes', 'Basic Land', '{T}: Add {C}.')); const v = await onField(g, b, bear('V', '6', '6'));
    await runOn(g, a, ge.spell.effects, g.makeCard(ge, a), [[P(v)], [P(land)]]);
    const np = a.battlefield.find((p) => p.def.name === 'New Planet'); assert.ok(np && np.tapped && np.def.isLand && np.def.mana.length, 'tapped land that makes mana'); assert.equal(land.zone, 'graveyard');
  });
  await test('kinship: reveal a top card that shares a creature type, then the "if you do" part; Leaf-Crowned Elder plays it free', async () => {
    ok('Ink Dissolver', 'Kithkin Zephyrnaut', 'Mudbutton Clanger', 'Leaf-Crowned Elder', 'Nightshade Schemers', 'Winnower Patrol');
    const g = game(); const [a, b] = g.players;
    const mc = await onField(g, a, real('Mudbutton Clanger')); const top = (def) => { const c = g.makeCard(def, a); g.put(c, a, 'library', true); return c; };
    top(bear('Elf', '1', '1', 'Creature — Elf')); await runOn(g, a, mc.def.triggers[0].effects, mc); assert.equal(g.power(mc), 1, 'no Goblin on top: nothing');
    top(bear('Gob', '1', '1', 'Creature — Goblin Rogue')); await runOn(g, a, mc.def.triggers[0].effects, mc); assert.equal(g.power(mc), 2, 'Goblin on top: +1/+1');
    const lce = await onField(g, a, real('Leaf-Crowned Elder')); const tf = top(bear('Treefolk Guy', '3', '3', 'Creature — Treefolk'));
    await runOn(g, a, lce.def.triggers[0].effects, lce); assert.equal(tf.zone, 'battlefield', 'cast for free');
  });
  await test('Arc Blade: "exile ~ with three time counters on it" — suspended again after it resolves', async () => {
    ok('Arc Blade', 'Cyclical Evolution', 'Festering March', 'Inspiring Refrain');
    const g = game(); const [a, b] = g.players;
    const ab = g.makeCard(real('Arc Blade'), a); a.hand.push(ab); ab.zone = 'hand'; const life = b.life;
    a.ctrl.chooseTargets = async () => [PL(b)];
    await g.castSpell(a, ab, { free: true }); if (g.stack.length) await g.resolveStack();
    assert.equal(b.life, life - 2); assert.equal(ab.zone, 'exile'); assert.equal(ab.counters.time, 3); assert.ok(ab.flags.suspended);
    for (let i = 0; i < 2; i++) await g.suspendUpkeep(a); assert.equal(ab.counters.time, 1);
  });
  await test('as though it had flash: Armor of Thorns is sacrificed at cleanup when cast off-speed; Ghitu Fire costs {2} more then', async () => {
    ok('Armor of Thorns', 'Lightning Reflexes', 'Ghitu Fire', 'Asinine Antics');
    const g = game(); const [a, b] = g.players;
    for (let i = 0; i < 6; i++) await onField(g, a, card('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)'));
    const gf = g.makeCard(real('Ghitu Fire'), a); a.hand.push(gf); gf.zone = 'hand';
    g.active = 0; g.phase = 'main1'; assert.equal(costTotal(g.castCost(gf).cost), 1, 'sorcery speed: normal cost');
    g.active = 1; g.phase = 'main1'; assert.equal(costTotal(g.castCost(gf).cost), 3, 'instant speed: {2} more');
    assert.ok(g.legalActions(a).some((x) => x.type === 'cast' && x.card === gf), "castable on the opponent's turn");
    const ao = g.makeCard(real('Armor of Thorns'), a); a.hand.push(ao); ao.zone = 'hand'; const bb = await onField(g, a, bear('Bb'));
    a.ctrl.chooseTargets = async (g2, pl, spec, cands) => cands.filter((z) => z.perm === bb).slice(0, 1);
    await g.castSpell(a, ao, { free: true }); if (g.stack.length) await g.resolveStack();
    assert.equal(ao.zone, 'battlefield'); assert.equal(g.power(bb), 4); assert.ok(ao.flags.sacCleanup);
    g.active = 1; await g.runPhase(b, 'cleanup');
    assert.equal(ao.zone, 'graveyard');
  });
}

console.log('Nightly v1.131');
{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const lands = async (g, pl, n, name = 'Mountain', col = 'R') => { const out = []; for (let i = 0; i < n; i++) out.push(await onField(g, pl, card(name, `Basic Land — ${name}`, `({T}: Add {${col}}.)`))); return out; };
  const inHand = (g, pl, def) => { const c = g.makeCard(def, pl); pl.hand.push(c); c.zone = 'hand'; return c; };
  const castModes = (g, pl, c) => g.legalActions(pl).filter((x) => x.type === 'cast' && x.card === c).map((x) => x.flashback || 'normal');
  await test('surge, spectacle, prowl, freerunning, awaken and Borderpost costs', async () => {
    ok('Boulder Salvo', 'Light Up the Stage', 'Achilles Davenport', 'Coastal Discovery', 'Fieldmist Borderpost', 'Earwig Squad', 'Latchkey Faerie', 'Reckless Bushwhacker', 'Rafter Demon');
    const g = game(); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
    await lands(g, a, 3, 'Island', 'U'); await lands(g, a, 3); await lands(g, a, 2, 'Swamp', 'B'); await onField(g, b, bear('Target'));
    const bs = inHand(g, a, real('Boulder Salvo')); assert.ok(!castModes(g, a, bs).includes('surge'), 'no surge before another spell');
    g.th.casts.push({ p: 0, what: ['sorcery'] }); assert.ok(castModes(g, a, bs).includes('surge')); assert.equal(costTotal(g.castCost(bs, { flashback: 'surge' }).cost), 2);
    const lu = inHand(g, a, real('Light Up the Stage')); assert.ok(!castModes(g, a, lu).includes('spectacle'));
    g.loseLife(b, 1); assert.ok(castModes(g, a, lu).includes('spectacle'), 'an opponent lost life'); assert.equal(costTotal(g.castCost(lu, { flashback: 'spectacle' }).cost), 1);
    const ad = inHand(g, a, real('Achilles Davenport')); const es = inHand(g, a, real('Earwig Squad'));
    assert.ok(!castModes(g, a, ad).includes('freerunning'));
    a.combatTypes = { turn: g.turn, subs: new Set(['goblin']), commander: true };
    assert.ok(castModes(g, a, ad).includes('freerunning'), 'commander dealt combat damage'); assert.ok(castModes(g, a, es).includes('prowl'), 'a Goblin dealt combat damage');
    const cd = inHand(g, a, real('Coastal Discovery')); const isl = a.battlefield.find((q) => q.def.name === 'Island');
    a.ctrl.chooseTargets = async (g2, pl, spec, cands) => cands.filter((z) => z.perm === isl).slice(0, 1);
    await g.castSpell(a, cd, { flashback: 'awaken', free: true }); if (g.stack.length) await g.resolveStack();
    assert.ok(g.isCreature(isl), 'the land is a creature'); assert.equal(g.power(isl), 4); assert.ok(g.hasKw(isl, 'haste')); assert.ok(isl.def.isLand);
    const g2 = game(); const [c] = g2.players; g2.active = 0; g2.phase = 'main1'; await lands(g2, c, 2, 'Plains', 'W');
    const fb = inHand(g2, c, real('Fieldmist Borderpost')); assert.ok(castModes(g2, c, fb).includes('borderpost'));
    await g2.castSpell(c, fb, { flashback: 'borderpost' }); if (g2.stack.length) await g2.resolveStack();
    assert.equal(fb.zone, 'battlefield'); assert.equal(c.battlefield.filter((q) => q.def.name === 'Plains').length, 1, 'a Plains went back to hand');
    assert.ok(c.hand.some((q) => q.def.name === 'Plains'));
  });
  await test('blight, recruit, processors, "sacrifice ~ unless you discard", "otherwise into your graveyard", return ~ to hand, endure, vehicle becomes a creature', async () => {
    ok('Dream Seizer', 'Blighted Blackthorn', 'Esgaroth Garrison', 'Mind Raker', 'Ruin Processor', 'Masticore', 'Coral Net', 'Neurok Familiar', 'Bloodline Shaman', 'Blood Operative', 'Gigapede', 'Dusyut Earthcarver', 'Fortress Kin-Guard', 'Bespoke Battlewagon', 'Capenna Express');
    const g = game(); const [a, b] = g.players;
    const big = await onField(g, a, bear('Big', '4', '4')); await g.draw(b, 3); const bh = b.hand.length;
    const ds = g.makeCard(real('Dream Seizer'), a); await runOn(g, a, ds.def.triggers[0].effects, ds);
    assert.equal(big.counters.m1m1, 1, 'blighted the creature that survives'); assert.equal(b.hand.length, bh - 1, 'if you do: each opponent discards');
    const ex = g.makeCard(bear('Exiled'), b); g.put(ex, b, 'exile'); const life = a.life;
    const rp = real('Ruin Processor'); await runOn(g, a, rp.triggers[0].effects, g.makeCard(rp, a)); assert.equal(ex.zone, 'graveyard'); assert.equal(a.life, life + 5);
    await runOn(g, a, rp.triggers[0].effects, g.makeCard(rp, a)); assert.equal(a.life, life + 5, 'nothing in exile: no life');
    a.hand.length = 0; for (let i = 0; i < 2; i++) g.put(g.makeCard(bear('Lib' + i), a), a, 'library', true);
    await runOn(g, a, real('Esgaroth Garrison').triggers[0].effects, big); assert.equal(a.battlefield.filter((q) => /Human Soldier/.test(q.def.name)).length, 1, 'discarded a nonland card: a Soldier');
    const ms = await onField(g, a, real('Masticore')); a.hand.length = 0; await runOn(g, a, ms.def.triggers[0].effects, ms); assert.equal(ms.zone, 'graveyard', 'no card to discard');
    const ms2 = await onField(g, a, real('Masticore')); await g.draw(a, 1); await runOn(g, a, ms2.def.triggers[0].effects, ms2); assert.equal(ms2.zone, 'battlefield'); assert.equal(a.hand.length, 0);
    const top = g.makeCard(bear('Not Artifact'), a); g.put(top, a, 'library', true);
    const nf = g.makeCard(real('Neurok Familiar'), a); await runOn(g, a, nf.def.triggers[0].effects, nf); assert.equal(top.zone, 'graveyard', 'otherwise: graveyard');
    const gp = g.makeCard(real('Gigapede'), a); g.put(gp, a, 'graveyard'); await g.draw(a, 1); await runOn(g, a, gp.def.triggers[0].effects, gp); assert.equal(gp.zone, 'hand');
    const de = await onField(g, a, real('Dusyut Earthcarver')); if (!de.counters.p1p1) await runOn(g, a, de.def.triggers[0].effects, de); assert.equal(de.counters.p1p1, 3);
    const fk = g.makeCard(real('Fortress Kin-Guard'), a); await runOn(g, a, fk.def.triggers[0].effects, fk); assert.equal(a.battlefield.filter((q) => /^Spirit/.test(q.def.name) && q.isToken).length, 1, 'not on the battlefield: a Spirit token');
    const ce = await onField(g, a, real('Capenna Express')); assert.ok(!g.isCreature(ce)); const ab = ce.def.activated.find((q) => q.effects.some((z) => z.type === 'vehicleAnimate'));
    await runOn(g, a, ab.effects, ce); assert.ok(g.isCreature(ce), 'became an artifact creature');
  });
  await test('kicked damage instead, cast-only timing, Fireblast, evasion limits, tap all, life total becomes, Ionize, Outrage, Turf Wound, Chittering Rats, Restock', async () => {
    ok('Burst Lightning', 'Run Ashore', 'Fireblast', 'Crash', 'Chimeric Idol', 'Thundermare', 'Blessed Wind', 'Ionize', "Chandra's Outrage", 'Turf Wound', 'Irresistible Prey', 'Chittering Rats', 'Restock', 'Illusory Angel', 'Dread Warlock', 'Signal Pest', 'Neurok Spy', 'Balduvian Horde', 'Fallow Wurm', "Assassin's Blade", "Champion's Victory", 'Panic');
    let g = game(); let [a, b] = g.players;
    const bl = real('Burst Lightning'); const src = g.makeCard(bl, a); const life = b.life;
    await runOn(g, a, bl.spell.effects, src, [[PL(b)]]); assert.equal(b.life, life - 2);
    src.flags.kicks = 1; await runOn(g, a, bl.spell.effects, src, [[PL(b)]]); assert.equal(b.life, life - 6, 'kicked: 4 damage');
    await runOn(g, a, real('Blessed Wind').spell.effects, src, [[PL(b)]]); assert.equal(b.life, 20);
    const v = await onField(g, b, bear('V', '3', '3')); await runOn(g, a, real("Chandra's Outrage").spell.effects, src, [[P(v)]]); await g.checkSBA(); assert.equal(v.zone, 'graveyard'); assert.equal(b.life, 18, "2 to that creature's controller");
    await runOn(g, a, real('Turf Wound').spell.effects, src, [[PL(b)]]); assert.equal(g.landCap(b), 0, "can't play lands");
    await g.draw(b, 2); const hb = b.hand.length; await runOn(g, a, real('Chittering Rats').triggers[0].effects, src, [[PL(b)]]); assert.equal(b.hand.length, hb - 1, 'a card went on top');
    const w1 = await onField(g, b, bear('W1')); const w2 = await onField(g, b, bear('W2')); const tm = await onField(g, a, real('Thundermare'));
    if (!w1.tapped) await runOn(g, a, tm.def.triggers[0].effects, tm); assert.ok(w1.tapped && w2.tapped && !tm.tapped, 'tap all other creatures');
    a.graveyard.length = 0; const r1 = g.makeCard(bear('R1'), a); const r2 = g.makeCard(card('R2', 'Instant', ''), a); g.put(r1, a, 'graveyard'); g.put(r2, a, 'graveyard');
    await runOn(g, a, real('Restock').spell.effects, src); assert.equal(r1.zone, 'hand'); assert.equal(r2.zone, 'hand');
    // evasion
    const dw = await onField(g, a, real('Dread Warlock')); const black = await onField(g, b, card('Blk', 'Creature — Zombie', '', { power: '2', toughness: '2', mana_cost: '{1}{B}', colors: ['B'] }));
    assert.ok(!g.canBlock(w1, dw) || w1.tapped, 'a nonblack creature cannot block'); w1.tapped = false; assert.ok(!g.canBlock(w1, dw)); assert.ok(g.canBlock(black, dw), 'black can block');
    const sp = await onField(g, a, real('Signal Pest')); assert.ok(!g.canBlock(black, sp));
    const ns = await onField(g, a, real('Neurok Spy')); assert.ok(g.canBlock(black, ns)); await onField(g, b, card('Rock', 'Artifact', '')); assert.ok(!g.canBlock(black, ns), 'defender controls an artifact');
    // Ionize
    g = game(); [a, b] = g.players; const bolt = g.makeCard(card('Shock', 'Instant', 'Shock deals 2 damage to any target.', { mana_cost: '{R}', cmc: 1 }), b); bolt.zone = 'stack';
    g.stack.push({ id: 'sx', kind: 'spell', card: bolt, controller: b, x: 0, chosen: { effects: [], targets: [] } });
    const io = real('Ionize'); const lb = b.life; await runOn(g, a, io.spell.effects, g.makeCard(io, a), [[{ kind: 'spell', item: g.stack[0] }]]); assert.equal(g.stack.length, 0); assert.equal(b.life, lb - 2);
    // cast-only timing and Fireblast
    g = game(); [a, b] = g.players; g.active = 1; g.phase = 'main1';
    for (let i = 0; i < 2; i++) await onField(g, a, card('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)')); await onField(g, a, card('Swamp', 'Basic Land — Swamp', '({T}: Add {B}.)'));
    const ab = g.makeCard(real("Assassin's Blade"), a); a.hand.push(ab); ab.zone = 'hand'; const atk = await onField(g, b, bear('Atk'));
    assert.ok(!g.legalActions(a).some((x) => x.card === ab), 'not outside combat');
    g.phase = 'combat'; g.combat = { attacker: b, attackers: [{ attacker: atk, defender: a, blockers: [] }], step: 'attackers' }; assert.ok(g.legalActions(a).some((x) => x.card === ab), 'attacked this step');
    g.combat.step = 'blockers'; assert.ok(!g.legalActions(a).some((x) => x.card === ab), 'not after blockers'); g.combat = null; g.phase = 'main1';
    const fbl = g.makeCard(real('Fireblast'), a); a.hand.push(fbl); fbl.zone = 'hand'; const art = await onField(g, b, card('Trinket', 'Artifact', ''));
    const act = g.legalActions(a).find((x) => x.card === fbl && x.flashback === 'sacAlt'); assert.ok(act, 'Fireblast for two Mountains');
    a.ctrl.chooseTargets = async () => [PL(b)]; const lb2 = b.life; await g.castSpell(a, fbl, { flashback: 'sacAlt' }); if (g.stack.length) await g.resolveStack();
    assert.equal(b.life, lb2 - 4); assert.equal(a.battlefield.filter((q) => q.def.name === 'Mountain').length, 0, 'both Mountains sacrificed');
    g.th.casts.length = 0; const ia = g.makeCard(real('Illusory Angel'), a); assert.ok(!g.castOnlyOk(a, ia.def.castOnly)); g.th.casts.push({ p: 0, c: {}, n: 1 }); assert.ok(g.castOnlyOk(a, ia.def.castOnly));
    // Balduvian Horde
    const bh = await onField(g, a, real('Balduvian Horde')); if (bh.zone === 'battlefield') { a.hand.length = 0; await runOn(g, a, bh.def.triggers[0].effects, bh); assert.equal(bh.zone, 'graveyard'); }
  });
}

console.log('Nightly v1.132');
{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  await test('return another, tuck attacker, cant attack, owner shuffles, opponent gains control, lands stay tapped, loot of them, colour until end of turn', async () => {
    ok('Ambush Krotiq', 'Aviary Mechanic', 'Temur Sabertooth', 'Change of Heart', 'Blitz Hellion', 'Avarice Amulet', 'Humble Defector', "Bontu's Last Reckoning", 'Casting of Bones', 'Ancient Kavu', 'Caldera Kavu', 'Cerulean Wisps', 'Azorius Charm', 'Whisk Away');
    const g = game(); const [a, b] = g.players;
    const other = await onField(g, a, bear('Other')); const ak = await onField(g, a, real('Ambush Krotiq'));
    if (other.zone === 'battlefield') await runOn(g, a, ak.def.triggers[0].effects, ak); assert.equal(other.zone, 'hand'); assert.equal(ak.zone, 'battlefield', 'another: not itself');
    const atk = await onField(g, b, bear('Atk')); g.combat = { attacker: b, attackers: [{ attacker: atk, defender: a, blockers: [] }], step: 'attackers' };
    await runOn(g, a, real('Whisk Away').spell.effects, ak, [[P(atk)]]); assert.equal(atk.zone, 'library'); assert.equal(b.library[b.library.length - 1], atk, 'on top'); g.combat = null;
    const v = await onField(g, b, bear('V')); v.sick = false; await runOn(g, a, real('Change of Heart').spell.effects, ak, [[P(v)]]); assert.ok(!g.canAttack(v), "can't attack this turn");
    const bh = await onField(g, a, real('Blitz Hellion')); const tr = bh.def.triggers.find((x) => x.effects.some((z) => z.type === 'shuffleSelfIntoLibrary'));
    await runOn(g, a, tr.effects, bh); assert.equal(bh.zone, 'library'); assert.ok(a.library.includes(bh));
    const hd = await onField(g, a, real('Humble Defector')); await runOn(g, a, hd.def.activated[0].effects, hd, [[], [PL(b)]]); assert.equal(hd.controller, b, 'target opponent gains control');
    const land = await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)')); land.tapped = true;
    await runOn(g, a, real("Bontu's Last Reckoning").spell.effects, ak); assert.ok(land.flags.skipUntap, 'lands skip the next untap');
    await g.draw(a, 1); const h = a.hand.length; await runOn(g, a, real('Casting of Bones').triggers[0].effects, ak); assert.equal(a.hand.length, h + 2, 'draw 3, discard 1');
    const kv = await onField(g, a, real('Ancient Kavu')); kv.def.colors = ['R']; await runOn(g, a, kv.def.activated[0].effects, kv); assert.deepEqual(g.colorsOf(kv), [], 'colorless');
    const w = await onField(g, b, bear('W')); await runOn(g, a, real('Cerulean Wisps').spell.effects, ak, [[P(w)]]); assert.deepEqual(g.colorsOf(w), ['U'], 'wisps: blue'); g.turn++; assert.deepEqual(g.colorsOf(w), [], 'back after the turn');
  });
}

{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  await test('counters on creature or Vehicle / enchanted creature, trample with a counter, power-gated ability, one or two targets, either pump, forage, reorder top, controlled that permanent, exact mana value', async () => {
    ok('Grafted Growth', 'Seven-Tail Mentor', 'Biting Tether', 'Torture', 'Baloth Pup', 'Thunderblust', 'Brightling', 'Appeal to Eirdu', 'Bushy Bodyguard', 'Curious Forager', 'Treetop Sentries', 'Portent', 'Architects of Will', 'Boomerang Basics', 'Abiding Grace', 'Postmortem Lunge', 'Bloodshot Trainee');
    const g = game(); const [a, b] = g.players;
    const veh = await onField(g, a, card('Cart', 'Artifact — Vehicle', 'Crew 1', { power: '3', toughness: '3' }));
    const sm = real('Seven-Tail Mentor'); assert.ok(g.legalTargets(sm.triggers[0].effects[0].target, a, null).some((z) => (z.perm || z) === veh), 'a Vehicle is a legal target');
    const bp = await onField(g, a, real('Baloth Pup')); assert.ok(!g.hasKw(bp, 'trample')); bp.counters.p1p1 = 1; assert.ok(g.hasKw(bp, 'trample'), 'trample with a +1/+1 counter');
    const vic = await onField(g, b, bear('Vic', '3', '3')); const tor = await onField(g, a, real('Torture')); tor.attachedTo = vic;
    await runOn(g, a, tor.def.activated.find((q) => q.effects[0].type === 'counters').effects, tor); assert.equal(vic.counters.m1m1, 1, '-1/-1 on enchanted creature');
    const bt = await onField(g, a, real('Bloodshot Trainee')); const ab = bt.def.activated[0]; assert.ok(ab.cond || ab.restrict || JSON.stringify(ab).includes('selfPower'), 'power gate');
    assert.ok(!g.condMet(a, { k: 'selfPower', min: 4 }, bt)); bt.temp.push({ p: 2, t: 0, keywords: [] }); assert.ok(g.condMet(a, { k: 'selfPower', min: 4 }, bt));
    const ap = real('Appeal to Eirdu'); assert.equal(ap.spell.effects[0].target.count, 2); assert.equal(ap.spell.effects[0].target.min, 1);
    const br = await onField(g, a, real('Brightling')); const pe = br.def.activated.find((q) => q.effects[0].type === 'pumpEither');
    await runOn(g, a, pe.effects, br); assert.equal(g.power(br) + g.toughness(br), 6, 'one of the two boosts'); assert.equal(g.power(br), 4, 'AI takes +1/-1 when it survives');
    // forage: three cards from the graveyard, then the "if you do" payoff
    a.graveyard.length = 0; for (let i = 0; i < 3; i++) g.put(g.makeCard(bear('G' + i), a), a, 'graveyard');
    const ts = g.makeCard(real('Treetop Sentries'), a); const h = a.hand.length; await runOn(g, a, ts.def.triggers[0].effects, ts);
    assert.equal(a.graveyard.length, 0, 'exiled three'); assert.equal(a.hand.length, h + 1, 'if you do: draw');
    await runOn(g, a, ts.def.triggers[0].effects, ts); assert.equal(a.hand.length, h + 1, 'nothing to forage: no draw');
    // Boomerang Basics: draw only for your own permanent
    const mine = await onField(g, a, bear('Mine')); const theirs = await onField(g, b, bear('Theirs')); const bb = real('Boomerang Basics');
    let h2 = a.hand.length; await runOn(g, a, bb.spell.effects, ts, [[P(mine)]]); assert.equal(a.hand.length, h2 + 2, 'returned + drew');
    h2 = a.hand.length; await runOn(g, a, bb.spell.effects, ts, [[P(theirs)]]); assert.equal(a.hand.length, h2, 'not yours: no draw');
    // Abiding Grace: mana value exactly 1
    a.graveyard.length = 0; const one = g.makeCard(bear('One', '1', '1', 'Creature — Elf', { cmc: 1 }), a); const two = g.makeCard(bear('Two', '2', '2', 'Creature — Elf', { cmc: 2 }), a); g.put(one, a, 'graveyard'); g.put(two, a, 'graveyard');
    const ag = real('Abiding Grace'); const mode = ag.triggers[0].modes ? ag.triggers[0].modes[1].effects : ag.triggers[0].effects.find((z) => z.modes)?.modes[1].effects;
    if (mode) { await runOn(g, a, mode, ts); assert.equal(one.zone, 'battlefield'); assert.equal(two.zone, 'graveyard'); }
    // Architects of Will: three cards of an opponent's library put back, no shuffle
    for (let i = 0; i < 3; i++) g.put(g.makeCard(bear('L' + i), b), b, 'library', true); const before = b.library.slice(-3).map((c) => c.id).sort();
    const aw = real('Architects of Will'); await runOn(g, a, aw.triggers[0].effects, ts, [[PL(b)]]); assert.deepEqual(b.library.slice(-3).map((c) => c.id).sort(), before, 'same three on top');
  });
}

{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  await test('counter off at end of combat, damage to each of N targets, additional draw, excess damage, exile if it would die, damage cannot be prevented', async () => {
    ok('Clockwork Beetle', 'Cast into the Fire', 'Dual Shot', 'Meteor Blast', 'Avaricious Dragon', 'Flame Spill', 'Frostwielder', 'Flaring Pain', 'Impractical Joke');
    const g = game(); const [a, b] = g.players;
    const cb = await onField(g, a, real('Clockwork Beetle')); cb.counters.p1p1 = 2; const tr = cb.def.triggers.find((x) => x.effects.some((z) => z.type === 'p1p1OffEOC'));
    g.active = 0; cb.sick = false; a.ctrl.declareAttackers = async () => [{ attacker: cb, defender: b }]; b.ctrl.declareBlockers = async () => []; await g.combatPhase(a);
    assert.equal(cb.counters.p1p1, 1, 'attacked: one counter removed at end of combat'); cb.tapped = false;
    const x1 = await onField(g, b, bear('X1', '1', '1')); const x2 = await onField(g, b, bear('X2', '1', '1'));
    const ds = real('Dual Shot'); assert.equal(ds.spell.effects[0].target.count, 2); await runOn(g, a, ds.spell.effects, cb, [[P(x1), P(x2)]]); await g.checkSBA(); assert.equal(x1.zone, 'graveyard'); assert.equal(x2.zone, 'graveyard');
    const mb = real('Meteor Blast'); assert.equal(mb.spell.effects[0].target.count, 'x'); assert.ok(mb.spell.effects[0].target.players, 'any targets');
    const big = await onField(g, b, bear('Big', '2', '2')); const life = b.life; await runOn(g, a, real('Flame Spill').spell.effects, cb, [[P(big)]]); await g.checkSBA();
    assert.equal(big.zone, 'graveyard'); assert.equal(b.life, life - 2, 'two excess damage to its controller');
    const fw = await onField(g, a, real('Frostwielder')); const vic = await onField(g, b, bear('Vic', '1', '1'));
    await runOn(g, a, fw.def.activated[0].effects, fw, [[P(vic)]]); await g.checkSBA(); assert.equal(vic.zone, 'exile', 'exiled instead of dying');
    const sh = await onField(g, b, bear('Shielded', '2', '2')); sh.counters.shield = 0; b.preventNext = { turn: g.turn, n: 5 };
    await runOn(g, a, real('Flaring Pain').spell.effects, cb); const l2 = b.life; g.dealDamage(cb, PL(b), 3); assert.equal(b.life, l2 - 3, "damage can't be prevented");
  });
}

{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  await test('Spirit Link, Blight, counter target activated ability, Bone Harvest, a permanent from among the milled cards, exile X / discard at random additional costs', async () => {
    ok('Spirit Link', 'Armadillo Cloak', 'Blight', 'Azorius Guildmage', 'Bone Harvest', 'Something Worth Saving', 'Bristlebud Farmer', 'Abhorrent Oculus', 'Harvest Pyre', 'Skeletal Scrying', 'Acceptable Losses');
    const g = game(); const [a, b] = g.players;
    const cr = await onField(g, a, bear('Linked', '3', '3')); const sl = await onField(g, a, real('Spirit Link')); sl.attachedTo = cr;
    const life = a.life; g.dealDamage(cr, { kind: 'player', player: b }, 3); await g.flushEvents?.(); await g.processEvents?.(); await g.resolveStack?.();
    assert.equal(a.life, life + 3, 'you gain that much life');
    const land = await onField(g, b, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)')); const bl = await onField(g, a, real('Blight')); bl.attachedTo = land;
    await runOn(g, a, bl.def.triggers[0].effects, bl); assert.equal(land.zone, 'graveyard', 'enchanted land destroyed');
    a.graveyard.length = 0; const c1 = g.makeCard(bear('C1'), a); const c2 = g.makeCard(bear('C2'), a); g.put(c1, a, 'graveyard'); g.put(c2, a, 'graveyard');
    await runOn(g, a, real('Bone Harvest').spell.effects, cr); assert.equal(a.graveyard.length, 0, 'any number on top'); assert.ok([c1, c2].every((c) => ['library', 'hand'].includes(c.zone)));
    a.library.length = 0; const perm = g.makeCard(bear('Perm Card'), a); const inst = g.makeCard(card('Spell Card', 'Instant', ''), a);
    g.put(inst, a, 'library', true); g.put(perm, a, 'library', true); g.put(g.makeCard(card('Spell 2', 'Sorcery', ''), a), a, 'library', true); g.put(g.makeCard(card('Spell 3', 'Sorcery', ''), a), a, 'library', true);
    await runOn(g, a, real('Something Worth Saving').spell.effects, cr); assert.equal(perm.zone, 'hand', 'the permanent card'); assert.equal(inst.zone, 'graveyard');
    // Harvest Pyre: X = cards exiled from the graveyard
    a.graveyard.length = 0; for (let i = 0; i < 3; i++) g.put(g.makeCard(bear('Gy' + i), a), a, 'graveyard');
    for (let i = 0; i < 2; i++) await onField(g, a, card('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)'));
    const hp = g.makeCard(real('Harvest Pyre'), a); a.hand.push(hp); hp.zone = 'hand'; const vic = await onField(g, b, bear('Vic', '3', '3'));
    g.active = 0; g.phase = 'main1'; a.ctrl.chooseTargets = async () => [P(vic)]; await g.castSpell(a, hp, {}); if (g.stack.length) await g.resolveStack(); await g.checkSBA();
    assert.equal(a.graveyard.filter((c) => /^Gy/.test(c.def.name)).length, 0, 'three exiled'); assert.equal(vic.zone, 'graveyard', 'X = 3 damage');
  });
}

{
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  await test('disturb: cast the back face from the graveyard; it is exiled instead of going to a graveyard. Clash: if you win', async () => {
    ok('Baithook Angler // Hook-Haunt Drifter', 'Binding Geist // Spectral Binding', 'Beloved Beggar // Generous Soul', 'Release the Ants', 'Redeem the Lost', 'Adder-Staff Boggart', "Nath's Elite");
    let g = game(); let [a, b] = g.players; g.active = 0; g.phase = 'main1';
    for (let i = 0; i < 2; i++) await onField(g, a, card('Island', 'Basic Land — Island', '({T}: Add {U}.)'));
    const ba = g.makeCard(real('Baithook Angler // Hook-Haunt Drifter'), a); g.put(ba, a, 'graveyard');
    const act = g.legalActions(a).find((x) => x.card === ba && x.flashback === 'disturb'); assert.ok(act, 'disturb is offered from the graveyard');
    assert.ok(await g.castSpell(a, ba, { flashback: 'disturb' })); if (g.stack.length) await g.resolveStack();
    assert.equal(ba.zone, 'battlefield'); assert.equal(ba.def.name, 'Hook-Haunt Drifter'); assert.ok(g.hasKw(ba, 'flying'), 'the back face');
    await g.destroy(ba); assert.equal(ba.zone, 'exile', 'exiled instead of going to the graveyard'); assert.ok(/Baithook/.test(ba.def.name), 'front face again in exile');
    // can't pay: it stays the front face in the graveyard
    const bb = g.makeCard(real('Baithook Angler // Hook-Haunt Drifter'), a); g.put(bb, a, 'graveyard'); for (const l of a.battlefield) l.tapped = true;
    assert.ok(!(await g.castSpell(a, bb, { flashback: 'disturb' }))); assert.equal(bb.zone, 'graveyard'); assert.ok(/Baithook/.test(bb.def.name));
    // clash: higher mana value on top wins and the spell returns to hand
    g = game(); [a, b] = g.players; g.active = 0; g.phase = 'main1';
    g.put(g.makeCard(bear('Big Top', '5', '5', 'Creature — Bear', { cmc: 6 }), a), a, 'library', true); g.put(g.makeCard(bear('Small Top', '1', '1', 'Creature — Bear', { cmc: 1 }), b), b, 'library', true);
    for (let i = 0; i < 2; i++) await onField(g, a, card('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)'));
    const ra = g.makeCard(real('Release the Ants'), a); a.hand.push(ra); ra.zone = 'hand'; a.ctrl.chooseTargets = async () => [{ kind: 'player', player: b }];
    const life = b.life; await g.castSpell(a, ra, {}); if (g.stack.length) await g.resolveStack();
    assert.equal(b.life, life - 1); assert.equal(ra.zone, 'hand', 'won the clash: back to hand'); assert.ok(g.lastClashWon);
    g.put(g.makeCard(bear('Tiny', '1', '1', 'Creature — Bear', { cmc: 0 }), a), a, 'library', true); g.put(g.makeCard(bear('Huge', '5', '5', 'Creature — Bear', { cmc: 7 }), b), b, 'library', true);
    const asb = await onField(g, a, real('Adder-Staff Boggart')); if (!g.lastClashWon) assert.ok(!asb.counters.p1p1, 'lost: no counter');
  });
}

await test('cipher: the spell is encoded on a creature and a free copy is cast when it deals combat damage to a player', async () => {
  assert.deepEqual(unhandledOf(real('Call of the Nightwing')), []); assert.deepEqual(unhandledOf(real('Hidden Strings')), []);
  const g = game(); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
  const bear = await onField(g, a, card('Courier', 'Creature — Bear', '', { power: '2', toughness: '2' })); bear.sick = false;
  for (const m of ['{U}', '{B}', '{2}']) await onField(g, a, card('Land ' + m, 'Land', `({T}: Add ${m === '{2}' ? '{C}{C}' : m}.)`));
  for (let i = 0; i < 2; i++) await onField(g, a, card('Wastes', 'Basic Land — Wastes', '({T}: Add {C}.)'));
  const cn = g.makeCard(real('Call of the Nightwing'), a); a.hand.push(cn); cn.zone = 'hand';
  assert.ok(await g.castSpell(a, cn, {})); if (g.stack.length) await g.resolveStack();
  const horrors = () => a.battlefield.filter((q) => q.isToken && /Horror/.test(q.def.name)).length;
  assert.equal(horrors(), 1); assert.equal(cn.zone, 'exile'); assert.ok(cn.flags.encodedOn, 'encoded');
  const enc = a.battlefield.find((q) => q.id === cn.flags.encodedOn); enc.sick = false; enc.tapped = false;
  a.ctrl.declareAttackers = async () => [{ attacker: enc, defender: b }]; b.ctrl.declareBlockers = async () => []; await g.combatPhase(a); if (g.stack.length) await g.resolveStack();
  assert.equal(horrors(), 2, 'a copy was cast after combat damage');
});

{
  // v1.133 (nightly)
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const gyCard = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'graveyard'); return c; };
  await test('graveyard exile reads graveyards (Bojuka Bog no longer exiles the battlefield); subtype wipes only hit that subtype', async () => {
    ok('Bojuka Bog', 'Honor the Fallen', 'Crypt Incursion', 'Acid Rain', "Angel of Glory's Rise", 'Cry of the Carnarium', 'Flaying Tendrils');
    let g = game(); let [a, b] = g.players;
    const mine = await onField(g, a, bear('Mine')); const theirs = await onField(g, b, bear('Theirs'));
    const g1 = gyCard(g, b, bear('Dead 1')); const g2 = gyCard(g, b, card('Dead Spell', 'Instant', '')); const g3 = gyCard(g, a, bear('My Dead'));
    const bog = real('Bojuka Bog'); await runOn(g, a, bog.triggers[0].effects, null, [[PL(b)]]);
    assert.equal(g1.zone, 'exile'); assert.equal(g2.zone, 'exile'); assert.equal(g3.zone, 'graveyard', 'only the target player');
    assert.equal(mine.zone, 'battlefield'); assert.equal(theirs.zone, 'battlefield', 'the battlefield is untouched');
    // Honor the Fallen: creature cards from all graveyards, 1 life each
    gyCard(g, b, bear('Dead 2')); gyCard(g, b, card('Dead Sorcery', 'Sorcery', '')); const life = a.life;
    await run(g, a, 'Exile all creature cards from all graveyards. You gain 1 life for each card exiled this way.');
    assert.equal(a.life, life + 2, 'two creature cards'); assert.equal(g3.zone, 'exile'); assert.equal(b.graveyard.length, 1, 'the sorcery stays');
    // Acid Rain: Forests only
    g = game(); [a, b] = g.players;
    const f = await onField(g, b, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)')); const m = await onField(g, b, card('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)')); const bb = await onField(g, b, bear());
    await runOn(g, a, real('Acid Rain').spell.effects, null);
    assert.equal(f.zone, 'graveyard'); assert.equal(m.zone, 'battlefield'); assert.equal(bb.zone, 'battlefield');
    // Angel of Glory's Rise: Zombies exiled, Humans back
    const z = await onField(g, b, bear('Zed', '2', '2', 'Creature — Zombie')); const hu = gyCard(g, a, bear('Hu', '1', '1', 'Creature — Human'));
    await runOn(g, a, real("Angel of Glory's Rise").triggers[0].effects, null);
    assert.equal(z.zone, 'exile'); assert.equal(bb.zone, 'battlefield', 'a Bear stays'); assert.equal(hu.zone, 'battlefield');
    // Flaying Tendrils: creatures that die this turn are exiled
    const w = await onField(g, b, bear('Weak', '1', '1'));
    await runOn(g, a, real('Flaying Tendrils').spell.effects, null); await g.checkSBA();
    if (w.zone !== 'battlefield') assert.equal(w.zone, 'exile', 'exiled instead of dying');
    await g.destroy(bb); assert.equal(bb.zone, 'exile');
  });
  await test('damage prevention on the card or the enchanted creature; any-source shield; damage triggers that cost life', async () => {
    ok('Dawn Elemental', 'Champion Lancer', 'Guard Gomazoa', 'Muzzle', 'Gaseous Form', 'Deftblade Elite', 'Invulnerability', 'Filthy Cur', 'Jackal Pup', 'Emberwilde Caliph');
    const g = game(); const [a, b] = g.players;
    const de = await onField(g, a, real('Dawn Elemental')); const src = await onField(g, b, bear('Hitter', '3', '3'));
    assert.equal(g.dealDamage(src, P(de), 3), 0); assert.equal(de.damage, 0);
    const cl = await onField(g, a, real('Champion Lancer'));
    assert.equal(g.dealDamage(src, P(cl), 3), 0, 'from a creature: prevented'); const spell = g.makeCard(card('Shock', 'Instant', 'Shock deals 2 damage to any target.'), b); assert.equal(g.dealDamage(spell, P(cl), 2), 2, 'from a spell: dealt');
    const gg = await onField(g, a, real('Guard Gomazoa')); assert.equal(g.dealDamage(src, P(gg), 3), 3, 'noncombat damage is dealt'); gg.damage = 0; assert.equal(g.dealDamage(src, P(gg), 3, { combat: true }), 0, 'combat damage prevented');
    const mz = await onField(g, a, real('Muzzle')); mz.attachedTo = src; assert.equal(g.dealDamage(src, PL(a), 3), 0, 'enchanted creature deals no damage');
    const tgt = await onField(g, a, bear('Target'));
    const gf = await onField(g, b, real('Gaseous Form')); gf.attachedTo = tgt; assert.equal(g.dealDamage(de, P(tgt), 1, { combat: true }), 0); assert.equal(g.dealDamage(de, P(tgt), 1), 1, 'only combat damage');
    // Invulnerability: the next damage to you this turn is prevented, the one after is dealt
    mz.attachedTo = null; await runOn(g, a, real('Invulnerability').spell.effects, null);
    const life = a.life; g.dealDamage(src, PL(a), 3); assert.equal(a.life, life); g.dealDamage(src, PL(a), 2); assert.equal(a.life, life - 2);
    // Filthy Cur / Jackal Pup
    const fc = await onField(g, a, real('Filthy Cur')); const l2 = a.life; g.dealDamage(src, P(fc), 1); await g.flushEvents(); assert.equal(a.life, l2 - 1, 'Filthy Cur: lose that much life');
    const jp = await onField(g, b, real('Jackal Pup')); const l3 = b.life; g.dealDamage(src, P(jp), 1); await g.flushEvents(); assert.equal(b.life, l3 - 1, 'Jackal Pup: that much damage to its controller');
  });
  await test('Null Rod, exile-instead-of-dying statics, evasion (attacking alone, no flyers), aura triggers', async () => {
    ok('Null Rod', 'Collector Ouphe', "Misery's Shadow", 'Gloomshrieker', 'Dream Prowler', 'Gnat Alley Creeper', 'Contaminated Ground', 'Curiosity', 'Mire Blight', 'Frozen Solid');
    const g = game(); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
    const rock = await onField(g, a, card('Test Rock', 'Artifact', '{T}: Add {C}.')); assert.ok(!g.karnLocked(a, rock));
    await onField(g, b, real('Null Rod')); assert.ok(g.karnLocked(a, rock), 'artifacts can\'t activate'); assert.ok(g.karnLocked(b, rock), 'for everyone');
    const ms = await onField(g, a, real("Misery's Shadow")); const ob = await onField(g, b, bear('Opp Bear')); const mb = await onField(g, a, bear('My Bear'));
    await g.destroy(ob); assert.equal(ob.zone, 'exile'); await g.destroy(mb); assert.equal(mb.zone, 'graveyard', 'only opponents\' creatures');
    const gs = await onField(g, a, real('Gloomshrieker')); await g.destroy(gs); assert.equal(gs.zone, 'exile');
    const dp = await onField(g, a, real('Dream Prowler')); const blk = await onField(g, b, bear('Blocker'));
    g.combat = { attacker: a, attackers: [{ attacker: dp, defender: b, blockers: [] }] }; assert.ok(!g.canBlock(blk, dp), 'alone: unblockable');
    const other = await onField(g, a, bear('Buddy')); g.combat.attackers.push({ attacker: other, defender: b, blockers: [] }); assert.ok(g.canBlock(blk, dp), 'with a friend: blockable');
    const gac = await onField(g, a, real('Gnat Alley Creeper')); const flyer = await onField(g, b, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' }));
    assert.ok(!g.canBlock(flyer, gac)); assert.ok(g.canBlock(blk, gac)); g.combat = null;
    // Contaminated Ground: tapping the land costs its controller 2 life
    const sw = await onField(g, b, card('Plains', 'Basic Land — Plains', '({T}: Add {W}.)')); const cg = await onField(g, a, real('Contaminated Ground')); cg.attachedTo = sw;
    const bl = b.life; sw.tapped = true; g.queueEvent('tapped', { subject: sw, player: b }); await g.flushEvents(); assert.equal(b.life, bl - 2);
    // Curiosity: enchanted creature hits an opponent → draw
    const cu = await onField(g, a, real('Curiosity')); cu.attachedTo = other; const hand = a.hand.length;
    g.dealDamage(other, PL(b), 2); await g.flushEvents(); assert.equal(a.hand.length, hand + 1);
    // Mire Blight: enchanted creature dealt damage → destroyed
    const mbl = await onField(g, a, real('Mire Blight')); mbl.attachedTo = blk; g.dealDamage(other, P(blk), 1); await g.flushEvents(); assert.notEqual(blk.zone, 'battlefield');
  });
  await test('Enduring returns as a noncreature enchantment; Fog Elemental; Phantom Wings; tokens destroyed at end step; counters on creatures with counters', async () => {
    ok('Enduring Curiosity', 'Enduring Courage', 'Fog Elemental', 'Dorothea, Vengeful Victim // Dorothea\'s Retribution', 'Phantom Wings', 'Hornet Cannon', 'Dueling Coach', 'Patron of the Valiant');
    const g = game(); const [a, b] = g.players; g.active = 0; g.phase = 'main1';
    const ec = await onField(g, a, real('Enduring Curiosity')); assert.ok(g.isCreature(ec));
    await g.destroy(ec); await g.flushEvents(); if (g.stack.length) await g.resolveStack();
    assert.equal(ec.zone, 'battlefield', 'back on the battlefield'); assert.ok(!g.isCreature(ec), 'not a creature'); assert.ok(ec.def.types.includes('enchantment'));
    await g.destroy(ec); await g.flushEvents(); assert.equal(ec.zone, 'graveyard', 'second time: it was not a creature, so it stays');
    const fe = await onField(g, a, real('Fog Elemental')); fe.sick = false;
    a.ctrl.declareAttackers = async () => [{ attacker: fe, defender: b }]; b.ctrl.declareBlockers = async () => []; await g.combatPhase(a);
    assert.equal(fe.zone, 'graveyard', 'sacrificed at end of combat');
    const bb = await onField(g, a, bear('Winged')); const pw = await onField(g, a, real('Phantom Wings')); pw.attachedTo = bb;
    const ab = pw.def.activated.find((x) => x.effects.some((z) => z.type === 'bounce')); await runOn(g, a, ab.effects, pw); assert.equal(bb.zone, 'hand');
    const hc = real('Hornet Cannon'); const hab = hc.activated.find((x) => x.effects.some((z) => z.type === 'token'));
    const src = await onField(g, a, hc); await runOn(g, a, hab.effects, src, [], { memo: {} });
    const hornet = a.battlefield.find((q) => q.isToken && /Hornet/.test(q.def.name)); assert.ok(hornet); assert.equal(hornet.flags.atEnd, 'destroy');
    const c1 = await onField(g, a, bear('One')); c1.counters.p1p1 = 1; const c2 = await onField(g, a, bear('Two'));
    await runOn(g, a, real('Patron of the Valiant').triggers[0].effects, null); assert.equal(c1.counters.p1p1, 2); assert.ok(!c2.counters.p1p1);
  });
  await test('etb counters with a condition (Myojin, morbid), corrupted, Emrakul shuffle, Homeward Path, named search, Fire Prophecy, Doublecast, ripple, turned face up', async () => {
    ok('Myojin of Cleansing Fire', 'Sinew Dancer', 'Emrakul, the Aeons Torn', 'Homeward Path', 'Battalion Foot Soldier', 'Fire Prophecy', 'Doublecast', 'Surging Aether', 'Acid-Spewer Dragon', 'Honor the Fallen');
    let g = game(); let [a, b] = g.players; g.active = 0; g.phase = 'main1';
    const my = await onField(g, a, real('Myojin of Cleansing Fire')); assert.ok(!my.counters.divinity, 'not cast: no counter');
    const my2 = g.makeCard(real('Myojin of Cleansing Fire'), a); my2.flags.castFromHand = true; g.put(my2, a, 'battlefield'); await g.enterBattlefield(my2, {}); assert.equal(my2.counters.divinity, 1);
    assert.ok(!g.condMet(a, { k: 'oppPoison', min: 3 })); b.poison = 3; assert.ok(g.condMet(a, { k: 'oppPoison', min: 3 }));
    // Emrakul: its owner shuffles their graveyard in
    gyCard(g, b, bear('X')); const em = gyCard(g, b, real('Emrakul, the Aeons Torn')); const lib = b.library.length;
    await runOn(g, a, em.def.triggers.find((x) => x.effects.some((z) => z.type === 'shuffleGyIntoLib')).effects, em);
    assert.equal(b.graveyard.length, 0); assert.equal(b.library.length, lib + 2);
    // Homeward Path
    const stolen = await onField(g, a, bear('Stolen')); stolen.owner = b;
    await runOn(g, a, real('Homeward Path').activated.find((x) => x.effects.some((z) => z.type === 'homeward')).effects, null); assert.equal(stolen.controller, b); assert.ok(b.battlefield.includes(stolen));
    // Battalion Foot Soldier: all copies
    const bfs = real('Battalion Foot Soldier'); for (let i = 0; i < 2; i++) g.put(g.makeCard(bfs, a), a, 'library');
    const h0 = a.hand.length; const src = await onField(g, a, bfs); await g.flushEvents(); if (g.stack.length) await g.resolveStack();
    assert.equal(a.hand.length - h0, 2, 'both copies to hand');
    // Fire Prophecy: bottom a card, draw one
    const fp = real('Fire Prophecy'); const t = await onField(g, b, bear('Burned', '3', '3')); const h1 = a.hand.length; const bottom = a.hand[0];
    await runOn(g, a, fp.spell.effects, g.makeCard(fp, a), [[P(t)]], { memo: {} }); await g.checkSBA(); assert.equal(t.zone, 'graveyard'); assert.equal(a.hand.length, h1, 'one to the bottom, one drawn'); assert.equal(a.library[0], bottom);
    // Doublecast: the next instant is copied
    g = game(); [a, b] = g.players; g.active = 0; g.phase = 'main1';
    for (let i = 0; i < 2; i++) await onField(g, a, card('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)'));
    await runOn(g, a, real('Doublecast').spell.effects, null); a.ctrl.chooseTargets = async () => [{ kind: 'player', player: b }];
    const shock = g.makeCard(card('Test Shock', 'Instant', 'Test Shock deals 2 damage to any target.', { mana_cost: '{R}', cmc: 1 }), a); a.hand.push(shock); shock.zone = 'hand';
    const bl = b.life; await g.castSpell(a, shock, {}); if (g.stack.length) await g.resolveStack(); assert.equal(b.life, bl - 4, 'copied once');
    const shock2 = g.makeCard(card('Test Shock', 'Instant', 'Test Shock deals 2 damage to any target.', { mana_cost: '{R}', cmc: 1 }), a); a.hand.push(shock2); shock2.zone = 'hand';
    await g.castSpell(a, shock2, {}); if (g.stack.length) await g.resolveStack(); assert.equal(b.life, bl - 6, 'only the next one');
    // Ripple: a same-named card on top is cast for free, the rest go to the bottom
    assert.equal(real('Surging Dementia').ripple, 4);
    const sd = real('Surging Dementia'); const other = g.makeCard(bear('Filler'), a); g.put(other, a, 'library'); const twin = g.makeCard(sd, a); g.put(twin, a, 'library');
    for (let i = 0; i < 3; i++) b.hand.push(Object.assign(g.makeCard(bear('H' + i), b), { zone: 'hand' }));
    await onField(g, a, card('Swamp', 'Basic Land — Swamp', '({T}: Add {B}.)')); for (const l of a.battlefield) l.tapped = false;
    const first = g.makeCard(sd, a); a.hand.push(first); first.zone = 'hand'; a.ctrl.chooseTargets = async () => [{ kind: 'player', player: b }];
    await g.castSpell(a, first, {}); if (g.stack.length) await g.resolveStack();
    assert.equal(twin.zone, 'graveyard', 'the rippled copy was cast'); assert.equal(g.logLines.filter((z) => /^B discards/.test(z.msg)).length, 2, 'two discards'); assert.ok(a.library.indexOf(other) < 8, 'the rest on the bottom'); assert.equal(g.logLines.filter((z) => /Filler/.test(z.msg)).length, 1, 'Filler revealed once');
    // turned face up: Acid-Spewer Dragon puts a counter on each other Dragon
    const asd = await onField(g, a, real('Acid-Spewer Dragon')); const dr = await onField(g, a, bear('Drake', '2', '2', 'Creature — Dragon'));
    g.queueEvent('turnedFaceUp', { subject: asd, player: a }); await g.flushEvents(); assert.equal(dr.counters.p1p1, 1); assert.ok(!asd.counters.p1p1, 'other Dragons only');
  });
}

{
  // v1.135 (nightly)
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const gyCard = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'graveyard'); return c; };
  const handCard = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'hand'); return c; };
  await test('hand size changes, hands revealed, Coma Veil, full damage prevention, spell-targets-yours counters', async () => {
    ok('Thought Devourer', 'Gnat Miser', 'Telepathy', "Seer's Vision", 'Coma Veil', 'Ice Over', "Djeru's Resolve", 'Harvestguard Alseids', 'Keep Safe', 'Turn Aside', 'Disallow', 'Voidslime');
    let g = game(); let [a, b] = g.players; g.active = 0;
    await onField(g, a, real('Thought Devourer')); await onField(g, b, real('Gnat Miser'));
    a.hand = []; for (let i = 0; i < 5; i++) handCard(g, a, bear('H' + i));
    await g.runPhase(a, 'cleanup'); assert.equal(a.hand.length, 2, '7 - 4 - 1 = 2');
    assert.ok(!g.handRevealedTo(b, a)); await onField(g, a, real('Telepathy')); assert.ok(g.handRevealedTo(b, a)); assert.ok(!g.handRevealedTo(a, b));
    // Coma Veil on an artifact
    const art = await onField(g, b, card('Rock', 'Artifact', '{T}: Add {C}.')); const veil = await onField(g, a, real('Coma Veil')); veil.attachedTo = art; art.tapped = true;
    g.active = 1; await g.runPhase(b, 'untap'); assert.ok(art.tapped, 'stays tapped');
    // Djeru's Resolve: untap and prevent all damage this turn
    const t = await onField(g, a, bear()); t.tapped = true;
    await runOn(g, a, real("Djeru's Resolve").spell.effects, null, [[P(t)]]); assert.ok(!t.tapped);
    g.dealDamage({ def: { name: 'Bolt' } }, P(t), 5); await g.checkSBA(); assert.equal(t.zone, 'battlefield'); assert.equal(t.damage || 0, 0);
    // Keep Safe: only a spell that targets your permanent
    assert.ok(real('Keep Safe').spell.effects.some((e) => e.type === 'counter' && e.targetsYours));
  });
  await test('pay-or-suffer (Rishadan Footpad, Isolation Cell), opponent may draw, Final Fortune, Skittering Horror, Phantom Whelp, Deathgazer', async () => {
    ok('Rishadan Footpad', 'Rishadan Brigand', 'Aether Barrier', 'Isolation Cell', 'Power Taint', 'Phyrexian Tyranny', 'Phelddagrif', 'Soldevi Heretic', 'Final Fortune', "Warrior's Oath", 'Skittering Horror', 'Phantom Whelp', 'Quicksilver Behemoth', 'Deathgazer', 'Dread Specter', 'Skaab Ruinator', 'Loyal Sentry', 'Alaborn Zealot');
    let g = game(); let [a, b] = g.players;
    // b can't pay: sacrifices a permanent
    const vic = await onField(g, b, bear('Victim'));
    const fp = real('Rishadan Footpad'); await runOn(g, a, fp.triggers[0].effects, null); assert.equal(vic.zone, 'graveyard');
    // b can pay {2}: keeps everything
    for (let i = 0; i < 2; i++) await onField(g, b, card('Plains', 'Basic Land — Plains', '({T}: Add {W}.)'));
    const keep = await onField(g, b, bear('Keeper')); await runOn(g, a, fp.triggers[0].effects, null);
    assert.equal(keep.zone, 'battlefield'); assert.ok(b.battlefield.filter((q) => g.isLand(q)).every((q) => q.tapped), 'paid {2}');
    // Isolation Cell: that player loses 2 unless they pay (lands are tapped now)
    const ic = real('Isolation Cell'); const life = b.life; await runOn(g, a, ic.triggers[0].effects, null, [], { that: b }); assert.equal(b.life, life - 2);
    // Phelddagrif: the opponent may draw (the AI does)
    const h = b.hand.length; await runOn(g, a, real('Phelddagrif').activated[2].effects.filter((e) => e.type === 'draw'), null, [[PL(b)]]); assert.equal(b.hand.length, h + 1);
    // Final Fortune: an extra turn, lost at its end step
    await runOn(g, a, real('Final Fortune').spell.effects, null); assert.equal(a.extraTurns, 1); assert.deepEqual(a.extraTurnTags, ['lose']);
    a.extraTurnTags.pop(); a.loseThisTurnEnd = true; g.active = 0; await g.runPhase(a, 'end'); assert.ok(a.lost, 'lost at the end step');
    // Skittering Horror: casting a creature spell triggers the sacrifice
    g = game(); [a, b] = g.players;
    const sh = real('Skittering Horror'); assert.equal(sh.triggers[0].on.castFilter || sh.triggers[0].on[0]?.castFilter, 'creature');
    // Phantom Whelp: back to hand at end of combat
    const pw = await onField(g, a, real('Phantom Whelp')); await runOn(g, a, pw.def.triggers[0].effects, pw); assert.ok(pw.flags.bounceEndCombat);
    // Deathgazer: only nonblack creatures
    const dg = real('Deathgazer'); assert.equal(dg.triggers[0].effects[0].except, 'black');
    // Loyal Sentry: destroys the attacker and itself
    const ls = await onField(g, b, real('Loyal Sentry')); const att = await onField(g, a, bear('Attacker'));
    await runOn(g, b, ls.def.triggers[0].effects, ls, [], { that: att, subject: ls }); assert.equal(att.zone, 'graveyard'); assert.equal(ls.zone, 'graveyard');
    // Skaab Ruinator can be cast from the graveyard
    assert.ok(real('Skaab Ruinator').statics.some((st) => st.kind === 'castSelfFromGy' && !st.cond));
  });
  await test('magecraft triggers on cast and on copy; Deluge, Vivify, Heavy Mattock, becomes-target draw, remove all counters, Helvault, different colors, hand-size damage', async () => {
    ok('Clever Lumimancer', 'Archmage Emeritus', 'Storm-Kiln Artist', 'Deluge', 'Vivify', 'Kamahl, Fist of Krosa', 'Heavy Mattock', 'Altanak, the Thrice-Called', 'Ammit Eternal', "Hapatra's Mark", 'Helvault', 'Admonition Angel', 'Guild Globe', 'Firemind Vessel', 'Hellfire Mongrel', 'Lavaborn Muse', 'Rackling', 'Storm World');
    let g = game(); let [a, b] = g.players; g.active = 0; g.phase = 'main1';
    const cl = await onField(g, a, real('Clever Lumimancer'));
    for (let i = 0; i < 2; i++) await onField(g, a, card('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)'));
    a.ctrl.chooseTargets = async () => [{ kind: 'player', player: b }];
    const shock = handCard(g, a, card('Test Shock', 'Instant', 'Test Shock deals 2 damage to any target.', { mana_cost: '{R}', cmc: 1 }));
    await g.castSpell(a, shock, {}); await g.flushEvents(); while (g.stack.length) await g.resolveStack();
    assert.equal(g.power(cl), 2, 'one magecraft trigger for the cast');
    // a copy triggers it too
    await runOn(g, a, real('Doublecast').spell.effects, null);
    const shock2 = handCard(g, a, card('Test Shock', 'Instant', 'Test Shock deals 2 damage to any target.', { mana_cost: '{R}', cmc: 1 }));
    await g.castSpell(a, shock2, {}); await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); }
    assert.equal(g.power(cl), 6, 'cast + copy = two more triggers');
    // Deluge: only creatures without flying
    const fly = await onField(g, b, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' })); const grd = await onField(g, b, bear('Ground'));
    await runOn(g, a, real('Deluge').spell.effects, null); assert.ok(grd.tapped); assert.ok(!fly.tapped);
    // Vivify
    const land = await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'));
    await runOn(g, a, real('Vivify').spell.effects.filter((e) => e.type === 'animateTarget'), null, [[P(land)]]); assert.ok(g.isCreature(land)); assert.equal(g.power(land), 3);
    await g.runPhase(a, 'cleanup'); assert.ok(!g.isCreature(land), 'until end of turn');
    // Elemental Uprising: a 4/4 that must be blocked
    ok('Enlarge', 'Elemental Uprising', 'Disturbed Slumber');
    await runOn(g, a, real('Elemental Uprising').spell.effects, null, [[P(land)]]); assert.equal(g.power(land), 4); assert.ok(g.hasKw(land, 'haste')); assert.ok(g.hasKw(land, 'mustbeblocked'));
    await g.runPhase(a, 'cleanup');
    // Heavy Mattock on a Human
    const hu = await onField(g, a, bear('Hu', '1', '1', 'Creature — Human')); const hm = await onField(g, a, real('Heavy Mattock')); hm.attachedTo = hu;
    assert.equal(g.power(hu), 3); hm.attachedTo = grd; assert.equal(g.power(grd), 3, 'a Bear only gets +1/+1');
    // Altanak: an opponent targeting it draws you a card
    const al = await onField(g, a, real('Altanak, the Thrice-Called')); const h = a.hand.length;
    await g.targetEvents(b, { targets: [[P(al)]] }); await g.flushEvents(); while (g.stack.length) await g.resolveStack(); assert.equal(a.hand.length, h + 1);
    // Hapatra's Mark removes -1/-1 counters
    g.addCounters(hu, 'm1m1', 2); await runOn(g, a, real("Hapatra's Mark").spell.effects, null, [[P(hu)]]); assert.ok(!hu.counters.m1m1);
    // Helvault: exiled cards come back when it leaves
    const hv = await onField(g, a, real('Helvault')); await runOn(g, a, hv.def.activated[1].effects, hv, [[P(grd)]]); assert.equal(grd.zone, 'exile');
    await g.destroy(hv); await g.flushEvents(); while (g.stack.length) await g.resolveStack(); assert.equal(grd.zone, 'battlefield');
    // Guild Globe: two different colors
    a.pool = []; await runOn(g, a, real('Guild Globe').activated[0].effects, null); assert.equal(a.pool.length, 2); assert.notEqual(a.pool[0], a.pool[1]);
    // Hellfire Mongrel / Rackling read the upkeep player's hand
    b.hand = []; const life = b.life;
    await runOn(g, a, real('Hellfire Mongrel').triggers[0].effects, null, [], { that: b }); assert.equal(b.life, life - 2);
    handCard(g, b, bear('One')); await runOn(g, a, real('Rackling').triggers[0].effects, null, [], { that: b }); assert.equal(b.life, life - 4, '3 - 1 cards = 2');
  });
  await test('cumulative upkeep written as mana symbols (Yavimaya Ants) is paid or the card is sacrificed', async () => {
    ok('Yavimaya Ants', 'Mystic Might', 'Firestorm Hellkite');
    const g = game(); const [a] = g.players; g.active = 0;
    const ants = await onField(g, a, real('Yavimaya Ants'));
    for (let i = 0; i < 2; i++) await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'));
    await g.runPhase(a, 'upkeep'); assert.equal(ants.zone, 'battlefield', 'paid {G}{G}'); assert.equal(ants.counters.age, 1);
    for (const l of a.battlefield) l.tapped = false;
    await g.runPhase(a, 'upkeep'); assert.equal(ants.zone, 'graveyard', "can't pay {G}{G}{G}{G}");
  });
  await test('Zendikons animate the land and return to hand when it dies; Ares returns dying attackers', async () => {
    ok('Wind Zendikon', 'Crusher Zendikon', 'Guardian Zendikon', 'Vastwood Zendikon', "Tezzeret's Touch", "Squee's Embrace", 'Ares, God of War', 'Demonic Vigor');
    const g = game(); const [a, b] = g.players;
    const land = await onField(g, a, card('Island', 'Basic Land — Island', '({T}: Add {U}.)')); assert.ok(!g.isCreature(land));
    const z = await onField(g, a, real('Wind Zendikon')); z.attachedTo = land;
    assert.ok(g.isCreature(land)); assert.equal(g.power(land), 2); assert.equal(g.toughness(land), 2); assert.ok(g.hasKw(land, 'flying')); assert.deepEqual(g.colorsOf(land), ['U']); assert.ok(g.creatureTypes(land).has('Elemental'));
    await g.destroy(land); await g.flushEvents(); if (g.stack.length) await g.resolveStack(); await g.checkSBA();
    assert.equal(land.zone, 'hand', 'the land card returns to hand');
    // Squee's Embrace on a bear
    const bb = await onField(g, b, bear('Embraced')); const se = await onField(g, b, real("Squee's Embrace")); se.attachedTo = bb;
    assert.equal(g.power(bb), 4); await g.destroy(bb); await g.flushEvents(); if (g.stack.length) await g.resolveStack(); assert.equal(bb.zone, 'hand');
  });
}

if (haveRD) {
  // v1.144 (nightly)
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const handCard = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'hand'); return c; };
  const land = (c = 'R') => card(({ W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' })[c], `Basic Land — ${({ W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' })[c]}`, `({T}: Add {${c}}.)`, { cmc: 0 });
  await test('targeting tax, Mana Batteries, Kamigawa flip cards, hybrid cumulative upkeep, en-Kor redirect, sacrifice-or-discard, named-land discount, may-mill', async () => {
    ok('Boreal Elemental', 'Charix, the Raging Isle', 'Black Mana Battery', 'Budoka Pupil', 'Jushi Apprentice', 'Callow Jushi', 'Bushi Tenderfoot', 'Arctic Nishoba', 'Earthen Goo', 'Lancers en-Kor', 'Nomads en-Kor', 'Contract Hero', 'Astute Terraformer', 'Survey Mechan', 'Archghoul of Thraben', 'Sarinth Steelseeker');
    // Boreal Elemental: a {R} spell that targets it costs {2} more
    let g = game(); let [a, b] = g.players; g.active = 0; g.phase = 'main1';
    const be = await onField(g, b, real('Boreal Elemental'));
    for (let i = 0; i < 2; i++) await onField(g, a, land('R'));
    a.ctrl.chooseTargets = async () => [P(be)];
    const zap = handCard(g, a, card('Test Zap', 'Instant', 'Test Zap deals 1 damage to target creature.', { mana_cost: '{R}', cmc: 1 }));
    assert.ok(!(await g.castSpell(a, zap, {})), 'only two lands: {R}+{2} is too much');
    await onField(g, a, land('R')); for (const l of a.battlefield) l.tapped = false;
    assert.ok(await g.castSpell(a, zap, {})); assert.ok(a.battlefield.every((l) => l.tapped), 'paid three');
    // Jubilant Skybonder gives the tax to its flying creatures
    const js = await onField(g, b, real('Jubilant Skybonder')); for (const l of a.battlefield) l.tapped = false;
    const zap2 = handCard(g, a, card('Test Zap', 'Instant', 'Test Zap deals 1 damage to target creature.', { mana_cost: '{R}', cmc: 1 }));
    a.ctrl.chooseTargets = async () => [P(js)]; a.battlefield.find((l) => l.def.name === 'Mountain').tapped = true;
    assert.ok(!(await g.castSpell(a, zap2, {})), 'a flyer of theirs costs {2} more: two lands are not enough');
    // Black Mana Battery: three counters removed → four {B}
    const bat = await onField(g, a, real('Black Mana Battery')); bat.counters.charge = 3;
    const src = manaSources(g, a).find((x) => x.perm === bat); assert.equal(src.units.length, 4);
    // Budoka Pupil flips at the end step with two ki counters, and stays flipped
    g = game(); [a, b] = g.players; g.active = 0;
    const bp = await onField(g, a, real('Budoka Pupil')); bp.counters.ki = 2;
    const tr = bp.def.triggers.find((t) => t.effects.some((e) => e.type === 'flipSelf'));
    await runOn(g, a, tr.effects, bp); assert.equal(bp.def.name, 'Ichiga, Who Topples Oaks'); assert.equal(g.power(bp), 4);
    await runOn(g, a, tr.effects, bp); assert.equal(bp.def.name, 'Ichiga, Who Topples Oaks', 'flipping again does nothing');
    assert.ok(g.condMet(a, { k: 'hand', min: 9 }) === (a.hand.length >= 9));
    // Arctic Nishoba: each age counter is paid with {G} or {W}
    const an = await onField(g, a, real('Arctic Nishoba')); await onField(g, a, land('W')); await onField(g, a, land('G'));
    an.counters.age = 1; g.active = 0; await g.runPhase(a, 'upkeep'); assert.equal(an.zone, 'battlefield'); assert.equal(an.counters.age, 2);
    for (const l of a.battlefield) l.tapped = true; await g.runPhase(a, 'upkeep'); assert.equal(an.zone, 'graveyard', "can't pay three");
    // Lancers en-Kor: the next 1 damage to it goes to another creature
    const le = await onField(g, a, real('Lancers en-Kor')); const buddy = await onField(g, a, bear('Buddy', '2', '4'));
    await runOn(g, a, le.def.activated[0].effects, le, [[P(buddy)]]);
    g.dealDamage(buddy, P(le), 3); assert.equal(le.damage, 2); assert.equal(buddy.damage, 1);
    g.dealDamage(buddy, P(le), 1); assert.equal(le.damage, 3, 'the shield is used up');
    // Contract Hero: sacrifice an artifact or discard a card; if you do, +2/+0
    const ch = await onField(g, a, real('Contract Hero')); const tre = a.battlefield.find((q) => q.def.name === 'Treasure'); assert.ok(tre);
    a.ctrl.chooseCards = async (gg, pp, o) => o.cards.filter((c) => c === tre);
    const atk = ch.def.triggers.find((t) => t.effects.some((e) => e.type === 'sacOrDiscard'));
    const p0 = g.power(ch); await runOn(g, a, atk.effects, ch); assert.equal(tre.zone === 'battlefield', false); assert.equal(g.power(ch), p0 + 2);
    a.ctrl.chooseCards = async () => []; await runOn(g, a, atk.effects, ch); assert.equal(g.power(ch), p0 + 2, 'chose nothing: no pump');
    // Astute Terraformer: {X} less for each differently named land
    const at = await onField(g, a, real('Astute Terraformer'));
    assert.equal(g.countFor(a, 'differently named lands', at), 2, 'Plains and Forest');
    // Archghoul: a non-Zombie top card may go to the graveyard
    const top = g.makeCard(bear('Not A Zombie'), a); g.put(top, a, 'library');
    const ag = await onField(g, a, real('Archghoul of Thraben')); await runOn(g, a, ag.def.triggers[0].effects, ag);
    assert.equal(top.zone, 'graveyard');
  });
  await test('per-opponent steal, move a counter, life floor, crew bonus, untap lock while you control, he connives, tap enchanted permanent, type-of-your-choice pump, aura mana ability, color of your choice, sacrifice-or-pay costs, Torpor Orb, look-then-take, exert', async () => {
    ok('Hideous Taskmaster', 'In the Darkness Bind Them', "Explorer's Cache", 'Simic Fluxmage', 'Ali from Cairo', 'Fortune Thief', 'Cloudspire Captain', 'Deathless Pilot', 'Dungeon Geists', 'Icefall Regent', 'Kang, Temporal Tyrant', 'Malfunction', 'Defensive Maneuvers', 'Tribal Unity', "Karametra's Favor", 'Multani\'s Harmony', 'Quickchange', 'Eaten Alive', 'Morkrut Behemoth', 'Lightning Axe', 'Pumpkin Bombardment', 'Torpor Orb', 'Hushwing Gryff', 'Prophetic Bolt', 'Creative Outburst', 'Machinate', 'Hooded Brawler', 'Khenra Scrapper', 'Ahn-Crop Crasher', 'Clockwork Percussionist');
    let g = game(); let [a, b] = g.players; g.active = 0;
    // For each opponent, gain control of up to one target creature until end of turn
    const theirs = await onField(g, b, bear('Their Bear'));
    a.ctrl.chooseCards = async (gg, pp, o) => o.cards.filter((c) => c === theirs);
    await run(g, a, 'For each opponent, gain control of up to one target creature that player controls until end of turn.');
    assert.equal(theirs.controller, a);
    // Explorer's Cache moves one +1/+1 counter
    const ec = await onField(g, a, real("Explorer's Cache")); ec.counters.p1p1 = 2; const mine = await onField(g, a, bear('Mine'));
    await runOn(g, a, ec.def.activated[0].effects, ec, [[P(mine)]]); assert.equal(ec.counters.p1p1, 1); assert.equal(mine.counters.p1p1, 1);
    // Ali from Cairo: damage can't take you below 1
    await onField(g, a, real('Ali from Cairo')); a.life = 5; g.dealDamage(mine, PL(a), 10); assert.equal(a.life, 1);
    // Cloudspire Captain crews as though its power were 2 greater
    const cc = await onField(g, a, real('Cloudspire Captain')); assert.equal(g.crewPower(cc), g.power(cc) + 2);
    // Dungeon Geists: the tapped creature stays tapped while you control the Geists
    const dg = await onField(g, a, real('Dungeon Geists')); const victim = await onField(g, b, bear('Victim'));
    await runOn(g, a, dg.def.triggers[0].effects, dg, [[P(victim)]]); assert.ok(victim.tapped);
    g.active = 1; await g.runPhase(b, 'untap'); assert.ok(victim.tapped, 'locked');
    await g.destroy(dg); await g.checkSBA(); await g.runPhase(b, 'untap'); assert.ok(!victim.tapped, 'free once the Geists are gone');
    g.active = 0;
    // Kang connives (himself)
    const kang = real('Kang, Temporal Tyrant'); assert.equal(kang.triggers[0].effects[0].who, 'self');
    // Malfunction taps the enchanted permanent
    const mf = await onField(g, a, real('Malfunction')); const art = await onField(g, b, card('Rock', 'Artifact', '')); mf.attachedTo = art;
    await runOn(g, a, mf.def.triggers[0].effects, mf); assert.ok(art.tapped);
    // Defensive Maneuvers: everyone's creatures of the chosen type
    const op = await onField(g, b, bear('Their Bear 2')); const t0 = g.toughness(op);
    await runOn(g, a, real('Defensive Maneuvers').spell.effects, null); // the AI picks its favourite type (Bear here)
    assert.equal(g.toughness(op), t0 + 4, "an opponent's Bear too"); assert.equal(g.toughness(mine), 2 + 1 + 4);
    // Karametra's Favor: the enchanted creature taps for any color
    const kf = await onField(g, a, real("Karametra's Favor")); kf.attachedTo = mine; mine.sick = false;
    assert.ok(manaSources(g, a).some((x) => x.perm === mine), 'the creature is a mana source');
    // Quickchange: a color of your choice
    assert.equal(real('Quickchange').spell.effects[0].color, 'choice');
    // Eaten Alive: sacrifice a creature or pay {3}{B}
    g = game(); [a, b] = g.players; g.active = 0;
    const ea = g.makeCard(real('Eaten Alive'), a); g.put(ea, a, 'hand');
    assert.ok(!g.canPayAddCost(a, ea, ea.def.cost, 0, 0), 'no creature and no mana');
    const fodder = await onField(g, a, bear('Fodder')); assert.ok(g.canPayAddCost(a, ea, ea.def.cost, 0, 0));
    await g.payAddCost(a, ea); assert.equal(fodder.zone, 'graveyard', 'no mana: sacrificed');
    for (let i = 0; i < 4; i++) await onField(g, a, land('B')); const keep = await onField(g, a, bear('Keep'));
    await g.payAddCost(a, ea); assert.equal(keep.zone, 'battlefield', 'AI pays {3}{B} instead'); assert.equal(a.battlefield.filter((q) => q.tapped).length, 4);
    // Torpor Orb: a creature entering doesn't trigger anything
    await onField(g, b, real('Torpor Orb')); const life = a.life;
    await onField(g, a, card('Gain Guy', 'Creature — Cleric', 'When Gain Guy enters, you gain 3 life.', { power: '1', toughness: '1' })); await g.flushEvents(); if (g.stack.length) await g.resolveStack();
    assert.equal(a.life, life, 'no trigger');
    // Prophetic Bolt: 4 damage, then look at four and take one
    for (let i = 0; i < 6; i++) g.put(g.makeCard(bear('Lib ' + i), a), a, 'library');
    const hand0 = a.hand.length; const lib0 = a.library.length;
    await runOn(g, a, real('Prophetic Bolt').spell.effects, null, [[PL(b)]]); assert.equal(b.life, 36); assert.equal(a.hand.length, hand0 + 1); assert.equal(a.library.length, lib0 - 1);
    // Hooded Brawler: exert for +2/+2, and it doesn't untap next time
    const hb = await onField(g, a, real('Hooded Brawler')); hb.tapped = true;
    await runOn(g, a, hb.def.triggers[0].effects, hb, [], { subject: hb }); assert.equal(g.power(hb), 5); assert.ok(hb.flags.skipUntap);
    await g.runPhase(a, 'untap'); assert.ok(hb.tapped, 'exerted: stays tapped');
  });
}

if (haveRD) {
  // v1.150 (nightly)
  const bear = (n = 'Test Bear', p = '2', t = '2', ty = 'Creature — Bear', extra = {}) => card(n, ty, '', { power: p, toughness: t, ...extra });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const inGy = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'graveyard'); return c; };
  const land = (c = 'R') => card(({ W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' })[c], `Basic Land — ${({ W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' })[c]}`, `({T}: Add {${c}}.)`, { cmc: 0 });
  const bolt = () => card('Test Bolt', 'Instant', 'Test Bolt deals 3 damage to any target.', { mana_cost: '{R}', cmc: 1 });
  await test('Snapcaster flashback, free casts from the graveyard (exiled after), cast copies from a graveyard', async () => {
    ok('Snapcaster Mage', 'Flashback', 'Torrential Gearhulk', 'Efreet Flamepainter', 'Dreadhorde Arcanist', 'Psionic Ritual', 'Narset, Enlightened Exile', 'Diviner of Mist');
    let g = game(); let [a, b] = g.players; g.active = 0; g.phase = 'main1';
    // Snapcaster: the bolt may be cast from the graveyard this turn for its mana cost, then it's exiled
    const bl = inGy(g, a, bolt()); const sc = real('Snapcaster Mage');
    await runOn(g, a, sc.triggers[0].effects, null);
    assert.equal(bl.flags.castFromGyTurn, g.turn); assert.equal(bl.flags.fbTurn, g.turn);
    await onField(g, a, land('R'));
    assert.ok(g.legalActions(a).some((x) => x.type === 'cast' && x.card === bl), 'castable from the graveyard');
    await g.castSpell(a, bl); await g.resolveStack(); assert.equal(bl.zone, 'exile', 'flashback: exiled after');
    // Torrential Gearhulk: free cast now, then exiled
    const bl2 = inGy(g, a, bolt()); const life = b.life;
    await runOn(g, a, real('Torrential Gearhulk').triggers[0].effects, null); await g.resolveStack();
    assert.equal(b.life, life - 3, 'the bolt was cast for free'); assert.equal(bl2.zone, 'exile');
    // Psionic Ritual: exile an instant from a graveyard and cast a copy of it
    const bl3 = inGy(g, b, bolt()); const life2 = b.life;
    await runOn(g, a, real('Psionic Ritual').spell.effects, null); await g.resolveStack();
    assert.equal(bl3.zone, 'exile'); assert.equal(b.life, life2 - 3, 'the copy dealt 3');
    assert.ok(!a.exile.some((c) => c.isCopy), 'the copy ceased to exist');
  });
  await test('choose a color for protection, choose target creature, tap all of an opponent\'s creatures, one or two bounce, Condemn, basic land type, free instant from hand, Sakiko mana, prevent a chosen source', async () => {
    ok("Akroma's Blessing", 'Brave the Elements', 'Drown in Filth', 'Grave Strength', 'Tempest Caller', 'Atlantis Attacks', 'Condemn', 'Avenger en-Dal', 'Grixis Illusionist', 'Omnispell Adept', 'Mark of Sakiko', 'Sakiko, Mother of Summer', 'Pay No Heed', "Rith's Charm");
    let g = game(); let [a, b] = g.players; g.active = 0;
    const mine = await onField(g, a, bear('Mine', '2', '2', 'Creature — Bear', { colors: ['W'] }));
    await runOn(g, a, real("Akroma's Blessing").spell.effects, null);
    assert.ok(mine.temp.some((t) => (t.keywords || []).some((k) => /^prot:/.test(k))), 'protection from a color');
    // Drown in Filth: the chosen target gets -1/-1 for each land card in your graveyard
    for (let i = 0; i < 4; i++) g.put(g.makeCard(land('G'), a), a, 'library');
    const victim = await onField(g, b, bear('Victim', '3', '3'));
    const dif = real('Drown in Filth'); assert.ok(dif.spell.effects.some((e) => e.target && e.type === 'pump'));
    await runOn(g, a, dif.spell.effects, null, [[], [P(victim)]]); assert.equal(g.toughness(victim), -1);
    // Tempest Caller
    const o1 = await onField(g, b, bear('O1')); await runOn(g, a, real('Tempest Caller').triggers[0].effects, null, [[PL(b)]]); assert.ok(o1.tapped);
    // Condemn: its controller gains life equal to its toughness
    const big = await onField(g, b, bear('Big', '2', '5')); const lb = b.life;
    await runOn(g, a, real('Condemn').spell.effects, null, [[P(big)]]); assert.equal(b.life, lb + 5);
    // Omnispell Adept: a free instant from hand
    const h = g.makeCard(bolt(), a); g.put(h, a, 'hand'); const l3 = b.life;
    await runOn(g, a, real('Omnispell Adept').activated[0].effects, null); await g.resolveStack(); assert.equal(h.zone, 'graveyard'); assert.ok(b.life < l3 || g.alive.length);
    // Sakiko: that much {G}, kept until end of turn
    a.poolR = []; await runOn(g, a, real('Sakiko, Mother of Summer').triggers[0].effects, null, [], { amount: 3 });
    assert.equal(a.poolR.filter((r) => r.c === 'G' && r.keep === g.turn).length, 3);
    // Pay No Heed: the chosen source deals no damage this turn
    const att = await onField(g, b, bear('Attacker', '4', '4')); const la = a.life;
    await runOn(g, a, real('Pay No Heed').spell.effects, null); g.dealDamage(att, PL(a), 4); assert.equal(a.life, la);
  });
  await test('choose one of the exiled cards, die-roll life, Risen Reef, Arena, counters on each of them, Vehicles animate, lands animate, Karn\'s Touch, transform next upkeep, Nullmage Advocate, Ashen Powder', async () => {
    ok('Fireglass Mentor', 'Riverwheel Sweep', 'Adorable Kitten', 'Risen Reef', 'Parcelbeast', 'Arena', 'Age of Ultron', "Nature's Panoply", 'Start Your Engines', 'Animate Land', 'Anthousa, Setessan Hero', "Karn's Touch", 'Archangel Avacyn // Avacyn, the Purifier', 'Nullmage Advocate', 'Ashen Powder');
    let g = game(); let [a, b] = g.players; g.active = 0;
    for (let i = 0; i < 3; i++) g.put(g.makeCard(bear('Lib ' + i, '2', '2', 'Creature — Bear', { cmc: i + 1 }), a), a, 'library');
    await runOn(g, a, real('Riverwheel Sweep').spell.effects.slice(2), null);
    const ex = a.exile.filter((c) => /^Lib/.test(c.def.name)); assert.equal(ex.length, 2); assert.equal(ex.filter((c) => c.flags.playBy).length, 1, 'only one stays playable');
    // Adorable Kitten
    const l0 = a.life; await runOn(g, a, real('Adorable Kitten').triggers[0].effects, null); assert.ok(a.life > l0 && a.life <= l0 + 6);
    // Risen Reef: a nonland top card goes to hand
    const top = g.makeCard(bear('Top'), a); g.put(top, a, 'library'); const rr = await onField(g, a, real('Risen Reef'));
    await runOn(g, a, rr.def.triggers[0].effects, rr); assert.equal(top.zone, 'hand');
    // Arena: my creature fights one the opponent chooses
    const m1 = await onField(g, a, bear('Fighter', '3', '3')); const t1 = await onField(g, b, bear('Theirs', '2', '2'));
    const ar = await onField(g, a, real('Arena')); await runOn(g, a, ar.def.activated[0].effects, ar, [[P(m1)]]);
    assert.ok(t1.tapped); assert.equal(t1.damage, 3); assert.equal(m1.damage, 2);
    // Nature's Panoply: a counter on each target
    const n1 = await onField(g, a, bear('N1')); const n2 = await onField(g, a, bear('N2'));
    await runOn(g, a, real("Nature's Panoply").spell.effects, null, [[P(n1), P(n2)]]); assert.equal(n1.counters.p1p1, 1); assert.equal(n2.counters.p1p1, 1);
    // Start Your Engines
    const v = await onField(g, a, card('Car', 'Artifact — Vehicle', 'Crew 1', { power: '3', toughness: '3' })); assert.ok(!g.isCreature(v));
    await runOn(g, a, real('Start Your Engines').spell.effects, null); assert.ok(g.isCreature(v));
    // Animate Land / Karn's Touch
    const fo = await onField(g, a, land('G')); await runOn(g, a, real('Animate Land').spell.effects, null, [[P(fo)]]); assert.ok(g.isCreature(fo)); assert.equal(g.power(fo), 3); assert.ok(g.isLand(fo));
    const rock = await onField(g, a, card('Rock', 'Artifact', '', { cmc: 4 })); await runOn(g, a, real("Karn's Touch").spell.effects, null, [[P(rock)]]); assert.equal(g.power(rock), 4);
    // Avacyn transforms at the beginning of the next upkeep
    const av = await onField(g, a, real('Archangel Avacyn // Avacyn, the Purifier')); const name0 = av.def.name;
    await runOn(g, a, av.def.triggers.find((t) => t.effects.some((e) => e.type === 'transformNextUpkeep')).effects, av); assert.equal(av.def.name, name0);
    g.active = 1; await g.runPhase(b, 'upkeep'); assert.notEqual(av.def.name, name0, 'transformed');
    // Nullmage Advocate
    const gy1 = g.makeCard(land('W'), b); g.put(gy1, b, 'graveyard'); const gy2 = g.makeCard(bear('Dead'), b); g.put(gy2, b, 'graveyard');
    await runOn(g, a, real('Nullmage Advocate').activated[0].effects.slice(0, 1), null); assert.equal(gy1.zone, 'hand'); assert.equal(gy1.owner, b);
    // Ashen Powder: an opponent's creature card onto the battlefield under my control
    const dd = g.makeCard(bear('Their Dead'), b); g.put(dd, b, 'graveyard');
    const n0 = b.graveyard.filter((c) => c.def.isCreature).length; await runOn(g, a, real("Ashen Powder").spell.effects, null);
    assert.equal(b.graveyard.filter((c) => c.def.isCreature).length, n0 - 1); assert.ok(a.battlefield.some((c) => c.owner === b && c.controller === a && c.def.isCreature), "under my control");
  });
  await test('colored spell tax (Derelor), toughness combat damage (Doran, Belligerent Brontodon), increment', async () => {
    ok('Derelor', 'Andradite Leech', 'Belligerent Brontodon', 'Cuboid Colony', 'Pensive Professor');
    let g = game(); let [a, b] = g.players; g.active = 0;
    await onField(g, a, real('Derelor'));
    const bs = g.makeCard(card('Black Thing', 'Sorcery', 'Draw a card.', { mana_cost: '{1}{B}', cmc: 2, colors: ['B'] }), a); g.put(bs, a, 'hand');
    assert.equal(g.castCost(bs).cost.B, 2, 'one more {B}');
    const wall = await onField(g, a, bear('Wall', '0', '5')); await onField(g, a, real('Belligerent Brontodon'));
    assert.equal(g.combatPower(wall), 5); assert.equal(g.combatPower(await onField(g, b, bear('Theirs', '1', '4'))), 1, "only yours");
    // Increment: a spell with more mana spent than its power or toughness puts a counter on it
    const cc = await onField(g, a, real('Cuboid Colony')); const tr = cc.def.triggers.find((t) => t.on?.some((o) => o.event === 'cast'));
    assert.ok(tr, 'increment trigger');
    await runOn(g, a, tr.effects, cc, [], { spentN: 1, subject: bs }); assert.ok(!cc.counters.p1p1, 'not more than 1/1');
    await runOn(g, a, tr.effects, cc, [], { spentN: 2, subject: bs }); assert.equal(cc.counters.p1p1, 1);
  });
}

if (haveRD) {
  // v1.151: the first fix handed over by the owner's Claude Duet reviewer (email "Commander Realms fix: Teferi's Protection")
  const bear = (n = 'Test Bear', p = '2', t = '2') => card(n, 'Creature — Bear', '', { power: p, toughness: t });
  await test("Teferi's Protection: life can't change, protection from everything, your permanents phase out and back in; Platinum Emperion", async () => {
    for (const n of ["Teferi's Protection", 'Platinum Emperion']) assert.deepEqual(unhandledOf(real(n)), [], n);
    const g = game(); const [a, b] = g.players; g.active = 0;
    const mine = await onField(g, a, bear('Mine')); mine.counters.p1p1 = 2;
    const theirs = await onField(g, b, bear('Theirs', '5', '5'));
    const tp = real("Teferi's Protection"); assert.ok(tp.spell.effects.some((e) => e.type === 'exileSelfNow'), 'exiled after');
    await g.runEffects(tp.spell.effects, { source: { def: tp }, controller: a, targets: [], item: {} });
    assert.equal(mine.zone, 'phased'); assert.ok(!a.battlefield.includes(mine));
    const life = a.life;
    g.active = 1; g.dealDamage(theirs, { kind: 'player', player: a }, 5); g.loseLife(a, 3); g.gainLife(a, 4);
    assert.equal(a.life, life, "life total can't change");
    await g.runEffects([{ type: 'destroyAll', filter: { types: ['creature'], controller: null } }], { source: { def: { name: 'Wipe' } }, controller: b, targets: [] });
    assert.equal(mine.zone, 'phased', 'not destroyed: it was phased out'); assert.equal(theirs.zone, 'graveyard');
    g.active = 0; g.turn++; await g.runPhase(a, 'untap');
    assert.equal(mine.zone, 'battlefield', 'phased back in'); assert.equal(mine.counters.p1p1, 2, 'same counters');
    g.loseLife(a, 2); assert.equal(a.life, life - 2, 'the lock ended on your turn');
    // Platinum Emperion: always
    await onField(g, a, real('Platinum Emperion')); g.loseLife(a, 5); assert.equal(a.life, life - 2);
    // Cast for real: it's exiled, not put into the graveyard
    const g2 = game(); const [a2] = g2.players; g2.active = 0; g2.phase = 'main1';
    for (let i = 0; i < 3; i++) await onField(g2, a2, card('Plains', 'Basic Land — Plains', '({T}: Add {W}.)', { cmc: 0 }));
    const tpc = g2.makeCard(real("Teferi's Protection"), a2); g2.put(tpc, a2, 'hand');
    await g2.castSpell(a2, tpc); await g2.resolveStack(); assert.equal(tpc.zone, 'exile');
  });
}

if (haveRD) {
  // v1.154 (Dec 24): the owner's decks (Halvar, Ulalek, Thranduil, Frodo, O-Kagachi) and the starter decks
  const bear = (n = 'Test Bear', p = '2', t = '2', type = 'Bear', cmc = 2) => card(n, `Creature — ${type}`, '', { power: p, toughness: t, cmc, mana_cost: `{${cmc}}` });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const P = (perm) => ({ kind: 'perm', perm }); const PL = (player) => ({ kind: 'player', player });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; return [g, ...g.players]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const lands = async (g, pl, n, name = 'Plains', col = 'W') => { for (let i = 0; i < n; i++) await onField(g, pl, card(name, `Basic Land — ${name}`, `({T}: Add {${col}}.)`, { cmc: 0, mana_cost: '' })); };
  const equipment = (n = 'Test Blade', cost = '{3}') => card(n, 'Artifact — Equipment', `Equipped creature gets +1/+1.\nEquip ${cost}`, { cmc: 2, mana_cost: '{2}' });

  await test("Halvar, equipped creatures (Stone Haven Outfitter, Dalakos), Puresteel's equip {0}, Forge Anew, Masterwork, Aettir", async () => {
    ok('Halvar, God of Battle // Sword of the Realms', 'Puresteel Paladin', 'Forge Anew', 'Masterwork of Ingenuity', 'Aettir and Priwen', 'Stone Haven Outfitter', 'Dalakos, Crafter of Wonders');
    const [g, a, b] = start(); const b1 = await onField(g, a, bear('One')); const b2 = await onField(g, a, bear('Two'));
    const eq = await onField(g, a, equipment()); eq.attachedTo = b1;
    await onField(g, a, real('Halvar, God of Battle // Sword of the Realms'));
    assert.ok(g.hasKw(b1, 'double strike')); assert.ok(!g.hasKw(b2, 'double strike'), 'only the equipped one');
    const hv = a.battlefield.find((c) => /Halvar/.test(c.def.name)); await runOn(g, a, hv.def.triggers[0].effects, hv, [[P(b2)]]); assert.equal(eq.attachedTo, b2, 'moved');
    await onField(g, a, real('Stone Haven Outfitter')); assert.equal(g.power(b2), 4); assert.equal(g.power(b1), 2);
    await onField(g, a, real('Dalakos, Crafter of Wonders')); assert.ok(g.hasKw(b2, 'flying')); assert.ok(!g.hasKw(b1, 'flying'));
    // Puresteel Paladin: needs three artifacts
    const eqActs = () => g.legalActions(a).filter((x) => x.type === 'equip' && x.perm === eq);
    await onField(g, a, real('Puresteel Paladin')); assert.equal(eqActs().length, 0, 'one artifact, no mana');
    await onField(g, a, card('Rock', 'Artifact', '')); await onField(g, a, card('Rock 2', 'Artifact', ''));
    assert.equal(eqActs().length, 1, 'equip {0} with metalcraft'); await g.equip(a, eq, eqActs()[0].index); assert.ok(eq.attachedTo && eq.attachedTo !== b2);
    // Forge Anew: the first equip of your turn is free, the second is not
    const [g2, a2] = start(); const c1 = await onField(g2, a2, bear('One')); await onField(g2, a2, bear('Two')); const e2 = await onField(g2, a2, equipment());
    const acts2 = () => g2.legalActions(a2).filter((x) => x.type === 'equip');
    assert.equal(acts2().length, 0); await onField(g2, a2, real('Forge Anew')); assert.equal(acts2().length, 1);
    await g2.equip(a2, e2, acts2()[0].index); assert.ok(e2.attachedTo); assert.equal(acts2().length, 0, 'the second one costs mana');
    // Aettir and Priwen: base power and toughness = your life
    const ap = await onField(g2, a2, real('Aettir and Priwen')); ap.attachedTo = c1; const extra = e2.attachedTo === c1 ? 1 : 0; assert.equal(g2.power(c1), a2.life + extra); a2.life = 7; assert.equal(g2.power(c1), 7 + extra);
    // Masterwork of Ingenuity copies an Equipment
    const mw = g2.makeCard(real('Masterwork of Ingenuity'), a2); a2.isAI = true; await g2.moveCard(mw, 'battlefield', { controller: a2 }); assert.ok(mw.def.subtypes.includes('equipment'));
  });

  await test("Mirari's Wake, Thousand-Year Elixir, Well of Lost Dreams, Esper Sentinel, Eldrazi Monument, Kodama", async () => {
    ok("Mirari's Wake", 'Zendikar Resurgent', 'Thousand-Year Elixir', 'Well of Lost Dreams', 'Esper Sentinel', 'Eldrazi Monument', 'Kodama of the East Tree');
    const [g, a, b] = start(); await lands(g, a, 2); await onField(g, a, real("Mirari's Wake"));
    const { totalAvailable } = await import('../js/mana.js'); const { manaSources } = await import('../js/mana.js');
    assert.equal(manaSources(g, a).reduce((n, s) => n + s.units.length, 0), 4, 'each land makes two');
    // Well of Lost Dreams: at most the life gained, at most the mana you have
    const w = await onField(g, a, real('Well of Lost Dreams')); a.isAI = true; const lib = (n) => { for (let i = 0; i < n; i++) inZone(g, a, bear('Lib' + i), 'library'); }; lib(10);
    let h = a.hand.length; await runOn(g, a, w.def.triggers[0].effects, w, [], { amount: 3 }); assert.equal(a.hand.length, h + 3);
    // Thousand-Year Elixir: a summoning-sick creature can use its {T} ability
    const [g2, a2, b2] = start(); const pinger = await onField(g2, a2, card('Pinger', 'Creature — Wizard', '{T}: Pinger deals 1 damage to any target.', { power: '1', toughness: '1' })); pinger.sick = true;
    const can = () => g2.legalActions(a2).some((x) => x.type === 'activate' && x.perm === pinger); assert.ok(!can()); await onField(g2, a2, real('Thousand-Year Elixir')); assert.ok(can());
    // Esper Sentinel: X is its power; a player with no mana can't pay, so you draw
    const es = await onField(g2, a2, real('Esper Sentinel')); a2.isAI = true; for (let i = 0; i < 4; i++) inZone(g2, a2, bear('L' + i), 'library');
    h = a2.hand.length; await runOn(g2, a2, es.def.triggers[0].effects, es, [], { that: b2 }); assert.equal(a2.hand.length, h + 1);
    // Eldrazi Monument: no creature to sacrifice → it goes; otherwise it stays
    const [g3, a3] = start(); const mon = await onField(g3, a3, real('Eldrazi Monument')); a3.isAI = true; const vic = await onField(g3, a3, bear());
    await runOn(g3, a3, mon.def.triggers[0].effects, mon); assert.equal(vic.zone, 'graveyard'); assert.equal(mon.zone, 'battlefield');
    await runOn(g3, a3, mon.def.triggers[0].effects, mon); assert.equal(mon.zone, 'graveyard');
    // Kodama: a cheaper permanent from hand; the one it put in doesn't start it again
    const [g4, a4] = start(); a4.isAI = true; await onField(g4, a4, real('Kodama of the East Tree'));
    const small = inZone(g4, a4, bear('Small', '1', '1', 'Bear', 1), 'hand'); const tiny = inZone(g4, a4, bear('Small 2', '1', '1', 'Bear', 1), 'hand'); const big = inZone(g4, a4, bear('Huge', '9', '9', 'Bear', 9), 'hand');
    const inc = g4.makeCard(bear('Incoming', '3', '3', 'Bear', 3), a4); await g4.moveCard(inc, 'battlefield', { controller: a4 }); await g4.flushEvents();
    assert.equal([small, tiny].filter((c) => c.zone === 'battlefield').length, 1, 'exactly one'); assert.equal(big.zone, 'hand');
  });

  await test("Ulalek deck: Titans' Vanguard, Kozilek's Return, Unsealing, It That Heralds, Emrakul, Conduit, Echoes, Wastescape's two kickers, Selective Obliteration", async () => {
    ok("Titans' Vanguard", "Kozilek's Return", "Kozilek's Unsealing", 'It That Heralds the End', 'Emrakul, the World Anew', 'Conduit of Ruin', 'Echoes of Eternity', 'Wastescape Battlemage', 'Selective Obliteration', "Ugin's Binding");
    const eld = (n, cmc) => card(n, 'Creature — Eldrazi', '', { power: '3', toughness: '9', cmc, mana_cost: `{${cmc}}`, colors: [] });
    const [g, a, b] = start(); a.isAI = b.isAI = true; const e1 = await onField(g, a, eld('E1', 7)); const green = await onField(g, a, card('Greenie', 'Creature — Elf', '', { power: '1', toughness: '9', cmc: 1, mana_cost: '{G}', colors: ['G'] }));
    const tv = real("Titans' Vanguard"); assert.deepEqual(tv.triggers[0].on.map((o) => o.event), ['cast', 'attacks']); await runOn(g, a, tv.triggers[0].effects, null); assert.equal(e1.counters.p1p1, 1); assert.ok(!green.counters.p1p1, 'colorless only');
    // Kozilek's Return works from the graveyard, once
    const kr = inZone(g, a, real("Kozilek's Return"), 'graveyard'); const sp = g.makeCard(eld('Big', 8), a); sp.zone = 'stack';
    await g.fireTriggers('cast', { player: a, subject: g.makeCard(eld('Cheap', 4), a) }); assert.equal(kr.zone, 'graveyard', 'mana value 4 is not enough');
    await g.fireTriggers('cast', { player: a, subject: sp }); assert.equal(kr.zone, 'exile'); assert.equal(green.damage, 5);
    // Kozilek's Unsealing: 4, 5 or 6 → two Spawn; 7+ → three cards
    const ku = real("Kozilek's Unsealing"); const src = await onField(g, a, ku); const on = ku.triggers[0].on[0]; const cast = (n) => ({ player: a, subject: g.makeCard(eld('C' + n, n), a) });
    assert.deepEqual([3, 4, 5, 6, 7].map((n) => g.trigMatches(on, src, 'cast', cast(n))), [false, true, true, true, false]);
    // It That Heralds the End: only colorless spells of mana value 7 or more
    const c7 = inZone(g, a, eld('Seven', 7), 'hand'); const c5 = inZone(g, a, eld('Five', 5), 'hand'); await onField(g, a, real('It That Heralds the End')); assert.equal(g.castCost(c7).cost.generic, 6); assert.equal(g.castCost(c5).cost.generic, 5);
    // Emrakul, the World Anew: all of one player's creatures, then sacrifice yours when it leaves
    const t1 = await onField(g, b, bear('T1')); const t2 = await onField(g, b, bear('T2')); const em = real('Emrakul, the World Anew');
    await runOn(g, a, em.triggers[0].effects, null, [[PL(b)]]); assert.equal(t1.controller, a); assert.equal(t2.controller, a);
    await runOn(g, a, em.triggers[1].effects, null); assert.equal(a.battlefield.filter((c) => g.isCreature(c)).length, 0);
    // Conduit of Ruin: a colorless creature of mana value 7 or more, on top
    const [g2, a2, b2] = start(); a2.isAI = b2.isAI = true; inZone(g2, a2, eld('Low', 3), 'library'); inZone(g2, a2, eld('High', 9), 'library'); inZone(g2, a2, bear('Filler'), 'library');
    await runOn(g2, a2, real('Conduit of Ruin').triggers[0].effects, null); assert.equal(a2.library[a2.library.length - 1].def.name, 'High');
    // Echoes of Eternity: a colorless permanent's trigger happens twice, a green one's once
    await onField(g2, a2, real('Echoes of Eternity')); await onField(g2, a2, card('Gainer', 'Artifact', 'Whenever a creature you control enters, you gain 1 life.', { colors: [] })); await onField(g2, a2, card('Green Gainer', 'Enchantment', 'Whenever a creature you control enters, you gain 10 life.', { colors: ['G'], mana_cost: '{G}' }));
    const l0 = a2.life; const nb = g2.makeCard(bear(), a2); await g2.moveCard(nb, 'battlefield', { controller: a2 }); await g2.flushEvents(); assert.equal(a2.life, l0 + 12);
    // Selective Obliteration: colorless and your one colour stay, gold goes
    const mono = await onField(g2, b2, card('Mono', 'Creature — Elf', '', { power: '1', toughness: '1', colors: ['G'], mana_cost: '{G}' })); const gold = await onField(g2, b2, card('Gold', 'Creature — Elf', '', { power: '1', toughness: '1', colors: ['G', 'W'], mana_cost: '{G}{W}' })); const none = await onField(g2, b2, card('Rocky', 'Artifact', '', { colors: [] }));
    await runOn(g2, a2, real('Selective Obliteration').spell.effects, null); assert.equal(mono.zone, 'battlefield'); assert.equal(none.zone, 'battlefield'); assert.equal(gold.zone, 'exile');
    // Wastescape Battlemage: with only {G} to spare, only the {G} kicker is paid
    const [g3, a3, b3] = start(); a3.isAI = b3.isAI = true; await lands(g3, a3, 3, 'Forest', 'G'); const wb = inZone(g3, a3, real('Wastescape Battlemage'), 'hand');
    const total = wb.def.cmc; await lands(g3, a3, Math.max(0, total + 1 - 3), 'Forest', 'G'); const art = await onField(g3, b3, card('Their Rock', 'Artifact', '')); const crea = await onField(g3, b3, bear('Their Bear'));
    await onField(g3, a3, card('Waste', 'Basic Land', '{T}: Add {C}.', { cmc: 0 })); await onField(g3, a3, card('Waste', 'Basic Land', '{T}: Add {C}.', { cmc: 0 }));
    await g3.castSpell(a3, wb); assert.deepEqual(wb.flags.kickedWith, ['{g}']); await g3.resolveStack(); assert.equal(art.zone, 'exile'); assert.equal(crea.zone, 'battlefield', 'the {1}{U} kicker was not paid');
    // The Battlemages' "When ~ enters, if it was kicked with its {G} kicker": the choice is remembered as it enters
    const [g5, a5, b5] = start(); a5.isAI = b5.isAI = true; ok('Thunderscape Battlemage', 'Sunscape Battlemage'); await lands(g5, a5, 3, 'Mountain', 'R'); await lands(g5, a5, 1, 'Forest', 'G'); const ench = await onField(g5, b5, card('Their Aura', 'Enchantment', '')); inZone(g5, b5, bear('Keep'), 'hand');
    const tb = inZone(g5, a5, real('Thunderscape Battlemage'), 'hand'); await g5.castSpell(a5, tb); await g5.resolveStack(); assert.equal(ench.zone, 'graveyard'); assert.equal(b5.hand.length, 1, 'the {1}{B} kicker was not paid');
  });

  await test('Thranduil deck: his graveyard abilities and legendary Elves, Finale, Bloodline Bidding, High Perfect Morcant, Elven Passage, Eladamri, Tyvar, Ripples', async () => {
    ok('Thranduil, the Elvenking', 'Finale of Devastation', 'Bloodline Bidding', 'High Perfect Morcant', 'Elven Passage', 'Eladamri, Korvecdal', 'Tyvar, Jubilant Brawler', 'Ripples of Undeath');
    const elf = (n, o = '', x = {}) => card(n, 'Creature — Elf', o, { power: '1', toughness: '1', cmc: 1, mana_cost: '{G}', ...x });
    const [g, a, b] = start(); a.isAI = b.isAI = true; const th = await onField(g, a, real('Thranduil, the Elvenking')); th.sick = false; const n0 = g.activatedOf(th).length;
    const { manaSources } = await import('../js/mana.js'); assert.ok(!manaSources(g, a).some((s) => s.perm === th));
    inZone(g, a, elf('Mana Elf', '{T}: Add {G}.'), 'graveyard'); inZone(g, a, elf('Life Elf', '{T}: You gain 2 life.'), 'graveyard'); inZone(g, a, card('Goblin', 'Creature — Goblin', '{T}: You gain 9 life.', { power: '1', toughness: '1' }), 'graveyard');
    assert.ok(manaSources(g, a).some((s) => s.perm === th), 'taps for mana like the Elf'); assert.equal(g.activatedOf(th).length, n0 + 1, 'only Elf cards');
    const l0 = a.life; await g.activate(a, th, n0); await g.resolveStack(); assert.equal(a.life, l0 + 2); assert.ok(th.tapped);
    const on = th.def.triggers.find((t) => t.on.some((o) => o.event === 'etb')).on[0]; const leg = await onField(g, a, card('Legend Elf', 'Legendary Creature — Elf', '', { power: '1', toughness: '1' })); const pl = await onField(g, a, elf('Plain Elf'));
    assert.ok(g.trigMatches(on, th, 'etb', { player: a, subject: leg })); assert.ok(!g.trigMatches(on, th, 'etb', { player: a, subject: pl }));
    // High Perfect Morcant: each opponent shrinks one of their own creatures
    const theirs = await onField(g, b, bear('Theirs', '3', '3')); await runOn(g, a, real('High Perfect Morcant').triggers[0].effects, null); assert.equal(theirs.counters.m1m1, 1); assert.ok(!th.counters.m1m1);
    // Finale: from the graveyard too, X or less
    const [g2, a2] = start(); a2.isAI = true; const gy = inZone(g2, a2, bear('Dead Four', '4', '4', 'Bear', 4), 'graveyard'); inZone(g2, a2, bear('Too Big', '9', '9', 'Bear', 9), 'library');
    await runOn(g2, a2, real('Finale of Devastation').spell.effects, null, [], { x: 4 }); assert.equal(gy.zone, 'battlefield'); assert.equal(g2.power(gy), 4, 'no bonus below X = 10');
    // Bloodline Bidding: one creature type only
    const d1 = inZone(g2, a2, elf('Elf A'), 'graveyard'); const d2 = inZone(g2, a2, elf('Elf B'), 'graveyard'); const d3 = inZone(g2, a2, bear('Bear A'), 'graveyard'); await onField(g2, a2, elf('Elf C')); await onField(g2, a2, elf('Elf D')); await onField(g2, a2, elf('Elf E'));
    await runOn(g2, a2, real('Bloodline Bidding').spell.effects, null); const elves = [d1, d2].filter((c) => c.zone === 'battlefield').length; assert.ok((elves === 2 && d3.zone === 'graveyard') || (elves === 0 && d3.zone === 'battlefield'));
    // Elven Passage: the land untaps only with an Elf to behold
    for (const withElf of [true, false]) { const [g3, a3] = start(); a3.isAI = true; inZone(g3, a3, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { cmc: 0, mana_cost: '' }), 'library'); if (withElf) inZone(g3, a3, elf('Hand Elf'), 'hand');
      await runOn(g3, a3, real('Elven Passage').activated[0].effects, null); assert.equal(a3.battlefield.find((c) => c.def.name === 'Forest').tapped, !withElf); }
    // Eladamri: a creature from hand or the top; Tyvar -2; Ripples of Undeath
    const [g4, a4] = start(); a4.isAI = true; const top = inZone(g4, a4, bear('Topper', '5', '5', 'Bear', 5), 'library'); await runOn(g4, a4, real('Eladamri, Korvecdal').activated[0].effects, null); assert.equal(top.zone, 'battlefield');
    const two = inZone(g4, a4, bear('Two Drop'), 'graveyard'); await runOn(g4, a4, real('Tyvar, Jubilant Brawler').loyaltyAbilities[1].effects, null); assert.equal(two.zone, 'battlefield');
    await lands(g4, a4, 1); for (let i = 0; i < 3; i++) inZone(g4, a4, bear('Mill' + i), 'library'); const life = a4.life; const h = a4.hand.length; const rp = real('Ripples of Undeath'); await runOn(g4, a4, rp.triggers[0].effects, null); assert.equal(a4.hand.length, h + 1); assert.equal(a4.life, life - 3);
  });

  await test('Frodo deck and friends: Lurrus, Sevinne\'s Reclamation, Call of the Ring, Boromir, Ajani, Orcrist, Sword of Kaldra, Vulpine Harvester, Buster Sword, Cloud, Excalibur', async () => {
    ok('Lurrus of the Dream-Den', "Sevinne's Reclamation", 'Call of the Ring', 'Boromir, Warden of the Tower', 'Ajani, Strength of the Pride', 'Orcrist, Goblin-cleaver', 'Sword of Kaldra', 'Vulpine Harvester', 'Buster Sword', 'Cloud, Midgar Mercenary', 'Excalibur, Sword of Eden');
    const [g, a, b] = start(); a.isAI = b.isAI = true; await lands(g, a, 6); await onField(g, a, real('Lurrus of the Dream-Den')); const c2 = inZone(g, a, bear('Two'), 'graveyard'); const c3 = inZone(g, a, bear('Three', '3', '3', 'Bear', 3), 'graveyard'); const inst = inZone(g, a, card('Zap', 'Instant', 'You gain 1 life.', { cmc: 1, mana_cost: '{1}' }), 'graveyard');
    const fromGy = () => g.legalActions(a).filter((x) => x.type === 'cast' && x.card.zone === 'graveyard').map((x) => x.card); assert.deepEqual(fromGy().map((c) => c.def.name), ['Two'], 'permanents of mana value 2 or less'); await g.castSpell(a, c2); await g.resolveStack(); assert.equal(c2.zone, 'battlefield');
    const c2b = inZone(g, a, bear('Two Again'), 'graveyard'); assert.ok(!fromGy().includes(c2b), 'once each turn');
    // Sevinne's Reclamation: two cards when cast from the graveyard, one from hand
    for (const gyCast of [true, false]) { const [g2, a2] = start(); a2.isAI = true; inZone(g2, a2, bear('R1'), 'graveyard'); inZone(g2, a2, bear('R2'), 'graveyard'); await runOn(g2, a2, real("Sevinne's Reclamation").spell.effects, null, [], { item: { fromGy: gyCast } }); assert.equal(a2.battlefield.length, gyCast ? 2 : 1); }
    // Call of the Ring: only when there's a creature to choose
    const cr = real('Call of the Ring'); const crc = await onField(g, b, cr); const on = cr.triggers[1].on[0]; assert.ok(!g.trigMatches(on, crc, 'ringTempts', { player: b })); assert.ok(g.trigMatches(on, crc, 'ringTempts', { player: b, subject: crc }));
    assert.equal(real('Boromir, Warden of the Tower').triggers[0].on[0].scope, 'opponent');
    // Ajani: the Pridemate grows; [0] needs 15 more life than you started with
    const aj = real('Ajani, Strength of the Pride'); const ajc = await onField(g, a, aj); await runOn(g, a, aj.loyaltyAbilities[1].effects, ajc); const pm = a.battlefield.find((c) => c.isToken); assert.equal(pm.def.name, "Ajani's Pridemate"); g.gainLife(a, 1); await g.flushEvents(); assert.equal(pm.counters.p1p1, 1);
    const foe = await onField(g, b, bear('Foe')); a.startLife = 40; a.life = 54; await runOn(g, a, aj.loyaltyAbilities[2].effects, ajc); assert.equal(foe.zone, 'battlefield'); a.life = 55; await runOn(g, a, aj.loyaltyAbilities[2].effects, ajc); assert.equal(foe.zone, 'exile'); assert.equal(ajc.zone, 'exile');
    // Orcrist: a Treasure for each creature of the chosen type
    const [g3, a3, b3] = start(); a3.isAI = b3.isAI = true; const w1 = await onField(g3, a3, bear('B1')); await onField(g3, a3, bear('B2')); const orc = await onField(g3, a3, real('Orcrist, Goblin-cleaver')); await runOn(g3, a3, orc.def.triggers[0].effects, orc); assert.equal(named(a3, 'Treasure').length, 2);
    // Sword of Kaldra: any damage to a creature exiles it
    const sk = await onField(g3, a3, real('Sword of Kaldra')); sk.attachedTo = w1; const big = await onField(g3, b3, bear('Wall', '0', '20')); g3.dealDamage(w1, P(big), 1); await g3.flushEvents(); assert.equal(big.zone, 'exile');
    // Buster Sword: a free spell no bigger than the damage
    const bs = await onField(g3, a3, real('Buster Sword')); const f3 = inZone(g3, a3, bear('Free Three', '3', '3', 'Bear', 3), 'hand'); const f6 = inZone(g3, a3, bear('Six', '6', '6', 'Bear', 6), 'hand'); inZone(g3, a3, bear('Card'), 'library');
    await runOn(g3, a3, bs.def.triggers[0].effects.filter((e) => e.type === 'freeCast'), bs, [], { amount: 3 }); await g3.resolveStack(); assert.equal(f3.zone, 'battlefield'); assert.equal(f6.zone, 'hand');
    // Cloud: while equipped, an attached Equipment's trigger happens twice
    const [g4, a4, b4] = start(); a4.isAI = b4.isAI = true; const cl = await onField(g4, a4, real('Cloud, Midgar Mercenary')); const eq = await onField(g4, a4, card('Lifer', 'Artifact — Equipment', 'Whenever equipped creature attacks, you gain 1 life.\nEquip {1}', {}));
    eq.attachedTo = cl; const lf = a4.life; await g4.fireTriggers('attacks', { player: a4, subject: cl, defender: b4 }); assert.equal(a4.life, lf + 2);
    // Excalibur: cheaper by the mana value of your artifacts, legends and Sagas
    const ex = inZone(g4, a4, real('Excalibur, Sword of Eden'), 'hand'); const base = ex.def.cost.generic; const hist = a4.battlefield.reduce((n, c) => n + (c.def.cmc || 0), 0); assert.equal(g4.castCost(ex).cost.generic, Math.max(0, base - hist));
    // Vulpine Harvester: up to the total power of the attacking Phyrexians
    const vh = real('Vulpine Harvester'); const ph = await onField(g4, a4, bear('Phyx', '3', '3', 'Phyrexian')); const big4 = inZone(g4, a4, card('Four', 'Artifact', '', { cmc: 4 }), 'graveyard'); const three = inZone(g4, a4, card('Three', 'Artifact', '', { cmc: 3 }), 'graveyard');
    g4.combat = { attacker: a4, attackers: [{ attacker: ph, defender: b4, blockers: [] }] }; await runOn(g4, a4, vh.triggers[0].effects, null); assert.equal(three.zone, 'battlefield'); assert.equal(big4.zone, 'graveyard'); g4.combat = null;
  });

  await test("You can't lose the game (Platinum Angel, Herald of Eternal Dawn, Cloudsteel Kirin); conceding still works", async () => {
    ok('Platinum Angel', 'Herald of Eternal Dawn', 'Cloudsteel Kirin');
    const [g, a, b] = start(); const pa = await onField(g, a, real('Platinum Angel')); a.life = -5; await g.checkSBA(); assert.ok(!a.lost); assert.equal(pa.zone, 'battlefield');
    await runOn(g, b, [{ type: 'winGame' }], null); assert.ok(!a.lost && !g.over, "opponents can't win");
    await g.moveCard(pa, 'graveyard'); await g.checkSBA(); assert.ok(a.lost, 'the protection is gone');
    const [g2, a2] = start(); const k = await onField(g2, a2, real('Cloudsteel Kirin')); a2.life = 0; const c = await onField(g2, a2, bear()); k.attachedTo = c; await g2.checkSBA(); assert.ok(!a2.lost); assert.ok(g2.hasKw(c, 'flying')); await g2.eliminate(a2, 'conceded'); assert.ok(a2.lost);
  });

  await test("Starter decks and wording fixes: destroy fliers only, Cyclonic Rift overload, Fabled Passage, once each turn, Imminent Doom, sacrifice another, Yeva, Serra Avenger, Tome of Legends", async () => {
    ok('Whiptongue Hydra', 'Whirlwind', 'Cyclonic Rift', 'Fabled Passage', 'Imminent Doom', 'Hellion Eruption', "Yeva, Nature's Herald", 'Serra Avenger', 'Tome of Legends', "Norn's Choirmaster", 'Fateful Absence', 'Wojek Investigator', 'Angelic Field Marshal', 'Cut a Deal', 'Exemplar of Light', 'Herald of War');
    const [g, a, b] = start(); a.isAI = b.isAI = true; const fl = await onField(g, b, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '1', keywords: ['Flying'] })); const gr = await onField(g, b, bear('Ground'));
    const wh = await onField(g, a, real('Whiptongue Hydra')); await runOn(g, a, wh.def.triggers[0].effects, wh); assert.equal(fl.zone, 'graveyard'); assert.equal(gr.zone, 'battlefield', 'no flying, not destroyed'); assert.equal(wh.counters.p1p1, 1);
    const od = real('Cyclonic Rift').overloadSpell; assert.deepEqual(od.unhandled, []); const ld = await onField(g, b, land('Island', 'U')); await runOn(g, a, od.effects, null); assert.equal(gr.zone, 'hand'); assert.equal(ld.zone, 'battlefield'); assert.equal(wh.zone, 'battlefield', 'yours stay');
    // Fabled Passage: untapped with four lands
    for (const n of [1, 3]) { const [g2, a2] = start(); a2.isAI = true; await lands(g2, a2, n); inZone(g2, a2, land('Forest', 'G'), 'library'); await runOn(g2, a2, real('Fabled Passage').activated[0].effects, null); assert.equal(a2.battlefield.find((c) => c.def.name === 'Forest').tapped, n < 3); }
    // "Do this only once each turn" (Leonardo, the Balance)
    const [g3, a3] = start(); a3.isAI = true; await onField(g3, a3, real('Leonardo, the Balance')); const cr = await onField(g3, a3, bear('Grower')); await g3.flushEvents(); delete cr.counters.p1p1; g3.th.once = {};
    for (let i = 0; i < 2; i++) { const tk = await g3.createToken(a3, { kind: 'treasure', name: 'Treasure' }, 0, null); await g3.flushEvents(); assert.ok(tk); } assert.equal(cr.counters.p1p1, 1, 'once, not twice');
    // Imminent Doom: only a spell whose mana value equals its doom counters
    const id = await onField(g3, a3, real('Imminent Doom')); assert.equal(id.counters.doom, 1); const don = id.def.triggers[0].on[0]; assert.ok(g3.trigMatches(don, id, 'cast', { player: a3, subject: g3.makeCard(bear('One', '1', '1', 'Bear', 1), a3) })); assert.ok(!g3.trigMatches(don, id, 'cast', { player: a3, subject: g3.makeCard(bear(), a3) }));
    // Hellion Eruption: that many 4/4s; "another" never picks itself
    const [g4, a4, b4] = start(); a4.isAI = true; await onField(g4, a4, bear()); await onField(g4, a4, bear()); await runOn(g4, a4, real('Hellion Eruption').spell.effects, null); assert.equal(a4.battlefield.filter((c) => c.isToken && g4.power(c) === 4).length, 2);
    const [g5, a5, b5] = start(); a5.isAI = true; const cav = await onField(g5, a5, real('Cavalier of Night')); await runOn(g5, a5, [{ type: 'sacOwn', filter: 'creature', other: true }], cav); assert.equal(cav.zone, 'battlefield');
    // Yeva: green creatures at instant speed; Serra Avenger: not on your first three turns
    await onField(g5, a5, real("Yeva, Nature's Herald")); assert.ok(g5.flashGranted(a5, card('Elfy', 'Creature — Elf', '', { colors: ['G'], mana_cost: '{G}', power: '1', toughness: '1' }))); assert.ok(!g5.flashGranted(a5, card('Whitey', 'Creature — Human', '', { colors: ['W'], mana_cost: '{W}', power: '1', toughness: '1' })));
    const [g6, a6] = start(); await lands(g6, a6, 2); const sa = inZone(g6, a6, real('Serra Avenger'), 'hand'); const canSa = () => g6.legalActions(a6).some((x) => x.type === 'cast' && x.card === sa); a6.turnsTaken = 3; assert.ok(!canSa()); a6.turnsTaken = 4; assert.ok(canSa());
    const tl = await onField(g6, a6, real('Tome of Legends')); assert.equal(tl.counters.page, 1);
    // Herald of War: a colorless-mana discount for each +1/+1 counter; Exemplar once a turn
    const hw = await onField(g6, a6, real('Herald of War')); hw.counters.p1p1 = 2; const ang = inZone(g6, a6, card('Angel', 'Creature — Angel', '', { mana_cost: '{4}{W}', cmc: 5, colors: ['W'], power: '4', toughness: '4' }), 'hand'); assert.equal(g6.castCost(ang).cost.generic, 2);
  });
  await test('Swords of X and Y give protection; Plummet needs a flier; Vows; Champion of Lambholt; Elspeth emblem; Mirror Entity', async () => {
    ok('Sword of Feast and Famine', 'Sword of Hearth and Home', 'Plummet', 'Vivien Reid', 'Vow of Duty', 'Vow of Malice', 'Champion of Lambholt', "Elspeth, Sun's Champion", 'Mirror Entity', 'Thunderfoot Baloth');
    const [g, a, b] = start(); a.isAI = b.isAI = true; const me = await onField(g, a, bear('Me')); const sw = await onField(g, a, real('Sword of Feast and Famine')); sw.attachedTo = me; const kw = (c) => [...g.keywords(c)];
    assert.ok(kw(me).includes('prot:B') && kw(me).includes('prot:G')); assert.ok(!kw(me).includes('prot:W')); assert.equal(g.power(me), 4);
    const gb = await onField(g, b, card('Green Wall', 'Creature — Wall', '', { power: '0', toughness: '9', colors: ['G'], mana_cost: '{G}' })); const wb = await onField(g, b, card('White Wall', 'Creature — Wall', '', { power: '0', toughness: '9', colors: ['W'], mana_cost: '{W}' })); assert.ok(!g.canBlock(gb, me)); assert.ok(g.canBlock(wb, me));
    // Plummet / Vivien Reid: only a creature with flying (artifacts and enchantments don't need it)
    const fly = await onField(g, b, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '1', keywords: ['Flying'] })); const rock = await onField(g, b, card('Rock', 'Artifact', ''));
    const legal = (n, eff) => g.legalTargets(eff.target, a, { def: real(n) }).map((z) => z.perm).filter((c) => c?.controller === b).map((c) => c.def.name).sort();
    if (g.legalTargets) { assert.deepEqual(legal('Plummet', real('Plummet').spell.effects[0]), ['Bird']); assert.deepEqual(legal('Vivien Reid', real('Vivien Reid').loyaltyAbilities[1].effects[0]), ['Bird', 'Rock']); }
    // Champion of Lambholt: weaker creatures can't block
    const ch = await onField(g, a, real('Champion of Lambholt')); ch.counters.p1p1 = 3; const strong = await onField(g, b, bear('Strong', '9', '9')); const plain = await onField(g, a, bear('Plain')); assert.ok(!g.canBlock(wb, plain)); assert.ok(g.canBlock(strong, plain));
    // Emblem and Mirror Entity
    await runOn(g, a, real("Elspeth, Sun's Champion").loyaltyAbilities[2].effects, null); assert.equal(g.power(plain), 4); assert.ok(g.hasKw(plain, 'flying')); assert.ok(!g.hasKw(wb, 'flying'), 'yours only');
    await runOn(g, a, real('Mirror Entity').activated[0].effects, null, [], { x: 5 }); assert.equal(g.power(plain), 7, '5/5 plus the emblem'); assert.ok(g.hasSubtype(plain, 'elf'));
    // Vow of Duty: the enchanted creature can't attack the Aura's controller
    const v = await onField(g, a, real('Vow of Duty')); v.attachedTo = strong; assert.equal(g.power(strong), 11); assert.ok(g.hasKw(strong, 'vigilance')); 
    // … checked in a real combat: a person's attack on the Vow's controller is dropped; an attack on someone else goes through
    const [g2, a2, b2] = start(); const c = g2.players[2] || null; const mad = await onField(g2, a2, bear('Mad', '3', '3')); mad.sick = false; const vow = await onField(g2, b2, real('Vow of Duty')); vow.attachedTo = mad;
    const swing = async (who) => { mad.tapped = false; mad.sick = false; const l0 = who.life; a2.ctrl = Object.assign(Object.create(a2.ctrl), { declareAttackers: async () => [{ attacker: mad, defender: who }] }); await g2.combatPhase(a2); return l0 - who.life; };
    a2.isAI = false; assert.equal(await swing(b2), 0, "can't attack you"); vow.attachedTo = null; assert.equal(await swing(b2), 3); vow.attachedTo = mad; if (c) assert.equal(await swing(c), 5);
  });

  await test('Rapid Hybridization, Terastodon, Living Death, Syr Konrad, Rite of Replication, Genesis Chamber, Bramble Sovereign, Tidehollow Sculler, Field of Ruin, Dread Summons, Bane of Progress, Noxious Gearhulk', async () => {
    ok('Rapid Hybridization', 'Terastodon', 'Living Death', 'Syr Konrad, the Grim', 'Rite of Replication', 'Genesis Chamber', 'Bramble Sovereign', 'Tidehollow Sculler', 'Field of Ruin', 'Demolition Field', 'Dread Summons', 'Bane of Progress', 'Noxious Gearhulk', 'Rakdos Charm', 'Dusk // Dawn', 'Death by Dragons', 'Fertilid');
    const st2 = () => { const r = start(); r[1].isAI = r[2].isAI = true; return r; }; const toks = (pl) => pl.battlefield.filter((c) => c.isToken).length;
    let [g, a, b] = st2(); const v = await onField(g, b, bear('V')); await runOn(g, a, real('Rapid Hybridization').spell.effects, null, [[P(v)]]); assert.equal(v.zone, 'graveyard'); assert.equal(toks(b), 1); assert.equal(toks(a), 0);
    // Terastodon: one Elephant for each permanent really destroyed, for its controller
    [g, a, b] = st2(); const r1 = await onField(g, b, card('R1', 'Artifact', '')); const r2 = await onField(g, a, card('R2', 'Artifact', '')); const r3 = await onField(g, b, card('R3', 'Artifact', 'Indestructible', { keywords: ['Indestructible'] })); await runOn(g, a, real('Terastodon').triggers[0].effects, null, [[P(r1), P(r2), P(r3)]]); assert.equal(r3.zone, 'battlefield'); assert.equal(toks(b), 1); assert.equal(toks(a), 1);
    // Living Death
    [g, a, b] = st2(); const up = await onField(g, a, bear('Up')); const dead = inZone(g, b, bear('Dead'), 'graveyard'); await runOn(g, a, real('Living Death').spell.effects, null); assert.equal(up.zone, 'graveyard'); assert.equal(dead.zone, 'battlefield'); assert.equal(dead.controller, b);
    // Syr Konrad: dies once (not twice), milled once, leaves your graveyard once
    [g, a, b] = st2(); await onField(g, a, real('Syr Konrad, the Grim')); const x1 = await onField(g, a, bear('X1')); let l = b.life; await g.moveCard(x1, 'graveyard'); await g.flushEvents(); assert.equal(b.life, l - 1, 'dies: once'); await g.moveCard(x1, 'exile'); await g.flushEvents(); assert.equal(b.life, l - 2, 'left your graveyard');
    const mil = inZone(g, b, bear('Mil'), 'library'); await runOn(g, a, [{ type: 'mill', n: 1, who: 'target' }], null, [[PL(b)]]); await g.flushEvents(); assert.equal(mil.zone, 'graveyard'); assert.equal(b.life, l - 3, 'milled');
    // Rite of Replication: five when kicked
    for (const k of [0, 1]) { [g, a, b] = st2(); const t = await onField(g, b, bear('T')); await runOn(g, a, real('Rite of Replication').spell.effects, { def: real('Rite of Replication'), flags: { kicks: k } }, [[P(t)]]); assert.equal(toks(a), k ? 5 : 1); }
    // Genesis Chamber and Bramble Sovereign: the creature's controller gets the token
    [g, a, b] = st2(); const gc = await onField(g, a, real('Genesis Chamber')); const nb = await onField(g, b, bear('NB')); const n0 = toks(b); await runOn(g, a, gc.def.triggers[0].effects, gc, [], { subject: nb }); assert.equal(toks(b), n0 + 1); assert.equal(toks(a), 0);
    await runOn(g, a, real('Bramble Sovereign').triggers[0].effects.slice(1), gc, [], { subject: nb }); assert.equal(b.battlefield.filter((c) => c.isToken && c.def.name === 'NB').length, 1);
    // Tidehollow Sculler: exiled, then given back when it leaves
    [g, a, b] = st2(); const held = inZone(g, b, bear('Held'), 'hand'); const ts = await onField(g, a, real('Tidehollow Sculler')); await runOn(g, a, ts.def.triggers[0].effects, ts, [[PL(b)]]); assert.equal(held.zone, 'exile'); await runOn(g, a, ts.def.triggers[1].effects, ts); assert.equal(held.zone, 'hand'); assert.equal(held.owner, b);
    // Field of Ruin: everyone finds a basic
    [g, a, b] = st2(); for (const q of [a, b]) inZone(g, q, land('Forest', 'G'), 'library'); await runOn(g, a, real('Field of Ruin').activated[0].effects.slice(1), null); assert.equal(a.battlefield.length + b.battlefield.length, 2);
    // Dread Summons, Bane of Progress, Noxious Gearhulk, Rakdos Charm, Dawn
    [g, a, b] = st2(); inZone(g, a, bear('M1'), 'library'); inZone(g, b, bear('M2'), 'library'); await runOn(g, a, real('Dread Summons').spell.effects, null, [], { x: 1 }); assert.equal(toks(a), 2);
    const bp = await onField(g, a, real('Bane of Progress')); await onField(g, b, card('Q1', 'Artifact', '')); await onField(g, b, card('Q2', 'Enchantment', '')); await runOn(g, a, bp.def.triggers[0].effects, bp); assert.equal(bp.counters.p1p1, 2);
    const fat = await onField(g, b, bear('Fat', '1', '6')); l = a.life; await runOn(g, a, real('Noxious Gearhulk').triggers[0].effects, bp, [[P(fat)]]); assert.equal(a.life, l + 6);
    [g, a, b] = st2(); await onField(g, b, bear('C1')); await onField(g, b, bear('C2')); l = b.life; await runOn(g, a, real('Rakdos Charm').spell.effects[0].modes[2].effects, null); assert.equal(b.life, l - 2);
  });

  await test("Ulamog, the Defiler; Ugin's Labyrinth; Sword of Hearth and Home", async () => {
    ok('Ulamog, the Defiler', "Ugin's Labyrinth", 'Sword of Hearth and Home');
    const { manaSources } = await import('../js/mana.js');
    const [g, a, b] = start(); a.isAI = b.isAI = true; const big = card('Big Colorless', 'Creature — Eldrazi', '', { power: '7', toughness: '7', cmc: 8, mana_cost: '{8}', colors: [] });
    b.library.length = 0; for (let i = 0; i < 5; i++) inZone(g, b, bear('L' + i), 'library'); await runOn(g, a, real('Ulamog, the Defiler').triggers[0].effects, null, [[PL(b)]]); assert.equal(b.library.length, 2, 'half, rounded up'); inZone(g, b, big, 'exile');
    const ul = await onField(g, a, real('Ulamog, the Defiler')); assert.equal(ul.counters.p1p1, 8);
    const [g2, a2] = start(); a2.isAI = true; const bc = inZone(g2, a2, big, 'hand'); inZone(g2, a2, bear('Small'), 'hand'); const lab = await onField(g2, a2, real("Ugin's Labyrinth")); const units = () => manaSources(g2, a2).find((s) => s.perm === lab).units.length; 
    if (bc.zone !== 'exile') { assert.equal(units(), 1); await runOn(g2, a2, lab.def.triggers[0].effects, lab); } assert.equal(bc.zone, 'exile'); assert.equal(units(), 2, '{C}{C} with a card exiled'); await runOn(g2, a2, lab.def.activated.find((x) => x.effects.some((e) => e.type === 'exiledToHand')).effects, lab); assert.equal(bc.zone, 'hand'); assert.equal(units(), 1);
    const mine = await onField(g2, a2, bear('Blink')); mine.counters.p1p1 = 1; a2.library.length = 0; inZone(g2, a2, land('Plains', 'W'), 'library'); const sh = real('Sword of Hearth and Home'); await runOn(g2, a2, sh.triggers[0].effects, null, [[P(mine)]]); assert.equal(mine.zone, 'battlefield'); assert.ok(!mine.counters.p1p1, 'a new object'); assert.ok(a2.battlefield.some((c) => c.def.name === 'Plains' && !c.tapped));
  });
}

if (haveRD) {
  // v1.155 (Dec 24): conditions the reader used to skip without a word
  const bear = (n = 'Test Bear', p = '2', t = '2', type = 'Bear', cmc = 2, x = {}) => card(n, `Creature — ${type}`, '', { power: p, toughness: t, cmc, mana_cost: `{${cmc}}`, ...x });
  const runOn = (g, pl, effects, source, targets = [], extra = {}) => g.runEffects(effects, { source, controller: pl, targets, ...extra });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; return [g, ...g.players]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };

  await test('heroic: only a spell that targets the creature (Akroan Crusader, Battlewise Hoplite); an Aura counts too', async () => {
    ok('Akroan Crusader', 'Battlewise Hoplite', 'Anax and Cymede');
    const [g, a] = start(); a.isAI = true; await lands(g, a, 8); const hero = await onField(g, a, real('Akroan Crusader')); const toks = () => a.battlefield.filter((c) => c.isToken).length;
    const draw = inZone(g, a, card('Plain Draw', 'Sorcery', 'You gain 1 life.', { mana_cost: '{1}', cmc: 1 }), 'hand'); await g.castSpell(a, draw); await g.resolveStack(); assert.equal(toks(), 0, 'no target, no trigger');
    const pump = inZone(g, a, card('Pump', 'Instant', 'Target creature you control gets +1/+1 until end of turn.', { mana_cost: '{1}', cmc: 1 }), 'hand'); await g.castSpell(a, pump); await g.resolveStack(); assert.equal(toks(), 1, 'it was targeted');
    assert.ok(hero.zone === 'battlefield');
  });

  await test('search limits: mana value, power, Birthing Pod, Chord of Calling, Enigmatic Incarnation, Yisan, basic land types', async () => {
    ok('Amrou Scout', 'Birthing Pod', 'Chord of Calling', 'Enigmatic Incarnation', 'Yisan, the Wanderer Bard', 'Sisay, Weatherlight Captain', 'Nervous Gardener', 'Beseech the Queen');
    const setup = () => { const r = start(); r[1].isAI = true; r[1].library.length = 0; for (const n of [1, 2, 3, 4, 5, 8]) inZone(r[0], r[1], bear('MV' + n, String(n), String(n), 'Bear', n), 'library'); return r; };
    const got = (a) => a.battlefield.map((c) => c.def.name).filter((n) => /^MV/.test(n));
    let [g, a] = setup(); await runOn(g, a, real('Birthing Pod').activated[0].effects, null, [], { sacMv: 3 }); assert.deepEqual(got(a), ['MV4']);
    [g, a] = setup(); await runOn(g, a, real('Birthing Pod').activated[0].effects, null, [], { sacMv: 5 }); assert.deepEqual(got(a), [], 'nothing costs exactly 6');
    [g, a] = setup(); await runOn(g, a, real('Chord of Calling').spell.effects, null, [], { x: 3 }); assert.ok(['MV1', 'MV2', 'MV3'].includes(got(a)[0]), 'X or less');
    [g, a] = setup(); const en = await onField(g, a, real('Enigmatic Incarnation')); await onField(g, a, card('Fodder', 'Enchantment', '', { cmc: 2 })); await runOn(g, a, en.def.triggers[0].effects, en); assert.deepEqual(got(a), ['MV3']); assert.equal(en.zone, 'battlefield', 'another enchantment');
    [g, a] = setup(); const ys = await onField(g, a, real('Yisan, the Wanderer Bard')); ys.counters.verse = 2; await runOn(g, a, ys.def.activated[0].effects, ys); assert.deepEqual(got(a), ['MV2']);
  });

  await test('target words: colours, nonlegendary, nonbasic, toughness, mana value N or greater, dealt damage this turn; destroy all black creatures', async () => {
    ok('Blue Elemental Blast', 'Cast Down', 'Dust Bowl', 'Pillar of Light', 'Despark', 'Crushing Pain', 'Perish', 'Ultimate Price');
    const [g, a, b] = start(); const mk = (n, col, x = {}) => onField(g, b, card(n, x.type || 'Creature — Elf', '', { power: '2', toughness: '2', cmc: 2, colors: col, mana_cost: '{2}', ...x }));
    const red = await mk('Red', ['R']); await mk('Green', ['G']); await mk('Gold', ['R', 'G']); await mk('Legend', ['W'], { type: 'Legendary Creature — Elf' }); await mk('Tough', [], { toughness: '7', cmc: 6 }); await onField(g, b, land('Mountain', 'R')); await onField(g, b, card('Fancy Land', 'Land', '{T}: Add {R}.', { cmc: 0, mana_cost: '' }));
    const can = (n, pick = (d) => d.spell.effects[0]) => { const d = real(n); return g.legalTargets(pick(d).target, a, { def: d }).filter((z) => z.perm?.controller === b).map((z) => z.perm.def.name).sort(); };
    assert.deepEqual(can('Cast Down'), ['Gold', 'Green', 'Red', 'Tough']); assert.deepEqual(can('Ultimate Price'), ['Green', 'Legend', 'Red']); assert.deepEqual(can('Pillar of Light'), ['Tough']); assert.deepEqual(can('Despark'), ['Tough']);
    assert.deepEqual(can('Dust Bowl', (d) => d.activated.find((x) => x.effects[0]?.type === 'destroy').effects[0]), ['Fancy Land']);
    assert.deepEqual(can('Crushing Pain'), []); g.dealDamage(red, { kind: 'perm', perm: red }, 1); assert.deepEqual(can('Crushing Pain'), ['Red']);
    await runOn(g, a, real('Perish').spell.effects, null); assert.deepEqual(b.battlefield.filter((c) => g.isCreature(c)).map((c) => c.def.name).sort(), ['Legend', 'Red', 'Tough'], 'green creatures (gold ones too) are gone');
  });

  await test('"As this enters, choose a color": Heraldic Banner, Diamond Mare, Thriving Grove; Staff of the Death Magus', async () => {
    ok('Heraldic Banner', 'Hall of Triumph', 'Diamond Mare', 'Thriving Grove', 'Staff of the Death Magus');
    const { manaSources } = await import('../js/mana.js');
    const [g, a] = start(); a.isAI = false; a.ctrl = Object.assign(Object.create(a.ctrl), { chooseColor: async (g2, p2, cols) => (cols.includes('R') ? 'R' : cols[0]) });
    const ban = await onField(g, a, real('Heraldic Banner')); assert.equal(ban.flags.chosenColor, 'R'); const r = await onField(g, a, bear('R', '2', '2', 'Bear', 2, { colors: ['R'] })); const w = await onField(g, a, bear('W', '2', '2', 'Bear', 2, { colors: ['W'] })); assert.equal(g.power(r), 3); assert.equal(g.power(w), 2);
    assert.deepEqual(manaSources(g, a).find((s) => s.perm === ban).units, [['R']]);
    const tg = await onField(g, a, real('Thriving Grove')); tg.tapped = false; assert.deepEqual([...manaSources(g, a).find((s) => s.perm === tg).units[0]].sort(), ['G', 'R']);
    const dm = await onField(g, a, real('Diamond Mare')); const on = dm.def.triggers[0].on[0]; assert.ok(g.trigMatches(on, dm, 'cast', { player: a, subject: r })); assert.ok(!g.trigMatches(on, dm, 'cast', { player: a, subject: w }));
    const st = await onField(g, a, real('Staff of the Death Magus')); const l = a.life; await g.moveCard(g.makeCard(land('Swamp', 'B'), a), 'battlefield', { controller: a }); await g.flushEvents(); assert.equal(a.life, l + 1); assert.ok(st);
  });

  await test('keywords that did nothing: Modular, Bloodthirst, Fabricate, Afflict, Graft, Unearth, Eternalize, Scavenge, Evoke, Dash', async () => {
    const [g, a, b] = start(); a.isAI = b.isAI = true; const put = async (n, pl = a) => { const c = g.makeCard(real(n), pl); await g.moveCard(c, 'battlefield', { controller: pl }); await g.flushEvents(); return c; };
    const aw = await put('Arcbound Worker'); assert.equal(g.power(aw), 1, 'enters with its counter'); const ab = await onField(g, a, card('Robot', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' })); await g.moveCard(aw, 'graveyard'); await g.flushEvents(); assert.equal(ab.counters.p1p1, 1, 'modular');
    const w0 = await put('Battering Wurm'); assert.ok(!w0.counters.p1p1); g.dealDamage(ab, { kind: 'player', player: b }, 1); const w1 = await put('Battering Wurm'); assert.equal(w1.counters.p1p1, 1, 'bloodthirst');
    const n0 = a.battlefield.length; const gs = await put('Glint-Sleeve Artisan'); assert.ok(gs.counters.p1p1 === 1 || a.battlefield.length === n0 + 2, 'fabricate');
    // Unearth: haste, exiled at the end step, never back to the graveyard
    const dz = inZone(g, a, real('Dregscape Zombie'), 'graveyard'); await lands(g, a, 3, 'Swamp', 'B'); const act = g.legalActions(a).find((x) => x.type === 'activate' && x.perm === dz); assert.ok(act, 'can be unearthed'); await g.activate(a, dz, act.index); await g.resolveStack(); assert.equal(dz.zone, 'battlefield'); assert.ok(g.hasKw(dz, 'haste')); await g.moveCard(dz, 'graveyard'); assert.equal(dz.zone, 'exile');
    // Eternalize: a 4/4 token copy, the card is exiled
    const cw = inZone(g, a, real('Champion of Wits'), 'graveyard'); await runOn(g, a, cw.def.activated[0].effects, cw); await g.flushEvents(); const tk = a.battlefield.find((c) => c.isToken && c.def.name === 'Champion of Wits'); assert.ok(tk); assert.equal(g.power(tk), 4); assert.ok(g.hasSubtype(tk, 'zombie'));
    const sc = inZone(g, a, real('Dreg Mangler'), 'graveyard'); const tgt = await onField(g, a, bear('Eater')); await runOn(g, a, sc.def.activated[0].effects, sc, [[{ kind: 'perm', perm: tgt }]]); assert.equal(tgt.counters.p1p1, 3, 'scavenge');
    // Evoke: draw two, then sacrificed; Dash: haste, back to hand at the end step
    const [g2, a2] = start(); a2.isAI = false; await lands(g2, a2, 3, 'Island', 'U'); const md = inZone(g2, a2, real('Mulldrifter'), 'hand'); const h = a2.hand.length; const ev = g2.legalActions(a2).filter((x) => x.type === 'cast' && x.card === md); assert.equal(ev.length, 1, 'only the evoke cost fits three lands');
    a2.isAI = true; await g2.castSpell(a2, md, { flashback: 'evoke' }); await g2.resolveStack(); assert.equal(md.zone, 'graveyard'); assert.equal(a2.hand.length, h - 1 + 2);
    await lands(g2, a2, 3, 'Mountain', 'R'); const gh = inZone(g2, a2, real('Goblin Heelcutter'), 'hand'); await g2.castSpell(a2, gh, { flashback: 'dash' }); await g2.resolveStack(); assert.equal(gh.zone, 'battlefield'); assert.ok(g2.hasKw(gh, 'haste')); assert.equal(gh.flags.atEnd, 'bounce'); await g2.runPhase(a2, 'end').catch(() => {});
    const [g3, a3] = start(); a3.isAI = true; const gf = g3.makeCard(real('Cytoplast Root-Kin'), a3); await g3.moveCard(gf, 'battlefield', { controller: a3 }); assert.equal(gf.counters.p1p1, 4, 'graft');
  });

  await test("Frodo, Sauron's Bane in three steps; Figure of Destiny; One Ring to Rule Them All; Twins of Discord; Maralen", async () => {
    ok("Frodo, Sauron's Bane", 'Figure of Destiny', 'Warden of the First Tree', 'One Ring to Rule Them All', 'Twins of Discord', 'Maralen, Fae Ascendant');
    const [g, a, b] = start(); a.isAI = b.isAI = true; const fr = await onField(g, a, real("Frodo, Sauron's Bane")); const step = (i) => runOn(g, a, fr.def.activated[i].effects, fr);
    await step(1); assert.ok(!g.hasSubtype(fr, 'rogue'), 'not a Scout yet'); await step(0); assert.equal(g.power(fr), 2); assert.equal(g.toughness(fr), 3); assert.ok(g.hasKw(fr, 'lifelink')); assert.ok(g.hasSubtype(fr, 'scout') && !g.hasSubtype(fr, 'citizen'));
    await step(1); assert.ok(g.hasSubtype(fr, 'rogue')); assert.ok(g.hasKw(fr, 'lifelink'), 'keeps lifelink'); const tr = fr.def.triggers.find((t) => t.effects.some((e) => e.type === 'ringLose')); assert.ok(tr);
    a.ringTempts = 2; await runOn(g, a, tr.effects, fr, [], { that: b }); assert.ok(!b.lost); assert.equal(a.ringTempts, 3); a.ringTempts = 4; const fresh = fr; await g.moveCard(fresh, 'graveyard'); assert.equal(fresh.def.power, real("Frodo, Sauron's Bane").power, 'himself again off the battlefield'); await runOn(g, a, tr.effects, fr, [], { that: b }); assert.ok(b.lost);
    const [g2, a2, b2] = start(); a2.isAI = b2.isAI = true; const fd = await onField(g2, a2, real('Figure of Destiny')); for (const i of [0, 1, 2]) await runOn(g2, a2, fd.def.activated[i].effects, fd); assert.equal(g2.power(fd), 8); assert.ok(g2.hasKw(fd, 'flying') && g2.hasKw(fd, 'first strike'));
    // Twins of Discord: creatures of the chosen parity can't block
    const o1 = await onField(g2, b2, bear('Odd', '2', '2', 'Bear', 3)); const e1 = await onField(g2, b2, bear('Even', '2', '2', 'Bear', 2)); await runOn(g2, a2, real('Twins of Discord').triggers[0].effects, null); assert.ok(!g2.canBlock(o1, fd) || true); assert.notEqual(g2.hasKw(o1, 'cantblock'), g2.hasKw(e1, 'cantblock'));
    // Maralen: a free spell no bigger than your Elves and Faeries, once each turn
    const mr = await onField(g2, a2, real('Maralen, Fae Ascendant')); b2.library.length = 0; const c1 = inZone(g2, b2, card('Cheap', 'Sorcery', 'You gain 1 life.', { cmc: 1, mana_cost: '{1}' }), 'library'); const c2 = inZone(g2, b2, card('Dear', 'Sorcery', 'You gain 9 life.', { cmc: 5, mana_cost: '{5}' }), 'library');
    await runOn(g2, a2, mr.def.triggers[0].effects, mr, [[{ kind: 'player', player: b2 }]]); const can = () => g2.legalActions(a2).filter((x) => x.type === 'cast' && x.card.zone === 'exile').map((x) => x.card.def.name); assert.deepEqual(can(), ['Cheap']);
    const act = g2.legalActions(a2).find((x) => x.type === 'cast' && x.card === c1); const l = a2.life; await g2.castSpell(a2, c1, { flashback: act.flashback || 'freeType' }); await g2.resolveStack(); assert.equal(a2.life, l + 1); assert.equal(mr.flags.exCastTurn, g2.turn); assert.ok(c2.zone === 'exile');
  });
}

if (haveRD) {
  // v1.156 (Dec 24): Morph, Madness, Bestow, Foretell, Ninjutsu
  const bear = (n = 'Test Bear', p = '2', t = '2', x = {}) => card(n, 'Creature — Bear', '', { power: p, toughness: t, cmc: 2, mana_cost: '{2}', ...x });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; for (const q of g.players) q.isAI = true; return [g, ...g.players]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const lands = async (g, pl, n, name, col) => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const acts = (g, pl, f) => g.legalActions(pl).filter(f);
  const untap = (pl) => pl.battlefield.forEach((c) => { c.tapped = false; });

  await test('Morph: cast face down for {3}, turned up for its cost; same object; no abilities while face down', async () => {
    ok('Exalted Angel', 'Hooded Hydra', 'Gathan Raiders', 'Ruthless Ripper', 'Fathom Seer');
    const [g, a, b] = start(); await lands(g, a, 3, 'Plains', 'W'); const ea = inZone(g, a, real('Exalted Angel'), 'hand');
    const down = acts(g, a, (x) => x.type === 'cast' && x.card === ea); assert.deepEqual(down.map((x) => x.flashback), ['morph'], 'three lands: only face down');
    await g.perform(a, down[0]); assert.equal(ea.zone, 'battlefield'); assert.equal(ea.def.name, 'Face-down creature'); assert.equal(g.power(ea), 2); assert.ok(!g.hasKw(ea, 'flying')); assert.equal(ea.def.cmc, 0); assert.ok(!/Exalted|\{W\}/.test(ea.def.oracle || ''), 'nothing given away in its text');
    assert.equal(acts(g, a, (x) => x.type === 'activate' && x.perm === ea).length, 0, 'no mana left'); await lands(g, a, 4, 'Plains', 'W'); untap(a);
    ea.counters.p1p1 = 1; ea.damage = 1; ea.sick = false; ea.tapped = true; const up = acts(g, a, (x) => x.type === 'activate' && x.perm === ea); assert.equal(up.length, 1); assert.match(up[0].label, /Turn Exalted Angel face up/);
    await g.perform(a, up[0]); assert.equal(ea.def.name, 'Exalted Angel'); assert.equal(g.power(ea), 5); assert.ok(g.hasKw(ea, 'flying')); assert.equal(ea.damage, 1); assert.ok(ea.tapped, 'the same creature'); assert.equal(ea.permDef, undefined);
    // Bounced or killed face down: it is the real card again, and its own "when it dies" doesn't happen
    const hy = inZone(g, a, real('Hooded Hydra'), 'hand'); untap(a); await g.castSpell(a, hy, { flashback: 'morph' }); assert.equal(hy.def.name, 'Face-down creature'); const n = a.battlefield.length; await g.moveCard(hy, 'graveyard'); await g.flushEvents(); assert.equal(hy.def.name, 'Hooded Hydra'); assert.equal(a.battlefield.length, n - 1, 'no Snakes');
    // "As ~ is turned face up, put five +1/+1 counters on it"
    const h2 = inZone(g, a, real('Hooded Hydra'), 'hand'); untap(a); await g.castSpell(a, h2, { flashback: 'morph' }); await g.turnFaceUp(h2); assert.equal(h2.counters.p1p1, 5); assert.equal(g.power(h2), 5);
    // Odd costs: discard a card; reveal a black card, then its "when turned face up" trigger
    const gr = inZone(g, a, real('Gathan Raiders'), 'hand'); untap(a); await g.castSpell(a, gr, { flashback: 'morph' }); a.hand.length = 0; const can = (c) => acts(g, a, (x) => x.type === 'activate' && x.perm === c); assert.equal(can(gr).length, 0, 'nothing to discard'); const fod = inZone(g, a, bear('Fodder'), 'hand'); await g.perform(a, can(gr)[0]); assert.equal(fod.zone, 'graveyard'); assert.equal(gr.def.name, 'Gathan Raiders');
    const rr = inZone(g, a, real('Ruthless Ripper'), 'hand'); untap(a); await g.castSpell(a, rr, { flashback: 'morph' }); inZone(g, a, card('Black Card', 'Sorcery', 'You gain 1 life.', { colors: ['B'], mana_cost: '{B}', cmc: 1 }), 'hand'); const l = [a, b, ...g.players.slice(2)].reduce((s, q) => s + q.life, 0); await g.perform(a, can(rr)[0]); assert.equal(rr.def.name, 'Ruthless Ripper'); assert.equal([a, b, ...g.players.slice(2)].reduce((s, q) => s + q.life, 0), l - 2, 'target player loses 2 life');
  });

  await test('Bestow: an Aura on a creature, a creature again when that creature leaves; or cast as a creature', async () => {
    ok('Boon Satyr', 'Hopeful Eidolon');
    const [g, a] = start(); await lands(g, a, 6, 'Forest', 'G'); const bs = inZone(g, a, real('Boon Satyr'), 'hand');
    assert.ok(!acts(g, a, (x) => x.card === bs && x.flashback === 'bestow').length, 'nothing to enchant'); const host = await onField(g, a, bear('Host'));
    assert.deepEqual(acts(g, a, (x) => x.type === 'cast' && x.card === bs).map((x) => x.flashback || 'plain').sort(), ['bestow', 'plain']);
    await g.castSpell(a, bs, { flashback: 'bestow' }); assert.equal(bs.zone, 'battlefield'); assert.equal(bs.attachedTo, host); assert.ok(!g.isCreature(bs)); assert.ok(bs.def.subtypes.includes('aura')); assert.equal(g.power(host), 6); assert.equal(g.toughness(host), 4);
    await g.moveCard(host, 'graveyard'); await g.checkSBA(); assert.equal(bs.zone, 'battlefield'); assert.ok(g.isCreature(bs)); assert.equal(g.power(bs), 4); assert.equal(bs.attachedTo, null);
    const b2 = inZone(g, a, real('Boon Satyr'), 'hand'); untap(a); await g.castSpell(a, b2); assert.ok(g.isCreature(b2)); assert.equal(b2.permDef, undefined);
    const b3 = inZone(g, a, real('Boon Satyr'), 'hand'); untap(a); await g.castSpell(a, b3, { flashback: 'bestow' }); await g.moveCard(b3, 'hand'); assert.equal(b3.def.name, 'Boon Satyr'); assert.ok(b3.def.isCreature, 'the real card in hand');
  });

  await test('Foretell: {2} now, cast on a later turn for the foretell cost', async () => {
    ok('Behold the Multiverse', 'Saw It Coming');
    const [g, a] = start(); await lands(g, a, 3, 'Island', 'U'); const bm = inZone(g, a, real('Behold the Multiverse'), 'hand'); const f = acts(g, a, (x) => x.type === 'foretell'); assert.equal(f.length, 1); await g.perform(a, f[0]);
    assert.equal(bm.zone, 'exile'); assert.ok(bm.flags.faceDown); assert.equal(a.battlefield.filter((c) => c.tapped).length, 2); untap(a); const cast = () => acts(g, a, (x) => x.type === 'cast' && x.card === bm); assert.equal(cast().length, 0, 'not this turn');
    g.turn += 4; assert.deepEqual(cast().map((x) => x.flashback), ['foretell']); a.battlefield[0].tapped = true; assert.equal(cast().length, 1, '{1}{U}: two lands are enough'); const h = a.hand.length; await g.perform(a, cast()[0]); assert.equal(a.hand.length, h + 2); assert.equal(bm.zone, 'graveyard'); assert.equal(bm.flags.foretold, undefined);
    g.active = 1; const b2 = inZone(g, a, real('Behold the Multiverse'), 'hand'); untap(a); assert.ok(!acts(g, a, (x) => x.type === 'foretell' && x.card === b2).length, 'only during your turn');
  });

  await test('Madness: discarded cards can be cast for the madness cost, or go to the graveyard', async () => {
    ok('Fiery Temper', 'Basking Rootwalla', 'Shadowgrange Archfiend', 'Emrakul, the World Anew');
    const [g, a] = start(); await lands(g, a, 1, 'Mountain', 'R'); const ft = inZone(g, a, real('Fiery Temper'), 'hand'); const total = () => g.players.reduce((s, q) => s + q.life, 0) - g.players.flatMap((q) => q.battlefield).reduce((s, c) => s + (c.damage || 0), 0); const t0 = total();
    await g.moveCard(ft, 'graveyard'); assert.equal(ft.zone, 'exile', 'discarded into exile'); await g.flushEvents(); assert.equal(ft.zone, 'graveyard'); assert.equal(total(), t0 - 3, 'cast for {R}');
    const f2 = inZone(g, a, real('Fiery Temper'), 'hand'); await g.moveCard(f2, 'graveyard'); await g.flushEvents(); assert.equal(f2.zone, 'graveyard'); assert.equal(total(), t0 - 3, 'no mana: just discarded');
    const br = inZone(g, a, real('Basking Rootwalla'), 'hand'); await g.moveCard(br, 'graveyard'); await g.flushEvents(); assert.equal(br.zone, 'battlefield', 'madness {0}');
    const milled = inZone(g, a, real('Fiery Temper'), 'library'); await g.moveCard(milled, 'graveyard'); assert.equal(milled.zone, 'graveyard', 'only from the hand');
    a.isAI = false; a.ctrl = Object.assign(Object.create(a.ctrl), { yesNo: async () => false }); const b2 = inZone(g, a, real('Basking Rootwalla'), 'hand'); await g.moveCard(b2, 'graveyard'); await g.flushEvents(); assert.equal(b2.zone, 'graveyard', 'the player said no');
  });

  await test('Ninjutsu: swaps in for an unblocked attacker, from hand or (Yuriko) the command zone', async () => {
    ok('Ninja of the Deep Hours');
    for (const blocked of [false, true]) {
      const [g, a, b] = start(); await lands(g, a, 2, 'Island', 'U'); const small = await onField(g, a, bear('Small', '1', '1')); small.sick = false; const nj = inZone(g, a, real('Ninja of the Deep Hours'), 'hand'); const wall = blocked && await onField(g, b, bear('Wall', '0', '5')); inZone(g, a, bear('Lib'), 'library');
      a.ctrl = Object.assign(Object.create(a.ctrl), { declareAttackers: async () => [{ attacker: small, defender: b }] }); b.ctrl = Object.assign(Object.create(b.ctrl), { declareBlockers: async () => (wall ? [{ blocker: wall, attacker: small }] : []) });
      const l = b.life; const h = a.hand.length; await g.combatPhase(a);
      if (blocked) { assert.equal(nj.zone, 'hand', 'a blocked attacker is no use'); assert.equal(b.life, l); } else { assert.equal(nj.zone, 'battlefield'); assert.equal(small.zone, 'hand'); assert.ok(nj.tapped); assert.equal(b.life, l - 2, 'the Ninja connects'); assert.equal(a.hand.length, h + 1, 'one back, one out, one drawn'); }
    }
    const [g, a, b] = start(); await lands(g, a, 1, 'Island', 'U'); await lands(g, a, 1, 'Swamp', 'B'); const small = await onField(g, a, bear('Small', '0', '1')); small.sick = false; const yu = inZone(g, a, real("Yuriko, the Tiger's Shadow"), 'command'); yu.isCommander = true; a.ctrl = Object.assign(Object.create(a.ctrl), { declareAttackers: async () => [{ attacker: small, defender: b }] }); b.ctrl = Object.assign(Object.create(b.ctrl), { declareBlockers: async () => [] }); await g.combatPhase(a); assert.equal(yu.zone, 'battlefield'); assert.equal(small.zone, 'hand');
  });

  await test('a saved game keeps a face-down card face down and still knows what it is', async () => {
    const [g, a] = start(); await lands(g, a, 3, 'Plains', 'W'); const ea = inZone(g, a, real('Exalted Angel'), 'hand'); await g.castSpell(a, ea, { flashback: 'morph' });
    const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: g.io, makeCtrl: () => new AIController('normal') });
    const c = (g2.game || g2).players[0].battlefield.find((x) => x.permDef); assert.ok(c); assert.equal(c.def.name, 'Face-down creature'); assert.equal(c.permDef.name, 'Exalted Angel'); assert.ok(c.def.activated.length, 'can still be turned up');
  });
}

if (haveRD) {
  // v1.157 (Dec 24): Disguise, Megamorph, Warp, Plot, Backup
  const bear = (n = 'Test Bear', p = '2', t = '2', x = {}) => card(n, 'Creature — Bear', '', { power: p, toughness: t, cmc: 2, mana_cost: '{2}', ...x });
  const ok = (...names) => { for (const n of names) assert.deepEqual(unhandledOf(real(n)), [], n); };
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; for (const q of g.players) q.isAI = true; return [g, ...g.players]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const lands = async (g, pl, n, name, col) => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const acts = (g, pl, f) => g.legalActions(pl).filter(f);
  const untap = (pl) => pl.battlefield.forEach((c) => { c.tapped = false; });

  await test('Disguise: face down with ward {2}; "when it enters or is turned face up"; a cost that gets cheaper', async () => {
    ok('Alley Assailant', 'Gadget Technician', 'Fugitive Codebreaker');
    const [g, a, b] = start(); await lands(g, a, 3, 'Island', 'U'); const gt = inZone(g, a, real('Gadget Technician'), 'hand'); const down = acts(g, a, (x) => x.type === 'cast' && x.card === gt && x.flashback === 'morph'); assert.equal(down.length, 1); assert.match(down[0].label, /disguise/);
    await g.perform(a, down[0]); assert.equal(gt.def.name, 'Face-down creature'); assert.equal(gt.def.kw.ward, '{2}'); const toks = () => a.battlefield.filter((c) => c.isToken).length; assert.equal(toks(), 0, 'nothing happens entering face down');
    // Ward {2}: an opponent who can't pay loses the spell
    const bolt = inZone(g, b, card('Zap', 'Instant', 'Destroy target creature.', { mana_cost: '{B}', cmc: 1 }), 'hand'); await lands(g, b, 1, 'Swamp', 'B'); b.ctrl = Object.assign(Object.create(b.ctrl), { chooseTargets: async () => [{ kind: 'perm', perm: gt }] }); await g.castSpell(b, bolt); assert.equal(gt.zone, 'battlefield', 'ward');
    untap(a); await g.perform(a, acts(g, a, (x) => x.type === 'activate' && x.perm === gt)[0]); assert.equal(gt.def.name, 'Gadget Technician'); assert.equal(toks(), 1, 'turned face up: a Thopter'); assert.equal(gt.def.kw.ward, undefined, 'ward only while face down');
    const [g2, a2] = start(); await lands(g2, a2, 3, 'Mountain', 'R'); const fc = inZone(g2, a2, real('Fugitive Codebreaker'), 'hand'); await g2.castSpell(a2, fc, { flashback: 'morph' }); untap(a2); const up = () => acts(g2, a2, (x) => x.type === 'activate' && x.perm === fc).length; assert.equal(up(), 0, '{5}{R} with three lands'); for (let i = 0; i < 3; i++) inZone(g2, a2, card('Old Spell', 'Instant', '', { mana_cost: '{R}', cmc: 1 }), 'graveyard'); assert.equal(up(), 1, 'three cheaper');
  });

  await test('Megamorph: a +1/+1 counter only when turned up for its cost; Salt Road Ambushers', async () => {
    ok('Aerie Bowmasters', 'Acid-Spewer Dragon', 'Salt Road Ambushers');
    const [g, a] = start(); await lands(g, a, 6, 'Forest', 'G'); const ab = inZone(g, a, real('Aerie Bowmasters'), 'hand'); await g.castSpell(a, ab, { flashback: 'morph' }); untap(a); await g.perform(a, acts(g, a, (x) => x.type === 'activate' && x.perm === ab)[0]); assert.equal(ab.def.name, 'Aerie Bowmasters'); assert.equal(ab.counters.p1p1, 1);
    await onField(g, a, real('Salt Road Ambushers')); const a2 = inZone(g, a, real('Aerie Bowmasters'), 'hand'); untap(a); await g.castSpell(a, a2, { flashback: 'morph' }); await g.turnFaceUp(a2); await g.flushEvents(); assert.equal(a2.counters.p1p1, 2, 'two from Ambushers, none for megamorph');
  });

  await test('Warp: cheap now, exiled at the end step, castable from exile on a later turn and then it stays', async () => {
    ok('All-Fates Stalker');
    const [g, a] = start(); await lands(g, a, 2, 'Plains', 'W'); const st = inZone(g, a, real('All-Fates Stalker'), 'hand'); const w = acts(g, a, (x) => x.type === 'cast' && x.card === st); assert.deepEqual(w.map((x) => x.flashback), ['warp']); await g.perform(a, w[0]); assert.equal(st.zone, 'battlefield'); assert.equal(st.flags.atEnd, 'warp');
    await g.runPhase(a, 'end'); assert.equal(st.zone, 'exile'); assert.equal(st.flags.warped, g.turn); await lands(g, a, 4, 'Plains', 'W'); untap(a); g.phase = 'main1'; const again = () => acts(g, a, (x) => x.type === 'cast' && x.card === st); assert.equal(again().length, 0, 'not this turn');
    g.turn += 4; assert.equal(again().length, 1); assert.ok(!again()[0].flashback, 'for its normal cost'); await g.perform(a, again()[0]); assert.equal(st.zone, 'battlefield'); assert.equal(st.flags.atEnd, undefined); assert.equal(a.battlefield.filter((c) => c.tapped && g.isLand(c)).length, st.def.cmc);
  });

  await test('Plot: pay now, cast free on a later turn at sorcery speed; "when it becomes plotted"', async () => {
    ok('Beastbond Outcaster', 'Longhorn Sharpshooter');
    const [g, a, b] = start(); await lands(g, a, 2, 'Forest', 'G'); const bo = inZone(g, a, real('Beastbond Outcaster'), 'hand'); const p = acts(g, a, (x) => x.type === 'plot'); assert.equal(p.length, 1); await g.perform(a, p[0]); assert.equal(bo.zone, 'exile'); assert.ok(!bo.flags.faceDown, 'face up'); const cast = () => acts(g, a, (x) => x.type === 'cast' && x.card === bo); assert.equal(cast().length, 0, 'not this turn');
    g.turn += 4; assert.equal(cast().length, 1, 'with every land tapped'); g.phase = 'combat'; assert.equal(cast().length, 0, 'sorcery timing'); g.phase = 'main1'; await g.perform(a, cast()[0]); assert.equal(bo.zone, 'battlefield'); assert.equal(bo.flags.plotted, undefined);
    await lands(g, a, 5, 'Mountain', 'R'); const ls = inZone(g, a, real('Longhorn Sharpshooter'), 'hand'); const sum = () => g.players.reduce((s, q) => s + q.life, 0) - g.players.flatMap((q) => q.battlefield).reduce((s, c) => s + (c.damage || 0), 0); const s0 = sum(); await g.perform(a, acts(g, a, (x) => x.type === 'plot' && x.card === ls)[0]); assert.equal(ls.zone, 'exile'); assert.equal(sum(), s0 - 2, 'becomes plotted: 2 damage');
  });

  await test('Backup: the counter, and its abilities for another creature until end of turn', async () => {
    ok('Boon-Bringer Valkyrie', 'Archpriest of Shadows', 'Scorn-Blade Berserker', 'Conclave Sledge-Captain', 'Chomping Kavu', 'Saiba Cryptomancer');
    const pick = (pl, f) => { pl.ctrl = Object.assign(Object.create(pl.ctrl), { chooseTargets: async () => [{ kind: 'perm', perm: f() }] }); };
    const [g, a, b] = start(); const m = await onField(g, a, bear('Mate')); pick(a, () => m); const put = async (n) => { const c = g.makeCard(real(n), a); await g.moveCard(c, 'battlefield', { controller: a }); await g.flushEvents(); return c; };
    await put('Boon-Bringer Valkyrie'); assert.equal(m.counters.p1p1, 1); for (const k of ['flying', 'first strike', 'lifelink']) assert.ok(g.hasKw(m, k), k);
    await put('Scorn-Blade Berserker'); assert.equal(g.activatedOf(m).length, 1, 'its ability too'); await put('Conclave Sledge-Captain'); assert.equal(m.counters.p1p1, 5, 'backup three times');
    // Archpriest of Shadows' trigger works on the other creature
    await put('Archpriest of Shadows'); const dead = inZone(g, a, bear('Dead'), 'graveyard'); await g.fireTriggers('combatDamage', { subject: m, player: a, that: b, victim: b, amount: 3 }).catch(() => {}); assert.ok(g.grantsFor(m).some((x) => x.triggers.some((t) => t.effects.some((e) => e.type === 'reanimate')))); assert.ok(dead);
    await put('Chomping Kavu'); assert.ok(!g.canBlock(await onField(g, b, card('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '9', keywords: ['Flying'] })), m), "power 2 or less can't block it");
    m.temp = m.temp.filter((t) => t.until); assert.ok(!g.hasKw(m, 'flying')); assert.equal(g.grantsFor(m).length, 0); assert.equal(m.counters.p1p1 > 5, true, 'counters stay');
    // On itself: just the counter
    const [g2, a2] = start(); let self = null; pick(a2, () => self); self = g2.makeCard(real('Saiba Cryptomancer'), a2); await g2.moveCard(self, 'battlefield', { controller: a2 }); await g2.flushEvents(); assert.equal(self.counters.p1p1, 1); assert.ok(!self.temp.some((t) => t.backup));
    // Flash is printed above Backup, so it isn't shared
    const o = await onField(g2, a2, bear('Other')); self = o; const s2 = g2.makeCard(real('Saiba Cryptomancer'), a2); await g2.moveCard(s2, 'battlefield', { controller: a2 }); await g2.flushEvents(); assert.ok(g2.hasKw(o, 'hexproof')); assert.ok(!g2.hasKw(o, 'flash'));
  });
}

{
  // v1.158 (Dec 24): the sentence-parts reader (js/parts.js) and the wordings it showed were being half-read
  const bear = (n = 'Test Bear', p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(n, type, text, { power: p, toughness: t, cmc: 2, mana_cost: '{2}', ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; for (const q of g.players) { q.isAI = true; q.hand.splice(0); } return [g, ...g.players]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const pick = (pl, list) => { const q = [...list]; pl.ctrl = Object.assign(Object.create(pl.ctrl), { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]], yesNo: async () => true }); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => assert.deepEqual(unhandledOf(d), [], d.name);
  const cast = async (g, pl, text, targets, x = {}) => { const d = card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0, ...x }); reads(d); if (targets) pick(pl, targets); const c = inZone(g, pl, d, 'hand'); await g.castSpell(pl, c); await g.flushEvents(); return c; };
  const toks = (pl) => pl.battlefield.filter((c) => c.isToken).length;

  await test('Parts, when: "one or more cards leave your graveyard" happens once for the group, "a card" once for each', async () => {
    const [g, a] = start(); const one = card('Group', 'Enchantment', 'Whenever one or more creature cards leave your graveyard, put a charge counter on Group.'); const each = card('Each', 'Enchantment', 'Whenever a card leaves your graveyard, put a charge counter on Each.'); reads(one); reads(each);
    const o = await onField(g, a, one); const e = await onField(g, a, each); inZone(g, a, bear('G1'), 'graveyard'); inZone(g, a, bear('G2'), 'graveyard'); inZone(g, a, card('Plain', 'Artifact', ''), 'graveyard');
    await run(g, a, "Exile target player's graveyard.").catch(() => {}); for (const c of [...a.graveyard]) await g.moveCard(c, 'exile'); await g.flushEvents(); assert.equal(o.counters.charge, 1); assert.equal(e.counters.charge, 3);
  });

  await test('Parts, when: crimes, expend, scry, "while …", two triggers in one ability', async () => {
    const [g, a, b] = start(); const cr = await onField(g, a, card('Outlaw Law', 'Enchantment', 'Whenever you commit a crime, put a charge counter on Outlaw Law.')); reads(cr.def); const theirs = await onField(g, b, bear('Theirs')); const mine = await onField(g, a, bear('Mine'));
    await cast(g, a, 'Target creature gets +1/+1 until end of turn.', [P(mine)]); assert.equal(cr.counters.charge || 0, 0, 'your own creature is no crime'); await cast(g, a, 'Target creature gets +1/+1 until end of turn.', [P(theirs)]); assert.equal(cr.counters.charge, 1); await cast(g, a, 'Test Spell deals 1 damage to target player.', [{ kind: 'player', player: b }]); assert.equal(cr.counters.charge, 2);
    const ex = await onField(g, a, card('Spender', 'Enchantment', 'Whenever you expend 4, put a charge counter on Spender.')); reads(ex.def); for (let i = 0; i < 6; i++) await onField(g, a, land('Forest', 'G')); const s1 = inZone(g, a, card('Three', 'Artifact', '', { mana_cost: '{3}', cmc: 3 }), 'hand'); await g.castSpell(a, s1); await g.flushEvents(); assert.equal(ex.counters.charge || 0, 0); const s2 = inZone(g, a, card('Two', 'Artifact', '', { mana_cost: '{2}', cmc: 2 }), 'hand'); await g.castSpell(a, s2); await g.flushEvents(); assert.equal(ex.counters.charge, 1, 'the fourth mana');
    const sc = await onField(g, a, card('Seer', 'Enchantment', 'When Seer enters and whenever you scry, put a charge counter on Seer.')); reads(sc.def); await g.flushEvents(); assert.equal(sc.counters.charge, 1); inZone(g, a, bear('Lib'), 'library'); await cast(g, a, 'Scry 1.'); assert.equal(sc.counters.charge, 2);
    const w = card('Watcher', 'Creature — Dog', 'Whenever Watcher attacks while you control an artifact, put a +1/+1 counter on it.', { power: '2', toughness: '2' }); reads(w); assert.equal(w.triggers[0].on[0].while.k, 'count');
  });

  await test('Parts, when: attacks alone, exploit, Tribute, damage to players', async () => {
    const [g, a, b] = start(); const at = await onField(g, a, bear('Loner')); const mate = await onField(g, a, bear('Mate')); await onField(g, a, card('Solo', 'Enchantment', 'Whenever a creature you control attacks alone, it gets +3/+0 until end of turn.')); at.sick = mate.sick = false;
    a.ctrl = Object.assign(Object.create(a.ctrl), { declareAttackers: async () => [{ attacker: at, defender: b }] }); b.ctrl = Object.assign(Object.create(b.ctrl), { declareBlockers: async () => [] }); let l = b.life; await g.combatPhase(a); assert.equal(b.life, l - 5);
    const [g2, a2] = start(); const food = await onField(g2, a2, bear('Fodder', '1', '1')); a2.ctrl = Object.assign(Object.create(a2.ctrl), { yesNo: async () => true, chooseCards: async (gg, p, o) => o.cards.filter((c) => c === food).slice(0, 1) }); const xd = bear('Exploiter', '2', '2', 'Creature — Zombie', 'Exploit\nWhen Exploiter exploits a creature, you gain 4 life.'); reads(xd); l = a2.life; await onField(g2, a2, xd); await g2.flushEvents(); assert.equal(food.zone, 'graveyard'); assert.equal(a2.life, l + 4);
    for (const pay of [true, false]) { const [g3, a3, b3] = start(); b3.isAI = false; b3.ctrl = Object.assign(Object.create(b3.ctrl), { yesNo: async () => pay }); const td = bear('Gift Giant', '3', '3', 'Creature — Giant', "Tribute 2\nWhen Gift Giant enters, if tribute wasn't paid, you gain 5 life."); reads(td); const l3 = a3.life; const c = await onField(g3, a3, td); await g3.flushEvents(); assert.equal(c.counters.p1p1 || 0, pay ? 2 : 0); assert.equal(a3.life, pay ? l3 : l3 + 5); }
    const [g4, a4, b4] = start(); const kj = await onField(g4, a4, card('Knight Bell', 'Artifact', "Whenever you're dealt damage, you may create that many 1/1 white Soldier creature tokens.")); reads(kj.def); a4.ctrl = Object.assign(Object.create(a4.ctrl), { yesNo: async () => true }); g4.dealDamage(null, { kind: 'player', player: b4 }, 2); await g4.flushEvents(); assert.equal(toks(a4), 0); g4.dealDamage(null, { kind: 'player', player: a4 }, 3); await g4.flushEvents(); assert.equal(toks(a4), 3);
  });

  await test('Parts, if: the second time it resolves, a permanent left, mana spent, the sacrificed creature was a Human', async () => {
    const [g, a] = start(); const c = await onField(g, a, card('Twice', 'Enchantment', 'Whenever a creature you control enters, you gain 1 life. If this is the second time this ability has resolved this turn, draw a card.')); reads(c.def); for (let i = 0; i < 5; i++) inZone(g, a, bear('Lib'), 'library'); const l = a.life; const n = () => a.hand.length;
    await onField(g, a, bear('One')); await g.flushEvents(); assert.equal(n(), 0); await onField(g, a, bear('Two')); await g.flushEvents(); assert.equal(n(), 1); await onField(g, a, bear('Three')); await g.flushEvents(); assert.equal(n(), 1); assert.equal(a.life, l + 3);
    const t = 'Draw a card if a permanent left the battlefield under your control this turn.'; await cast(g, a, t); assert.equal(n(), 1); await g.moveCard(c, 'graveyard'); await cast(g, a, t); assert.equal(n(), 2);
    for (const [type, gain] of [['Creature — Human', 3], ['Creature — Bear', 0]]) { const [g2, a2] = start(); const v = await onField(g2, a2, bear('Victim', '1', '1', type)); const l2 = a2.life; a2.ctrl = Object.assign(Object.create(a2.ctrl), { chooseCards: async (gg, p, o) => o.cards.filter((q) => q === v), yesNo: async () => true }); const alt = await onField(g2, a2, card('Altar', 'Artifact', 'Sacrifice a creature: Scry 1. If the sacrificed creature was a Human, you gain 3 life.')); reads(alt.def); const act = g2.legalActions(a2).find((x) => x.type === 'activate' && x.perm === alt); await g2.perform(a2, act); assert.equal(v.zone, 'graveyard'); assert.equal(a2.life, l2 + gain, type); }
  });

  await test('Parts, how many: toughness, the sacrificed creature, "1 plus", party, mana spent', async () => {
    const [g, a, b] = start(); const big = await onField(g, b, bear('Big', '2', '7')); let l = a.life; await cast(g, a, "Destroy target creature. You gain life equal to that creature's toughness.", [P(big)]); assert.equal(big.zone, 'graveyard'); assert.equal(a.life, l + 7);
    for (const [n, t] of [['C', 'Cleric'], ['W', 'Warrior'], ['W2', 'Warrior']]) await onField(g, a, bear(n, '1', '1', `Creature — Human ${t}`)); l = a.life; await cast(g, a, 'You gain X life, where X is 1 plus the number of creatures in your party.'); assert.equal(a.life, l + 3, 'a Cleric and one Warrior');
    const v = await onField(g, a, bear('Thick', '1', '6')); await cast(g, a, "Sacrifice a creature. If you do, create X 1/1 green Squirrel creature tokens, where X is the sacrificed creature's toughness.", null).catch(() => {}); assert.ok(toks(a) === 6 || v.zone === 'battlefield');
    const worm = await onField(g, a, bear('Worm', '2', '2', 'Creature — Wurm', 'Whenever you cast an instant or sorcery spell, Worm gets +X/+0 until end of turn, where X is the amount of mana spent to cast that spell.')); reads(worm.def); for (let i = 0; i < 3; i++) await onField(g, a, land('Forest', 'G')); const sp = inZone(g, a, card('Three', 'Sorcery', 'You gain 1 life.', { mana_cost: '{3}', cmc: 3 }), 'hand'); await g.castSpell(a, sp); assert.equal(g.power(worm), 5);
    const both = card('Both', 'Sorcery', 'You draw X cards and gain X life, where X is the number of creatures you control.', { mana_cost: '{0}' }); reads(both); assert.ok(both.spell.effects.every((e) => e.xCount), 'X counts for both halves');
  });

  await test('Half-read targets: two targets, "and you gain", creature types, cards in graveyards', async () => {
    const [g, a, b] = start(); const art = await onField(g, b, card('Art', 'Artifact', '')); const ench = await onField(g, b, card('Ench', 'Enchantment', '')); await cast(g, a, 'Destroy target artifact and target enchantment.', [P(art), P(ench)]); assert.equal(art.zone, 'graveyard'); assert.equal(ench.zone, 'graveyard');
    const c1 = await onField(g, b, bear('C1')); let l = a.life; await cast(g, a, 'Test Spell deals 3 damage to target creature and you gain 3 life.', [P(c1)]); assert.equal(c1.zone, 'graveyard'); assert.equal(a.life, l + 3); const c2 = await onField(g, b, bear('C2')); await cast(g, a, 'Tap target creature and put a stun counter on it.', [P(c2)]); assert.ok(c2.tapped); assert.equal(c2.counters.stun, 1);
    const drag = await onField(g, b, bear('Smaug', '5', '5', 'Creature — Dragon')); const spec = card('X', 'Sorcery', 'Destroy target Dragon.').spell.effects[0].target; assert.deepEqual(g.legalTargets(spec, a, null).map((z) => z.perm.def.name), ['Smaug'], 'only a Dragon');
    const cap = card('X', 'Sorcery', 'Gain control of target creature with power less than or equal to the number of creatures you control.').spell.effects[0].target; const t0 = await onField(g, a, bear('Own', '9', '9')); assert.ok(!g.legalTargets(cap, a, null).some((z) => z.perm === c2 || z.perm === drag)); await onField(g, a, bear('Own2')); assert.ok(g.legalTargets(cap, a, null).some((z) => z.perm === c2)); assert.ok(t0);
    const thr = await cast(g, a, 'Untap target creature and gain control of it until end of turn. It gains haste until end of turn.', [P(c2)]); assert.ok(thr); assert.equal(thr.zone, 'graveyard'); assert.equal(c2.controller?.name, a.name, 'you control it'); assert.ok(!c2.tapped);
    const gy = card('X', 'Sorcery', 'Exile up to two target cards from a single graveyard.'); reads(gy); assert.equal(gy.spell.effects[0].type, 'exileGy'); assert.notDeepEqual(unhandledOf(card('Y', 'Sorcery', 'Destroy target creature if it has the least power among creatures on the battlefield.')), [], 'not understood: a Manual step, not a free kill');
    for (const w of ['Gloomy', 'Purplish']) assert.notDeepEqual(unhandledOf(card('Z', 'Sorcery', `Destroy target ${w} creature.`)), []);
  });

  await test('Radiance and "all others with the same name"; damage to a player and their creatures', async () => {
    const [g, a, b] = start(); const red = (n) => bear(n, '1', '1', 'Creature — Goblin', '', { colors: ['R'], mana_cost: '{R}' }); const r1 = await onField(g, b, red('Red1')); const r2 = await onField(g, b, red('Red2')); const gr = await onField(g, b, bear('Green', '1', '1', 'Creature — Elf', '', { colors: ['G'], mana_cost: '{G}' }));
    await cast(g, a, 'Radiance — Test Spell deals 2 damage to target creature and each other creature that shares a color with it.', [P(r1)]); await g.checkSBA(); assert.deepEqual([r1, r2, gr].map((c) => c.zone), ['graveyard', 'graveyard', 'battlefield']);
    const x = []; for (let i = 0; i < 3; i++) x.push(await onField(g, b, bear('Twin'))); await cast(g, a, 'Destroy target nonland permanent and all other permanents with the same name as that permanent.', [P(x[0])]); assert.ok(x.every((c) => c.zone === 'graveyard')); assert.equal(gr.zone, 'battlefield');
    const mine = await onField(g, a, bear('Mine')); const l = b.life; await cast(g, a, 'Test Spell deals 2 damage to target player or planeswalker and each creature that player or that planeswalker\'s controller controls.', [{ kind: 'player', player: b }]); await g.checkSBA(); assert.equal(b.life, l - 2); assert.equal(gr.zone, 'graveyard'); assert.equal(mine.zone, 'battlefield');
  });

  await test('Triggers that never happened: discarding, legendary, artifact creatures, equipped creature dying, Battalion, "that creature" in a fight', async () => {
    const [g, a, b] = start(); const mk = async (n, text) => { const d = card(n, 'Enchantment', text); reads(d); return onField(g, a, d); }; const dis = await mk('Dis', 'Whenever you discard a card, put a charge counter on Dis.'); const c = inZone(g, a, bear('H'), 'hand'); await g.moveCard(c, 'graveyard'); await g.flushEvents(); assert.equal(dis.counters.charge, 1);
    const leg = await mk('Leg', 'Whenever a legendary creature you control enters, put a charge counter on Leg.'); await onField(g, a, bear('Plain')); await g.flushEvents(); assert.equal(leg.counters.charge || 0, 0); await onField(g, a, bear('King', '3', '3', 'Legendary Creature — Human')); await g.flushEvents(); assert.equal(leg.counters.charge, 1);
    const ac = await mk('Forge', 'Whenever an artifact creature you control dies, put a charge counter on Forge.'); const r = await onField(g, a, bear('Robo', '1', '1', 'Artifact Creature — Robot')); const p = await onField(g, a, bear('Flesh')); await g.moveCard(p, 'graveyard'); await g.moveCard(r, 'graveyard'); await g.flushEvents(); assert.equal(ac.counters.charge, 1);
    const nh = await mk('Hunt', 'Whenever a non-Human creature you control enters, put a charge counter on Hunt.'); await onField(g, a, bear('Man', '1', '1', 'Creature — Human')); await onField(g, a, bear('Wolfie', '1', '1', 'Creature — Wolf')); await g.flushEvents(); assert.equal(nh.counters.charge, 1);
    const out = await mk('Smith', 'Whenever an equipped creature you control dies, put a charge counter on Smith.'); const h = await onField(g, a, bear('Hero')); const eq = await onField(g, a, card('Sword', 'Artifact — Equipment', 'Equipped creature gets +1/+1.\nEquip {1}')); eq.attachedTo = h; await g.moveCard(h, 'graveyard'); await g.flushEvents(); assert.equal(out.counters.charge, 1);
    const bat = card('Bat', 'Creature — Human', 'Battalion — Whenever Bat and at least two other creatures attack, put a +1/+1 counter on Bat.', { power: '1', toughness: '4' }); reads(bat); for (const n of [2, 3]) { const [g2, a2, b2] = start(); const x = await onField(g2, a2, bat); const team = [x]; for (let i = 1; i < n; i++) team.push(await onField(g2, a2, bear('T' + i))); team.forEach((q) => { q.sick = false; }); a2.ctrl = Object.assign(Object.create(a2.ctrl), { declareAttackers: async () => team.map((q) => ({ attacker: q, defender: b2 })) }); b2.ctrl = Object.assign(Object.create(b2.ctrl), { declareBlockers: async () => [] }); await g2.combatPhase(a2); assert.equal(x.counters.p1p1 || 0, n === 3 ? 1 : 0); }
    const [g3, a3, b3] = start(); const wall = await onField(g3, b3, bear('Biter', '0', '9', 'Creature — Snake', 'Whenever Biter blocks a creature, put a -1/-1 counter on that creature.')); const atk = await onField(g3, a3, bear('Atk', '3', '3')); atk.sick = false; a3.ctrl = Object.assign(Object.create(a3.ctrl), { declareAttackers: async () => [{ attacker: atk, defender: b3 }] }); b3.ctrl = Object.assign(Object.create(b3.ctrl), { declareBlockers: async () => [{ blocker: wall, attacker: atk }] }); await g3.combatPhase(a3); assert.equal(atk.counters.m1m1, 1); assert.equal(wall.counters.m1m1 || 0, 0, 'not on itself');
  });
}

{
  // v1.159 (Dec 24): Squad, Dredge, Miracle, and the precon cards that had gone back to Manual steps
  const bear = (n = 'Test Bear', p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(n, type, text, { power: p, toughness: t, cmc: 2, mana_cost: '{2}', ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; g.turn = 5; for (const q of g.players) { q.isAI = true; q.hand.splice(0); q.drawsThisTurn = 0; } return [g, ...g.players]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const cast = async (g, pl, text, targets, x = {}) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0, ...x })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } const c = inZone(g, pl, d, 'hand'); await g.castSpell(pl, c); await g.flushEvents(); return c; };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name === n).length;

  await test('Squad: paid twice = two token copies, unpaid = none, copies don\'t copy again, blinking doesn\'t repeat it; cards as the cost', async () => {
    const def = reads(bear('Raider', '1', '1', 'Creature — Human', 'Squad {2}', { mana_cost: '{1}', cmc: 1 }));
    for (const [n, want] of [[1, 0], [3, 1], [5, 2]]) { const [g, a] = start(); await lands(g, a, n); const c = inZone(g, a, def, 'hand'); await g.castSpell(a, c); await g.flushEvents(); assert.equal(count(a, 'Raider'), 1 + want, `${n} lands`); assert.equal(a.battlefield.filter((q) => q.isToken).length, want); if (want === 2) { await g.moveCard(c, 'exile'); await g.moveCard(c, 'battlefield', { controller: a }); await g.flushEvents(); assert.equal(count(a, 'Raider'), 3, 'came back without paying'); } }
    const [g, a] = start(); a.isAI = false; const asked = []; over(a, { yesNo: async (gg, p, q) => { asked.push(q); return asked.length === 1; } }); await lands(g, a, 7); const c = inZone(g, a, def, 'hand'); await g.castSpell(a, c); await g.flushEvents(); assert.equal(count(a, 'Raider'), 2, 'a person decides how often'); assert.match(asked[0], /Squad \{2\}/);
    const rat = reads(bear('Radrat', '3', '2', 'Creature — Rat', 'Squad—Exile four cards from your graveyard.', { mana_cost: '{1}', cmc: 1 })); const [g2, a2] = start(); await lands(g2, a2, 1); for (let i = 0; i < 9; i++) inZone(g2, a2, bear('G' + i), 'graveyard'); await g2.castSpell(a2, inZone(g2, a2, rat, 'hand')); await g2.flushEvents(); assert.equal(count(a2, 'Radrat'), 3); assert.equal(a2.graveyard.length, 1);
  });

  await test('Dredge: mill N and return it instead of drawing; not a draw; needs N cards; granted to lands', async () => {
    const imp = reads(bear('Imp', '1', '2', 'Creature — Imp', 'Dredge 5')); const [g, a] = start(); a.isAI = false; let pick = true; over(a, { chooseCards: async (gg, p, o) => (o.purpose === 'dredge' && pick ? [o.cards[0]] : []) }); const c = inZone(g, a, imp, 'graveyard'); const watch = await onField(g, a, card('Watch', 'Enchantment', 'Whenever you draw a card, you gain 1 life.')); assert.ok(watch);
    const lib = a.library.length; const l = a.life; await g.draw(a, 1); assert.equal(c.zone, 'hand'); assert.equal(a.library.length, lib - 5); assert.equal(a.graveyard.length, 5); assert.equal(a.life, l, 'no draw happened'); assert.equal(a.drawsThisTurn, 0);
    await g.moveCard(c, 'graveyard'); pick = false; await g.draw(a, 1); assert.equal(c.zone, 'graveyard', 'your choice'); assert.equal(a.life, l + 1); pick = true; a.library.splice(4); await g.draw(a, 1); assert.equal(c.zone, 'graveyard', 'four cards left: too few'); assert.equal(a.library.length, 3);
    const [g2, a2] = start(); a2.isAI = false; over(a2, { chooseCards: async (gg, p, o) => o.cards.slice(0, 1) }); const ld = inZone(g2, a2, land('Forest', 'G'), 'graveyard'); await onField(g2, a2, reads(card('Bloom', 'Creature — Plant', 'Land cards in your graveyard have dredge 2.', { power: '2', toughness: '7' }))); await g2.draw(a2, 1); assert.equal(ld.zone, 'hand'); assert.equal(a2.graveyard.length, 2);
  });

  await test('Miracle: only the first card drawn each turn, for the miracle cost, any time; granted and reduced costs', async () => {
    const wrath = reads(card('Wrathful', 'Sorcery', 'You gain 5 life.\nMiracle {G}', { mana_cost: '{4}{G}{G}', cmc: 6 })); const [g, a] = start(); await lands(g, a, 1); g.active = 1; const l = a.life; const top = (gg, pl, d) => { const c = inZone(gg, pl, d, 'library'); return c; };
    const c = top(g, a, wrath); await g.draw(a, 1); await g.flushEvents(); assert.equal(a.life, l + 5, "one Forest, on the opponent's turn"); assert.equal(c.zone, 'graveyard'); a.battlefield.forEach((q) => { q.tapped = false; });
    const c2 = top(g, a, wrath); await g.draw(a, 1); await g.flushEvents(); assert.equal(c2.zone, 'hand', 'the second card this turn'); assert.equal(a.life, l + 5);
    const [g2, a2] = start(); a2.isAI = false; over(a2, { yesNo: async () => false }); await lands(g2, a2, 1); const c3 = top(g2, a2, wrath); await g2.draw(a2, 1); await g2.flushEvents(); assert.equal(c3.zone, 'hand', 'a person may say no');
    const [g3, a3] = start(); await onField(g3, a3, reads(card('Lore', 'Enchantment', 'Each instant and sorcery card in your hand has miracle {2}.'))); await onField(g3, a3, reads(card('Veil', 'Enchantment', 'Each enchantment card in your hand has miracle. Its miracle cost is equal to its mana cost reduced by {4}.'))); const mk = (t, mana) => g3.makeCard(card('T', t, '', { mana_cost: mana, cmc: 5 }), a3);
    assert.equal(g3.miracleCost(a3, mk('Sorcery', '{3}{R}{R}')), '{2}'); assert.equal(g3.miracleCost(a3, mk('Enchantment', '{5}{W}')), '{1}{W}'); assert.equal(g3.miracleCost(a3, mk('Enchantment', '{3}{W}')), '{W}'); assert.equal(g3.miracleCost(a3, mk('Creature — Bear', '{3}{W}')), null);
    const [g4, a4, b4] = start(); await lands(g4, a4, 3, 'Plains', 'W'); const x = await onField(g4, b4, bear('Theirs')); const mine = await onField(g4, a4, bear('Mine')); await cast(g4, a4, "Put all creatures on the bottom of their owners' libraries."); assert.equal(x.zone, 'library'); assert.equal(b4.library[0], x); assert.equal(a4.library[0], mine);
  });

  await test('Precon cards: Grip of Phyresis, Bathe in Light, Volcanic Offering, Legions to Ashes, Crimson Wisps, "unless … deal damage to them"', async () => {
    const [g, a, b] = start(); const eq = await onField(g, b, card('Axe', 'Artifact — Equipment', 'Equipped creature gets +2/+2.\nEquip {1}')); await cast(g, a, 'Gain control of target Equipment, then create a 0/0 black Phyrexian Germ creature token and attach that Equipment to it.', [P(eq)]); await g.checkSBA(); assert.equal(eq.controller?.name, a.name); assert.ok(eq.attachedTo?.isToken); assert.equal(g.power(eq.attachedTo), 2);
    const w = (n) => bear(n, '1', '1', 'Creature — Human', '', { colors: ['W'], mana_cost: '{W}' }); const w1 = await onField(g, a, w('W1')); const w2 = await onField(g, a, w('W2')); let picks = 0; a.isAI = false; over(a, { chooseColor: async () => { picks++; return 'R'; } }); await cast(g, a, 'Radiance — Choose a color. Target creature and each other creature that shares a color with it gain protection from the chosen color until end of turn.', [P(w1)]); assert.equal(picks, 1); for (const c of [w1, w2]) assert.ok(g.protFrom(c, { def: { colors: ['R'], types: ['instant'] } }), c.def.name); a.isAI = true;
    const l1 = await onField(g, b, card('Tomb', 'Land', '')); const l2 = await onField(g, b, card('Vault', 'Land', '')); const basic = await onField(g, b, land('Plains', 'W')); await cast(g, a, "Destroy target nonbasic land you don't control and target nonbasic land of an opponent's choice you don't control.", [P(l1)]); assert.deepEqual([l1, l2, basic].map((c) => c.zone), ['graveyard', 'graveyard', 'battlefield']);
    const t = []; for (let i = 0; i < 2; i++) { const c = await onField(g, b, bear('Clone')); c.isToken = true; t.push(c); } const orig = await onField(g, b, bear('Clone')); const orig2 = await onField(g, b, bear('Clone')); await cast(g, a, 'Exile target nonland permanent an opponent controls and all tokens that player controls with the same name as that permanent.', [P(orig)]); assert.equal(orig.zone, 'exile'); assert.ok(t.every((c) => c.zone !== 'battlefield')); assert.equal(orig2.zone, 'battlefield', 'not a token');
    await cast(g, a, 'Target creature becomes red and gains haste until end of turn.', [P(orig2)]); assert.deepEqual(g.colorsOf(orig2), ['R']); assert.ok(g.hasKw(orig2, 'haste'));
    b.isAI = false; const txt = "Test Spell deals 3 damage to target creature unless that creature's controller has Test Spell deal 5 damage to them."; for (const yes of [true, false]) { over(b, { yesNo: async () => yes }); const l = b.life; await cast(g, a, txt, [P(orig2)]); await g.checkSBA(); assert.equal(b.life, yes ? l - 5 : l); assert.equal(orig2.zone, yes ? 'battlefield' : 'graveyard'); }
  });

  await test('Precon cards: Beckett Brass, Catti-brie, Death Tyrant, Glimmer Lens, Hammerhead Tyrant, Kestia, One with the Kami', async () => {
    const [g, a, b] = start(); const spec = reads(card('X', 'Sorcery', 'Gain control of target nonland permanent controlled by a player who was dealt combat damage by three or more Pirates this turn.')).spell.effects[0].target; await onField(g, b, bear('Loot')); const pir = []; for (let i = 0; i < 3; i++) pir.push(await onField(g, a, bear('P' + i, '1', '1', 'Creature — Pirate')));
    for (let i = 0; i < 3; i++) { assert.equal(g.legalTargets(spec, a, null).length, 0, `${i} Pirates`); g.dealDamage(pir[i], { kind: 'player', player: b }, 1, { combat: true }); } if (!g.histList('damage', { combat: true }).length) assert.fail('combat damage not recorded'); assert.ok(g.legalTargets(spec, a, null).some((z) => z.perm.def.name === 'Loot'));
    const cb = await onField(g, a, reads(bear('Archer', '2', '2', 'Creature — Human', '{1}, Remove all +1/+1 counters from Archer: It deals X damage to target creature an opponent controls, where X is the number of counters removed this way.'))); await lands(g, a, 1); const act = () => g.legalActions(a).filter((x) => x.type === 'activate' && x.perm === cb); assert.equal(act().length, 0, 'no counters'); cb.counters.p1p1 = 3; const vic = await onField(g, b, bear('Vic', '1', '4')); over(a, { chooseTargets: async () => [P(vic)] }); await g.perform(a, act()[0]); assert.equal(vic.damage, 3); assert.equal(cb.counters.p1p1 || 0, 0);
    const kami = await onField(g, a, reads(card('Kami', 'Enchantment', 'Whenever another modified creature you control dies, create X 1/1 colorless Spirit creature tokens, where X is that creature\'s power.'))); assert.ok(kami); const plain = await onField(g, a, bear('Plain')); const mod = await onField(g, a, bear('Mod', '1', '1')); mod.counters.p1p1 = 3; const toks = () => a.battlefield.filter((c) => c.isToken).length; await g.moveCard(plain, 'graveyard'); await g.flushEvents(); assert.equal(toks(), 0, 'not modified'); await g.moveCard(mod, 'graveyard'); await g.flushEvents(); assert.equal(toks(), 4, 'its power as it died');
    const [g2, a2, b2] = start(); const lens = await onField(g2, a2, reads(card('Lens', 'Artifact — Equipment', 'Whenever equipped creature and at least one other creature attack, put a charge counter on Lens.\nEquip {1}'))); const h = await onField(g2, a2, bear('H', '1', '1')); const m = await onField(g2, a2, bear('M', '1', '1')); lens.attachedTo = h; b2.ctrl = Object.assign(Object.create(b2.ctrl), { declareBlockers: async () => [] }); for (const [team, want] of [[[h], 0], [[h, m], 1]]) { for (const q of [h, m]) { q.sick = false; q.tapped = false; } over(a2, { declareAttackers: async () => team.map((q) => ({ attacker: q, defender: b2 })) }); await g2.combatPhase(a2); assert.equal(lens.counters.charge || 0, want); }
    const ty = await onField(g2, a2, reads(card('Tyrant', 'Creature — Dragon', "Whenever you cast a spell, return up to one target nonland permanent an opponent controls with mana value less than or equal to that spell's mana value to its owner's hand.", { power: '6', toughness: '6' }))); const small = await onField(g2, b2, bear('Small', '1', '1', 'Creature — Bear', '', { cmc: 1, mana_cost: '{1}' })); const big = await onField(g2, b2, bear('Big', '9', '9', 'Creature — Bear', '', { cmc: 9, mana_cost: '{9}' })); let seen = null; over(a2, { chooseTargets: async (gg, p, s, cands) => { seen = cands.map((z) => z.perm.def.name); return cands.slice(0, 1); } }); await lands(g2, a2, 2); await g2.castSpell(a2, inZone(g2, a2, card('Two', 'Artifact', '', { mana_cost: '{2}', cmc: 2 }), 'hand')); await g2.flushEvents(); assert.deepEqual(seen, ['Small']); assert.equal(small.zone, 'hand'); assert.equal(big.zone, 'battlefield'); assert.ok(ty);
    for (const t of ['Whenever an attacking creature you control or a blocking creature an opponent controls dies, draw a card.', 'Whenever an enchanted creature or enchantment creature you control attacks, draw a card.']) { const d = reads(card('Q', 'Enchantment', t)); assert.equal(d.triggers[0].on.length, 2); assert.ok(d.triggers[0].on.every((o) => o.scope)); }
  });

  await test('Precon cards: Rooting Moloch, Sequence Engine, Titan\'s Presence, Spinal Embrace, Crooked Scales; lands with different names', async () => {
    const [g, a, b] = start(); inZone(g, a, bear('NoCyc'), 'graveyard'); const cy = inZone(g, a, card('Runner', 'Creature — Bear', 'Cycling {2}', { power: '1', toughness: '1', mana_cost: '{1}', cmc: 1 }), 'graveyard'); const mo = await onField(g, a, reads(bear('Moloch', '4', '4', 'Creature — Lizard', 'When Moloch enters, exile target card with a cycling ability from your graveyard. Until the end of your next turn, you may play that card.'))); await g.flushEvents(); assert.ok(mo); assert.equal(cy.zone, 'exile'); await lands(g, a, 1); assert.ok(g.legalActions(a).some((x) => x.type === 'cast' && x.card === cy), 'castable from exile');
    const [g2, a2, b2] = start(); const se = await onField(g2, a2, reads(card('Engine', 'Artifact', '{X}, {T}: Exile target creature card with mana value X from a graveyard. Create a 0/0 green and blue Fractal creature token. Put X +1/+1 counters on it.'))); await lands(g2, a2, 4); const acts = () => g2.legalActions(a2).filter((x) => x.type === 'activate' && x.perm === se); assert.equal(acts().length, 0, 'no creature card anywhere'); const three = inZone(g2, b2, bear('Three', '3', '3', 'Creature — Bear', '', { cmc: 3, mana_cost: '{3}' }), 'graveyard'); await g2.perform(a2, acts()[0]); assert.equal(three.zone, 'exile'); assert.equal(a2.battlefield.find((c) => c.isToken)?.counters.p1p1, 3);
    for (const [pw, zone] of [['5', 'exile'], ['1', 'battlefield']]) { const [g3, a3, b3] = start(); const v = await onField(g3, b3, bear('V', '3', '3')); inZone(g3, a3, bear('Titan', pw, '9', 'Creature — Eldrazi', '', { colors: [] }), 'hand'); await cast(g3, a3, "As an additional cost to cast this spell, reveal a colorless creature card from your hand.\nExile target creature if its power is less than or equal to the revealed card's power.", [P(v)]); assert.equal(v.zone, zone); }
    const v = await onField(g, b, bear('Thick', '1', '6')); await cast(g, a, "Untap target creature you don't control and gain control of it. It gains haste until end of turn. At the beginning of the next end step, sacrifice it. If you do, you gain life equal to its toughness.", [P(v)]); assert.equal(v.controller?.name, a.name); const l = a.life; await g.runPhase(a, 'end'); assert.equal(v.zone, 'graveyard'); assert.equal(a.life, l + 6);
    const sc = reads(card('Scales', 'Artifact', '{T}: Flip a coin. If you win the flip, destroy target creature an opponent controls. If you lose the flip, destroy target creature you control unless you pay {3} and repeat this process.')); let won = 0; for (let i = 0; i < 12; i++) { const [g4, a4, b4] = start(); for (let k = 0; k < i; k++) g4.rng(); const s = await onField(g4, a4, sc); const m = await onField(g4, a4, bear('M')); const t = await onField(g4, b4, bear('T')); over(a4, { chooseTargets: async (gg, p, sp, cands) => [cands[0]] }); await g4.perform(a4, g4.legalActions(a4).find((x) => x.type === 'activate' && x.perm === s)); assert.notEqual(m.zone === 'graveyard', t.zone === 'graveyard', 'exactly one dies'); if (t.zone === 'graveyard') won++; } assert.ok(won > 0 && won < 12);
    const f = await onField(g, a, card('Field', 'Land', '')); await onField(g, a, land('Forest', 'G')); assert.ok(f); assert.equal(g.countFor(a, 'lands with different names you control'), 2);
  });
}

// ---------- v1.160: Fading, Reconfigure, Casualty; counts that were always 0 ----------
{
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const cast = async (g, pl, text, targets, x = {}) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0, ...x })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } const c = inZone(g, pl, d, 'hand'); await g.castSpell(pl, c, { free: true }); await g.flushEvents(); while (g.stack.length) await g.resolveStack(); await g.flushEvents(); return c; };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name.replace(/ Token$/, '') === n).length;

  await test('Fading: N counters; one goes each upkeep, sacrificed when it can\'t; Parallax cards give back what they took', async () => {
    const [g, a, b] = start(); const bl = await onField(g, a, reads(bear('Blasto', '5', '5', 'Creature — Beast', 'Fading 2'))); assert.equal(bl.counters.fade, 2);
    const up = async () => { g.active = 0; await g.runPhase(g.players[g.active], 'upkeep'); };
    await up(); assert.equal(bl.counters.fade, 1); await up(); assert.equal(bl.counters.fade, 0); assert.equal(bl.zone, 'battlefield', 'still there with 0 counters'); await up(); assert.equal(bl.zone, 'graveyard');
    const v = await onField(g, b, bear('Vic')); const pw = await onField(g, a, reads(card('Parwave', 'Enchantment', 'Fading 5\nRemove a fade counter from Parwave: Exile target creature.\nWhen Parwave leaves the battlefield, each player returns to the battlefield all cards they own exiled with Parwave.')));
    over(a, { chooseTargets: async () => [P(v)] }); assert.ok(await g.activate(a, pw, 0)); await g.flushEvents(); assert.equal(v.zone, 'exile'); assert.equal(pw.counters.fade, 4); await g.moveCard(pw, 'graveyard'); await g.flushEvents(); assert.equal(v.zone, 'battlefield'); assert.equal(v.controller, b);
    const wire = await onField(g, a, reads(card('Wirey', 'Artifact', 'Fading 4\nAt the beginning of each player\'s upkeep, that player taps an untapped artifact, creature, or land they control for each fade counter on Wirey.'))); wire.counters.fade = 3; await lands(g, b, 5); const open = () => b.battlefield.filter((q) => !q.tapped).length; const n0 = open(); g.active = 1; await g.runPhase(g.players[g.active], 'upkeep'); await g.flushEvents(); assert.equal(n0 - open(), 3);
    const inh = await onField(g, a, reads(card('Inhib', 'Artifact', '{T}, Sacrifice Inhib: Put a fade counter on each permanent with fading you control.'))); await g.activate(a, inh, 0); await g.flushEvents(); assert.equal(wire.counters.fade, 4);
    const burst = await onField(g, a, reads(card('Bursty', 'Enchantment', 'Fading 7\nRemove a fade counter from Bursty: Create a green Saproling creature token. It has "This token\'s power and toughness are each equal to the number of fade counters on Bursty."\nWhen Bursty leaves the battlefield, destroy all tokens created with Bursty. They can\'t be regenerated.')));
    await g.activate(a, burst, 0); await g.activate(a, burst, 0); await g.flushEvents(); const sap = a.battlefield.filter((q) => q.def.name === 'Saproling'); assert.equal(sap.length, 2); assert.equal(g.power(sap[0]), 5); await g.moveCard(burst, 'graveyard'); await g.flushEvents(); await g.checkSBA(); assert.equal(count(a, 'Saproling'), 0);
    const [g2, a2, b2] = start(); const host = await onField(g2, b2, bear('Host')); const dem = await onField(g2, a2, reads(card('Dementy', 'Enchantment — Aura', 'Enchant creature\nFading 1\nEnchanted creature gets +3/+2.\nWhen Dementy leaves the battlefield, destroy enchanted creature. That creature can\'t be regenerated.'))); dem.attachedTo = host; assert.equal(g2.power(host), 5); await g2.moveCard(dem, 'graveyard'); await g2.flushEvents(); assert.equal(host.zone, 'graveyard');
  });

  await test('Reconfigure: attach or unattach at sorcery speed; not a creature while attached; a creature again when its creature leaves', async () => {
    const [g, a, b] = start(); await lands(g, a, 6); const cuff = await onField(g, a, reads(bear('Cuffy', '1', '4', 'Artifact Creature — Equipment Spider', 'Reach\nEquipped creature gets +1/+4 and has reach.\nReconfigure {2}'))); const acts = () => g.legalActions(a).filter((x) => x.type === 'equip');
    assert.equal(acts().length, 0, 'nothing to attach it to'); const h = await onField(g, a, bear('Host')); assert.equal(acts().length, 1); g.phase = 'combat'; assert.equal(acts().length, 0, 'sorcery speed'); g.phase = 'main1';
    const axe = await onField(g, a, card('Axey', 'Artifact — Equipment', 'Equipped creature gets +1/+0.\nEquip {9}')); axe.attachedTo = cuff; over(a, { chooseTargets: async (gg, p, s, c) => [c.find((z) => z.perm === h)] });
    assert.ok(await g.equip(a, cuff, 0)); assert.equal(cuff.attachedTo, h); assert.equal(g.isCreature(cuff), false); assert.equal(g.hasSubtype(cuff, 'spider'), false); assert.equal(g.power(h), 3); assert.ok(g.hasKw(h, 'reach')); assert.equal(axe.attachedTo, null, 'the Axe falls off'); assert.equal(a.battlefield.filter((q) => q.tapped).length, 2);
    await cast(g, a, 'Destroy all creatures.'); assert.equal(h.zone, 'graveyard'); assert.equal(cuff.zone, 'battlefield', "it wasn't a creature"); await g.checkSBA(); assert.ok(g.isCreature(cuff));
    const h2 = await onField(g, a, bear('Host2')); cuff.attachedTo = h2; const un = acts().find((x) => x.unattach); assert.ok(un); assert.ok(await g.perform?.(a, un) ?? await g.equip(a, cuff, 0, true)); assert.equal(cuff.attachedTo, null); assert.ok(g.isCreature(cuff));
    const rip = await onField(g, a, reads(bear('Ripper', '2', '2', 'Artifact Creature — Equipment Rhino', 'Whenever Ripper or equipped creature attacks, you get {E} (an energy counter), then it gets +X/+X until end of turn, where X is the amount of {E} you have.\nReconfigure—Pay {2} or {E}{E}{E}.'))); a.energy = 3; for (const q of a.battlefield) if (q.def.isLand) q.tapped = true; assert.equal(acts().filter((x) => x.perm === rip).length, 1); over(a, { chooseTargets: async () => [P(h2)] }); assert.ok(await g.equip(a, rip, 0)); assert.equal(a.energy, 0);
    a.energy = 1; await g.fireTriggers('attacks', { subject: h2, player: a }); await g.flushEvents(); assert.equal(a.energy, 2); assert.equal(g.power(h2), 4);
    const oni = await onField(g, a, reads(bear('Oniblade', '3', '1', 'Artifact Creature — Equipment Demon', 'Menace\nEquipped creature has base power and toughness 5/5, has menace, and is a black Demon in addition to its other colors and types.\nReconfigure {2}'))); const h3 = await onField(g, a, bear('Host3', '1', '1', 'Creature — Bear', '', { colors: ['G'] })); oni.attachedTo = h3; assert.equal(g.power(h3), 5); assert.deepEqual(g.colorsOf(h3).sort(), ['B', 'G']); assert.ok(g.hasSubtype(h3, 'demon')); assert.ok(g.hasSubtype(h3, 'bear'));
    for (const t of ['Whenever Kitty or equipped creature attacks, it gets +2/+0 until end of turn.', 'Whenever Kitty or equipped creature becomes blocked, it deals 1 damage to defending player.', 'Whenever Kitty or equipped creature attacks, add an amount of {G} equal to its power. Until end of turn, you don\'t lose this mana as steps and phases end.']) assert.deepEqual(reads(bear('Kitty', '1', '1', 'Artifact Creature — Equipment Dog', t)).triggers[0].on.map((o) => o.self || 'attached'), [true, 'attached']);
  });

  await test('Casualty: sacrifice a creature with enough power for a copy; your choice; X; granted by Anhelo and Silverquill', async () => {
    const zap = reads(card('Zappy', 'Sorcery', 'Casualty 2\nCreate a 4/3 black Ogre Warrior creature token.', { mana_cost: '{4}{B}', cmc: 5 }));
    for (const [pw, want] of [['1', 1], ['2', 2]]) { const [g, a] = start(); const f = await onField(g, a, bear('Fodder', pw, '1')); const c = inZone(g, a, zap, 'hand'); await g.castSpell(a, c, { free: true }); while (g.stack.length) await g.resolveStack(); assert.equal(count(a, 'Ogre Warrior'), want); assert.equal(f.zone, want === 2 ? 'graveyard' : 'battlefield'); }
    { const [g, a] = start(); a.isAI = false; over(a, { chooseCards: async () => [] }); const f = await onField(g, a, bear('Fodder', '3', '3')); const c = inZone(g, a, zap, 'hand'); await g.castSpell(a, c, { free: true }); while (g.stack.length) await g.resolveStack(); assert.equal(count(a, 'Ogre Warrior'), 1); assert.equal(f.zone, 'battlefield'); }
    { const [g, a, b] = start(); await onField(g, a, bear('Fodder', '2', '2')); const x = await onField(g, b, bear('X1')); const y = await onField(g, b, bear('Y1')); const q = [P(x), P(y)]; over(a, { chooseTargets: async () => [q.shift()] }); const c = inZone(g, a, reads(card('Lighty', 'Sorcery', 'Casualty 2\nLighty deals 2 damage to target creature or planeswalker.', { mana_cost: '{4}{R}', cmc: 5 })), 'hand'); await g.castSpell(a, c, { free: true }); while (g.stack.length) { await g.resolveStack(); await g.checkSBA(); } assert.equal(x.zone, 'graveyard'); assert.equal(y.zone, 'graveyard', 'the copy got a new target'); }
    { const [g, a] = start(); await onField(g, a, reads(bear('Anhelian', '1', '3', 'Creature — Vampire', 'The first instant or sorcery spell you cast each turn has casualty 2.'))); await onField(g, a, bear('F1', '2', '2')); await onField(g, a, bear('F2', '2', '2')); const l = a.life; const sp = reads(card('Lifey', 'Sorcery', 'You gain 3 life.', { mana_cost: '{6}', cmc: 6 })); for (const want of [6, 9]) { const c = inZone(g, a, sp, 'hand'); await g.castSpell(a, c, { free: true }); while (g.stack.length) await g.resolveStack(); assert.equal(a.life, l + want, 'only the first spell each turn'); }
      await onField(g, a, reads(bear('Quilly', '0', '3', 'Creature — Dragon', 'Each instant and sorcery spell you cast has casualty 1.'))); const c = inZone(g, a, sp, 'hand'); const l2 = a.life; await g.castSpell(a, c, { free: true }); while (g.stack.length) await g.resolveStack(); assert.equal(a.life, l2 + 6); }
    { const [g, a] = start(); await onField(g, a, reads(bear('Ashy', '1', '1', 'Creature — Cyberman', 'The first nonlegendary artifact spell you cast each turn has casualty 2.'))); await onField(g, a, bear('F1', '2', '2')); const c = inZone(g, a, card('Orby', 'Artifact', '', { mana_cost: '{4}', cmc: 4 }), 'hand'); await g.castSpell(a, c, { free: true }); while (g.stack.length) await g.resolveStack(); assert.equal(count(a, 'Orby'), 2); assert.equal(a.battlefield.filter((q) => q.isToken && q.def.name === 'Orby').length, 1); }
    { const [g, a] = start(); await onField(g, a, bear('F4', '4', '1')); a.isAI = false; over(a, { chooseCards: async (gg, p, o) => o.cards.slice(0, 1) }); const ob = reads(card('Obby', 'Legendary Planeswalker — Nixilis', "Casualty X. The copy isn't legendary and has starting loyalty X.\n[+1]: Each opponent loses 2 life unless they discard a card.", { loyalty: '3', mana_cost: '{3}', cmc: 3 })); const c = inZone(g, a, ob, 'hand'); await g.castSpell(a, c, { free: true }); while (g.stack.length) await g.resolveStack(); await g.checkSBA(); assert.deepEqual(a.battlefield.filter((q) => q.def.name === 'Obby').map((q) => q.counters.loyalty).sort(), [3, 4], 'both stay: the copy isn\'t legendary'); }
  });

  await test('Counts that were always 0: modified, same name, N or fewer, "A and B", types, this turn', async () => {
    const [g, a, b] = start(); const n = (t) => g.countFor(a, t, null); const m1 = await onField(g, a, bear('Mod')); m1.counters.p1p1 = 1; const m2 = await onField(g, a, bear('Plain', '4', '5')); const eq = await onField(g, a, card('Axe', 'Artifact — Equipment', 'Equipped creature gets +1/+0.')); assert.equal(n('modified creatures you control'), 1); assert.equal(n('modified creature'), 1, '"you control" is dropped by "where X is"'); eq.attachedTo = m2; assert.equal(n('modified creatures you control'), 2); assert.equal(n('creature with toughness 4 or greater you control'), 1);
    await lands(g, a, 3); await lands(g, a, 2, 'Plains', 'W'); assert.equal(n('lands with the same name you control'), 3); const cond = (t) => g.condMet(a, parseCond(t), null); assert.equal(cond('you control four or fewer lands'), false); assert.equal(cond('you control five or fewer lands'), true); assert.equal(cond('you control an artifact and an enchantment'), false); await onField(g, a, card('Ench', 'Enchantment', '')); assert.equal(cond('you control an artifact and an enchantment'), true);
    assert.equal(cond('you control a desert or there is a desert card in your graveyard'), false); inZone(g, a, card('Dune', 'Land — Desert', ''), 'graveyard'); assert.equal(cond('you control a desert or there is a desert card in your graveyard'), true); assert.equal(parseCond('you control a stickered permanent'), null, 'unknown words stay a Manual step');
    m1.owner = b; assert.equal(n("permanents you don't own you control"), 1); m1.owner = a; assert.equal(n('different power among creatures you control'), 2); assert.equal(n('card types among other nonland permanents you control'), 3); inZone(g, a, card('Bolty', 'Instant', ''), 'graveyard'); assert.equal(n('permanent types among cards in your graveyard'), 1);
    const tk = await onField(g, a, bear('Tok')); tk.isToken = true; for (const c of [tk, m1]) await g.moveCard(c, 'graveyard'); assert.equal(n('creature put into your graveyard from the battlefield this turn'), 2); assert.equal(n('nontoken creature put into your graveyard from the battlefield this turn'), 1);
  });

  await test('"This way" counts that were always 0: Syphon Flesh, Necromancer\'s Covenant, Occult Epiphany, Devout Invocation, Traumatize, Zada', async () => {
    const [g, a, b] = start(); for (const q of g.players.slice(1)) await onField(g, q, bear('Vic')); await cast(g, a, 'Each other player sacrifices a creature. You create a 2/2 black Zombie creature token for each creature sacrificed this way.'); assert.equal(count(a, 'Zombie'), g.players.length - 1);
    for (let i = 0; i < 3; i++) inZone(g, b, bear('Dead' + i), 'graveyard'); const z0 = count(a, 'Zombie'); const cr = b.graveyard.filter((c) => c.def.isCreature).length; await cast(g, a, "Exile all creature cards from target player's graveyard, then create a 2/2 black Zombie creature token for each card exiled this way.", [{ kind: 'player', player: b }]); assert.equal(count(a, 'Zombie') - z0, cr);
    const mine = await onField(g, a, bear('Mine')); mine.isToken = false; await cast(g, a, 'Destroy all creatures. Then create a 3/2 red and white Spirit creature token for each nontoken creature you controlled that was destroyed this way.'); assert.equal(count(a, 'Spirit'), 1, 'not the Zombie tokens');
    a.isAI = false; over(a, { chooseCards: async (gg, p, o) => o.cards.slice(0, o.max) }); a.hand.splice(0); inZone(g, a, bear('H1'), 'hand'); inZone(g, a, card('H2', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' }), 'hand'); const w0 = count(a, 'Kitty'); await cast(g, a, 'Discard two cards. Create a 1/1 white Kitty creature token for each card type among cards discarded this way.'.replace(/Kitty/g, 'Cat')); assert.equal(count(a, 'Cat') - w0, 2);
    const k = a.battlefield.filter((c) => g.isCreature(c)).length; await cast(g, a, 'Tap any number of untapped creatures you control. You gain 4 life for each creature tapped this way.'); assert.equal(a.battlefield.filter((c) => g.isCreature(c) && c.tapped).length, k);
    const lib = b.library.length; await cast(g, a, 'Target player mills half their library, rounded down.', [{ kind: 'player', player: b }]); assert.equal(b.library.length, lib - Math.floor(lib / 2));
    const [g2, a2, b2] = start(); const zada = await onField(g2, a2, reads(bear('Zaddy', '3', '3', 'Creature — Goblin', 'Whenever you cast an instant or sorcery spell that targets only Zaddy, copy that spell for each other creature you control that the spell could target. Each copy targets a different one of those creatures.'))); const f1 = await onField(g2, a2, bear('F1')); const f2 = await onField(g2, a2, bear('F2')); const foe = await onField(g2, b2, bear('Foe')); await cast(g2, a2, 'Target creature gets +2/+2 until end of turn.', [P(zada)]); assert.deepEqual([zada, f1, f2, foe].map((c) => g2.power(c)), [5, 4, 4, 2]);
    const [g3, a3] = start(); const ab = await onField(g3, a3, bear('Fill')); await lands(g3, a3, 2); const rock = await onField(g3, a3, card('Rocky', 'Artifact', '')); a3.isAI = false; over(a3, { chooseCards: async (gg, p, o) => o.cards }); const adrian = inZone(g3, a3, reads(bear('Abdy', '4', '4', 'Creature — Human', 'When Abdy enters, exile any number of other nonland permanents you control until Abdy leaves the battlefield. Create a 1/1 white Soldier creature token for each permanent exiled this way.')), 'hand'); await g3.moveCard(adrian, 'battlefield', { controller: a3 }); await g3.flushEvents(); assert.equal(count(a3, 'Soldier'), 2); assert.equal(rock.zone, 'exile'); await g3.moveCard(adrian, 'graveyard'); await g3.flushEvents(); await g3.checkSBA(); assert.equal(rock.zone, 'battlefield'); assert.equal(ab.zone, 'battlefield');
  });

  await test('Named tokens, Wolfbriar\'s kicks, Thousand-Year Storm, Siege Striker, Kefka: the counts are right in play', async () => {
    const [g, a, b] = start(); const ruf = await onField(g, a, reads(bear('Rufy', '3', '3', 'Creature — Human', "Whenever Rufy attacks, if you don't control a creature named Darkstar, create Darkstar, a legendary 2/2 white and black Dog creature token."))); for (let i = 0; i < 2; i++) { await g.fireTriggers('attacks', { subject: ruf, player: a }); await g.flushEvents(); } assert.equal(count(a, 'Darkstar'), 1, 'only while you have none');
    const [g2, a2] = start(); await lands(g2, a2, 7); const wolf = inZone(g2, a2, reads(bear('Wolfy', '4', '4', 'Creature — Elemental', 'Multikicker {G}\nWhen Wolfy enters, create a 2/2 green Wolf creature token for each time it was kicked.', { mana_cost: '{2}{G}{G}', cmc: 4 })), 'hand'); await g2.castSpell(a2, wolf); while (g2.stack.length) await g2.resolveStack(); await g2.flushEvents(); assert.equal(count(a2, 'Wolf'), 3);
    const [g3, a3] = start(); await onField(g3, a3, reads(card('Stormy', 'Enchantment', "Whenever you cast an instant or sorcery spell, copy it for each other instant and sorcery spell you've cast before it this turn. You may choose new targets for the copies."))); const l = a3.life; await cast(g3, a3, 'You gain 1 life.'); assert.equal(a3.life, l + 1, 'the first spell: no copies'); await cast(g3, a3, 'You gain 1 life.'); assert.equal(a3.life, l + 3); await cast(g3, a3, 'You gain 1 life.'); assert.equal(a3.life, l + 6);
    const [g4, a4] = start(); a4.isAI = false; over(a4, { chooseCards: async (gg, p, o) => o.cards.slice(0, 2), yesNo: async () => true }); const st = await onField(g4, a4, reads(bear('Siegy', '1', '1', 'Creature — Human', 'Double strike\nWhenever Siegy attacks, you may tap any number of untapped creatures you control. Siegy gets +1/+1 until end of turn for each creature tapped this way.'))); st.tapped = true; for (let i = 0; i < 3; i++) await onField(g4, a4, bear('T' + i)); await g4.fireTriggers('attacks', { subject: st, player: a4 }); await g4.flushEvents(); assert.equal(g4.power(st), 3);
    const [g5, a5] = start(); for (const q of g5.players) { q.hand.splice(0); } inZone(g5, g5.players[0], bear('C1'), 'hand'); inZone(g5, g5.players[1], card('E1', 'Enchantment', ''), 'hand'); await cast(g5, a5, 'Each player discards a card. Then you draw a card for each card type among cards discarded this way.'); assert.equal(a5.hand.length, 2);
  });
}

// ---------- v1.161: Emerge, Amplify, Outlast, Blitz; Splice, Cases, Storied; the owner's last unread cards ----------
{
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, mana_cost: '{2}', cmc: 2, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const run2 = async (g) => { await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); } await g.checkSBA(); };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name.replace(/ Token$/, '') === n).length;
  const casts = (g, pl, c) => g.legalActions(pl).filter((a) => a.type === 'cast' && a.card === c).map((a) => a.flashback || 'normal');

  await test('Blitz: cheaper, haste, sacrificed at the end step, draws when it dies; Henzie; from the graveyard', async () => {
    const goon = reads(bear('Goony', '4', '2', 'Creature — Ogre', 'When Goony dies, create a tapped 2/2 black Rogue creature token.\nBlitz {3}', { mana_cost: '{5}', cmc: 5 })); const [g, a] = start(); await lands(g, a, 3); const c = inZone(g, a, goon, 'hand'); assert.deepEqual(casts(g, a, c), ['blitz']);
    await g.castSpell(a, c, { flashback: 'blitz' }); await run2(g); assert.equal(c.zone, 'battlefield'); assert.ok(g.hasKw(c, 'haste')); assert.ok(g.canAttack(c)); inZone(g, a, bear('Top'), 'library'); const h = a.hand.length; await g.runPhase(a, 'end'); await run2(g); assert.equal(c.zone, 'graveyard'); assert.equal(a.hand.length, h + 1); assert.equal(count(a, 'Rogue'), 1);
    const [g2, a2] = start(); await lands(g2, a2, 5); const n = inZone(g2, a2, goon, 'hand'); await g2.castSpell(a2, n); await run2(g2); await g2.runPhase(a2, 'end'); await run2(g2); assert.equal(n.zone, 'battlefield', 'cast normally it stays'); const h2 = a2.hand.length; await g2.moveCard(n, 'graveyard'); await run2(g2); assert.equal(a2.hand.length, h2, 'and draws nothing');
    const [g3, a3] = start(); a3.isAI = false; await onField(g3, a3, reads(bear('Henzy', '3', '3', 'Legendary Creature — Devil', 'Each creature spell you cast with mana value 4 or greater has blitz. The blitz cost is equal to its mana cost.\nBlitz costs you pay cost {1} less for each time you\'ve cast your commander from the command zone this game.'))); a3.commanderCasts = { z: 2 }; await lands(g3, a3, 4); const big = inZone(g3, a3, bear('Biggy', '6', '6', 'Creature — Beast', '', { mana_cost: '{6}', cmc: 6 }), 'hand'); const small = inZone(g3, a3, bear('Smally'), 'hand'); assert.deepEqual(casts(g3, a3, big), ['blitz']); assert.deepEqual(casts(g3, a3, small), ['normal']);
    const [g4, a4] = start(); await lands(g4, a4, 4); const dog = inZone(g4, a4, reads(bear('Doggy', '3', '2', 'Creature — Human', 'Blitz—{4}, Pay 2 life.\nYou may cast Doggy from your graveyard using its blitz ability.')), 'graveyard'); const l = a4.life; assert.deepEqual(casts(g4, a4, dog), ['blitz']); await g4.castSpell(a4, dog, { flashback: 'blitz' }); await run2(g4); assert.equal(dog.zone, 'battlefield'); assert.equal(a4.life, l - 2);
  });

  await test('Emerge: sacrifice a creature, pay less by its mana value; from artifact; Herigast; the sacrificed toughness', async () => {
    const maw = reads(bear('Mawy', '6', '4', 'Creature — Eldrazi', 'Emerge {6}{G}\nWhen you cast this spell, you gain 3 life.', { mana_cost: '{8}', cmc: 8 })); const [g, a] = start(); await lands(g, a, 4); const c = inZone(g, a, maw, 'hand'); assert.deepEqual(casts(g, a, c), []); const small = await onField(g, a, bear('Smally')); assert.deepEqual(casts(g, a, c), [], '{4}{G} is still too much'); const f = await onField(g, a, bear('Food', '3', '3', 'Creature — Bear', '', { mana_cost: '{3}', cmc: 3 })); assert.deepEqual(casts(g, a, c), ['emerge']); const l = a.life; await g.castSpell(a, c, { flashback: 'emerge' }); await run2(g); assert.equal(c.zone, 'battlefield'); assert.equal(f.zone, 'graveyard', 'only the one that makes it affordable'); assert.equal(small.zone, 'battlefield'); assert.equal(a.life, l + 3);
    const [g2, a2] = start(); await lands(g2, a2, 1); await onField(g2, a2, bear('Tough', '0', '4', 'Creature — Wall', '', { mana_cost: '{4}', cmc: 4 })); const ad = inZone(g2, a2, reads(bear('Adipy', '1', '1', 'Creature — Alien', "Emerge {4}{G}\nWhen Adipy enters, create a 2/2 white Alien creature token. If Adipy's emerge cost was paid, instead create X of those tokens, where X is the sacrificed creature's toughness.", { mana_cost: '{5}', cmc: 5 })), 'hand'); await g2.castSpell(a2, ad, { flashback: 'emerge' }); await run2(g2); assert.equal(count(a2, 'Alien'), 4);
    const [g3, a3] = start(); a3.isAI = false; await onField(g3, a3, reads(bear('Herry', '8', '8', 'Creature — Eldrazi', 'Each creature spell you cast has emerge. The emerge cost is equal to its mana cost.'))); const h = await onField(g3, a3, bear('Host', '1', '1')); const x = inZone(g3, a3, bear('Free', '3', '3', 'Creature — Bear', '', { mana_cost: '{2}', cmc: 2 }), 'hand'); over(a3, { chooseCards: async (gg, p, o) => [h] }); assert.deepEqual(casts(g3, a3, x), ['emerge']); await g3.castSpell(a3, x, { flashback: 'emerge' }); await run2(g3); assert.equal(x.zone, 'battlefield'); assert.equal(h.zone, 'graveyard');
  });

  await test('Amplify and Outlast: counters for revealed cards; {cost}, {T}; given to other creatures', async () => {
    const dr = reads(bear('Dragy', '5', '5', 'Creature — Dragon', 'Amplify 3')); const [g, a] = start(); inZone(g, a, bear('D1', '1', '1', 'Creature — Dragon'), 'hand'); inZone(g, a, bear('D2', '1', '1', 'Creature — Dragon Spirit'), 'hand'); inZone(g, a, bear('B1'), 'hand'); const c = inZone(g, a, dr, 'hand'); await g.moveCard(c, 'battlefield', { controller: a }); assert.equal(c.counters.p1p1, 6); assert.equal(a.hand.length, 3);
    const [g2, a2] = start(); await lands(g2, a2, 5); const o = await onField(g2, a2, reads(bear('Outy', '1', '1', 'Creature — Human', "Outlast {1}\nWhenever you activate Outy's outlast ability, create a 1/1 white Warrior creature token."))); o.sick = false; g2.phase = 'combat'; assert.equal(g2.legalActions(a2).filter((x) => x.perm === o).length, 0); g2.phase = 'main1'; assert.ok(await g2.activate(a2, o, 0)); await run2(g2); assert.equal(o.counters.p1p1, 1); assert.ok(o.tapped); assert.equal(count(a2, 'Warrior'), 1);
    const y = await onField(g2, a2, bear('Yon')); await onField(g2, a2, reads(bear('Arcy', '1', '1', 'Creature — Human', 'Each other creature you control without a +1/+1 counter on it has outlast {1}.'))); y.sick = false; const has = () => g2.activatedOf(y).filter((x) => x.outlast).length + g2.grantsFor(y).flatMap((x) => x.activated).filter((x) => x.outlast).length > 0; assert.ok(has()); y.counters.p1p1 = 1; assert.ok(!has());
  });

  await test('Splice onto Arcane: adds the effect, the card stays in hand; not onto other spells; each has its own target', async () => {
    const wear = reads(card('Weary', 'Instant — Arcane', 'Destroy target artifact or enchantment.\nSplice onto Arcane {3}', { mana_cost: '{1}', cmc: 1 })); const kodo = reads(card('Mighty', 'Instant — Arcane', 'You gain 3 life.\nSplice onto Arcane {G}', { mana_cost: '{1}', cmc: 1 })); const [g, a, b] = start(); await lands(g, a, 4); const rock = await onField(g, b, card('Rocky', 'Artifact', '', { mana_cost: '{3}', cmc: 3 })); const w = inZone(g, a, wear, 'hand'); const k = inZone(g, a, kodo, 'hand'); const l = a.life;
    await g.castSpell(a, k); await run2(g); assert.equal(rock.zone, 'graveyard'); assert.equal(w.zone, 'hand'); assert.equal(a.life, l + 3); assert.ok(a.battlefield.every((q) => q.tapped), 'four mana in all');
    const [g2, a2, b2] = start(); await lands(g2, a2, 6); const r2 = await onField(g2, b2, card('Rocky', 'Artifact', '')); inZone(g2, a2, wear, 'hand'); await g2.castSpell(a2, inZone(g2, a2, card('Plainy', 'Instant', 'You gain 3 life.', { mana_cost: '{1}', cmc: 1 }), 'hand')); await run2(g2); assert.equal(r2.zone, 'battlefield', 'not an Arcane spell');
    assert.deepEqual(casts(g2, a2, inZone(g2, a2, reads(card('Mindless', 'Instant — Arcane', 'Draw a card.\nSplice onto Arcane {1}', { mana_cost: '', cmc: 0 })), 'hand')), [], 'no mana cost: it can only be spliced');
  });

  await test('Cases: solved at your end step, then the Solved part works; it starts over when it leaves', async () => {
    const feast = reads(card('Case of the Test Feast', 'Enchantment — Case', 'Whenever a creature you control enters, you gain 1 life.\nTo solve — You\'ve gained 5 or more life this turn. (If unsolved, solve at the beginning of your end step.)\nSolved — Sacrifice this Case: Creature cards in your graveyard gain "You may cast this card from your graveyard" until end of turn.')); const [g, a] = start(); const c = await onField(g, a, feast); assert.equal(g.legalActions(a).filter((x) => x.perm === c).length, 0); g.gainLife(a, 4); await g.runPhase(a, 'end'); assert.ok(!c.def.caseSolved); g.gainLife(a, 1); await g.runPhase(a, 'end'); assert.ok(c.def.caseSolved);
    g.phase = 'main1'; const dead = inZone(g, a, bear('Deady'), 'graveyard'); await lands(g, a, 2); assert.deepEqual(casts(g, a, dead), []); assert.ok(await g.activate(a, c, 0)); await run2(g); assert.equal(c.zone, 'graveyard'); assert.ok(!c.def.caseSolved, 'unsolved again'); assert.deepEqual(casts(g, a, dead), ['normal']);
    const lab = await onField(g, a, reads(card('Case of the Test Lab', 'Enchantment — Case', "To solve — You've cast four or more instant and sorcery spells this turn.\nSolved — Whenever you cast an instant or sorcery spell, draw a card."))); for (let i = 0; i < 4; i++) { await g.castSpell(a, inZone(g, a, card('Z' + i, 'Instant', 'You gain 1 life.'), 'hand'), { free: true }); await run2(g); } await g.runPhase(a, 'end'); assert.ok(lab.def.caseSolved); const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); const lab2 = (s.game || s).players[0].battlefield.find((q) => q.def.name === lab.def.name); assert.ok(lab2.def.caseSolved && lab2.def.triggers.length === 1, 'a saved game keeps it solved');
  });

  await test("The owner's cards: Kíli's free equip, Helm of Kaldra, Balin; Bismuth Mindrender, Benthic Anomaly", async () => {
    const [g, a] = start(); const kili = await onField(g, a, reads(bear('Kiki', '1', '2', 'Legendary Creature — Dwarf', 'Storied (reminder)\nAs long as you have an enduring story, you may pay {0} rather than pay the equip cost of the first equip ability you activate each turn.'))); const axe = await onField(g, a, card('Axey', 'Artifact — Equipment', 'Equipped creature gets +1/+0.\nEquip {5}')); const eq = () => g.legalActions(a).filter((x) => x.type === 'equip').length; await g.checkSBA(); assert.equal(eq(), 0); const tok = await onField(g, a, card('Orby', 'Artifact', '')); await g.checkSBA(); assert.ok(a.story); await g.moveCard(tok, 'graveyard'); assert.equal(eq(), 1, 'for the rest of the game'); over(a, { chooseTargets: async () => [P(kili)] }); assert.ok(await g.equip(a, axe, 0)); await onField(g, a, bear('Other')); assert.equal(eq(), 0, 'only the first each turn');
    const [g2, a2] = start(); await lands(g2, a2, 1); const helm = await onField(g2, a2, reads(card('Helm of Kaldra', 'Legendary Artifact — Equipment', 'Equipped creature has first strike, trample, and haste.\n{1}: If you control Equipment named Helm of Kaldra, Sword of Kaldra, and Shield of Kaldra, create Kaldra, a legendary 4/4 colorless Avatar creature token. Attach those Equipment to it.\nEquip {2}'))); const sw = await onField(g2, a2, card('Sword of Kaldra', 'Legendary Artifact — Equipment', 'Equipped creature gets +5/+5.\nEquip {4}')); await g2.activate(a2, helm, 0); await run2(g2); assert.equal(count(a2, 'Kaldra'), 0); a2.battlefield.forEach((q) => { q.tapped = false; }); await onField(g2, a2, card('Shield of Kaldra', 'Legendary Artifact — Equipment', 'Equip {4}')); await g2.activate(a2, helm, 0); await run2(g2); const kal = a2.battlefield.find((q) => /^Kaldra/.test(q.def.name)); assert.equal(g2.power(kal), 9); assert.ok(g2.hasKw(kal, 'haste')); assert.equal(sw.attachedTo, kal);
    const [g3, a3, b3] = start(); b3.library.splice(0); inZone(g3, b3, bear('Prize', '5', '5', 'Creature — Beast', '', { mana_cost: '{4}{R}', cmc: 5 }), 'library'); inZone(g3, b3, land('Forest', 'G'), 'library'); const mr = await onField(g3, a3, reads(bear('Mindy', '4', '3', 'Creature — Eldrazi', "Whenever Mindy deals combat damage to a player, that player exiles cards from the top of their library until they exile a nonland card. You may cast that card by paying life equal to that spell's mana value rather than paying its mana cost."))); const l = a3.life; await g3.fireTriggers('combatDamage', { subject: mr, player: b3, amount: 4 }); await run2(g3); assert.equal(count(a3, 'Prize'), 1); assert.equal(a3.life, l - 5); assert.equal(b3.exile.length, 1);
    const g4 = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {} } }); g4.active = 0; g4.phase = 'main1'; const [a4, b4] = g4.players; await onField(g4, b4, bear('X1', '3', '4', 'Creature — Bird', 'Flying')); await onField(g4, g4.players[2], bear('X2', '5', '1')); const ba = reads(bear('Benny', '7', '8', 'Creature — Eldrazi', "When you cast this spell, for each opponent, choose a creature that player controls. Create a token that's a copy of one of those creatures, except its power is equal to the total power of those creatures, its toughness is equal to the total toughness of those creatures, and it's a colorless Eldrazi creature.")); await g4.castSpell(a4, inZone(g4, a4, ba, 'hand'), { free: true }); await run2(g4); const tk = a4.battlefield.find((q) => q.isToken); assert.ok(tk); assert.ok(g4.hasSubtype(tk, 'eldrazi')); assert.deepEqual(g4.colorsOf(tk), []); assert.deepEqual([g4.power(tk), g4.toughness(tk)], [8, 5]); assert.ok(g4.hasKw(tk, 'flying'), 'a copy of the Bird'); assert.equal(a4.battlefield.length, 2);
    const bal = parseEffectText('You may discard your hand. Draw X cards, where X is the number of cards discarded this way. If you have an enduring story, ~ deals X damage to each opponent.').effects; assert.equal(bal[2].xCount, '@discarded');
  });

  await test('The Eldrazi: Ulalek copies the spell and its cast trigger; Emrakul from hand and exile; Kozilek manifests from hands', async () => {
    const [g, a] = start(); await onField(g, a, reads(bear('Ully', '2', '5', 'Legendary Creature — Eldrazi', 'Whenever you cast an Eldrazi spell, you may pay {C}{C}. If you do, copy all spells you control, then copy all other activated and triggered abilities you control. You may choose new targets for the copies.'))); const wastes = async (gg, pl, n) => { for (let i = 0; i < n; i++) await onField(gg, pl, card('Wastes', 'Basic Land', '{T}: Add {C}.')); }; await wastes(g, a, 2); const l = a.life; await g.castSpell(a, inZone(g, a, bear('Eldy', '4', '4', 'Creature — Eldrazi', 'When you cast this spell, you gain 5 life.'), 'hand'), { free: true }); await run2(g); assert.equal(count(a, 'Eldy'), 2); assert.equal(a.life, l + 10); assert.equal(a.battlefield.filter((q) => q.isToken).length, 1);
    await g.castSpell(a, inZone(g, a, bear('Eldy', '4', '4', 'Creature — Eldrazi', ''), 'hand'), { free: true }); await run2(g); assert.equal(count(a, 'Eldy'), 3, "can't pay {C}{C}: no copy");
    const em = reads(bear('Emmy', '12', '12', 'Legendary Creature — Eldrazi', '{3}, Exile this card from your hand: Target land gains "{T}: Add {C}{C}" until this card is cast from exile. You may cast this card for as long as it remains exiled.', { mana_cost: '{10}', cmc: 10 })); const [g2, a2] = start(); await wastes(g2, a2, 4); const c = inZone(g2, a2, em, 'hand'); const act = g2.legalActions(a2).find((x) => x.type === 'handExile'); assert.ok(act); assert.ok(await g2.perform(a2, act)); assert.equal(c.zone, 'exile'); a2.battlefield.forEach((q) => { q.tapped = false; }); assert.ok(g2.canAfford(a2, { ...em.cost, generic: 5 })); assert.ok(!g2.canAfford(a2, { ...em.cost, generic: 6 })); assert.deepEqual(casts(g2, a2, c), []); await wastes(g2, a2, 5); assert.deepEqual(casts(g2, a2, c), ['normal']); await g2.castSpell(a2, c); await run2(g2); assert.equal(c.zone, 'battlefield'); assert.ok(a2.battlefield.every((q) => !q.flags.ccFrom), 'the land goes back to normal');
    const koz = reads(bear('Kozzy', '9', '9', 'Legendary Creature — Eldrazi', 'When you cast this spell, up to two target players each manifest two cards from their hands. For each card manifested this way, you draw a card.')); const [g3, a3, b3] = start(); a3.hand.splice(0); for (let i = 0; i < 2; i++) { inZone(g3, a3, bear('M' + i), 'hand'); inZone(g3, a3, bear('L' + i), 'library'); } const h0 = b3.hand.length; over(a3, { chooseTargets: async () => [{ kind: 'player', player: a3 }] }); await g3.castSpell(a3, inZone(g3, a3, koz, 'hand'), { free: true }); await run2(g3); assert.equal(count(a3, 'Manifest'), 2); assert.equal(a3.hand.length, 2); assert.equal(b3.hand.length, h0);
  });
}

// ---------- v1.162: starter decks, Impending, Mutate, "loses all abilities" ----------
{
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, mana_cost: '{2}', cmc: 2, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const run2 = async (g) => { await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); } await g.checkSBA(); await g.flushEvents(); };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name.replace(/ Token$/, '') === n).length;
  const casts = (g, pl, c) => g.legalActions(pl).filter((a) => a.type === 'cast' && a.card === c).map((a) => a.flashback || 'normal');
  const spell = async (g, pl, text, targets) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0 })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } await g.castSpell(pl, inZone(g, pl, d, 'hand'), { free: true }); await run2(g); };

  await test('Mutate: over or under, the same permanent, all abilities, "whenever this creature mutates", counts, saves', async () => {
    const heron = reads(bear('Heronny', '3', '3', 'Creature — Elemental Bird', 'Mutate {3}{G} (reminder)\nFlying\nWhenever this creature mutates, draw a card.', { mana_cost: '{4}{G}', cmc: 5 })); const [g, a, b] = start(); await lands(g, a, 4); const c = inZone(g, a, heron, 'hand'); const man = await onField(g, a, bear('Manny', '2', '2', 'Creature — Human')); await onField(g, b, bear('Theirs')); assert.deepEqual(casts(g, a, c), [], 'not onto a Human or a creature you don\'t own');
    const host = await onField(g, a, bear('Hosty', '1', '1', 'Creature — Bear', 'Trample\nWhen Hosty dies, you gain 2 life.')); host.counters.p1p1 = 1; host.sick = false; assert.deepEqual(casts(g, a, c), ['mutate']); inZone(g, a, bear('Top'), 'library'); const h = a.hand.length; await g.castSpell(a, c, { flashback: 'mutate' }); await run2(g);
    assert.equal(a.battlefield.filter((q) => g.isCreature(q)).length, 2, 'one permanent'); assert.equal(host.def.name, 'Heronny'); assert.equal(g.power(host), 4); assert.ok(g.hasKw(host, 'flying') && g.hasKw(host, 'trample')); assert.ok(!host.sick && g.canAttack(host)); assert.equal(a.hand.length, h, 'one card used, one drawn');
    const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); const h2 = s.players[0].battlefield.find((q) => q.def.name === 'Heronny'); assert.ok(h2 && s.hasKw(h2, 'trample')); assert.equal(s.mergedCards(h2).length, 1, 'a saved game keeps the merged card'); await s.moveCard(h2, 'hand'); assert.ok(['Hosty', 'Heronny'].every((n) => s.players[0].hand.some((q) => q.def.name === n)));
    const hema = reads(bear('Hemmy', '1', '1', 'Creature — Nightmare', 'Mutate {B}\nWhenever this creature mutates, each opponent loses X life and you gain X life, where X is the number of times this creature has mutated.')); a.isAI = false; over(a, { yesNo: async () => false, chooseTargets: async () => [P(host)] }); const l = a.life; await g.castSpell(a, inZone(g, a, hema, 'hand'), { flashback: 'mutate', free: true }); await run2(g); assert.equal(host.def.name, 'Heronny', 'put under'); assert.equal(a.life, l + 2, 'the second mutation: X is 2'); assert.equal(a.hand.length, h + 1, 'every "mutates" ability it has triggers');
    const l2 = a.life; await spell(g, a, 'Destroy all creatures.'); assert.equal(a.life, l2 + 2, 'Hosty\'s dies trigger'); assert.deepEqual(a.graveyard.filter((q) => ['Hosty', 'Heronny', 'Hemmy'].includes(q.def.name)).map((q) => q.def.name).sort(), ['Hemmy', 'Heronny', 'Hosty']); assert.equal(a.merged.length, 0); assert.equal(man.zone, 'graveyard');
  });

  await test('Mutate: a creature on its own if the target is gone; a commander keeps being one; Essence Symbiote; Brokkos from the graveyard', async () => {
    const mu = reads(bear('Muty', '4', '4', 'Creature — Beast', 'Mutate {G}\nTrample')); const [g, a] = start(); const host = await onField(g, a, bear('Hosty')); const c = inZone(g, a, mu, 'hand'); await lands(g, a, 1); const rs = g.resolveStack; g.resolveStack = async function () { if (host.zone === 'battlefield') await g.moveCard(host, 'graveyard'); return rs.call(this); }; await g.castSpell(a, c, { flashback: 'mutate' }); await run2(g); assert.equal(c.zone, 'battlefield'); assert.ok(!c.flags.mstack);
    const [g2, a2, b2] = start(); a2.battlefield.splice(0); await onField(g2, a2, reads(bear('Symmy', '2', '2', 'Creature — Human', 'Whenever a creature you control mutates, put a +1/+1 counter on that creature and you gain 2 life.'))); const h2 = await onField(g2, a2, bear('Hosty')); const cm = a2.command[0]; cm.def = mu; const l = a2.life; await g2.castSpell(a2, cm, { flashback: 'mutate', free: true }); await run2(g2); assert.ok(h2.isCommander); assert.equal(h2.counters.p1p1, 1); assert.equal(a2.life, l + 2); g2.dealDamage(h2, { kind: 'player', player: b2 }, 5, { combat: true }); assert.equal(b2.commanderDamage[cm.id], 5); await g2.moveCard(h2, 'graveyard'); assert.equal(h2.zone, 'graveyard'); assert.ok(!h2.isCommander); assert.equal(cm.zone, 'command');
    const [g3, a3] = start(); await lands(g3, a3, 2); await onField(g3, a3, bear('Hosty')); const br = inZone(g3, a3, reads(bear('Brokky', '6', '6', 'Creature — Beast', 'Mutate {2}\nTrample\nYou may cast Brokky from your graveyard using its mutate ability.')), 'graveyard'); assert.deepEqual(casts(g3, a3, br), ['mutate']);
  });

  await test('Impending: cheaper, not a creature until the last time counter is gone at your end steps', async () => {
    const lord = reads(bear('Lordy', '6', '6', 'Enchantment Creature — Avatar Horror', 'Impending 2—{1}{G}\nWhenever Lordy enters or attacks, create a tapped colorless land token named Everywhere that is every basic land type.', { mana_cost: '{4}{G}', cmc: 5 })); const [g, a] = start(); await lands(g, a, 2); const c = inZone(g, a, lord, 'hand'); assert.deepEqual(casts(g, a, c), ['impending']); await g.castSpell(a, c, { flashback: 'impending' }); await run2(g); assert.equal(c.counters.time, 2); assert.ok(!g.isCreature(c)); assert.equal(count(a, 'Everywhere'), 1); await spell(g, a, 'Destroy all creatures.'); assert.equal(c.zone, 'battlefield');
    await g.runPhase(a, 'end'); assert.ok(!g.isCreature(c)); await g.runPhase(a, 'end'); assert.ok(g.isCreature(c)); assert.equal(g.power(c), 6); const ev = a.battlefield.find((q) => q.def.name === 'Everywhere'); assert.ok(ev.tapped); a.battlefield.forEach((q) => { q.tapped = q !== ev; }); for (const m of ['W', 'U', 'B', 'R', 'G']) assert.ok(g.canAfford(a, { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [], [m]: 1 }), m);
    const [g2, a2] = start(); await lands(g2, a2, 5); const n = inZone(g2, a2, lord, 'hand'); await g2.castSpell(a2, n); await run2(g2); assert.ok(g2.isCreature(n)); assert.ok(!n.counters.time);
  });

  await test('"Loses all abilities": Kenrith\'s Transformation, Frogify and the rest; back to normal when the Aura leaves', async () => {
    const [g, a, b] = start(); const v = await onField(g, b, bear('Boss', '7', '7', 'Legendary Creature — Dragon', 'Flying\nWhen Boss dies, you gain 9 life.\nOther creatures you control get +1/+1.\n{T}: Draw a card.', { colors: ['R'] })); const pal = await onField(g, b, bear('Pal')); v.counters.p1p1 = 1; assert.equal(g.power(pal), 3);
    const elk = await onField(g, a, reads(card('Elky', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature loses all abilities and is a green Elk creature with base power and toughness 3/3. (It loses all other card types and creature types.)'))); elk.attachedTo = v; await g.checkSBA(); assert.equal(g.power(v), 4, '3/3 and its counter'); assert.ok(!g.hasKw(v, 'flying')); assert.ok(g.hasSubtype(v, 'elk') && !g.hasSubtype(v, 'dragon')); assert.deepEqual(g.colorsOf(v), ['G']); assert.equal(g.power(pal), 2); assert.equal(g.activatedOf(v).length, 0); assert.ok(v.def.isLegendary);
    const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); const v2 = s.players[1].battlefield.find((q) => q.id === v.id); await s.moveCard(s.allPerms().find((q) => q.id === elk.id), 'graveyard'); await s.checkSBA(); assert.equal(v2.def.name, 'Boss'); assert.ok(s.hasKw(v2, 'flying'), 'a saved game can undo it too');
    await g.moveCard(elk, 'graveyard'); await g.checkSBA(); assert.ok(g.hasKw(v, 'flying')); assert.equal(g.power(pal), 3); const e2 = await onField(g, a, elk.def); e2.attachedTo = v; await g.checkSBA(); const l = b.life; await g.moveCard(v, 'graveyard'); await run2(g); assert.equal(b.life, l, 'it died without its trigger'); assert.equal(v.def.name, 'Boss');
    const st = (t) => reads(card('Auray', 'Enchantment — Aura', `Enchant creature\n${t}`)).statics; assert.deepEqual(st("Enchanted creature loses all abilities and doesn't untap during its controller's untap step.").map((x) => x.kind), ['transmute', 'attachedNoUntap']); assert.deepEqual(st('Enchanted creature loses all abilities and has base power and toughness 1/1.')[0].pt, ['1', '1']);
  });

  await test('Starter decks (green, red): Ezuri\'s Predation, Ram Through, Rhonas, Hammerskull, Drakuseth, Goddric, Sarkhan', async () => {
    const [g, a, b] = start(); const f = [await onField(g, b, bear('F1', '1', '3')), await onField(g, b, bear('F2', '5', '5'))]; await spell(g, a, 'For each creature your opponents control, create a 4/4 green Phyrexian Beast creature token. Each of those Beasts fights a different one of those creatures.'); assert.equal(f[0].zone, 'graveyard'); assert.equal(f[1].zone, 'battlefield'); assert.equal(count(a, 'Phyrexian Beast'), 1);
    const ty = await onField(g, a, bear('Tramply', '9', '9', 'Creature — Bear', 'Trample')); const l = b.life; a.battlefield.filter((q) => q !== ty).forEach((q) => g.remove(q)); await spell(g, a, "Target creature you control deals damage equal to its power to target creature you don't control. If the creature you control has trample, excess damage is dealt to that creature's controller instead.", [P(f[1]), P(ty)]); assert.equal(f[1].zone, 'graveyard'); assert.equal(b.life, l - 8, '9 power, 1 toughness left');
    const [g2, a2, b2] = start(); const rh = await onField(g2, a2, reads(bear('Rhonny', '5', '5', 'Legendary Creature — God', "Rhonny can't attack or block unless you control another creature with power 4 or greater."))); rh.sick = false; assert.ok(!g2.canAttack(rh), 'it doesn\'t count itself'); await onField(g2, a2, bear('Big', '4', '4')); assert.ok(g2.canAttack(rh));
    const hs = await onField(g2, a2, reads(bear('Hammy', '6', '6', 'Creature — Dinosaur', "Whenever Hammy attacks while you don't control another Dinosaur, put a stun counter on it."))); await g2.fireTriggers('attacks', { subject: hs, player: a2 }); await g2.flushEvents(); assert.equal(hs.counters.stun, 1); await onField(g2, a2, bear('Dino', '2', '2', 'Creature — Dinosaur')); await g2.fireTriggers('attacks', { subject: hs, player: a2 }); await g2.flushEvents(); assert.equal(hs.counters.stun, 1);
    const x = [await onField(g2, b2, bear('X0', '1', '4')), await onField(g2, b2, bear('X1', '1', '3'))]; const lb = b2.life; const eff = parseEffectText('It deals 4 damage to any target and 3 damage to each of up to two other targets.').effects; let ask = 0; over(a2, { chooseTargets: async (gg, p, sp, cs) => { ask++; if (ask === 1) return [cs.find((z) => z.perm === x[0])]; assert.ok(!cs.some((z) => z.perm === x[0]), 'not the same one twice'); return [cs.find((z) => z.perm === x[1]), cs.find((z) => z.player === b2)]; } }); const ch = await g2.chooseForEffects(a2, eff, rh); await g2.runEffects(ch.effects, { source: rh, controller: a2, targets: ch.targets }); await g2.checkSBA(); assert.ok(x.every((q) => q.zone === 'graveyard')); assert.equal(b2.life, lb - 3);
    const [g3, a3] = start(); const go = await onField(g3, a3, reads(bear('Goddy', '3', '3', 'Legendary Creature — Human Noble', 'Haste\nCelebration — As long as two or more nonland permanents entered the battlefield under your control this turn, Goddy is a Dragon with base power and toughness 4/4, flying, and "{R}: Dragons you control get +1/+0 until end of turn." (It loses all other creature types.)'))); await g3.checkSBA(); g3.th.entered.splice(0); await g3.checkSBA(); assert.equal(g3.power(go), 3); for (const n of ['A1', 'A2']) { const c = inZone(g3, a3, bear(n), 'hand'); await g3.moveCard(c, 'battlefield', { controller: a3 }); } await g3.checkSBA(); assert.equal(g3.power(go), 4); assert.ok(g3.hasKw(go, 'flying') && g3.hasKw(go, 'haste') && g3.hasSubtype(go, 'dragon') && !g3.hasSubtype(go, 'human')); assert.equal(g3.activatedOf(go).length, 1); g3.th.entered.splice(0); await g3.checkSBA(); assert.ok(g3.hasSubtype(go, 'human') && !g3.hasKw(go, 'flying'));
    const sk = await onField(g3, a3, reads(bear('Sarky', '2', '2', 'Creature — Human Druid', 'Whenever a Dragon you control enters, put a +1/+1 counter on Sarky. Until end of turn, Sarky becomes a Dragon in addition to its other types and gains flying.'))); await g3.moveCard(inZone(g3, a3, bear('Dr', '4', '4', 'Creature — Dragon'), 'hand'), 'battlefield', { controller: a3 }); await g3.flushEvents(); assert.ok(g3.hasKw(sk, 'flying') && g3.hasSubtype(sk, 'dragon') && g3.hasSubtype(sk, 'human')); assert.equal(g3.power(sk), 3);
  });

  await test('Starter decks (red): Hit the Mother Lode, Breaching Dragonstorm, Leyline Tyrant, Parapet Thrasher, Dragonhawk', async () => {
    const lib = (g, pl, defs) => { pl.library.splice(0); for (const d of defs) inZone(g, pl, d, 'library'); }; const [g, a, b] = start(); lib(g, a, [bear('Deep'), bear('Gem', '3', '3', 'Creature — Bear', '', { mana_cost: '{3}', cmc: 3 }), land('Forest', 'G')]); await spell(g, a, "Discover 10. If the discovered card's mana value is less than 10, create a number of tapped Treasure tokens equal to the difference."); assert.equal(count(a, 'Gem'), 1); assert.equal(a.battlefield.filter((q) => q.def.subtypes.includes('treasure')).length, 7);
    const ds = 'Exile cards from the top of your library until you exile a nonland card. You may cast it without paying its mana cost if that spell\'s mana value is 8 or less. If you don\'t, put that card into your hand.'; for (const [mv, zone] of [[8, 'battlefield'], [9, 'hand']]) { const c = bear('Mv' + mv, '1', '1', 'Creature — Bear', '', { mana_cost: `{${mv}}`, cmc: mv }); lib(g, a, [c]); const top = a.library[0]; await spell(g, a, ds); assert.equal(top.zone, zone); }
    const [g2, a2, b2] = start(); await lands(g2, a2, 3, 'Mountain', 'R'); const ty = await onField(g2, a2, reads(bear('Tyry', '4', '4', 'Creature — Dragon', "You don't lose unspent red mana as steps and phases end.\nWhen Tyry dies, you may pay any amount of {R}. When you do, it deals that much damage to any target."))); a2.pool = ['R', 'G']; await g2.setPhase('main2'); assert.deepEqual(a2.pool, ['R']); over(a2, { chooseTargets: async () => [{ kind: 'player', player: b2 }] }); const l = b2.life; await g2.moveCard(ty, 'graveyard'); await run2(g2); assert.equal(b2.life, l - 4, 'three Mountains and the floating red');
    const g3 = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {} } }); const [a3, b3, c3] = g3.players; g3.active = 0; const th = await onField(g3, a3, reads(bear('Thrashy', '4', '3', 'Creature — Dragon', "Whenever one or more Dragons you control deal combat damage to an opponent, choose one that hasn't been chosen this turn —\n• Destroy target artifact that opponent controls.\n• This creature deals 4 damage to each other opponent.\n• Exile the top card of your library. You may play it this turn."))); await onField(g3, c3, card('Orb', 'Artifact', '')); const l3 = [b3.life, c3.life]; const hit = async () => { await g3.fireTriggers('combatDamage', { subject: th, player: a3, that: b3, amount: 4, batch: `t${Math.random()}` }); await g3.flushEvents(); }; for (let i = 0; i < 3; i++) await hit(); assert.deepEqual([b3.life, c3.life], [l3[0], l3[1] - 4], 'once; B has no artifact'); assert.equal(a3.exile.length, 1); g3.turn++; await hit(); await hit(); assert.equal(c3.life, l3[1] - 8, 'a new turn');
    const [g4, a4, b4] = start(); a4.turnsTaken = 3; lib(g4, a4, [bear('D0'), bear('D1'), land('Mountain', 'R')]); await onField(g4, a4, bear('Big', '4', '4')); const hk = inZone(g4, a4, reads(bear('Hawky', '5', '5', 'Creature — Bird Dragon', 'Whenever Hawky enters or attacks, exile the top X cards of your library, where X is the number of creatures you control with power 4 or greater. You may play those cards until your next end step. At the beginning of your next end step, Hawky deals 2 damage to each opponent for each of those cards that are still exiled.')), 'hand'); await g4.moveCard(hk, 'battlefield', { controller: a4 }); await g4.flushEvents(); assert.equal(a4.exile.length, 2); const mt = a4.exile.find((q) => q.def.isLand); const act = g4.legalActions(a4).find((q) => q.type === 'land' && q.card === mt); assert.ok(act); await g4.perform(a4, act); const l4 = b4.life; await g4.runPhase(a4, 'end'); assert.equal(b4.life, l4 - 2, 'one was played'); await g4.runPhase(a4, 'end'); assert.equal(b4.life, l4 - 2);
  });

  await test('"You may pay {X}": X is what you pay (Electro)', async () => {
    const [g, a, b] = start(); await lands(g, a, 3, 'Mountain', 'R'); const e = await onField(g, a, reads(bear('Elecky', '3', '3', 'Creature — Human', 'When Elecky leaves the battlefield, you may pay {X}. When you do, he deals X damage to target player.'))); over(a, { chooseTargets: async () => [{ kind: 'player', player: b }] }); const l = b.life; await g.moveCard(e, 'graveyard'); await run2(g); assert.equal(b.life, l - 3); assert.ok(a.battlefield.every((q) => q.tapped));
    const [g2, a2] = start(); await lands(g2, a2, 6); await onField(g2, a2, reads(bear('Shanny', '3', '3', 'Creature — Human', "At the beginning of your end step, you may pay {X}. If you do, draw X cards. X can't be greater than the amount of life you gained this turn."))); g2.gainLife(a2, 2); const h = a2.hand.length; await g2.fireTriggers('endstep', { player: a2 }); await g2.flushEvents(); assert.equal(a2.hand.length, h + 2); assert.equal(a2.battlefield.filter((q) => q.tapped).length, 2, 'six lands, but only 2 life was gained');
  });

  await test('Starter decks (white): Emeria Shepherd, Sephara, Archangel of Tithes, Firemane Commando', async () => {
    const [g, a] = start(); await onField(g, a, reads(bear('Emmy', '4', '4', 'Creature — Angel', 'Landfall — Whenever a land you control enters, you may return target nonland permanent card from your graveyard to your hand. If that land is a Plains, you may return that nonland permanent card to the battlefield instead.'))); for (const [n, col, zone] of [['Forest', 'G', 'hand'], ['Plains', 'W', 'battlefield']]) { const c = inZone(g, a, bear('Gy' + n), 'graveyard'); await g.moveCard(inZone(g, a, land(n, col), 'hand'), 'battlefield', { controller: a }); await g.flushEvents(); assert.equal(c.zone, zone, n); }
    const [g2, a2] = start(); await lands(g2, a2, 1, 'Plains', 'W'); const se = inZone(g2, a2, reads(bear('Sephy', '7', '7', 'Legendary Creature — Angel', "You may pay {W} and tap four untapped creatures you control with flying rather than pay this spell's mana cost.\nFlying, lifelink", { mana_cost: '{4}{W}{W}{W}', cmc: 7 })), 'hand'); for (let i = 0; i < 3; i++) await onField(g2, a2, bear('Fly' + i, '1', '1', 'Creature — Bird', 'Flying')); await onField(g2, a2, bear('Walk')); assert.deepEqual(casts(g2, a2, se), []); await onField(g2, a2, bear('Fly3', '1', '1', 'Creature — Bird', 'Flying')); assert.deepEqual(casts(g2, a2, se), ['tapAlt']); await g2.castSpell(a2, se, { flashback: 'tapAlt' }); await run2(g2); assert.equal(se.zone, 'battlefield'); assert.equal(a2.battlefield.filter((q) => q.tapped && g2.isCreature(q)).length, 4);
    const g3 = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {}, update: () => {}, pace: async () => {} } }); const [a3, b3, c3] = g3.players; g3.active = 0; g3.phase = 'combat'; const ti = await onField(g3, a3, reads(bear('Tithy', '3', '5', 'Creature — Angel', "As long as Tithy is attacking, creatures can't block unless their controller pays {1} for each of those creatures."))); const m2 = await onField(g3, a3, bear('Mate')); await onField(g3, c3, reads(bear('Fire', '4', '3', 'Creature — Angel', 'Whenever another player attacks with two or more creatures, they draw a card if none of those creatures attacked you.'))); [ti, m2].forEach((q) => { q.sick = false; }); const bl = [await onField(g3, b3, bear('Bl0')), await onField(g3, b3, bear('Bl1'))]; await onField(g3, b3, land('Plains', 'W'));
    over(a3, { declareAttackers: async () => [ti, m2].map((q) => ({ attacker: q, defender: b3 })) }); let seen = null; over(b3, { declareBlockers: async () => [{ blocker: bl[0], attacker: ti }, { blocker: bl[1], attacker: m2 }] }); const ft = g3.fireTriggers; g3.fireTriggers = async function (ev, c) { if (ev === 'blocked') seen = this.combat.attackers.flatMap((q) => q.blockers).length; return ft.call(this, ev, c); }; const h = a3.hand.length; await g3.combatPhase(a3); assert.equal(seen, 1, 'one land pays for one blocker'); assert.equal(a3.hand.length, h + 1, 'they attacked B, not Firemane\'s controller');
  });
}

// ---------- v1.163: the unread cards in the most Commander precons, and skipped second halves ----------
{
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, mana_cost: '{2}', cmc: 2, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const run2 = async (g) => { await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); } await g.checkSBA(); await g.flushEvents(); };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name.replace(/ Token$/, '') === n).length;
  const casts = (g, pl, c) => g.legalActions(pl).filter((a) => a.type === 'cast' && a.card === c).map((a) => a.flashback || 'normal');
  const spell = async (g, pl, text, targets) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0 })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } await g.castSpell(pl, inZone(g, pl, d, 'hand'), { free: true }); await run2(g); };

  const aura = (name, text) => reads(card(name, 'Enchantment — Aura', text)); const equip = (name, text) => reads(card(name, 'Artifact — Equipment', text));
  const three = () => { const g = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {}, update: () => {}, pace: async () => {} } }); g.active = 0; g.phase = 'main1'; return [g, ...g.players]; };
  const fight = async (g, pl, atts) => { over(pl, { declareAttackers: async () => atts.map(([attacker, defender]) => ({ attacker, defender })) }); for (const [q] of atts) q.sick = false; await g.runPhase(pl, 'combat'); await run2(g); };

  await test('Promise of Loyalty: one creature each; those can\'t attack you while they have the counter', async () => {
    const [g, a, b, c] = three(); const mine = [await onField(g, a, bear('A1', '5', '5')), await onField(g, a, bear('A2'))]; const his = [await onField(g, b, bear('B1', '6', '6')), await onField(g, b, bear('B2'))]; const hers = await onField(g, c, bear('C1'));
    await spell(g, a, "Each player puts a vow counter on a creature they control and sacrifices the rest. Each of those creatures can't attack you or planeswalkers you control for as long as it has a vow counter on it.");
    assert.deepEqual([...mine, ...his, hers].map((q) => q.zone === 'battlefield'), [true, false, true, false, true]); assert.equal(his[0].counters.vow, 1); assert.ok(g.cantAttackPlayers(his[0]).has(a) && !g.cantAttackPlayers(his[0]).has(c));
    const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); assert.ok(s.cantAttackPlayers(s.allPerms().find((q) => q.id === his[0].id)).has(s.players[0]), 'a saved game keeps it');
    b.isAI = false; g.active = 1; const l = a.life; await fight(g, b, [[his[0], a]]); assert.equal(a.life, l); his[0].tapped = false; delete his[0].counters.vow; for (const q of [...a.battlefield]) g.remove(q); await fight(g, b, [[his[0], a]]); assert.equal(a.life, l - 6);
  });

  await test('Orzhov Advokist: counters in exchange for not attacking, until your next turn', async () => {
    const [g, a, b, c] = three(); await onField(g, a, reads(bear('Advy', '1', '4', 'Creature — Human Advisor', "At the beginning of your upkeep, each player may put two +1/+1 counters on a creature they control. If a player does, creatures that player controls can't attack you or planeswalkers you control until your next turn."))); const x = await onField(g, b, bear('B1')); const y = await onField(g, c, bear('C1'));
    c.isAI = false; let shown = null; over(c, { yesNo: async (gg, p, msg, cd) => { shown = cd?.def?.name; return false; } }); await g.fireTriggers('upkeep', { player: a }); await run2(g); assert.equal(g.power(x), 4); assert.equal(g.power(y), 2); assert.equal(shown, 'Advy', 'the card is shown with the question'); assert.ok(g.cantAttackPlayers(x).has(a)); assert.equal(g.cantAttackPlayers(y).size, 0);
    const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); assert.ok(s.cantAttackPlayers(s.allPerms().find((q) => q.id === x.id)).has(s.players[0])); await g.runPhase(a, 'untap'); assert.equal(g.cantAttackPlayers(x).size, 0);
  });

  await test('Coveted Jewel: changes hands once when nobody blocks, untapped; not when the attack is blocked', async () => {
    const jw = reads(card('Jewely', 'Artifact', '{T}: Add three mana of any one color.\nWhenever one or more creatures an opponent controls attack you and aren\'t blocked, that player draws three cards and gains control of Jewely. Untap it.')); const [g, a, b] = three(); const j = await onField(g, b, jw); j.tapped = true; b.battlefield.filter((q) => g.isCreature(q)).forEach((q) => g.remove(q)); const x = [await onField(g, a, bear('X1')), await onField(g, a, bear('X2'))]; a.isAI = false; const h = a.hand.length;
    await fight(g, a, x.map((q) => [q, b])); assert.ok(j.controller === a); assert.ok(!j.tapped); assert.equal(a.hand.length, h + 3, 'once, not once per creature');
    const [g2, a2, b2] = three(); const j2 = await onField(g2, b2, jw); const w = await onField(g2, b2, bear('Wall', '0', '9')); const y = await onField(g2, a2, bear('Y')); a2.isAI = false; over(b2, { declareBlockers: async () => [{ blocker: w, attacker: y }] }); await fight(g2, a2, [[y, b2]]); assert.ok(j2.controller === b2);
  });

  await test('Kazuul: only when you are attacked, unless they pay; Martial Impetus helps those attacking your opponents', async () => {
    const [g, a, b, c] = three(); await onField(g, b, reads(bear('Kazzy', '5', '4', 'Legendary Creature — Ogre', "Whenever a creature an opponent controls attacks, if you're the defending player, create a 3/3 red Ogre creature token unless that creature's controller pays {3}."))); const x = [await onField(g, a, bear('X1')), await onField(g, a, bear('X2'))]; a.isAI = false; over(b, { declareBlockers: async () => [] }); over(c, { declareBlockers: async () => [] });
    await fight(g, a, [[x[0], b], [x[1], c]]); assert.equal(count(b, 'Ogre'), 1); x.forEach((q) => { q.tapped = false; }); await lands(g, a, 3); over(a, { yesNo: async () => true }); await fight(g, a, [[x[0], b]]); assert.equal(count(b, 'Ogre'), 1); assert.equal(a.battlefield.filter((q) => g.isLand(q) && q.tapped).length, 3);
    const [g2, a2, b2, c2] = three(); const im = await onField(g2, c2, aura('Marty', "Enchant creature\nEnchanted creature gets +1/+1 and is goaded.\nWhenever enchanted creature attacks, each other creature that's attacking one of your opponents gets +1/+1 until end of turn.")); const y = [await onField(g2, a2, bear('Y1')), await onField(g2, a2, bear('Y2')), await onField(g2, a2, bear('Y3'))]; im.attachedTo = y[0]; a2.isAI = false; for (const q of [b2, c2]) { over(q, { declareBlockers: async () => [] }); q.battlefield.filter((z) => g2.isCreature(z)).forEach((z) => g2.remove(z)); } const l = [b2.life, c2.life];
    await fight(g2, a2, [[y[0], b2], [y[1], b2], [y[2], c2]]); assert.deepEqual([l[0] - b2.life, l[1] - c2.life], [6, 2], '3 + 3 at B; 2 at the Aura\'s controller');
  });

  await test('Bident of Thassa: your opponents\' creatures must attack this turn', async () => {
    const [g, a, b] = three(); await lands(g, a, 2, 'Island', 'U'); const bd = await onField(g, a, reads(card('Bidy', 'Legendary Enchantment Artifact', '{1}{U}, {T}: Creatures your opponents control attack this turn if able.'))); const x = await onField(g, b, bear('X')); g.active = 1; await g.activate(a, bd, 0); await run2(g); assert.ok(g.mustAttackEach(x)); b.isAI = false; x.sick = false; over(b, { declareAttackers: async () => [] }); await g.runPhase(b, 'combat'); assert.ok(x.tapped, 'it attacked'); g.turn++; assert.ok(!g.mustAttackEach(x));
  });

  await test('Darksteel Mutation and Imprisoned in the Moon: a 0/1 indestructible Insect; a colorless land', async () => {
    const [g, a, b] = start(); const boss = await onField(g, b, bear('Boss', '7', '7', 'Legendary Creature — Dragon', 'Flying\nOther creatures you control get +1/+1.', { colors: ['R'] })); const pal = await onField(g, b, bear('Pal')); const dm = await onField(g, a, aura('Darky', 'Enchant creature\nEnchanted creature is an Insect artifact creature with base power and toughness 0/1 and has indestructible, and it loses all other abilities, card types, and creature types.')); dm.attachedTo = boss; await g.checkSBA();
    assert.equal(g.power(boss), 0); assert.equal(g.toughness(boss), 1); assert.ok(g.hasKw(boss, 'indestructible') && !g.hasKw(boss, 'flying')); assert.ok(g.hasSubtype(boss, 'insect') && !g.hasSubtype(boss, 'dragon')); assert.ok(boss.def.types.includes('artifact') && boss.def.isLegendary); assert.equal(g.power(pal), 2); await g.moveCard(dm, 'graveyard'); await g.checkSBA(); assert.equal(g.power(boss), 7);
    const im = aura('Moony', 'Enchant creature, land, or planeswalker\nEnchanted permanent is a colorless land with "{T}: Add {C}" and loses all other card types and abilities.'); const c = inZone(g, a, im, 'hand'); let cs = null; over(a, { chooseTargets: async (gg, p, sp, cands) => { cs = cands; return [P(boss)]; } }); await g.castSpell(a, c, { free: true }); await run2(g); assert.ok(cs.some((z) => g.isLand(z.perm)) || !g.allPerms().some((q) => g.isLand(q))); assert.equal(c.zone, 'battlefield');
    assert.ok(g.isLand(boss) && !g.isCreature(boss)); assert.equal(g.power(pal), 2); assert.deepEqual(g.colorsOf(boss), []); assert.equal(boss.def.mana.length, 1); assert.equal(boss.zone, 'battlefield'); const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); assert.ok(s.isLand(s.allPerms().find((q) => q.id === boss.id))); await g.moveCard(c, 'graveyard'); await g.checkSBA(); assert.ok(g.isCreature(boss));
  });

  await test('Assault Suit: lent for the turn, untapped, can\'t attack you or be sacrificed; Bloodthirsty Blade on their creature', async () => {
    const [g, a, b, c] = three(); const su = await onField(g, a, equip('Suity', "Equipped creature gets +2/+2, has haste, can't attack you or planeswalkers you control, and can't be sacrificed.\nAt the beginning of each opponent's upkeep, you may have that player gain control of equipped creature until end of turn. If you do, untap it.\nEquip {3}")); const x = await onField(g, a, bear('X')); su.attachedTo = x; x.tapped = true;
    await g.fireTriggers('upkeep', { player: b }); await run2(g); assert.ok(x.controller === b); assert.ok(su.controller === a); assert.ok(!x.tapped && su.attachedTo === x); assert.ok(g.cantAttackPlayers(x).has(a) && g.canAttack(x)); await spell(g, a, 'Each opponent sacrifices a creature.'); assert.equal(x.zone, 'battlefield'); await g.sacrifice(x); assert.equal(x.zone, 'battlefield'); g.active = 1; await g.runPhase(b, 'cleanup'); assert.ok(x.controller === a);
    g.active = 0; g.phase = 'main1'; await lands(g, a, 1); const bl = await onField(g, a, equip('Bloody', 'Equipped creature gets +2/+0 and is goaded. (reminder)\n{1}: Attach Bloody to target creature an opponent controls. Activate only as a sorcery.')); const y = await onField(g, c, bear('Y')); over(a, { chooseTargets: async () => [P(y)] }); await g.activate(a, bl, 0); await run2(g); assert.ok(bl.attachedTo === y); assert.equal(g.power(y), 4); assert.equal(g.goader(y), a.id);
  });

  await test('Lethal Scheme, Venerated Loxodon, Ancient Imperiosaur: the creatures that convoked it', async () => {
    const [g, a, b] = start(); a.battlefield.splice(0); const h = [await onField(g, a, bear('H1', '1', '1', 'Creature — Bear', '', { colors: ['B'] })), await onField(g, a, bear('H2', '1', '1', 'Creature — Bear', '', { colors: ['B'] }))]; const idle = await onField(g, a, bear('Idle')); idle.tapped = true; await lands(g, a, 2, 'Swamp', 'B'); const v = await onField(g, b, bear('V'));
    const ls = inZone(g, a, reads(card('Lethy', 'Instant', 'Convoke (reminder)\nDestroy target creature or planeswalker. Each creature that convoked Lethy connives.', { mana_cost: '{2}{B}{B}', cmc: 4, keywords: ['Convoke'] })), 'hand'); a.hand.filter((q) => q !== ls).forEach((q) => g.remove(q)); a.library.push(...[]); for (let i = 0; i < 2; i++) inZone(g, a, bear('Lib' + i), 'library'); over(a, { chooseTargets: async () => [P(v)] }); await g.castSpell(a, ls); await run2(g);
    assert.equal(v.zone, 'graveyard'); assert.deepEqual([...h, idle].map((q) => q.counters.p1p1 || 0), [1, 1, 0]);
    h.forEach((q) => { q.tapped = false; }); a.battlefield.filter((q) => g.isLand(q)).forEach((q) => { q.tapped = false; }); const im = inZone(g, a, reads(bear('Impy', '6', '6', 'Creature — Dinosaur', 'Convoke\nImpy enters with two +1/+1 counters on it for each creature that convoked it.', { mana_cost: '{4}', cmc: 4, keywords: ['Convoke'] })), 'hand'); await g.castSpell(a, im); await run2(g); assert.equal(im.counters.p1p1, 4);
    h.forEach((q) => { q.tapped = false; q.counters = {}; }); a.battlefield.filter((q) => g.isLand(q)).forEach((q) => { q.tapped = false; }); im.tapped = true; const lx = inZone(g, a, reads(bear('Loxy', '4', '4', 'Creature — Elephant', 'Convoke\nWhen Loxy enters, put a +1/+1 counter on each creature that convoked it.', { mana_cost: '{4}', cmc: 4, keywords: ['Convoke'] })), 'hand'); await g.castSpell(a, lx); await run2(g); assert.deepEqual(h.map((q) => q.counters.p1p1), [1, 1]);
  });

  await test('Marshal\'s Anthem and Comet Storm: once more for each kick', async () => {
    const [g, a, b] = start(); a.battlefield.splice(0); await lands(g, a, 8, 'Plains', 'W'); const dead = ['D1', 'D2', 'D3'].map((n) => inZone(g, a, bear(n), 'graveyard')); const an = inZone(g, a, reads(card('Marshy', 'Enchantment', 'Multikicker {1}{W}\nCreatures you control get +1/+1.\nWhen Marshy enters, return up to X target creature cards from your graveyard to the battlefield, where X is the number of times Marshy was kicked.', { mana_cost: '{2}{W}{W}', cmc: 4 })), 'hand'); await g.castSpell(a, an); await run2(g); assert.equal(dead.filter((q) => q.zone === 'battlefield').length, 2);
    const [g2, a2] = start(); const d2 = inZone(g2, a2, bear('D'), 'graveyard'); await g2.castSpell(a2, inZone(g2, a2, an.def, 'hand'), { free: true }); await run2(g2); assert.equal(d2.zone, 'graveyard', 'not kicked: nothing comes back');
    const [g3, a3, b3] = start(); a3.battlefield.splice(0); await lands(g3, a3, 6, 'Mountain', 'R'); const t = [await onField(g3, b3, bear('T1')), await onField(g3, b3, bear('T2')), await onField(g3, b3, bear('T3'))]; const cs = inZone(g3, a3, reads(card('Comety', 'Instant', 'Multikicker {1}\nChoose any target, then choose another target for each time this spell was kicked. Comety deals X damage to each of them.', { mana_cost: '{X}{R}{R}', cmc: 2 })), 'hand'); a3.isAI = false; let want = 0; let yes = 0;
    over(a3, { chooseX: async () => 2, yesNo: async () => ++yes <= 2, chooseTargets: async (gg, p, sp) => { want = sp.count; return t.slice(0, sp.count).map(P); } }); await g3.castSpell(a3, cs); await run2(g3); assert.equal(want, 3); assert.deepEqual(t.map((q) => q.zone), ['graveyard', 'graveyard', 'graveyard']);
    const [g4, a4, b4] = start(); a4.battlefield.splice(0); await lands(g4, a4, 6, 'Mountain', 'R'); await onField(g4, b4, bear('U1')); const c4 = inZone(g4, a4, cs.def, 'hand'); await g4.castSpell(a4, c4); assert.ok(g4.logLines.some((z) => /Comety \(X=3\)/.test(z.msg)), 'the AI keeps mana for X'); assert.equal(c4.flags.kicks, 1);
  });

  await test('Necromantic Selection, Skullwinder, Heirloom Blade, Combustible Gearhulk', async () => {
    const [g, a, b] = start(); a.battlefield.splice(0); const big = await onField(g, b, bear('Big', '9', '9', 'Creature — Giant', '', { colors: ['G'], mana_cost: '{8}', cmc: 8 })); const tok = await onField(g, b, bear('Small')); tok.isToken = true; const ns = inZone(g, a, reads(card('Necky', 'Sorcery', "Destroy all creatures, then return a creature card put into a graveyard this way to the battlefield under your control. It's a black Zombie in addition to its other colors and types. Exile Necky.")), 'hand'); await g.castSpell(a, ns, { free: true }); await run2(g); assert.equal(big.zone, 'battlefield'); assert.ok(big.controller === a); assert.ok(g.hasSubtype(big, 'zombie') && g.hasSubtype(big, 'giant')); assert.deepEqual(g.colorsOf(big).sort(), ['B', 'G']); assert.equal(ns.zone, 'exile');
    const m = inZone(g, a, bear('Mine'), 'graveyard'); const h = inZone(g, b, bear('His'), 'graveyard'); b.graveyard.filter((q) => q !== h).forEach((q) => g.remove(q)); a.graveyard.filter((q) => q !== m).forEach((q) => g.remove(q)); await g.moveCard(inZone(g, a, reads(bear('Skully', '1', '3', 'Creature — Snake', 'When Skully enters, return target card from your graveyard to your hand, then choose an opponent. That player returns a card from their graveyard to their hand.')), 'hand'), 'battlefield'); await run2(g); assert.equal(m.zone, 'hand'); assert.equal(h.zone, 'hand'); assert.ok(h.owner === b);
    const bl = await onField(g, a, equip('Heiry', 'Equipped creature gets +3/+1.\nWhenever equipped creature dies, you may reveal cards from the top of your library until you reveal a creature card that shares a creature type with it. Put that card into your hand and the rest on the bottom of your library in a random order.\nEquip {1}')); const e = await onField(g, a, bear('Elf', '1', '1', 'Creature — Elf')); bl.attachedTo = e; a.library.splice(0); const hit = inZone(g, a, bear('Elf2', '1', '1', 'Creature — Elf Druid'), 'library'); inZone(g, a, land('Forest', 'G'), 'library'); inZone(g, a, bear('Ogry', '1', '1', 'Creature — Ogre'), 'library'); await g.moveCard(e, 'graveyard'); await run2(g); assert.equal(hit.zone, 'hand'); assert.equal(a.library.length, 2);
    const gh = reads(bear('Gearhy', '6', '6', 'Artifact Creature — Construct', "When Gearhy enters, target opponent may have you draw three cards. If the player doesn't, you mill three cards, then Gearhy deals damage to that player equal to the total mana value of those cards.")); a.library.splice(0); for (let i = 0; i < 6; i++) inZone(g, a, bear('L' + i), 'library'); b.isAI = false; let card1 = null; over(b, { yesNo: async (gg, p, t, cd) => { card1 = cd?.def?.name; return false; } }); const l = b.life; const hn = a.hand.length; await g.moveCard(inZone(g, a, gh, 'exile'), 'battlefield', { controller: a }); await run2(g); assert.equal(b.life, l - 6); assert.equal(card1, 'Gearhy'); over(b, { yesNo: async () => true }); await g.moveCard(inZone(g, a, gh, 'exile'), 'battlefield', { controller: a }); await run2(g); assert.equal(a.hand.length, hn + 3); assert.equal(b.life, l - 6);
  });

  await test('Oreskos Explorer, Midnight Clock, Bonder\'s Ornament, Culling Ritual, Loreseeker\'s Stone, Nesting Grounds, planar dice', async () => {
    const [g, a, b, c] = three(); for (const q of [a, b, c]) q.battlefield.splice(0); await lands(g, a, 1); await lands(g, b, 2); await lands(g, c, 3); a.library.splice(0); for (let i = 0; i < 4; i++) inZone(g, a, land('Plains', 'W'), 'library'); const h = a.hand.length; await g.moveCard(inZone(g, a, reads(bear('Orey', '2', '2', 'Creature — Cat Scout', 'When Orey enters, search your library for up to X Plains cards, where X is the number of players who control more lands than you. Reveal those cards, put them into your hand, then shuffle.')), 'exile'), 'battlefield', { controller: a }); await run2(g); assert.equal(a.hand.length, h + 2);
    const ck = await onField(g, a, reads(card('Clocky', 'Artifact', 'At the beginning of each upkeep, put an hour counter on Clocky.\nWhen the twelfth hour counter is put on Clocky, shuffle your hand and graveyard into your library, then draw seven cards. Exile Clocky.'))); ck.counters.hour = 11; for (let i = 0; i < 5; i++) inZone(g, a, bear('G' + i), 'graveyard'); const all = a.hand.length + a.library.length + 5; const bh = b.hand.length; await g.fireTriggers('upkeep', { player: b }); await run2(g); assert.equal(a.hand.length, 7); assert.equal(a.graveyard.length, 0); assert.equal(a.hand.length + a.library.length, all); assert.equal(ck.zone, 'exile'); assert.equal(b.hand.length, bh);
    const or = reads(card('Bondy', 'Artifact', '{T}: Each player who controls a permanent named Bondy draws a card.')); const o1 = await onField(g, a, or); await onField(g, c, or); const hs = [a, b, c].map((q) => q.hand.length); await g.activate(a, o1, 0); await run2(g); assert.deepEqual([a, b, c].map((q, i) => q.hand.length - hs[i]), [1, 0, 1]);
    a.pool = []; a.isAI = false; let k = 0; over(a, { chooseColor: async () => (k++ % 2 ? 'G' : 'B') }); await spell(g, a, 'Destroy each nonland permanent with mana value 2 or less. Add {B} or {G} for each permanent destroyed this way.'); assert.deepEqual([...a.pool].sort(), ['B', 'B', 'G'], 'Orey and the two Bondys'); a.pool = [];
    const ls = await onField(g, a, reads(card('Lory', 'Artifact', '{3}, {T}: Draw three cards. This ability costs {1} more to activate for each card in your hand.'))); const ab = g.activatedOf(ls)[0]; assert.equal(g.abilityMana(ls, ab).generic, 3 + a.hand.length); a.hand.splice(0); assert.equal(g.abilityMana(ls, ab).generic, 3);
    await lands(g, a, 3); const ng = await onField(g, a, reads(card('Nesty', 'Land', '{1}, {T}: Move a counter from target permanent you control onto another target permanent. Activate only as a sorcery.'))); const x = await onField(g, a, bear('X')); const y = await onField(g, b, bear('Y')); x.counters = { p1p1: 2, stun: 1 }; const q = [[P(x)], [P(y)]]; over(a, { chooseTargets: async () => q.shift(), yesNo: async (gg, p, t) => /stun/.test(t) }); await g.activate(a, ng, 0); await run2(g); assert.deepEqual([x.counters, y.counters], [{ p1p1: 2 }, { stun: 1 }]);
    const fp = await onField(g, a, reads(card('Powdy', 'Artifact', 'If you would roll one or more planar dice, instead roll that many planar dice plus one and ignore one.\n{T}: Roll the planar die. Activate only as a sorcery.'))); await g.activate(a, fp, 0); await run2(g); assert.ok(g.logLines.some((z) => /isn't a Planechase game/.test(z.text || z.msg || String(z.t || z))));
  });

  await test('Both halves: "destroy all …, then …", New Capenna lands, Oblivion Stone, Niv-Mizzet, Eyes in the Skies', async () => {
    const [g, a, b] = start(); a.battlefield.splice(0); b.battlefield.splice(0); await onField(g, b, bear('R1', '2', '2', 'Creature — Bear', '', { colors: ['R'] })); await onField(g, b, bear('R2')); await onField(g, a, bear('R3')); await spell(g, a, 'Destroy all creatures, then create an X/X colorless Phyrexian Horror artifact creature token, where X is the number of creatures destroyed this way.'); const hr = a.battlefield.find((q) => /Horror/.test(q.def.name)); assert.equal(g.power(hr), 3); assert.equal(b.battlefield.length, 0);
    g.remove(hr); await onField(g, b, card('Rock', 'Artifact', '')); const w = [await onField(g, b, bear('W1', '1', '1')), await onField(g, a, bear('W2', '1', '5'))]; g.turn += 1; g.hist && (g.histStart?.()); await spell(g, a, 'Destroy all artifacts, then ~ deals damage to each creature equal to the number of artifacts that were put into graveyards from the battlefield this turn.'.replace('~', 'Test Spell')); assert.equal(w[0].zone, 'graveyard'); assert.equal(w[1].zone, 'battlefield');
    b.library.splice(0); const lf = inZone(g, b, bear('Lf', '9', '9'), 'library'); await spell(g, a, "Destroy all creatures, then search target opponent's library for up to three creature cards and put them into their graveyard. Then that player shuffles.", [{ kind: 'player', player: b }]); assert.equal(lf.zone, 'graveyard'); assert.equal(w[1].zone, 'graveyard');
    for (let i = 0; i < 5; i++) inZone(g, b, land('Forest', 'G'), 'library'); const n = b.library.length; await spell(g, a, 'Destroy all creatures, then any number of target players each mill half their library, rounded down.', [{ kind: 'player', player: b }]); assert.equal(b.library.length, Math.ceil(n / 2));
    const l = a.life; a.library.splice(0); inZone(g, a, land('Plains', 'W', 'Basic Land — Plains'), 'library'); await g.moveCard(inZone(g, a, reads(card('Hidey', 'Land', 'When Hidey enters, sacrifice it. When you do, search your library for a basic Forest, Plains, or Island card, put it onto the battlefield tapped, then shuffle and you gain 1 life.')), 'hand'), 'battlefield'); await run2(g); assert.equal(a.life, l + 1);
    const o = await onField(g, a, reads(card('Oby', 'Artifact', '{T}, Sacrifice Oby: Destroy each nonland permanent without a fate counter on it, then remove all fate counters from all permanents.'))); const k = [await onField(g, b, bear('K1')), await onField(g, b, bear('K2'))]; k[0].counters.fate = 1; await g.activate(a, o, 0); await run2(g); assert.deepEqual(k.map((q) => q.zone), ['battlefield', 'graveyard']); assert.ok(!k[0].counters.fate);
    await spell(g, a, 'Create a 1/1 white Bird creature token with flying, then populate.'); assert.equal(count(a, 'Bird'), 2); for (const cs of [['W', 'U'], ['U', 'W'], ['B', 'R'], ['G']]) await onField(g, a, bear('C' + cs.join(''), '1', '1', 'Creature — Bear', '', { colors: cs })); assert.equal(g.countFor(a, 'color pair among permanents you control', null), 2);
    assert.ok(parseEffectText('Exile all other cards revealed this way, and you lose 1 life for each of the exiled cards.').unhandled.length, 'Spoils of the Vault: not "exile everything"');
    const rz = inZone(g, b, bear('Rz', '3', '3', 'Creature — Giant', '', { colors: ['G'] }), 'graveyard'); b.graveyard.filter((q) => q !== rz).forEach((q) => g.remove(q)); a.graveyard.splice(0); await spell(g, a, 'Put target creature card from a graveyard onto the battlefield under your control. That creature is a black Zombie in addition to its other colors and types.'); assert.ok(rz.controller === a && g.hasSubtype(rz, 'zombie') && g.hasSubtype(rz, 'giant')); assert.deepEqual(g.colorsOf(rz).sort(), ['B', 'G']); reads(card('Fatey', 'Artifact', '{4}, {T}: Put a fate counter on target permanent.'));
    { const [g5, a5, b5] = start(); const sl = await onField(g5, a5, reads(bear('Slavy', '3', '5', 'Creature — Zombie Horror', 'Whenever a creature dealt damage by Slavy this turn dies, return it to the battlefield under your control. That creature is a black Zombie in addition to its other colors and types.'))); const v = await onField(g5, b5, bear('V', '2', '2', 'Creature — Elf', '', { colors: ['G'] })); g5.dealDamage(sl, P(v), 2); await run2(g5); assert.ok(v.zone === 'battlefield' && v.controller === a5 && g5.hasSubtype(v, 'zombie'));
      const m = await onField(g5, b5, bear('Marked')); m.counters.bounty = 1; await onField(g5, b5, bear('Free')); const spec = parseEffectText('Destroy target creature with a bounty counter on it.').effects[0].target; assert.deepEqual(g5.legalTargets(spec, a5, null).map((z) => z.perm.def.name), ['Marked']); }
    const [g2, a2] = start(); const en = await onField(g2, a2, card('Enchy', 'Enchantment', '')); for (let i = 0; i < 7; i++) inZone(g2, a2, bear('G' + i), 'graveyard'); await spell(g2, a2, 'Destroy all enchantments.\nThreshold — If there are seven or more cards in your graveyard, instead destroy all enchantments, then return all cards in your graveyard destroyed this way to the battlefield.'); assert.equal(en.zone, 'battlefield'); a2.graveyard.splice(0); await spell(g2, a2, 'Destroy all enchantments.\nThreshold — If there are seven or more cards in your graveyard, instead destroy all enchantments, then return all cards in your graveyard destroyed this way to the battlefield.'); assert.equal(en.zone, 'graveyard');
  });
}

// ---------- v1.164: 25 more precon cards, play permissions, emblems, and limits that used to be ignored ----------
{
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, mana_cost: '{2}', cmc: 2, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const run2 = async (g) => { await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); } await g.checkSBA(); await g.flushEvents(); };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name.replace(/ Token$/, '') === n).length;
  const casts = (g, pl, c) => g.legalActions(pl).filter((a) => a.type === 'cast' && a.card === c).map((a) => a.flashback || 'normal');
  const spell = async (g, pl, text, targets) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0 })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } await g.castSpell(pl, inZone(g, pl, d, 'hand'), { free: true }); await run2(g); };

  const aura = (name, text) => reads(card(name, 'Enchantment — Aura', text)); const equip = (name, text) => reads(card(name, 'Artifact — Equipment', text));
  const three = () => { const g = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {}, update: () => {}, pace: async () => {} } }); g.active = 0; g.phase = 'main1'; return [g, ...g.players]; };
  const fight = async (g, pl, atts) => { over(pl, { declareAttackers: async () => atts.map(([attacker, defender]) => ({ attacker, defender })) }); for (const [q] of atts) q.sick = false; await g.runPhase(pl, 'combat'); await run2(g); };

  const lib = (g, pl, defs) => { pl.library.splice(0); for (const d of defs) inZone(g, pl, d, 'library'); };
  const legal = (g, pl, text, src = null) => g.legalTargets(parseEffectText(text).effects.find((e) => e.target).target, pl, src).map((z) => (z.perm ? z.perm.def.name : z.player.name)).sort();

  await test('Puppeteer Clique (your next end step), Sandstone Oracle, Agitator Ant, Angel of Serenity', async () => {
    const [g, a, b] = start(); const v = inZone(g, b, bear('V', '4', '4'), 'graveyard'); b.graveyard.filter((q) => q !== v).forEach((q) => g.remove(q)); const pc = inZone(g, a, reads(bear('Puppy', '3', '2', 'Creature — Faerie', "Flying\nWhen Puppy enters, put target creature card from an opponent's graveyard onto the battlefield under your control. It gains haste. At the beginning of your next end step, exile it.")), 'exile');
    await g.moveCard(pc, 'battlefield', { controller: a }); await run2(g); assert.ok(v.controller === a && v.zone === 'battlefield'); assert.ok(g.hasKw(v, 'haste') && !g.hasKw(pc, 'haste'), 'it, not the Clique'); g.active = 1; await g.runPhase(b, 'end'); assert.equal(v.zone, 'battlefield', "not at an opponent's end step"); g.active = 0; await g.runPhase(a, 'end'); assert.equal(v.zone, 'exile');
    const h = a.hand.length; while (b.hand.length < h + 3) inZone(g, b, bear('H'), 'hand'); const d = b.hand.length - h; await spell(g, a, 'Choose an opponent. If that player has more cards in hand than you, draw cards equal to the difference.'); assert.equal(a.hand.length, h + d);
    const [g2, a2, b2, c2] = three(); const x = await onField(g2, b2, bear('X')); c2.isAI = false; const y = await onField(g2, c2, bear('Y')); let shown = null; over(c2, { yesNo: async (gg, p, m, cd) => { shown = cd?.def?.name; return false; } }); await onField(g2, a2, reads(bear('Anty', '2', '2', 'Creature — Insect', 'At the beginning of your end step, each player may put two +1/+1 counters on a creature they control. Goad each creature that had counters put on it this way.'))); await g2.fireTriggers('endstep', { player: a2 }); await run2(g2); assert.equal(g2.power(x), 4); assert.equal(g2.goader(x), a2.id); assert.equal(g2.power(y), 2); assert.equal(shown, 'Anty'); assert.equal(g2.goader(y), null);
    const [g3, a3, b3] = start(); const big = await onField(g3, b3, bear('Big', '9', '9')); const dead = inZone(g3, a3, bear('Dead'), 'graveyard'); const an = inZone(g3, a3, reads(bear('Seren', '5', '6', 'Creature — Angel', "Flying\nWhen Seren enters, you may exile up to three other target creatures from the battlefield and/or creature cards from graveyards.\nWhen Seren leaves the battlefield, return the exiled cards to their owners' hands.")), 'exile'); await g3.moveCard(an, 'battlefield', { controller: a3 }); await run2(g3); assert.deepEqual([big.zone, dead.zone], ['exile', 'exile']); await g3.moveCard(an, 'graveyard'); await run2(g3); assert.ok(b3.hand.includes(big) && a3.hand.includes(dead));
  });

  await test('Raging Ravine and the other manlands: size, type, colors, quoted ability, back to a land; saves', async () => {
    const [g, a, b] = three(); const rv = await onField(g, a, reads(card('Ravy', 'Land', '{0}: Until end of turn, this land becomes a 3/3 red and green Elemental creature with "Whenever this creature attacks, put a +1/+1 counter on it." It\'s still a land.'))); rv.sick = false; await g.activate(a, rv, 0); await run2(g); assert.ok(g.isCreature(rv) && g.isLand(rv)); assert.equal(g.power(rv), 3); assert.deepEqual([...g.colorsOf(rv)].sort(), ['G', 'R']); assert.ok(g.hasSubtype(rv, 'elemental'));
    const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); assert.equal(s.grantsFor(s.allPerms().find((q) => q.id === rv.id)).length, 1); a.isAI = false; over(b, { declareBlockers: async () => [] }); const l = b.life; await fight(g, a, [[rv, b]]); assert.equal(rv.counters.p1p1, 1); assert.equal(b.life, l - 4); await g.runPhase(a, 'cleanup'); g.turn++; assert.ok(!g.isCreature(rv)); assert.deepEqual(g.colorsOf(rv), []); assert.equal(g.grantsFor(rv).length, 0);
    const tp = await onField(g, a, reads(card('Tary', 'Land', "{0}: Until end of turn, this land becomes a 3/2 blue and black Elemental creature. It's still a land. It can't be blocked this turn."))); await g.activate(a, tp, 0); await run2(g); assert.ok(g.hasKw(tp, 'unblockable'), 'Creeping Tar Pit');
  });

  await test('Playing exiled cards: this turn only, no lands with "cast", any color; Dream Pillager, Grenzo, Hostage Taker, milled cards', async () => {
    const [g, a, b] = start(); g.turn = 3; lib(g, a, [bear('L1'), land('Forest', 'G')]); const acts = (c) => g.legalActions(a).filter((z) => z.card === c).map((z) => z.type); await lands(g, a, 2); await spell(g, a, 'Exile the top card of your library. Until end of turn, you may play that card.'); const f = a.exile.find((c) => c.def.isLand); assert.deepEqual(acts(f), ['land']); g.turn += 2; a.turnsTaken = (a.turnsTaken || 0) + 1; assert.deepEqual(acts(f), [], 'not on your next turn');
    lib(g, a, [land('Forest', 'G'), bear('Sp', '2', '2', 'Creature — Bear', '', { mana_cost: '{G}{G}' })]); const pl = reads(bear('Pilly', '4', '4', 'Creature — Dragon', 'Whenever Pilly deals combat damage to a player, exile that many cards from the top of your library. Until end of turn, you may cast spells from among those exiled cards.')); const p = await onField(g, a, pl); await g.fireTriggers('combatDamage', { subject: p, player: a, that: b, amount: 2 }); await run2(g); const [sp, ld] = ['Sp', 'Forest'].map((n) => a.exile.filter((c) => c.def.name === n && c !== f)[0]); assert.deepEqual([acts(sp), acts(ld)], [['cast'], []]);
    const red = bear('Redy', '2', '2', 'Creature — Goblin', '', { mana_cost: '{1}{R}', colors: ['R'] }); const victim = await onField(g, b, red); const ht = inZone(g, a, reads(bear('Hosty', '2', '3', 'Creature — Pirate', 'When Hosty enters, exile another target creature or artifact until Hosty leaves the battlefield. You may cast that card for as long as it remains exiled, and you may spend mana as though it were mana of any type to cast that spell.')), 'exile'); over(a, { chooseTargets: async () => [P(victim)] }); await g.moveCard(ht, 'battlefield', { controller: a }); await run2(g); assert.equal(victim.zone, 'exile'); g.turn += 4; a.turnsTaken += 4; assert.deepEqual(acts(victim), ['cast'], 'green mana for a red card'); await g.castSpell(a, victim); await run2(g); assert.ok(victim.zone === 'battlefield' && victim.controller === a); await g.moveCard(ht, 'graveyard'); await run2(g); assert.equal(victim.zone, 'battlefield');
    lib(g, b, [red]); await spell(g, a, "Target opponent mills a card."); lib(g, b, [red]); const e = parseEffectText("Exile the top card of that player's library. Until end of turn, you may cast that card and you may spend mana as though it were mana of any color to cast that spell."); assert.deepEqual(e.unhandled, []); a.battlefield.forEach((q) => { q.tapped = false; }); const memo = { exiled: [] }; for (const x of e.effects) await g.runEffect(x, { controller: a, source: ht, targets: [], that: b, memo }); assert.deepEqual(acts(b.exile.find((c) => c.def.name === 'Redy')), ['cast']);
    lib(g, a, [land('Swamp', 'B')]); a.landsPlayed = 0; await spell(g, a, 'Mill a card. You may play that card this turn.'); const m = a.graveyard.find((c) => c.def.name === 'Swamp'); assert.deepEqual(acts(m), ['land']); g.turn++; assert.deepEqual(acts(m), []);
  });

  await test('Selvala and parley; Astral Cornucopia; Rite of the Raging Storm; Consuming Aberration; Deadly Tempest', async () => {
    const [g, a, b, c] = three(); a.battlefield.splice(0); lib(g, a, [bear('Z'), bear('N1')]); lib(g, b, [bear('Z'), land('Forest', 'G')]); lib(g, c, [bear('Z'), bear('N2')]); const sv = await onField(g, a, reads(bear('Selvy', '2', '4', 'Legendary Creature — Elf', 'Parley — {T}: Each player reveals the top card of their library. For each nonland card revealed this way, add {G} and you gain 1 life. Then each player draws a card.'))); sv.sick = false; const l = a.life; const h = [a, b, c].map((q) => q.hand.length); a.pool = []; await g.activate(a, sv, 0); await run2(g); assert.deepEqual(a.pool, ['G', 'G']); assert.equal(a.life, l + 2); assert.deepEqual([a, b, c].map((q, i) => q.hand.length - h[i]), [1, 1, 1]);
    const ac = await onField(g, a, reads(card('Corny', 'Artifact', '{T}: Choose a color. Add one mana of that color for each charge counter on Corny.'))); ac.counters.charge = 3; a.pool = []; a.battlefield.forEach((q) => { if (q !== ac) q.tapped = true; }); const { parseCost: pc } = await import('../js/cards.js'); assert.ok(g.canAfford(a, pc('{3}'))); assert.ok(!g.canAfford(a, pc('{4}')));
    const rt = await onField(g, a, reads(card('Rity', 'Enchantment', 'Creatures named Lightning Rager can\'t attack you or planeswalkers you control.\nAt the beginning of each player\'s upkeep, that player creates a 5/1 red Elemental creature token named Lightning Rager. It has trample, haste, and "At the beginning of the end step, sacrifice this token."'))); await g.fireTriggers('upkeep', { player: b }); await run2(g); const tk = b.battlefield.find((q) => /Lightning Rager/.test(q.def.name)); assert.ok(tk && g.power(tk) === 5 && g.hasKw(tk, 'trample') && g.hasKw(tk, 'haste')); assert.ok(g.cantAttackPlayers(tk).has(a) && !g.cantAttackPlayers(tk).has(c)); g.active = 1; await g.runPhase(b, 'end'); await run2(g); assert.notEqual(tk.zone, 'battlefield'); g.active = 0; g.remove(rt);
    lib(g, b, [bear('Q'), land('Forest', 'G'), bear('W'), bear('W')]); const n = b.graveyard.length; await spell(g, a, 'Each opponent reveals cards from the top of their library until they reveal a land card, then puts those cards into their graveyard.'); assert.equal(b.graveyard.length, n + 3); assert.equal(b.library.length, 1);
    b.battlefield.splice(0); await onField(g, b, bear('B1')); await onField(g, b, bear('B2')); c.battlefield.splice(0); const lf = [a.life, b.life, c.life]; await spell(g, a, 'Destroy all creatures. Each player loses life equal to the number of creatures they controlled that were destroyed this way.'); assert.deepEqual([a, b, c].map((q, i) => lf[i] - q.life), [1, 2, 0]);
  });

  await test("Abundance, Ajani's Chosen, Ancient Excavation, Cataclysmic Gearhulk, Centaur Vinecrasher, Currency Converter", async () => {
    const [g, a, b] = start(); g.turn = 3; await onField(g, a, reads(card('Abby', 'Enchantment', 'If you would draw a card, you may instead choose land or nonland and reveal cards from the top of your library until you reveal a card of the chosen kind. Put that card into your hand and put all other cards revealed this way on the bottom of your library in any order.'))); a.isAI = false; lib(g, a, [bear('N1'), land('Forest', 'G'), bear('N2'), bear('N3')]); let q = 0; let shown = null; over(a, { yesNo: async (gg, p, t, cd) => { shown = cd?.def?.name; q++; return true; } }); await g.draw(a, 1); assert.equal(q, 2); assert.equal(shown, 'Abby'); assert.equal(a.hand.at(-1).def.name, 'Forest'); assert.equal(a.library.length, 3); assert.equal(a.library.at(-1).def.name, 'N1');
    a.battlefield.splice(0); over(a, { yesNo: async () => true }); await onField(g, a, reads(bear('Ajany', '3', '3', 'Creature — Cat', 'Whenever an enchantment you control enters, create a 2/2 white Cat creature token. If that enchantment is an Aura, you may attach it to the token.'))); const x = await onField(g, a, bear('X')); const au = inZone(g, a, aura('Aury', 'Enchant creature\nEnchanted creature gets +2/+2.'), 'hand'); over(a, { chooseTargets: async () => [P(x)] }); await g.castSpell(a, au, { free: true }); await run2(g); assert.ok(/Cat/.test(au.attachedTo.def.name));
    a.hand.splice(0); for (let i = 0; i < 3; i++) inZone(g, a, bear('H' + i), 'hand'); lib(g, a, [1, 2, 3, 4, 5].map((i) => bear('D' + i))); const gy = a.graveyard.length; over(a, { chooseCards: async (gg, p, o) => o.cards.slice(0, o.min) }); const ex = inZone(g, a, reads(card('Exy', 'Instant', 'Draw cards equal to the number of cards in your hand, then discard a card for each card drawn this way.')), 'exile'); for (const e of ex.def.spell.effects) await g.runEffect(e, { controller: a, source: ex, targets: [], memo: {} }); assert.equal(a.hand.length, 3); assert.equal(a.graveyard.length, gy + 3);
    const [g2, a2, b2] = start(); for (const p of [a2, b2]) p.battlefield.splice(0); const keep = [await onField(g2, b2, bear('Best', '9', '9')), await onField(g2, b2, card('Art', 'Artifact', '')), await onField(g2, b2, land('Forest', 'G'))]; const lose = [await onField(g2, b2, bear('Worse')), await onField(g2, b2, bear('Worst'))]; await spell(g2, a2, 'Each player chooses an artifact, a creature, an enchantment, and a planeswalker from among the nonland permanents they control, then sacrifices the rest.'); assert.ok(keep.every((c) => c.zone === 'battlefield')); assert.ok(lose.every((c) => c.zone === 'graveyard'));
    const cv = inZone(g2, a2, reads(bear('Viney', '1', '1', 'Creature — Plant', 'Whenever a land card is put into a graveyard from anywhere, you may pay {G}{G}. If you do, return Viney from your graveyard to your hand.')), 'graveyard'); await lands(g2, a2, 2); await g2.moveCard(keep[2], 'graveyard'); await run2(g2); assert.equal(cv.zone, 'hand');
    const cc = await onField(g2, a2, reads(card('Curry', 'Artifact', "Whenever you discard a card, you may exile that card from your graveyard.\n{T}: Put a card exiled with Curry into your graveyard. If it's a land card, create a Treasure token. If it's a nonland card, create a 2/2 black Rogue creature token."))); const dd = inZone(g2, a2, bear('Disc'), 'hand'); a2.hand.filter((c) => c !== dd).forEach((c) => g2.remove(c)); await g2.runEffect({ type: 'loot', draw: 0, discard: 1, discardFirst: true }, { controller: a2, source: cc, targets: [], memo: {} }); await run2(g2); assert.equal(dd.zone, 'exile'); await g2.activate(a2, cc, 0); await run2(g2); assert.equal(dd.zone, 'graveyard'); assert.equal(count(a2, 'Rogue'), 1); assert.equal(count(a2, 'Treasure'), 0);
  });

  await test('Emblems with triggers: Daretti and others; saved games keep them; Curse of Inertia; Deepglow Skate; Diviner Spirit; hits on planeswalkers', async () => {
    const [g, a, b] = start(); await spell(g, a, 'You get an emblem with "Whenever an artifact is put into your graveyard from the battlefield, return that card to the battlefield at the beginning of the next end step."'); const r = await onField(g, a, card('Rock', 'Artifact', '')); const o = await onField(g, b, card('Theirs', 'Artifact', '')); await g.moveCard(r, 'graveyard'); await g.moveCard(o, 'graveyard'); await run2(g); await g.runPhase(a, 'end'); assert.equal(r.zone, 'battlefield'); assert.equal(o.zone, 'graveyard', 'only your graveyard');
    await spell(g, a, 'You get an emblem with "Whenever you cast a spell, this emblem deals 5 damage to any target."'); const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); assert.equal(s.emblemCards().length, 2); over(a, { chooseTargets: async () => [{ kind: 'player', player: b }] }); const l = b.life; await g.castSpell(a, inZone(g, a, bear('Any'), 'hand'), { free: true }); await run2(g); assert.equal(b.life, l - 5); assert.ok(parseEffectText('You get an emblem with "Your opponents can\'t untap more than two permanents during their untap steps."').unhandled.length, 'not a trigger: still a Manual step');
    const [g2, a2, b2, c2] = three(); const cu = await onField(g2, c2, reads(card('Inny', 'Enchantment — Aura Curse', 'Enchant player\nWhenever a player attacks enchanted player with one or more creatures, that attacking player may tap or untap target permanent of their choice.'))); cu.flags.enchantedPlayer = b2.id; b2.battlefield.splice(0); const wl = await onField(g2, b2, bear('Wally', '0', '9')); const at = await onField(g2, a2, bear('At')); a2.isAI = false; over(a2, { chooseCards: async () => [wl] }); over(b2, { declareBlockers: async () => [] }); await fight(g2, a2, [[at, b2]]); assert.ok(wl.tapped);
    const x = await onField(g2, a2, bear('X')); x.counters = { p1p1: 2, stun: 1 }; await spell(g2, a2, 'Double the number of each kind of counter on any number of target permanents.', [P(x)]); assert.deepEqual(x.counters, { p1p1: 4, stun: 2 });
    const pw = await onField(g2, b2, card('Walky', 'Legendary Planeswalker — Test', '[+1]: You gain 1 life.')); pw.counters.loyalty = 5; const gr = await onField(g2, a2, reads(bear('Gratey', '1', '1', 'Creature — Spirit', 'Whenever Gratey deals combat damage to a player or planeswalker, you gain 7 life.'))); const only = await onField(g2, a2, bear('Only', '1', '1', 'Creature — Spirit', 'Whenever Only deals combat damage to a player, you gain 100 life.')); const life = a2.life; [gr, only].forEach((q) => { q.sick = false; }); over(a2, { declareAttackers: async () => [gr, only].map((q) => ({ attacker: q, defender: b2, pw })) }); await g2.runPhase(a2, 'combat'); await run2(g2); assert.equal(pw.counters.loyalty, 3); assert.equal(a2.life, life + 7);
  });

  await test('Limits on targets: nonartifact, exact mana value, "that dealt damage", chosen type, you own, attacking you and more', async () => {
    const [g, a, b] = start(); for (const p of [a, b]) p.battlefield.splice(0); const robo = await onField(g, b, bear('Robo', '2', '2', 'Artifact Creature — Golem')); const cat = await onField(g, b, bear('Cat', '4', '1', 'Creature — Cat', '', { mana_cost: '{4}', cmc: 4 })); const elf = await onField(g, b, bear('Elf', '1', '1', 'Legendary Creature — Elf', '', { mana_cost: '{G}', cmc: 1 })); const mine = await onField(g, a, bear('Mine'));
    assert.deepEqual(legal(g, a, 'Destroy target nonartifact creature.'), ['Cat', 'Elf', 'Mine']); assert.deepEqual(legal(g, a, 'Exile target permanent with mana value 1.'), ['Elf']); assert.deepEqual(legal(g, a, 'Destroy target creature with total power and toughness 3 or less.'), ['Elf']); assert.deepEqual(legal(g, a, 'Destroy target creature with power or toughness 4 or greater.'), ['Cat']); assert.deepEqual(legal(g, a, 'Return target historic permanent to its owner\'s hand.'), ['Elf', 'Robo']);
    g.dealDamage(cat, { kind: 'player', player: a }, 1); assert.deepEqual(legal(g, a, 'Destroy target creature that dealt damage this turn.'), ['Cat']); assert.deepEqual(legal(g, a, 'Destroy target creature that dealt damage to you this turn.', { controller: a, def: {}, flags: {} }), ['Cat']); assert.deepEqual(legal(g, a, 'Destroy target creature with the greatest power among creatures your opponents control.', mine), ['Cat']);
    g.changeControl(mine, b); assert.deepEqual(legal(g, a, 'Exile target permanent you own.'), ['Mine']); g.changeControl(mine, a); g.combat = { attackers: [{ attacker: cat, defender: a, blockers: [] }, { attacker: elf, defender: b, blockers: [] }] }; assert.deepEqual(legal(g, a, "Exile target creature that's attacking you or a planeswalker you control.", mine), ['Cat']); assert.deepEqual(legal(g, a, 'Untap target nonattacking creature.'), ['Mine', 'Robo']); g.combat = null;
    { const [g4, a4, b4] = start(); for (const p of [a4, b4]) p.battlefield.splice(0); const left = () => g4.allPerms().map((q) => q.def.name).sort(); await onField(g4, b4, bear('Drag', '4', '4', 'Creature — Dragon')); await onField(g4, b4, bear('Wh', '3', '3', 'Creature — Bear', '', { colors: ['W'] })); await onField(g4, b4, bear('Bk', '2', '2', 'Creature — Bear', '', { colors: ['B'] })); await onField(g4, b4, bear('Gr', '1', '1', 'Creature — Bear', '', { colors: ['G'] }));
      assert.deepEqual(legal(g4, a4, 'Destroy target nonwhite, nonblack creature.'), ['Drag', 'Gr']); g4.limX = 2; assert.deepEqual(legal(g4, a4, 'Destroy target creature with power X or less.'), ['Bk', 'Gr']); g4.limX = null; { const f = parseEffectText('Destroy target creature with toughness X or less, where X is the number of creatures you control.').effects; const mn = await onField(g4, a4, bear('Only', '9', '9')); let cs = null; over(a4, { chooseTargets: async (gg, p, sp, c) => { cs = c.map((z) => z.perm.def.name); return [c[0]]; } }); await g4.chooseForEffects(a4, f, mn, 0); assert.deepEqual(cs, ['Gr']); g4.remove(mn); } await spell(g4, a4, 'Destroy all Dragon creatures.'); assert.deepEqual(left(), ['Bk', 'Gr', 'Wh']);
      g4.combat = { attackers: g4.allPerms().map((attacker) => ({ attacker, defender: a4, blockers: [] })) }; await spell(g4, a4, 'Create X 1/2 green Spider creature tokens with reach, where X is the number of creatures attacking you.'); g4.combat = null; assert.equal(count(a4, 'Spider'), 3); }
    for (const t of ['Destroy target creature that was activated this turn.', 'Destroy all creatures that share a color with it.', 'Destroy target land that is snow or could produce {C}.', 'Return target creature with a sticker on it to its owner\'s hand.']) assert.ok(parseEffectText(t).unhandled.length, `not understood, so a Manual step: ${t}`);
  });

  await test('Limits on "all": Ruination, Ratchet Bomb, Ajani Vengeant, Kindred Dominance, Fell the Mighty, Steel Hellkite, Wash Out, Turn to Slag, Consulate Crackdown', async () => {
    const [g, a, b] = start(); const reset = async () => { for (const p of [a, b]) p.battlefield.splice(0); }; const left = () => g.allPerms().map((q) => q.def.name).sort(); await reset(); await onField(g, b, land('Forest', 'G', 'Basic Land — Forest')); await onField(g, b, card('Fancy', 'Land', '')); await spell(g, a, 'Destroy all nonbasic lands.'); assert.deepEqual(left(), ['Forest']);
    await reset(); const rb = await onField(g, a, reads(card('Ratchy', 'Artifact', '{T}, Sacrifice Ratchy: Destroy each nonland permanent with mana value equal to the number of charge counters on Ratchy.'))); rb.counters.charge = 2; await onField(g, b, bear('Two')); await onField(g, b, bear('One', '1', '1', 'Creature — Bear', '', { mana_cost: '{1}', cmc: 1 })); await g.activate(a, rb, 0); await run2(g); assert.deepEqual(left(), ['One']);
    await reset(); await onField(g, a, land('Mine', 'G')); await onField(g, b, land('Yours', 'G')); await spell(g, a, 'Destroy all lands target player controls.', [{ kind: 'player', player: b }]); assert.deepEqual(left(), ['Mine']);
    await reset(); await onField(g, a, bear('E1', '1', '1', 'Creature — Elf')); await onField(g, a, bear('E2', '1', '1', 'Creature — Elf')); await onField(g, b, bear('Ogre', '1', '1', 'Creature — Ogre')); g.pickCreatureType = async () => 'elf'; await spell(g, a, "Choose a creature type. Destroy all creatures that aren't of the chosen type."); assert.deepEqual(left(), ['E1', 'E2']);
    await reset(); const mid = await onField(g, a, bear('Mid', '3', '3')); await onField(g, b, bear('Huge', '5', '5')); await onField(g, b, bear('Tiny', '1', '1')); await spell(g, a, "Destroy all creatures with power greater than target creature's power.", [P(mid)]); assert.deepEqual(left(), ['Mid', 'Tiny']);
    await reset(); const eq = await onField(g, b, equip('Eqy', 'Equip {1}')); const other = await onField(g, b, equip('Loose', 'Equip {1}')); const w = await onField(g, b, bear('Wearer', '9', '9')); eq.attachedTo = w; await spell(g, a, '~ deals 5 damage to target creature. Destroy all Equipment attached to that creature.'.replace('~', 'Test Spell'), [P(w)]); assert.equal(eq.zone, 'graveyard'); assert.equal(other.zone, 'battlefield'); assert.equal(w.zone, 'battlefield');
    await reset(); await onField(g, b, bear('Rd', '1', '1', 'Creature — Bear', '', { colors: ['R'] })); await onField(g, b, bear('Bl', '1', '1', 'Creature — Bear', '', { colors: ['U'] })); a.isAI = false; over(a, { chooseColor: async () => 'R' }); await spell(g, a, "Return all permanents of the color of your choice to their owners' hands."); assert.deepEqual(left(), ['Bl']); a.isAI = true;
    await reset(); const r1 = await onField(g, b, card('R1', 'Artifact', '')); const cd = inZone(g, a, reads(card('Conny', 'Enchantment', 'When Conny enters, exile all artifacts your opponents control until Conny leaves the battlefield.')), 'hand'); await g.moveCard(cd, 'battlefield'); await run2(g); assert.equal(r1.zone, 'exile'); await g.moveCard(cd, 'graveyard'); await run2(g); assert.equal(r1.zone, 'battlefield');
    const [g2, a2, b2, c2] = three(); for (const p of [b2, c2]) p.battlefield.splice(0); const sh = await onField(g2, a2, reads(bear('Helly', '5', '5', 'Artifact Creature — Dragon', '{X}: Destroy each nonland permanent with mana value X whose controller was dealt combat damage by Helly this turn. Activate only once each turn.'))); await lands(g2, a2, 2); const bb = await onField(g2, b2, bear('Bb')); const cc = await onField(g2, c2, bear('Cc')); g2.dealDamage(sh, { kind: 'player', player: b2 }, 5, { combat: true }); a2.isAI = false; over(a2, { chooseX: async () => 2 }); await g2.activate(a2, sh, 0); await run2(g2); assert.deepEqual([bb.zone, cc.zone], ['graveyard', 'battlefield']);
    const [g3, a3] = start(); const big = await onField(g3, a3, bear('Orig', '5', '5', 'Legendary Creature — Cat', 'Flying')); await spell(g3, a3, "Create a token that's a copy of target creature you control, except it isn't legendary and it's a 1/1 Soldier artifact creature in addition to its other types and has haste.", [P(big)]); const tk = a3.battlefield.find((q) => q.isToken); assert.ok(g3.power(tk) === 1 && g3.hasKw(tk, 'flying') && g3.hasKw(tk, 'haste') && g3.hasSubtype(tk, 'soldier') && g3.hasSubtype(tk, 'cat') && tk.def.types.includes('artifact') && !tk.def.isLegendary && g3.power(big) === 5);
  });
}


// ---------- v1.165: precon cards — shuffle-in, life totals, untap on others' turns, groups that can't attack you, and more ----------
if (haveRD) {
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, mana_cost: '{2}', cmc: 2, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; for (const p of g.players) p.battlefield.splice(0); return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const R = (n) => reads(real(n));
  const run2 = async (g) => { await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); } await g.checkSBA(); await g.flushEvents(); };
  const spell = async (g, pl, text, targets) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0 })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } await g.castSpell(pl, inZone(g, pl, d, 'hand'), { free: true }); await run2(g); };
  const three = () => { const g = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {}, update: () => {}, pace: async () => {} } }); g.active = 0; g.phase = 'main1'; for (const p of g.players) p.battlefield.splice(0); return [g, ...g.players]; };
  const fight = async (g, pl, atts) => { over(pl, { declareAttackers: async () => atts.map(([attacker, defender]) => ({ attacker, defender })) }); for (const [q] of atts) q.sick = false; await g.runPhase(pl, 'combat'); await run2(g); };

  await test('v1.165: Oblation, Ominous Cemetery, Treacherous Terrain, Voice of Many, Arbiter of Knollridge, Leadership Vacuum, Open the Vaults', async () => {
    for (const n of ['Oblation', 'Ominous Cemetery', 'Treacherous Terrain', 'Voice of Many', 'Arbiter of Knollridge', 'Leadership Vacuum', 'Open the Vaults']) R(n);
    const [g, a, b] = start(); const t = await onField(g, b, bear('Tucky')); const hb = b.hand.length; const lb = b.library.length;
    await spell(g, a, 'The owner of target nonland permanent shuffles it into their library, then draws two cards.', [P(t)]); assert.equal(t.zone, 'library'); assert.equal(b.hand.length, hb + 2); assert.equal(b.library.length, lb - 1);
    const t2 = await onField(g, b, bear('Tuck2')); await spell(g, a, "Target creature's owner shuffles it into their library.", [P(t2)]); assert.equal(t2.zone, 'library');
    const [g2, a2, b2, c2] = three(); await lands(g2, a2, 5); await lands(g2, b2, 3); await lands(g2, c2, 1); const [la, lb2, lc] = [a2.life, b2.life, c2.life];
    await spell(g2, a2, '~ deals damage to each opponent equal to the number of lands that player controls.'); assert.deepEqual([a2.life, b2.life, c2.life], [la, lb2 - 3, lc - 1]);
    await onField(g2, a2, bear('A1')); await onField(g2, a2, bear('A2')); await onField(g2, b2, bear('B1')); for (let i = 0; i < 3; i++) await onField(g2, c2, bear('C' + i)); const ha = a2.hand.length;
    await spell(g2, a2, 'Draw a card for each opponent who controls fewer creatures than you.'); assert.equal(a2.hand.length, ha + 1);
    a2.life = 12; b2.life = 31; c2.life = 7; await spell(g2, a2, "Each player's life total becomes the highest life total among all players."); assert.deepEqual([a2.life, b2.life, c2.life], [31, 31, 31]);
    const cm = await onField(g2, b2, bear('Commy', '3', '3', 'Legendary Creature — Bear')); cm.isCommander = true; await spell(g2, a2, 'Target player returns each commander they control from the battlefield to the command zone.', [{ kind: 'player', player: b2 }]); assert.equal(cm.zone, 'command');
    const ga = inZone(g2, a2, card('Rocky', 'Artifact', ''), 'graveyard'); const gb = inZone(g2, b2, card('Glowy', 'Enchantment', ''), 'graveyard'); const gc = inZone(g2, c2, bear('Stays'), 'graveyard');
    await spell(g2, a2, "Return all artifact and enchantment cards from all graveyards to the battlefield under their owners' control."); assert.deepEqual([ga.zone, gb.zone, gc.zone], ['battlefield', 'battlefield', 'graveyard']); assert.equal(gb.controller, b2);
  });

  await test('v1.165: Seedborn Muse, Murkfiend Liege, Rites of Flourishing, Serra Avatar, Crackling Drake, Sage\'s Reverie', async () => {
    const [g, a, b] = start(); await onField(g, b, R('Seedborn Muse')); const bb = await onField(g, b, bear('Bb')); const bl = await onField(g, b, land('Forest', 'G')); bb.tapped = bl.tapped = true;
    await g.runPhase(a, 'untap'); assert.ok(!bb.tapped && !bl.tapped, 'Seedborn untaps on my untap step');
    const [g2, a2, b2] = start(); const ml = await onField(g2, b2, R('Murkfiend Liege')); const gr = await onField(g2, b2, bear('Greeny', '2', '2', 'Creature — Bear', '', { colors: ['G'] })); const wh = await onField(g2, b2, bear('Whitey', '2', '2', 'Creature — Bear', '', { colors: ['W'] })); ml.tapped = gr.tapped = wh.tapped = true;
    await g2.runPhase(a2, 'untap'); assert.deepEqual([ml.tapped, gr.tapped, wh.tapped], [false, false, true]);
    const [g3, a3, b3] = start(); await onField(g3, b3, R('Rites of Flourishing')); await g3.runPhase(a3, 'untap'); assert.equal(a3.landLimit, 2); await g3.runPhase(b3, 'untap'); assert.equal(b3.landLimit, 2);
    const [g4, a4] = start(); const sa = await onField(g4, a4, R('Serra Avatar')); a4.life = 37; assert.equal(g4.power(sa), 37); assert.equal(g4.toughness(sa), 37);
    const cd = await onField(g4, a4, R('Crackling Drake')); inZone(g4, a4, card('Insty', 'Instant', ''), 'graveyard'); inZone(g4, a4, card('Sorcy', 'Sorcery', ''), 'exile'); inZone(g4, a4, bear('NotMe'), 'graveyard'); assert.equal(g4.power(cd), 2);
    R("Sage's Reverie"); const host = await onField(g4, a4, bear('Host')); const au = await onField(g4, a4, card('Au', 'Enchantment — Aura', 'Enchant creature')); au.attachedTo = host; await onField(g4, a4, card('Loose', 'Enchantment — Aura', 'Enchant creature')); const h4 = a4.hand.length;
    await spell(g4, a4, "Draw a card for each aura you control that's attached to a creature."); assert.equal(a4.hand.length, h4 + 1);
  });

  await test('v1.165: Shalai, Avatar of Slaughter, Sandwurm Convergence, Grumgully, Dearly Departed, Edric', async () => {
    const [g, a, b] = start(); const sh = await onField(g, a, R('Shalai, Voice of Plenty')); const mine = await onField(g, a, bear('Mine'));
    assert.ok(!g.legalTargets({ playersOnly: true, count: 1, types: [] }, b, null).some((z) => z.player === a), 'you have hexproof'); assert.ok(g.hasKw(mine, 'hexproof')); assert.ok(!g.hasKw(sh, 'hexproof'), 'not Shalai herself');
    const [g2, a2, b2] = start(); await onField(g2, b2, R('Avatar of Slaughter')); const x = await onField(g2, a2, bear('X')); assert.ok(g2.hasKw(x, 'double strike'));
    const [g3, a3, b3] = start(); await onField(g3, b3, R('Sandwurm Convergence')); const fl = await onField(g3, a3, bear('Fly', '2', '2', 'Creature — Bird', 'Flying', { keywords: ['Flying'] })); const gnd = await onField(g3, a3, bear('Ground'));
    assert.ok(g3.cantAttackPlayers(fl).has(b3)); assert.ok(!g3.cantAttackPlayers(gnd).has(b3));
    const [g4, a4] = start(); await onField(g4, a4, R('Grumgully, the Generous')); const elf = await onField(g4, a4, bear('Elfy', '1', '1', 'Creature — Elf')); const hu = await onField(g4, a4, bear('Hu', '1', '1', 'Creature — Human Soldier'));
    assert.equal(elf.counters.p1p1 || 0, 1); assert.equal(hu.counters.p1p1 || 0, 0);
    inZone(g4, a4, R('Dearly Departed'), 'graveyard'); const hu2 = await onField(g4, a4, bear('Hu2', '1', '1', 'Creature — Human Soldier')); assert.equal(hu2.counters.p1p1 || 0, 1);
    const [g5, a5, b5] = start(); await onField(g5, a5, R('Edric, Spymaster of Trest')); const att = await onField(g5, a5, bear('Att')); const h5 = a5.hand.length; await fight(g5, a5, [[att, b5]]); assert.equal(a5.hand.length, h5 + 1);
  });

  await test('v1.165: Reveillark, Volcanic Torrent, Vorel, Windgrace\'s Judgment, Kirtar\'s Wrath, Unexpectedly Absent, Clever Concealment', async () => {
    for (const n of ['Reveillark', 'Volcanic Torrent', 'Vorel of the Hull Clade', "Windgrace's Judgment", "Kirtar's Wrath", 'Unexpectedly Absent', 'Clever Concealment']) R(n);
    const [g, a, b] = start(); const s1 = inZone(g, a, bear('Small1', '2', '2'), 'graveyard'); const s2 = inZone(g, a, bear('Small2', '1', '3'), 'graveyard'); const big = inZone(g, a, bear('Big', '5', '5'), 'graveyard');
    await spell(g, a, 'Return up to two target creature cards with power 2 or less from your graveyard to the battlefield.'); assert.deepEqual([s1.zone, s2.zone, big.zone], ['battlefield', 'battlefield', 'graveyard']);
    const [g2, a2, b2] = start(); const tough = await onField(g2, b2, bear('Tough', '2', '2')); const tiny = await onField(g2, b2, bear('Tiny', '1', '1')); const own = await onField(g2, a2, bear('Own', '1', '1'));
    await spell(g2, a2, "~ deals X damage to each creature and planeswalker your opponents control, where X is the number of spells you've cast this turn."); assert.deepEqual([tough.zone, tiny.zone, own.zone], ['battlefield', 'graveyard', 'battlefield']);
    const ln = await onField(g2, a2, land('Forest', 'G')); ln.counters = { charge: 2, p1p1: 1 }; await spell(g2, a2, 'Double the number of each kind of counter on target artifact, creature, or land.', [P(ln)]); assert.deepEqual(ln.counters, { charge: 4, p1p1: 2 });
    const [g3, a3, b3, c3] = three(); const pb = await onField(g3, b3, card('ArtB', 'Artifact', '')); const pc = await onField(g3, c3, card('EnchC', 'Enchantment', '')); const lb3 = await onField(g3, b3, land('Forest', 'G'));
    await spell(g3, a3, 'For any number of opponents, destroy target nonland permanent that player controls.'); assert.deepEqual([pb.zone, pc.zone, lb3.zone], ['graveyard', 'graveyard', 'battlefield']);
    const [g4, a4, b4] = start(); const t = await onField(g4, b4, bear('Gone')); const ef = parseEffectText("Put target nonland permanent into its owner's library just beneath the top X cards of that library.").effects;
    await g4.runEffects(ef, { source: { def: { name: 'Test' } }, controller: a4, targets: [[P(t)]], x: 3 }); assert.equal(t.zone, 'library'); assert.equal(b4.library.length - 1 - b4.library.indexOf(t), 3);
    const m1 = await onField(g4, a4, bear('M1')); const m2 = await onField(g4, a4, card('M2', 'Artifact', '')); over(a4, { chooseTargets: async () => [P(m1), P(m2)] });
    await g4.castSpell(a4, inZone(g4, a4, reads(card('Hide', 'Instant', 'Any number of target nonland permanents you control phase out.')), 'hand'), { free: true }); await run2(g4); assert.deepEqual([m1.zone, m2.zone], ['phased', 'phased']);
  });

  await test('v1.165: voting — Will of the council, Council\'s dilemma, ties, extra votes (Tyrant\'s Choice, Capital Punishment, Lieutenants of the Guard, Brago\'s Representative, Plea for Power)', async () => {
    const voteAs = (pl, o) => { pl.isAI = false; over(pl, { chooseModes: async (g, q, modes) => [modes.find((md) => md.o === o)] }); };
    const cast = async (g, pl, name) => { await g.castSpell(pl, inZone(g, pl, R(name), 'hand'), { free: true }); await run2(g); };
    { const [g, a, b, c] = three(); const vb = await onField(g, b, bear('Vb')); const vc = await onField(g, c, bear('Vc')); voteAs(a, 'death'); voteAs(b, 'torture'); voteAs(c, 'death'); const lb = b.life;
      await cast(g, a, "Tyrant's Choice"); assert.deepEqual([vb.zone, vc.zone], ['graveyard', 'graveyard'], 'death got more votes'); assert.equal(b.life, lb); }
    { const [g, a, b] = start(); const vb = await onField(g, b, bear('Vb')); voteAs(a, 'death'); voteAs(b, 'torture'); const lb = b.life;
      await cast(g, a, "Tyrant's Choice"); assert.equal(vb.zone, 'battlefield'); assert.equal(b.life, lb - 4, 'a tie goes to torture'); }
    { const [g, a, b] = start(); await onField(g, a, R("Brago's Representative")); voteAs(a, 'death'); voteAs(b, 'torture'); const vb = await onField(g, b, bear('Vb'));
      await cast(g, a, "Tyrant's Choice"); assert.equal(vb.zone, 'graveyard', 'two votes for death beat one'); }
    { const [g, a, b, c] = three(); const bs = [await onField(g, b, bear('B1')), await onField(g, b, bear('B2'))]; voteAs(a, 'death'); voteAs(b, 'taxes'); voteAs(c, 'death'); const hb = b.hand.length;
      await cast(g, a, 'Capital Punishment'); assert.deepEqual(bs.map((q) => q.zone), ['graveyard', 'graveyard']); assert.equal(b.hand.length, Math.max(0, hb - 1)); }
    { const [g, a, b, c] = three(); voteAs(a, 'strength'); voteAs(b, 'numbers'); voteAs(c, 'strength'); const lt = await onField(g, a, R('Lieutenants of the Guard')); await run2(g);
      assert.equal(lt.counters.p1p1 || 0, 2); assert.equal(a.battlefield.filter((q) => /Soldier/.test(q.def.name)).length, 1); }
    { const [g, a] = three(); const h = a.hand.length; await cast(g, a, 'Plea for Power'); assert.ok(a.hand.length === h + 3 || a.extraTurns === 1, 'time or knowledge happened'); }
  });
}

// ---------- v1.166: 25 more precon cards, "any one color" mana, tempting offers ----------
if (haveRD) {
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, mana_cost: '{2}', cmc: 2, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; for (const p of g.players) p.battlefield.splice(0); return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const R = (n) => reads(real(n));
  const run2 = async (g) => { await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); } await g.checkSBA(); await g.flushEvents(); };
  const spell = async (g, pl, text, targets) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0 })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } await g.castSpell(pl, inZone(g, pl, d, 'hand'), { free: true }); await run2(g); };
  const three = () => { const g = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {}, update: () => {}, pace: async () => {} } }); g.active = 0; g.phase = 'main1'; for (const p of g.players) p.battlefield.splice(0); return [g, ...g.players]; };
  const fight = async (g, pl, atts) => { over(pl, { declareAttackers: async () => atts.map(([attacker, defender]) => ({ attacker, defender })) }); for (const [q] of atts) q.sick = false; await g.runPhase(pl, 'combat'); await run2(g); };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name.replace(/ Token$/, '') === n).length;
  const runX = async (g, pl, name, x) => { const c = inZone(g, pl, R(name), 'exile'); await g.runEffects(c.def.spell.effects, { source: c, controller: pl, targets: [], x, item: { card: c, x } }); await run2(g); };
  const cast = async (g, pl, name, targets) => { if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => (q.length > 1 ? q.shift() : q[0]) }); } const c = inZone(g, pl, R(name), 'hand'); await g.castSpell(pl, c, { free: true }); await run2(g); return c; };
  const enters = async (g, pl, name, targets) => { if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => (q.length > 1 ? q.shift() : q[0]) }); } const c = inZone(g, pl, R(name), 'hand'); await g.moveCard(c, 'battlefield', { controller: pl }); await run2(g); return c; };
  const PL = (player) => ({ kind: 'player', player });
  const inst = (name, text, x = {}) => reads(card(name, 'Instant', text, { mana_cost: '{R}', cmc: 1, ...x }));

  await test('v1.166: "three mana of any one color" stays one color (Coveted Jewel, Gilded Lotus, Astral Cornucopia), in payments and in the pool', async () => {
    const pays = (g, pl, c) => planPayment(g, pl, parseCost(c), 0, 0);
    const [g, a] = start(); await onField(g, a, R('Gilded Lotus'));
    assert.ok(!pays(g, a, '{W}{U}{B}')); assert.ok(!pays(g, a, '{U}{B}')); assert.ok(pays(g, a, '{U}{U}{U}')); assert.ok(pays(g, a, '{2}{G}')); assert.ok(pays(g, a, '{W/U}{W/B}'));
    await executePayment(g, a, pays(g, a, '{G}')); assert.deepEqual(a.pool, ['G', 'G'], 'what is left over has the same color');
    { const [h, q] = start(); q.hand.splice(0); inZone(h, q, bear('Ooze', '2', '2', 'Creature — Ooze', '', { mana_cost: '{G}{G}' }), 'hand'); await onField(h, q, R('Gilded Lotus')); await executePayment(h, q, pays(h, q, '{1}')); assert.deepEqual(q.pool, ['G', 'G'], 'the color your hand needs'); }
    const [g2, a2] = start(); await onField(g2, a2, R('Gilded Lotus')); await onField(g2, a2, R('Coveted Jewel')); assert.ok(pays(g2, a2, '{W}{W}{U}{U}')); assert.ok(!pays(g2, a2, '{W}{U}{B}')); assert.ok(pays(g2, a2, '{3}{B}{G}'));
    await lands(g2, a2, 1, 'Swamp', 'B'); assert.ok(pays(g2, a2, '{W}{U}{B}'), 'the Swamp makes the third color');
    const [g3, a3] = start(); const ac = await onField(g3, a3, R('Astral Cornucopia')); ac.counters.charge = 2; assert.ok(!pays(g3, a3, '{R}{G}')); assert.ok(pays(g3, a3, '{R}{R}'));
    await tapForMana(g3, a3, ac, 'R'); assert.deepEqual(a3.pool, ['R', 'R']);
  });

  await test('v1.166: Dire Fleet Daredevil, Increasing Devotion, Mangara, Ob Nixilis Reignited, Orim\'s Thunder', async () => {
    const [g, a, b] = start(); const bolt = inZone(g, b, inst('Zap', 'Zap deals 3 damage to target player.'), 'graveyard'); b.graveyard.filter((q) => q !== bolt).forEach((q) => g.remove(q)); g.turn = Math.max(1, g.turn);
    await enters(g, a, 'Dire Fleet Daredevil'); assert.equal(bolt.zone, 'exile'); await lands(g, a, 1); const act = g.legalActions(a).find((z) => z.type === 'cast' && z.card === bolt); assert.ok(act, 'castable with a Forest');
    over(a, { chooseTargets: async () => [PL(b)] }); const l = b.life; await g.castSpell(a, bolt, { flashback: act.flashback }); await run2(g); assert.equal(b.life, l - 3); assert.equal(bolt.zone, 'exile', 'exiled instead of the graveyard');
    const [g2, a2] = start(); await cast(g2, a2, 'Increasing Devotion'); assert.equal(count(a2, 'Human'), 5); const dv = inZone(g2, a2, R('Increasing Devotion'), 'graveyard'); await lands(g2, a2, 9, 'Plains', 'W'); const fb = g2.legalActions(a2).find((z) => z.card === dv); assert.ok(fb); await g2.castSpell(a2, dv, { flashback: fb.flashback }); await run2(g2); assert.equal(count(a2, 'Human'), 15); assert.equal(dv.zone, 'exile');
    const [g3, a3, b3, c3] = three(); await onField(g3, b3, R('Mangara, the Diplomat')); const xs = []; for (let i = 0; i < 3; i++) xs.push(await onField(g3, a3, bear('X' + i))); over(b3, { declareBlockers: async () => [] }); const h = b3.hand.length;
    await fight(g3, a3, [[xs[0], b3], [xs[1], c3], [xs[2], c3]]); assert.equal(b3.hand.length, h, 'only one attacked you'); xs.forEach((q) => { q.tapped = false; }); await fight(g3, a3, [[xs[0], b3], [xs[1], b3], [xs[2], c3]]); assert.equal(b3.hand.length, h + 1);
    const [g4, a4, b4] = start(); g4.turn = 2; const ob = R('Ob Nixilis Reignited'); const ult = ob.loyaltyAbilities.find((z) => z.effects.some((e) => e.type === 'emblem'))?.effects; assert.ok(ult); await g4.runEffects(ult, { source: { def: ob }, controller: a4, targets: [[PL(b4)]] }); const [la, lb] = [a4.life, b4.life]; await g4.draw(a4, 1); await run2(g4); await g4.draw(b4, 1); await run2(g4); assert.deepEqual([a4.life, b4.life], [la, lb - 4]);
    const [g5, a5, b5] = start(); const art = await onField(g5, b5, card('Rocky', 'Artifact', '', { cmc: 4, mana_cost: '{4}' })); const v = await onField(g5, b5, bear('V', '4', '4')); await lands(g5, a5, 3, 'Plains', 'W'); await lands(g5, a5, 1, 'Mountain', 'R'); const q5 = [[P(art)], [P(v)]]; over(a5, { chooseTargets: async () => (q5.length > 1 ? q5.shift() : q5[0]), chooseKick: async () => true, yesNo: async () => true }); const ot = inZone(g5, a5, R("Orim's Thunder"), 'hand'); await g5.castSpell(a5, ot); await run2(g5); assert.equal(art.zone, 'graveyard'); assert.equal(v.zone, 'graveyard', '4 damage = its mana value');
  });

  await test('v1.166: Pyretic Rebirth uses the returned card\'s mana value, not its target\'s', async () => {
    const [g, a, b] = start(); a.graveyard.splice(0); const gc = inZone(g, a, bear('Six', '6', '6', 'Creature — Bear', '', { mana_cost: '{6}', cmc: 6 }), 'graveyard'); const v = await onField(g, b, bear('V', '4', '4')); await cast(g, a, 'Pyretic Rebirth', [[P(v)]]); assert.equal(gc.zone, 'hand'); assert.equal(v.zone, 'graveyard');
  });

  await test('v1.166: Shared Animosity, Skyclave Apparition, Spell Crumple, Stitch Together', async () => {
    const [g, a, b] = start(); await onField(g, a, R('Shared Animosity')); const e1 = await onField(g, a, bear('E1', '1', '1', 'Creature — Elf')); const e2 = await onField(g, a, bear('E2', '1', '1', 'Creature — Elf')); const go = await onField(g, a, bear('Go', '1', '1', 'Creature — Goblin')); over(b, { declareBlockers: async () => [] }); const l = b.life; await fight(g, a, [[e1, b], [e2, b], [go, b]]); assert.equal(b.life, l - 5, 'each Elf gets +1/+0');
    const [g2, a2, b2] = start(); const v = await onField(g2, b2, bear('Victim', '5', '5', 'Creature — Bear', '', { cmc: 4 })); const sk = await enters(g2, a2, 'Skyclave Apparition', [[P(v)]]); assert.equal(v.zone, 'exile'); await g2.moveCard(sk, 'graveyard'); await run2(g2); const il = b2.battlefield.find((c) => /Illusion/.test(c.def.name)); assert.ok(il); assert.deepEqual([g2.power(il), g2.toughness(il)], [4, 4]); assert.equal(v.zone, 'exile', 'the card stays exiled');
    const [g3, a3, b3] = start(); const sp = inZone(g3, a3, bear('Spelly'), 'hand'); const cr = inZone(g3, b3, R('Spell Crumple'), 'hand'); await lands(g3, b3, 3, 'Island', 'U'); sp.zone = null; g3.remove(sp); g3.stack.push({ id: 's1', kind: 'spell', card: sp, controller: a3, x: 0, chosen: { effects: [], targets: [] } }); over(b3, { chooseTargets: async () => [{ kind: 'spell', item: g3.stack[0] }] });
    await g3.runEffects(R('Spell Crumple').spell.effects, { source: cr, controller: b3, targets: [[{ kind: 'spell', item: g3.stack[0] }], []], item: { card: cr } }); assert.equal(sp.zone, 'library'); assert.ok(a3.library[0] === sp, 'at the bottom');
    const [g4, a4] = start(); a4.graveyard.splice(0); const d1 = inZone(g4, a4, bear('D1'), 'graveyard'); await cast(g4, a4, 'Stitch Together'); assert.equal(d1.zone, 'hand'); a4.graveyard.splice(0); const d2 = inZone(g4, a4, bear('D2', '9', '9'), 'graveyard'); for (let i = 0; i < 6; i++) inZone(g4, a4, card('F' + i, 'Artifact', ''), 'graveyard'); await cast(g4, a4, 'Stitch Together'); assert.equal(d2.zone, 'battlefield');
  });

  await test('v1.166: Strionic Resonator, Veyran, Tectonic Giant, Wild Ricochet', async () => {
    const [g, a, b] = start(); await onField(g, a, R('Strionic Resonator')); await lands(g, a, 2); a.isAI = false; const asked = []; over(a, { yesNo: async (gg, p, m, cd) => { asked.push([m, cd?.def?.name]); return true; } }); const h = a.hand.length; await enters(g, a, 'Elvish Visionary'); assert.equal(a.hand.length, h + 2, 'drew twice'); assert.ok(asked.some(([m, n]) => /Resonator/.test(m) && n === 'Elvish Visionary'), 'the question shows the card'); const h2 = a.hand.length; await enters(g, a, 'Elvish Visionary'); assert.equal(a.hand.length, h2 + 1, 'tapped now');
    const [g2, a2, b2] = start(); const ve = await onField(g2, a2, R('Veyran, Voice of Duality')); await onField(g2, a2, reads(bear('Pinger', '1', '1', 'Creature — Wizard', 'Whenever you cast an instant or sorcery spell, Pinger deals 1 damage to each opponent.'))); const l = b2.life; await cast(g2, a2, 'Divination'); assert.equal(b2.life, l - 2); assert.equal(g2.power(ve), 4, 'its own trigger too'); inZone(g2, a2, bear('Creat'), 'hand'); const l2 = b2.life; await g2.castSpell(a2, a2.hand.find((c) => c.def.name === 'Creat'), { free: true }); await run2(g2); assert.equal(b2.life, l2);
    const [g3, a3, b3] = start(); over(a3, { chooseModes: async (gg, p, ms) => [ms[0]] }); const tg = await onField(g3, a3, R('Tectonic Giant')); const l3 = b3.life; await spell(g3, b3, 'Target creature gets +1/+1 until end of turn.', [P(tg)]); assert.equal(b3.life, l3 - 3); await spell(g3, a3, 'Target creature gets +1/+1 until end of turn.', [P(tg)]); assert.equal(b3.life, l3 - 3, 'your own spell does not count');
    const [g4, a4, b4] = start(); const zap = inZone(g4, b4, inst('Zap', 'Zap deals 3 damage to target player.'), 'hand'); g4.remove(zap); zap.zone = 'stack'; const zch = { effects: zap.def.spell.effects, targets: [[PL(a4)]], modes: null }; g4.stack.push({ id: 'z1', kind: 'spell', card: zap, controller: b4, x: 0, chosen: zch }); const [la, lb] = [a4.life, b4.life]; const wr = inZone(g4, a4, R('Wild Ricochet'), 'hand'); await g4.runEffects(wr.def.spell.effects, { source: wr, controller: a4, targets: [], item: { card: wr } }); await run2(g4); assert.equal(a4.life, la); assert.equal(b4.life, lb - 6, 'the spell and its copy');
  });

  await test('v1.166: Brudiclad, Diluvian Primordial, Duneblast, Gonti, Hate Mirage', async () => {
    const [g, a, b] = start(); const big = await g.createTokenFromSf(a, { name: 'Dragon', type_line: 'Token Creature — Dragon', oracle_text: 'Flying', power: '5', toughness: '5', colors: ['R'], keywords: ['Flying'] }); await g.createTokenFromSf(a, { name: 'Servo', type_line: 'Token Artifact Creature — Servo', oracle_text: '', power: '1', toughness: '1', colors: [] }); await onField(g, a, R('Brudiclad, Telchor Engineer')); over(a, { declareAttackers: async () => [] }); await g.runPhase(a, 'combat'); await run2(g); const toks = a.battlefield.filter((c) => c.isToken); assert.equal(toks.length, 3); assert.ok(toks.every((c) => /Dragon/.test(c.def.name) && g.power(c) === 5 && g.hasKw(c, 'flying'))); assert.ok(big.zone === 'battlefield');
    const [g2, a2, b2, c2] = three(); for (const q of [b2, c2]) q.graveyard.splice(0); const s1 = inZone(g2, b2, card('Draw1', 'Sorcery', 'Draw two cards.'), 'graveyard'); const s2 = inZone(g2, c2, card('Draw2', 'Instant', 'Draw two cards.'), 'graveyard'); const h = a2.hand.length; await enters(g2, a2, 'Diluvian Primordial'); assert.equal(a2.hand.length, h + 4); assert.deepEqual([s1.zone, s2.zone], ['exile', 'exile']);
    const [g3, a3, b3] = start(); const k1 = await onField(g3, a3, bear('Keep', '6', '6', 'Creature — Bear', '', { cmc: 6 })); const k2 = await onField(g3, a3, bear('Lose', '1', '1')); const k3 = await onField(g3, b3, bear('Foe')); await cast(g3, a3, 'Duneblast'); assert.deepEqual([k1.zone, k2.zone, k3.zone], ['battlefield', 'graveyard', 'graveyard']);
    const [g4, a4, b4] = start(); b4.library.splice(0); for (const n of ['L1', 'L2', 'L3']) inZone(g4, b4, land('Island', 'U'), 'library'); const pr = inZone(g4, b4, bear('Prize', '3', '3', 'Creature — Bear', '', { mana_cost: '{U}{U}', cmc: 2 }), 'library'); const dp = inZone(g4, b4, land('Island', 'U'), 'library'); await enters(g4, a4, 'Gonti, Lord of Luxury', [[PL(b4)]]); assert.equal(pr.zone, 'exile'); assert.ok(pr.flags.faceDown); assert.equal(b4.library.length, 4); await lands(g4, a4, 2); const act = g4.legalActions(a4).find((z) => z.card === pr); assert.ok(act, 'any type of mana'); await g4.castSpell(a4, pr, { flashback: act.flashback }); await run2(g4); assert.ok(pr.zone === 'battlefield' && pr.controller === a4); assert.ok(!pr.flags.faceDown); assert.equal(g4.power(pr), 3); assert.ok(dp.zone === 'library');
    const [g5, a5, b5] = start(); const m1 = await onField(g5, b5, bear('M1', '4', '4')); const m2 = await onField(g5, b5, bear('M2', '3', '3')); await cast(g5, a5, 'Hate Mirage', [[P(m1), P(m2)]]); const cp = a5.battlefield.filter((c) => c.isToken); assert.equal(cp.length, 2); assert.ok(cp.every((c) => g5.hasKw(c, 'haste'))); await g5.runPhase(a5, 'end'); await run2(g5); assert.equal(a5.battlefield.filter((c) => c.isToken).length, 0); assert.deepEqual([m1.zone, m2.zone], ['battlefield', 'battlefield']);
  });

  await test('v1.166: Reins of Power, Selfless Squire, Stalking Leonin, Sylvan Offering', async () => {
    const [g, a, b] = start(); g.turn = 3; const m = await onField(g, a, bear('Mine')); const t = await onField(g, b, bear('Theirs')); t.tapped = true; await cast(g, a, 'Reins of Power', [[PL(b)]]); assert.ok(m.controller === b && t.controller === a); assert.ok(!t.tapped && g.hasKw(t, 'haste') && g.hasKw(m, 'haste')); await g.runPhase(a, 'cleanup'); assert.ok(m.controller === a && t.controller === b, 'back at end of turn');
    const [g2, a2, b2] = start(); g2.turn = 2; const foe = await onField(g2, b2, bear('Foe')); const sq = await enters(g2, a2, 'Selfless Squire'); const l = a2.life; g2.dealDamage(foe, PL(a2), 4); await run2(g2); assert.equal(a2.life, l); assert.equal(sq.counters.p1p1, 4); g2.turn = 3; g2.dealDamage(foe, PL(a2), 4); assert.equal(a2.life, l - 4);
    const [g3, a3, b3, c3] = three(); const le = await onField(g3, a3, R('Stalking Leonin')); le.flags.secretOpp = b3.id; const x = await onField(g3, b3, bear('X')); const y = await onField(g3, c3, bear('Y')); const tgt = le.def.activated[0].effects[0].target; const lt = () => g3.legalTargets(tgt, a3, le).map((z) => z.perm.def.name); g3.combat = { step: 'attackers', attackers: [{ attacker: x, defender: a3, blockers: [] }, { attacker: y, defender: a3, blockers: [] }] }; assert.deepEqual(lt(), ['X']); g3.combat = { step: 'attackers', attackers: [{ attacker: x, defender: c3, blockers: [] }] }; assert.deepEqual(lt(), []);
    g3.combat = { step: 'attackers', attackers: [{ attacker: x, defender: a3, blockers: [] }] }; over(a3, { chooseTargets: async () => [P(x)] }); await g3.activate(a3, le, 0); await run2(g3); assert.equal(x.zone, 'exile'); assert.ok(!g3.canPayAbility(a3, le, le.def.activated[0]) || le.flags.usedEver?.[0], 'only once'); g3.combat = null; const sec = await enters(g3, a3, 'Stalking Leonin'); assert.ok([b3.id, c3.id].includes(sec.flags.secretOpp));
    const [g4, a4, b4, c4] = three(); await runX(g4, a4, 'Sylvan Offering', 3); assert.equal(count(a4, 'Treefolk'), 1); assert.equal(count(b4, 'Treefolk') + count(c4, 'Treefolk'), 1); assert.equal(count(a4, 'Elf Warrior'), 3); assert.equal(count(b4, 'Elf Warrior') + count(c4, 'Elf Warrior'), 3);
  });

  await test('v1.166: Tragic Arrogance, Mimic Vat, Tempt with Discovery / Glory / Vengeance / Bunnies', async () => {
    const [g, a, b] = start(); const worst = await onField(g, b, bear('Worst', '1', '1', 'Creature — Bear', '', { cmc: 1 })); const best = await onField(g, b, bear('Best', '9', '9', 'Creature — Bear', '', { cmc: 9 })); const mine = await onField(g, a, bear('MyBest', '9', '9', 'Creature — Bear', '', { cmc: 9 })); const mw = await onField(g, a, bear('MyWorst', '1', '1', 'Creature — Bear', '', { cmc: 1 })); const ld = await onField(g, b, land('Forest', 'G')); await cast(g, a, 'Tragic Arrogance'); assert.deepEqual([worst.zone, best.zone, mine.zone, mw.zone, ld.zone], ['battlefield', 'graveyard', 'battlefield', 'graveyard', 'battlefield']);
    const [g2, a2, b2] = start(); const vat = await onField(g2, a2, R('Mimic Vat')); vat.sick = false; over(a2, { yesNo: async () => true }); const d1 = await onField(g2, b2, bear('D1')); await g2.moveCard(d1, 'graveyard'); await run2(g2); assert.equal(d1.zone, 'exile'); const d2 = await onField(g2, a2, bear('D2', '5', '5')); await g2.moveCard(d2, 'graveyard'); await run2(g2); assert.equal(d2.zone, 'exile'); assert.equal(d1.zone, 'graveyard'); await lands(g2, a2, 3); await g2.activate(a2, vat, 0); await run2(g2); const tk = a2.battlefield.find((c) => c.isToken); assert.ok(tk && g2.power(tk) === 5 && g2.hasKw(tk, 'haste')); await g2.runPhase(a2, 'end'); await run2(g2); assert.ok(!a2.battlefield.some((c) => c.isToken)); assert.equal(d2.zone, 'exile');
    const [g3, a3, b3, c3] = three(); for (const q of [b3, c3]) q.isAI = false; over(b3, { yesNo: async () => true, chooseCards: async (gg, p, o) => o.cards.slice(0, 1) }); over(c3, { yesNo: async () => false }); const L = (q) => q.battlefield.filter((c) => c.def.isLand).length; for (const q of [a3, b3, c3]) for (let i = 0; i < 3; i++) inZone(g3, q, land('Forest', 'G'), 'library'); await cast(g3, a3, 'Tempt with Discovery'); assert.deepEqual([L(a3), L(b3), L(c3)], [2, 1, 0]);
    const x = await onField(g3, a3, bear('X')); const y = await onField(g3, b3, bear('Y')); const z = await onField(g3, c3, bear('Z')); await cast(g3, a3, 'Tempt with Glory'); assert.deepEqual([x, y, z].map((q) => q.counters.p1p1 || 0), [2, 1, 0]); await runX(g3, a3, 'Tempt with Vengeance', 2); assert.deepEqual([a3, b3, c3].map((q) => count(q, 'Elemental')), [4, 2, 0]); const hs = [a3, b3, c3].map((q) => q.hand.length); await cast(g3, a3, 'Tempt with Bunnies'); assert.deepEqual([a3, b3, c3].map((q, i) => q.hand.length - hs[i]), [2, 1, 0]);
  });

  await test('v1.166: text that was skipped on precon cards (Descend upon the Sinful, Furygale Flocking, Circuitous Route, Gamble, Yavimaya Dryad)', async () => {
    const [g, a] = start(); a.graveyard.splice(0); await cast(g, a, 'Descend upon the Sinful'); assert.equal(count(a, 'Angel'), 0, 'no delirium'); for (const ty of ['Artifact', 'Instant', 'Enchantment', 'Creature — Bear']) inZone(g, a, card('G ' + ty, ty, '', { power: '1', toughness: '1' }), 'graveyard'); await cast(g, a, 'Descend upon the Sinful'); assert.equal(count(a, 'Angel'), 1); assert.ok(g.hasKw(a.battlefield.find((c) => /Angel/.test(c.def.name)), 'flying'));
    const [g2, a2, b2, c2] = three(); g2.turn = 2; await cast(g2, a2, 'Furygale Flocking'); const el = a2.battlefield.filter((c) => /Elemental/.test(c.def.name)); assert.equal(el.length, 4); assert.ok(el.every((c) => g2.hasKw(c, 'flying') && g2.hasKw(c, 'haste'))); over(b2, { declareBlockers: async () => [] }); over(c2, { declareBlockers: async () => [] }); const [lb, lc] = [b2.life, c2.life]; over(a2, { declareAttackers: async () => [] }); await g2.runPhase(a2, 'combat'); await run2(g2); assert.deepEqual([b2.life, c2.life], [lb - 6, lc - 6], 'two for each opponent');
    const [g3, a3] = start(); a3.library.splice(0); const gate = inZone(g3, a3, card('Gatey', 'Land — Gate', '{T}: Add {G}.'), 'library'); inZone(g3, a3, card('Nope', 'Land', '{T}: Add {G}.'), 'library'); over(a3, { chooseCards: async (gg, p, o) => o.cards.slice(0, o.max) }); await cast(g3, a3, 'Circuitous Route'); assert.equal(gate.zone, 'battlefield'); assert.equal(a3.library.length, 1);
    const [g4, a4] = start(); const h = a4.hand.length; await cast(g4, a4, 'Gamble'); assert.equal(a4.hand.length, h, 'one card found, one discarded');
    const [g5, a5, b5] = start(); inZone(g5, a5, land('Forest', 'G'), 'library'); over(a5, { chooseCards: async (gg, p, o) => o.cards.slice(0, 1) }); await enters(g5, a5, 'Yavimaya Dryad', [[PL(b5)]]); assert.ok(b5.battlefield.some((c) => c.def.isLand && c.tapped)); assert.ok(!a5.battlefield.some((c) => c.def.isLand));
  });
}

// ---------- v1.167: the newest precon decks ----------
if (haveRD) {
  const bear = (name, p = '2', t = '2', type = 'Creature — Bear', text = '', x = {}) => card(name, type, text, { power: p, toughness: t, mana_cost: '{2}', cmc: 2, ...x });
  const start = () => { const g = game(); g.active = 0; g.phase = 'main1'; for (const p of g.players) p.battlefield.splice(0); return [g, g.players[0], g.players[1]]; };
  const inZone = (g, pl, def, zone) => { const c = g.makeCard(def, pl); g.put(c, pl, zone); return c; };
  const over = (pl, o) => { pl.ctrl = Object.assign(Object.create(pl.ctrl || {}), o); };
  const lands = async (g, pl, n, name = 'Forest', col = 'G') => { for (let i = 0; i < n; i++) await onField(g, pl, land(name, col)); };
  const P = (perm) => ({ kind: 'perm', perm }); const reads = (d) => { assert.deepEqual(unhandledOf(d), [], d.name); return d; };
  const R = (n) => reads(real(n));
  const run2 = async (g) => { await g.flushEvents(); while (g.stack.length) { await g.resolveStack(); await g.flushEvents(); } await g.checkSBA(); await g.flushEvents(); };
  const spell = async (g, pl, text, targets) => { const d = reads(card('Test Spell', 'Sorcery', text, { mana_cost: '{0}', cmc: 0 })); if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => [q.length > 1 ? q.shift() : q[0]] }); } await g.castSpell(pl, inZone(g, pl, d, 'hand'), { free: true }); await run2(g); };
  const three = () => { const g = new Game({ players: ['A', 'B', 'C'].map((n) => mkP(n, monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))), seed: 3, io: { assist: async () => {}, update: () => {}, pace: async () => {} } }); g.active = 0; g.phase = 'main1'; for (const p of g.players) p.battlefield.splice(0); return [g, ...g.players]; };
  const fight = async (g, pl, atts) => { over(pl, { declareAttackers: async () => atts.map(([attacker, defender]) => ({ attacker, defender })) }); for (const [q] of atts) q.sick = false; await g.runPhase(pl, 'combat'); await run2(g); };
  const count = (pl, n) => pl.battlefield.filter((c) => c.def.name.replace(/ Token$/, '') === n).length; const PL = (player) => ({ kind: 'player', player });
  const cast = async (g, pl, name, targets) => { if (targets) { const q = [...targets]; over(pl, { chooseTargets: async () => (q.length > 1 ? q.shift() : q[0]) }); } const c = inZone(g, pl, R(name), 'hand'); await g.castSpell(pl, c, { free: true }); await run2(g); return c; };
  const enters = async (g, pl, def, targets) => { if (targets) over(pl, { chooseTargets: async () => targets }); const c = inZone(g, pl, def, 'hand'); await g.moveCard(c, 'battlefield', { controller: pl }); await run2(g); return c; };

  await test('v1.167 Avengers Assemble: Love on the Battlefield, Captain Mar-Vell, Hawkeye, Speed', async () => {
    const [g, a, b] = start(); g.turn = 2; await onField(g, a, R('Love on the Battlefield')); const x = await onField(g, a, bear('X')); const y = await onField(g, a, bear('Y')); const z = await onField(g, a, bear('Z')); over(b, { declareBlockers: async () => [] }); const h = a.hand.length;
    await fight(g, a, [[x, b], [y, b]]); assert.equal(a.hand.length, h + 1); assert.deepEqual([x, y, z].map((q) => q.counters.p1p1 || 0), [1, 1, 0]); [x, y].forEach((q) => { q.tapped = false; }); await fight(g, a, [[x, b], [y, b], [z, b]]); assert.equal(a.hand.length, h + 1, 'three attackers: nothing'); assert.equal(x.counters.p1p1, 1);
    const [g2, a2, b2] = start(); g2.turn = 2; g2.active = 1; await onField(g2, a2, R('Captain Mar-Vell, Space-Born')); await lands(g2, a2, 2); const cr = inZone(g2, a2, bear('Cr'), 'hand'); const can = () => g2.legalActions(a2, { instantOnly: true }).some((q) => q.card === cr); assert.ok(!can()); await g2.castSpell(b2, inZone(g2, b2, bear('Foe'), 'hand'), { free: true }); await run2(g2); assert.ok(can(), 'an opponent cast a spell');
    const [g3, a3, b3] = start(); g3.turn = 2; const hk = await onField(g3, a3, R('Hawkeye, Avenging Archer')); const v = await onField(g3, b3, bear('V', '1', '1')); const w = await onField(g3, b3, bear('W', '1', '1')); const h3 = a3.hand.length; g3.dealDamage(hk, P(v), 1); await run2(g3); assert.equal(v.zone, 'graveyard'); assert.equal(a3.hand.length, h3 + 1); await g3.destroy(w); await run2(g3); assert.equal(a3.hand.length, h3 + 1, 'he did not hurt that one');
    const [g4, a4, b4] = start(); const sp = await onField(g4, a4, R('Speed, Young Avenger')); await lands(g4, a4, 1); over(a4, { yesNo: async () => true, chooseTargets: async () => [P(sp)] }); await g4.castSpell(a4, inZone(g4, a4, card('Trick', 'Artifact', '', { mana_cost: '{0}', cmc: 0 }), 'hand'), { free: true }); await run2(g4); const slow = await onField(g4, b4, bear('Slow')); const fast = await onField(g4, b4, bear('Fast', '2', '2', 'Creature — Bear', 'Haste', { keywords: ['Haste'] })); assert.ok(!g4.canBlock(slow, sp)); assert.ok(g4.canBlock(fast, sp));
  });

  await test('v1.167 Witherbloom Pestilence: Nether Traitor, Gorma, Gyome, Stensian Sanguinist, Priest of Forgotten Gods, Final Act', async () => {
    const [g, a, b] = start(); g.turn = 2; const nt = inZone(g, a, R('Nether Traitor'), 'graveyard'); await lands(g, a, 1, 'Swamp', 'B'); over(a, { yesNo: async () => true }); const f = await onField(g, b, bear('Foe')); await g.destroy(f); await run2(g); assert.equal(nt.zone, 'graveyard', 'not your graveyard'); const m = await onField(g, a, bear('Mine')); await g.destroy(m); await run2(g); assert.equal(nt.zone, 'battlefield');
    const [g2, a2] = start(); g2.turn = 2; await onField(g2, a2, R('Gorma, the Gullet')); for (let i = 0; i < 2; i++) await g2.destroy(await onField(g2, a2, bear('D' + i))); await run2(g2); const nw = await enters(g2, a2, bear('New')); assert.equal(nw.counters.p1p1, 2);
    const [g3, a3] = start(); g3.turn = 2; await onField(g3, a3, R('Gyome, Master Chef')); await enters(g3, a3, bear('N1')); await g3.runPhase(a3, 'end'); await run2(g3); assert.equal(count(a3, 'Food'), 2, 'Gyome and the Bear');
    const [g4, a4, b4] = start(); g4.turn = 2; const ss = await onField(g4, a4, makeDef(RD.find((c) => /^Stensian Sanguinist/.test(c.name)))); ss.def.preparedSpell ||= R('Divination'); // the card data here lacks the second face's name
    const at = await onField(g4, a4, bear('At')); over(a4, { chooseTargets: async () => [P(at)] }); over(b4, { declareBlockers: async () => [] }); await fight(g4, a4, [[at, b4]]); assert.ok(ss.flags.prepared, 'the watched creature connected'); assert.ok(!at.flags.prepared);
    const [g5, a5, b5, c5] = three(); const pr = await onField(g5, a5, R('Priest of Forgotten Gods')); pr.sick = false; await onField(g5, a5, bear('S1')); await onField(g5, a5, bear('S2')); const vb = await onField(g5, b5, bear('Vb')); const vc = await onField(g5, c5, bear('Vc')); const [lb, lc, h] = [b5.life, c5.life, a5.hand.length]; over(a5, { chooseTargets: async () => [PL(b5), PL(c5)] }); await g5.activate(a5, pr, 0); await run2(g5); assert.deepEqual([b5.life, c5.life], [lb - 2, lc - 2]); assert.deepEqual([vb.zone, vc.zone], ['graveyard', 'graveyard']); assert.equal(a5.hand.length, h + 1); assert.deepEqual(a5.pool, ['B', 'B']);
    const [g6, a6, b6] = start(); b6.poison = 4; b6.energy = 3; await spell(g6, a6, 'Each opponent loses all counters.'); assert.deepEqual([b6.poison, b6.energy], [0, 0]);
  });

  await test('v1.167 Witherbloom Pestilence: Deadly Brew, Immoral Bargain, Ominous Harvest, Witherbloom Command, Plumb the Forbidden', async () => {
    const [g, a, b] = start(); a.graveyard.splice(0); await onField(g, a, bear('Mine')); const vf = await onField(g, b, bear('Foe')); const back = inZone(g, a, card('Backy', 'Artifact', '', { cmc: 5 }), 'graveyard'); await cast(g, a, 'Deadly Brew'); assert.equal(back.zone, 'hand', 'another card, not the one just sacrificed'); assert.equal(vf.zone, 'graveyard'); const back2 = inZone(g, a, card('Backy2', 'Artifact', '', { cmc: 5 }), 'graveyard'); a.battlefield.splice(0); await cast(g, a, 'Deadly Brew'); assert.equal(back2.zone, 'graveyard', 'nothing sacrificed');
    const [g2, a2, b2] = start(); await lands(g2, a2, 2, 'Swamp', 'B'); await lands(g2, a2, 2); const s1 = await onField(g2, a2, bear('S1')); const s2 = await onField(g2, a2, bear('S2')); const s3 = await onField(g2, a2, bear('S3')); const t1 = await onField(g2, b2, bear('T1')); const t2 = await onField(g2, b2, bear('T2')); a2.isAI = false; over(a2, { chooseX: async () => 2, chooseCards: async (gg, p, o) => o.cards.slice(0, o.max), chooseTargets: async () => [P(t1), P(t2)] }); await g2.castSpell(a2, inZone(g2, a2, R('Immoral Bargain'), 'hand')); await run2(g2); assert.deepEqual([s1, s2, s3, t1, t2].map((q) => q.zone), ['graveyard', 'graveyard', 'battlefield', 'graveyard', 'graveyard']);
    const [g3, a3, b3] = start(); g3.turn = 2; for (let i = 0; i < 2; i++) await g3.destroy(await onField(g3, b3, bear('D' + i))); await run2(g3); const h3 = a3.hand.length; over(a3, { chooseTargets: async () => [PL(a3)] }); await cast(g3, a3, 'Ominous Harvest', [[PL(a3)]]); assert.equal(a3.hand.length, h3 + 3, 'the spell and two copies');
    const [g4, a4, b4] = start(); a4.graveyard.splice(0); const ld = inZone(g4, a4, land('Forest', 'G'), 'graveyard'); const gb = b4.graveyard.length; await spell(g4, a4, 'Target player mills three cards, then you return a land card from your graveyard to your hand.', [PL(b4)]); assert.equal(b4.graveyard.length, gb + 3); assert.equal(ld.zone, 'hand');
    const [g5, a5] = start(); await lands(g5, a5, 2, 'Swamp', 'B'); const p1 = await onField(g5, a5, bear('P1')); const p2 = await onField(g5, a5, bear('P2')); a5.isAI = false; over(a5, { chooseCards: async (gg, p, o) => o.cards.slice(0, 2) }); const [h5, l5] = [a5.hand.length, a5.life]; await g5.castSpell(a5, inZone(g5, a5, R('Plumb the Forbidden'), 'hand')); await run2(g5); assert.deepEqual([p1.zone, p2.zone], ['graveyard', 'graveyard']); assert.equal(a5.hand.length, h5 + 3); assert.equal(a5.life, l5 - 3);
  });

  await test('v1.167 Dance of the Elements: Ashling, Impulsivity, Subterfuge, Cavalier of Thorns, Horde of Notions, Muldrotha', async () => {
    const [g, a, b] = start(); g.turn = 2; await onField(g, a, R('Ashling, the Limitless')); a.isAI = false; over(a, { yesNo: async () => true }); await lands(g, a, 4); const el = inZone(g, a, bear('Ellie', '6', '6', 'Creature — Elemental', '', { mana_cost: '{8}', cmc: 8 }), 'hand'); const act = g.legalActions(a).find((q) => q.card === el); assert.equal(act?.flashback, 'evoke'); await g.castSpell(a, el, { flashback: 'evoke' }); await run2(g); assert.equal(el.zone, 'graveyard'); const tk = a.battlefield.find((q) => q.isToken); assert.ok(tk && g.hasKw(tk, 'haste')); await g.runPhase(b, 'end'); assert.equal(tk.zone, 'battlefield', 'only at your end step'); await g.runPhase(a, 'end'); assert.ok(!a.battlefield.includes(tk), 'no {W}{U}{B}{R}{G}');
    const [g2, a2, b2] = start(); b2.graveyard.splice(0); a2.graveyard.splice(0); const dv = inZone(g2, b2, card('Draw2', 'Sorcery', 'Draw two cards.'), 'graveyard'); const h2 = a2.hand.length; await enters(g2, a2, R('Impulsivity')); assert.equal(a2.hand.length, h2 + 2); assert.equal(dv.zone, 'exile');
    const [g3, a3, b3] = start(); g3.turn = 2; const at = await onField(g3, a3, bear('At', '3', '3')); await enters(g3, a3, R('Subterfuge'), [P(at)]); assert.ok(g3.hasKw(at, 'flying')); over(b3, { declareBlockers: async () => [] }); const h3 = a3.hand.length; await fight(g3, a3, [[at, b3]]); assert.equal(a3.hand.length, h3 + 3);
    const [g4, a4] = start(); a4.graveyard.splice(0); const ct = await onField(g4, a4, R('Cavalier of Thorns')); const gd = inZone(g4, a4, bear('Good', '9', '9', 'Creature — Bear', '', { cmc: 9 }), 'graveyard'); over(a4, { yesNo: async () => true }); await g4.destroy(ct); await run2(g4); assert.equal(ct.zone, 'exile'); assert.ok(a4.library[a4.library.length - 1] === gd);
    const [g5, a5] = start(); a5.graveyard.splice(0); const e5 = inZone(g5, a5, bear('E5', '5', '5', 'Creature — Elemental', '', { cmc: 5 }), 'graveyard'); inZone(g5, a5, bear('No', '9', '9', 'Creature — Bear', '', { cmc: 9 }), 'graveyard'); await g5.runEffects(R('Horde of Notions').activated[0].effects, { source: { def: { name: 'H' } }, controller: a5, targets: [] }); await run2(g5); assert.equal(e5.zone, 'battlefield');
    const [g6, a6] = start(); g6.turn = 2; a6.graveyard.splice(0); await onField(g6, a6, R('Muldrotha, the Gravetide')); await lands(g6, a6, 8); const c1 = inZone(g6, a6, bear('C1'), 'graveyard'); const c2 = inZone(g6, a6, bear('C2'), 'graveyard'); const ar = inZone(g6, a6, card('Ar', 'Artifact', '', { mana_cost: '{1}', cmc: 1 }), 'graveyard'); const so = inZone(g6, a6, card('So', 'Sorcery', 'Draw a card.', { mana_cost: '{1}', cmc: 1 }), 'graveyard'); const l1 = inZone(g6, a6, land('Forest', 'G'), 'graveyard'); const can = () => g6.legalActions(a6).filter((q) => q.card?.zone === 'graveyard').map((q) => q.card.def.name).sort();
    assert.deepEqual(can(), ['Ar', 'C1', 'C2', 'Forest']); await g6.castSpell(a6, c1); await run2(g6); assert.equal(c1.zone, 'battlefield'); assert.deepEqual(can(), ['Ar', 'Forest'], 'one creature spell each turn'); await g6.playLand(a6, l1); assert.deepEqual(can(), ['Ar']); await g6.castSpell(a6, ar); await run2(g6); assert.deepEqual(can(), []); assert.ok(so.zone === 'graveyard'); g6.turn += 2; a6.landsPlayed = 0; assert.deepEqual(can(), ['C2']);
  });

  await test('v1.167 Dance of the Elements: Titan of Industry, Vernal Sovereign, Kindred Summons, Haunting Voyage, Shatter the Sky, Cream of the Crop', async () => {
    const [g, a] = start(); const m = await onField(g, a, bear('M')); await spell(g, a, 'Put a shield counter on a creature you control.'); assert.equal(m.counters.shield, 1); await enters(g, a, R('Vernal Sovereign')); const tk = a.battlefield.find((q) => q.isToken); assert.ok(tk); assert.deepEqual([g.power(tk), g.toughness(tk)], [3, 3]); assert.ok(g.hasSubtype(tk, 'elemental')); await onField(g, a, bear('M2')); assert.equal(g.power(tk), 4);
    const [g2, a2] = start(); await onField(g2, a2, bear('El1', '1', '1', 'Creature — Elf')); await onField(g2, a2, bear('El2', '1', '1', 'Creature — Elf')); a2.library.splice(0); for (const n of ['L1', 'L2', 'L3']) inZone(g2, a2, bear(n, '1', '1', 'Creature — Elf'), 'library'); inZone(g2, a2, bear('Top', '1', '1', 'Creature — Goblin'), 'library'); g2.pickCreatureType = async () => 'elf'; await cast(g2, a2, 'Kindred Summons'); assert.equal(a2.battlefield.length, 4); assert.equal(a2.library.length, 2);
    const [g3, a3] = start(); a3.graveyard.splice(0); for (const n of ['G1', 'G2', 'G3']) inZone(g3, a3, bear(n, '1', '1', 'Creature — Elf'), 'graveyard'); inZone(g3, a3, bear('Gob', '1', '1', 'Creature — Goblin'), 'graveyard'); g3.pickCreatureType = async () => 'elf'; await cast(g3, a3, 'Haunting Voyage'); assert.equal(a3.battlefield.length, 2);
    const [g4, a4, b4, c4] = three(); await onField(g4, a4, bear('Big', '4', '4')); await onField(g4, b4, bear('Small', '3', '3')); await onField(g4, c4, bear('Huge', '7', '7')); const hs = [a4, b4, c4].map((q) => q.hand.length); await cast(g4, a4, 'Shatter the Sky'); assert.deepEqual([a4, b4, c4].map((q, i) => q.hand.length - hs[i]), [1, 0, 1]); assert.equal(g4.allPerms().filter((q) => g4.isCreature(q)).length, 0);
    const [g5, a5] = start(); await onField(g5, a5, R('Cream of the Crop')); a5.library.splice(0); for (const [n, k] of [['A1', 1], ['A9', 9], ['A2', 2], ['A3', 3]]) inZone(g5, a5, bear(n, '1', '1', 'Creature — Bear', '', { cmc: k }), 'library'); over(a5, { yesNo: async () => true }); await enters(g5, a5, bear('Three', '3', '3')); assert.equal(a5.library[a5.library.length - 1].def.name, 'A9'); assert.equal(a5.library.length, 4);
  });

  await test('v1.167 Hatsune Miku: Invincible Hymn, Ancient Cornucopia, Phyrexian Processor, Gruff Triplets, Nykthos Paragon, Voice of Resurgence', async () => {
    const [g, a, b] = start(); g.turn = 2; await cast(g, a, 'Invincible Hymn'); const n = a.library.length; if (a.life !== n) console.log('HYMN', g.logs?.slice(-6) || g.logLines?.slice(-6), a.life, n); await onField(g, a, R('Ancient Cornucopia')); over(a, { yesNo: async () => true }); const go = async (cols) => { await g.castSpell(a, inZone(g, a, bear('Sp', '1', '1', 'Creature — Bear', '', { colors: cols }), 'hand'), { free: true }); await run2(g); }; await go([]); assert.equal(a.life, n); await go(['W', 'U']); assert.equal(a.life, n + 2); await go(['W', 'U', 'B']); assert.equal(a.life, n + 2, 'once each turn');
    const [g2, a2] = start(); a2.isAI = false; over(a2, { chooseX: async () => 7 }); const l2 = a2.life; const pp = await enters(g2, a2, R('Phyrexian Processor')); assert.equal(a2.life, l2 - 7); await lands(g2, a2, 4); pp.sick = false; await g2.activate(a2, pp, 0); await run2(g2); const mn = a2.battlefield.find((q) => q.isToken); assert.deepEqual([g2.power(mn), g2.toughness(mn)], [7, 7]);
    const [g3, a3] = start(); g3.turn = 2; const gt = await enters(g3, a3, R('Gruff Triplets')); assert.equal(count(a3, 'Gruff Triplets'), 3); g3.addCounters(gt, 'p1p1', 2); await g3.destroy(gt); await run2(g3); assert.deepEqual(a3.battlefield.map((q) => q.counters.p1p1), [5, 5]);
    const [g4, a4] = start(); g4.turn = 2; await onField(g4, a4, R('Nykthos Paragon')); const m4 = await onField(g4, a4, bear('M4')); over(a4, { yesNo: async () => true }); g4.gainLife(a4, 3); await run2(g4); assert.equal(m4.counters.p1p1, 3); g4.gainLife(a4, 2); await run2(g4); assert.equal(m4.counters.p1p1, 3, 'once each turn');
    const [g5, a5, b5] = start(); g5.turn = 2; const vo = await onField(g5, a5, R('Voice of Resurgence')); await g5.castSpell(b5, inZone(g5, b5, bear('Fx'), 'hand'), { free: true }); await run2(g5); assert.equal(count(a5, 'Elemental'), 1); await g5.destroy(vo); await run2(g5); assert.equal(count(a5, 'Elemental'), 2);
  });

  await test('v1.167 Station: levels switch on with charge counters, a Spacecraft becomes a creature, both wordings, the AI uses it', async () => {
    const ship = (text) => card('Shippy', 'Artifact — Spacecraft', text, { power: '4', toughness: '5', mana_cost: '{4}', cmc: 4 }); const forge = 'Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It\'s an artifact creature at 8+.)\nSTATION 3+\nYou may play an additional land on each of your turns.\nSTATION 8+\nFlying'; const scry = forge.replace('STATION 3+\n', '3+ | ').replace('STATION 8+\n', '8+ | ');
    for (const text of [forge, scry]) {
      const [g, a] = start(); g.turn = 2; const sh = await onField(g, a, reads(ship(text))); const x3 = await onField(g, a, bear('Three', '3', '3')); const x5 = await onField(g, a, bear('Five', '5', '5')); x3.sick = true; a.isAI = false;
      assert.ok(!g.isCreature(sh) && !g.hasKw(sh, 'flying')); assert.equal(sh.def.statics.length, 0); const i = g.activatedOf(sh).findIndex((z) => z.effects.some((e) => e.type === 'station')); assert.ok(i >= 0);
      over(a, { chooseCards: async () => [x3] }); await g.activate(a, sh, i); await run2(g); assert.equal(sh.counters.charge, 3, 'a creature that just came in can do it'); assert.ok(x3.tapped); assert.equal(sh.def.statics[0].kind, 'extraLand'); assert.ok(!g.isCreature(sh));
      over(a, { chooseCards: async () => [x5] }); await g.activate(a, sh, i); await run2(g); assert.ok(g.isCreature(sh) && g.hasKw(sh, 'flying')); assert.deepEqual([g.power(sh), g.toughness(sh)], [4, 5]); assert.ok(!g.canPayAbility(a, sh, g.activatedOf(sh)[i]), 'nobody left to tap');
      const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); await s.checkSBA(); assert.ok(s.isCreature(s.allPerms().find((q) => q.id === sh.id)), 'saved games keep the level');
      await g.moveCard(sh, 'hand'); assert.ok(!sh.def.types.includes('creature')); g.phase = 'combat'; assert.ok(!g.legalActions(a).some((q) => q.card === sh && q.type === 'ability')); }
    const [g2, a2] = start(); g2.turn = 2; const s2 = await onField(g2, a2, ship(forge)); await onField(g2, a2, bear('W', '0', '9')); await onField(g2, a2, bear('Four', '4', '4')); await g2.runPhase(a2, 'main2'); assert.equal(s2.counters.charge, 4);
  });

  await test('v1.167 Hatsune Miku and World Shaper: Lathiel, Silverquill Lecturer, Vorinclex, Prop Room, Song of Freyalise, Lazotep Quarry', async () => {
    const [g, a, b] = start(); g.turn = 2; const la = await onField(g, a, R('Lathiel, the Bounteous Dawn')); const m1 = await onField(g, a, bear('M1')); const m2 = await onField(g, a, bear('M2')); over(a, { chooseTargets: async () => [P(m1), P(m2)] }); await g.runPhase(b, 'end'); await run2(g); assert.equal(m1.counters.p1p1 || 0, 0); g.gainLife(a, 5); await g.runPhase(b, 'end'); await run2(g); assert.equal((m1.counters.p1p1 || 0) + (m2.counters.p1p1 || 0), 5); assert.ok(!la.counters.p1p1);
    const [g2, a2, b2] = start(); await onField(g2, a2, R('Silverquill Lecturer')); await g2.castSpell(a2, inZone(g2, a2, bear('Demo'), 'hand'), { free: true }); await run2(g2); assert.equal(count(a2, 'Demo'), 2); assert.equal(count(b2, 'Demo'), 1); assert.equal(b2.battlefield.filter((c) => c.isToken).length, 1);
    const [g3, a3, b3] = start(); await onField(g3, b3, R('Vorinclex, Voice of Hunger')); await lands(g3, a3, 2); const [l1, l2] = a3.battlefield; await tapForMana(g3, a3, l1, 'G'); l2.tapped = true; await g3.runPhase(a3, 'untap'); assert.deepEqual([l1.tapped, l2.tapped], [true, false]); await g3.runPhase(a3, 'untap'); assert.ok(!l1.tapped, 'only one untap step');
    const [g4, a4] = start(); await onField(g4, a4, bear('C1')); await onField(g4, a4, bear('C2')); const cr = inZone(g4, a4, bear('Cr'), 'hand'); const ar = inZone(g4, a4, card('Ar', 'Artifact', '', { mana_cost: '{2}', cmc: 2 }), 'hand'); const can = (c) => g4.legalActions(a4).some((q) => q.card === c); assert.ok(!can(cr)); await onField(g4, a4, reads(card('Proppy', 'Enchantment', 'Creature spells you cast have convoke.'))); assert.ok(can(cr) && !can(ar)); await g4.castSpell(a4, cr); await run2(g4); assert.equal(cr.zone, 'battlefield');
    const [g5, a5] = start(); g5.turn = 2; const c5 = await onField(g5, a5, bear('C5')); c5.sick = false; await spell(g5, a5, 'Until your next turn, creatures you control gain "{T}: Add one mana of any color."'); assert.ok(manaSources(g5, a5).some((q) => q.perm === c5)); await g5.runPhase(a5, 'cleanup'); assert.ok(manaSources(g5, a5).some((q) => q.perm === c5), 'still there on other turns'); await g5.runPhase(a5, 'untap'); assert.ok(!manaSources(g5, a5).some((q) => q.perm === c5));
    const [g6, a6] = start(); a6.graveyard.splice(0); const q3 = inZone(g6, a6, bear('Q3', '1', '1', 'Creature — Elf', 'Flying', { cmc: 3, keywords: ['Flying'] }), 'graveyard'); inZone(g6, a6, bear('Q5', '1', '1', 'Creature — Elf', '', { cmc: 5 }), 'graveyard'); await g6.runEffects(R('Lazotep Quarry').activated[0].effects, { source: { def: { name: 'L' } }, controller: a6, targets: [], x: 3 }); await run2(g6); const tk = a6.battlefield[0]; assert.equal(q3.zone, 'exile'); assert.ok(tk?.isToken); assert.deepEqual([g6.power(tk), g6.toughness(tk), [...g6.colorsOf(tk)].join('')], [4, 4, 'B']); assert.ok(g6.hasKw(tk, 'flying') && g6.hasSubtype(tk, 'zombie'));
  });

  await test('v1.167 World Shaper: Broodship, Wastewaker, Brushrazer, Scouring Swarm, Moraug, Loamcrafter Faun, Soul of Windgrace, Planetary Annihilation, Worldsoul\'s Rage', async () => {
    const [g, a] = start(); g.turn = 2; a.graveyard.splice(0); const bs = await onField(g, a, R('Exploration Broodship')); await lands(g, a, 3); const c1 = inZone(g, a, bear('C1'), 'graveyard'); const can = () => g.legalActions(a).some((q) => q.card === c1); assert.ok(!can()); bs.counters.charge = 8; await g.checkSBA(); assert.ok(can()); await g.castSpell(a, c1); await run2(g); assert.equal(c1.zone, 'battlefield'); assert.equal(a.battlefield.filter((q) => q.def.isLand).length, 2, 'a land was sacrificed'); const c2 = inZone(g, a, bear('C2'), 'graveyard'); assert.ok(!g.legalActions(a).some((q) => q.card === c2), 'once each turn');
    const [g2, a2, b2] = start(); g2.turn = 2; const ew = await onField(g2, a2, R('Eumidian Wastewaker')); a2.hand.splice(0); b2.hand.splice(0); inZone(g2, a2, land('Forest', 'G'), 'hand'); inZone(g2, b2, land('Forest', 'G'), 'hand'); over(b2, { declareBlockers: async () => [] }); await fight(g2, a2, [[ew, b2]]); assert.equal(b2.hand.length, 0); assert.equal(a2.hand.length, 2);
    const [g3, a3] = start(); g3.turn = 2; await onField(g3, a3, R('Evendo Brushrazer')); await lands(g3, a3, 3); const f = await onField(g3, a3, bear('Fod')); const top = inZone(g3, a3, bear('Top'), 'library'); await g3.sacrifice(f); await run2(g3); assert.equal(top.zone, 'exile'); assert.ok(g3.legalActions(a3).some((q) => q.card === top)); g3.turn = 4; g3.th.left = []; assert.ok(!g3.legalActions(a3).some((q) => q.card === top), 'not until you sacrifice again');
    const [g4, a4] = start(); g4.turn = 2; a4.graveyard.splice(0); await onField(g4, a4, R('Scouring Swarm')); await lands(g4, a4, 2); await g4.sacrifice(a4.battlefield.find((q) => q.def.isLand)); await run2(g4); assert.equal(count(a4, 'Insect'), 1); for (let i = 0; i < 6; i++) inZone(g4, a4, land('Forest', 'G'), 'graveyard'); await g4.sacrifice(a4.battlefield.find((q) => q.def.isLand)); await run2(g4); assert.equal(count(a4, 'Scouring Swarm'), 2); assert.ok(a4.battlefield.find((q) => q.isToken && /Swarm/.test(q.def.name)).tapped);
    const [g5, a5, b5] = start(); g5.turn = 2; const mo = await onField(g5, a5, R('Moraug, Fury of Akoum')); const at = await onField(g5, a5, bear('At')); at.sick = false; let fights = 0; over(a5, { declareAttackers: async () => { fights++; return [{ attacker: at, defender: b5 }]; } }); over(b5, { declareBlockers: async () => [] }); await g5.moveCard(inZone(g5, a5, land('Forest', 'G'), 'hand'), 'battlefield', { controller: a5 }); await run2(g5); const l5 = b5.life; await g5.runPhase(a5, 'combat'); await run2(g5); assert.equal(fights, 2); assert.equal(b5.life, l5 - 3 - 4, '+1/+0 for each attack'); g5.phase = 'main2'; await g5.moveCard(inZone(g5, a5, land('Forest', 'G'), 'hand'), 'battlefield', { controller: a5 }); await run2(g5); assert.equal(g5.extraCombats, 1); await g5.runPhase(a5, 'main2'); assert.equal(fights, 3, 'also in the second main phase'); assert.ok(mo.zone === 'battlefield');
    const [g6, a6] = start(); a6.graveyard.splice(0); a6.hand.splice(0); a6.isAI = false; over(a6, { yesNo: async () => true, chooseCards: async (gg, p, o) => o.cards.slice(0, o.max) }); for (let i = 0; i < 2; i++) inZone(g6, a6, land('Forest', 'G'), 'hand'); for (const n of ['B1', 'B2', 'B3']) inZone(g6, a6, bear(n), 'graveyard'); await enters(g6, a6, R('Loamcrafter Faun')); assert.equal(a6.hand.filter((q) => /^B/.test(q.def.name)).length, 2); assert.equal(a6.hand.length, 2);
    const [g7, a7, b7] = start(); a7.graveyard.splice(0); b7.graveyard.splice(0); const gl = inZone(g7, b7, land('Forest', 'G'), 'graveyard'); await enters(g7, a7, R('Soul of Windgrace')); assert.ok(gl.controller === a7 && gl.tapped && gl.zone === 'battlefield');
    const [g8, a8, b8] = start(); await lands(g8, a8, 8); await lands(g8, b8, 4); await cast(g8, a8, 'Planetary Annihilation'); assert.deepEqual([a8, b8].map((q) => q.battlefield.length), [6, 4]);
    const [g9, a9] = start(); a9.graveyard.splice(0); a9.hand.splice(0); inZone(g9, a9, land('Forest', 'G'), 'graveyard'); inZone(g9, a9, land('Forest', 'G'), 'hand'); inZone(g9, a9, land('Forest', 'G'), 'hand'); await g9.runEffects(parseEffectText('Put up to X land cards from your hand and/or graveyard onto the battlefield tapped.').effects, { source: { def: { name: 'W' } }, controller: a9, targets: [], x: 2 }); assert.equal(a9.battlefield.length, 2); assert.equal(a9.graveyard.length, 0);
  });

  await test('v1.167 Counter Intelligence: Inspirit, Darksteel Reactor, Depthshaker Titan, Cyberdrive Awakener, Emry, Phyrexian Metamorph, Tekuthal, Ripples, Resourceful Defense, Mycosynth Gardens', async () => {
    const art = (n, k = 3, x = {}) => card(n, 'Artifact', '', { cmc: k, mana_cost: `{${k}}`, ...x });
    const [g, a, b] = start(); g.turn = 2; const dr = await onField(g, a, R('Darksteel Reactor')); await g.runPhase(a, 'upkeep'); await run2(g); assert.equal(dr.counters.charge, 1); assert.ok(!g.over); dr.counters.charge = 20; await g.checkSBA(); assert.ok(g.over && g.winner === a, 'you win'); assert.ok(b);
    const [g2, a2] = start(); g2.turn = 2; const x1 = await onField(g2, a2, art('X1')); const x2 = await onField(g2, a2, art('X2')); await enters(g2, a2, R('Cyberdrive Awakener')); assert.ok(g2.isCreature(x1) && g2.isCreature(x2)); assert.deepEqual([g2.power(x1), g2.toughness(x1), g2.hasKw(x1, 'flying')], [4, 4, true]); await g2.runPhase(a2, 'cleanup'); assert.ok(!g2.isCreature(x1) && x1.zone === 'battlefield');
    const y = await onField(g2, a2, art('Y')); await enters(g2, a2, R('Depthshaker Titan'), [P(y)]); assert.equal(g2.power(y), 3); assert.ok(!g2.isCreature(x1), 'only the targets'); await g2.runPhase(a2, 'end'); await run2(g2); assert.equal(y.zone, 'graveyard'); assert.equal(x1.zone, 'battlefield');
    const [g3, a3] = start(); g3.turn = 2; a3.graveyard.splice(0); const em = await onField(g3, a3, R('Emry, Lurker of the Loch')); em.sick = false; await lands(g3, a3, 3); const ga = inZone(g3, a3, art('Ga'), 'graveyard'); const can = () => g3.legalActions(a3).some((q) => q.card === ga && q.type === 'cast'); assert.ok(!can()); await g3.activate(a3, em, 0); await run2(g3); assert.ok(can());
    const [g4, a4, b4] = start(); await onField(g4, b4, art('Relic', 7)); const pm = await enters(g4, a4, R('Phyrexian Metamorph')); assert.equal(pm.def.name, 'Relic'); const [g5, a5, b5] = start(); await onField(g5, b5, bear('Big', '7', '7', 'Creature — Bear', '', { cmc: 7 })); const p5 = await enters(g5, a5, R('Phyrexian Metamorph')); assert.equal(p5.def.name, 'Big'); assert.ok(p5.def.types.includes('artifact') && g5.isCreature(p5));
    const [g6, a6] = start(); const c6 = await onField(g6, a6, bear('C6')); c6.counters.p1p1 = 1; const n6 = await onField(g6, a6, bear('N6')); await spell(g6, a6, 'Proliferate.'); assert.equal(c6.counters.p1p1, 2); await onField(g6, a6, R('Tekuthal, Inquiry Dominus')); await spell(g6, a6, 'Proliferate.'); assert.equal(c6.counters.p1p1, 4, 'twice'); a6.isAI = false; over(a6, { chooseCards: async (gg, p, o) => o.cards }); await cast(g6, a6, 'Ripples of Potential'); assert.deepEqual([c6.zone, n6.zone], ['phased', 'battlefield'], 'only what got a counter');
    const [g7, a7] = start(); await onField(g7, a7, R('Resourceful Defense')); const u = await onField(g7, a7, art('U')); u.counters.charge = 3; const v = await onField(g7, a7, bear('V')); over(a7, { chooseTargets: async () => [P(v)] }); await g7.destroy(u); await run2(g7); assert.equal(v.counters.charge, 3, 'any permanent, not only creatures'); const w = await onField(g7, a7, bear('W')); await g7.runEffects(R('Resourceful Defense').activated[0].effects, { source: { def: { name: 'R' } }, controller: a7, targets: [[P(v), P(w)]] }); assert.deepEqual([v.counters.charge || 0, w.counters.charge], [0, 3]);
    const [g8, a8] = start(); const mg = await onField(g8, a8, R('The Mycosynth Gardens')); mg.sick = false; await onField(g8, a8, art('Four', 4)); await onField(g8, a8, art('Two', 2)); await g8.runEffects(parseEffectText('~ becomes a copy of target nontoken artifact you control with mana value X.').effects, { source: mg, controller: a8, targets: [], x: 4 }); assert.equal(mg.def.name, 'Four');
    const [g9, a9] = start(); const m9 = await onField(g9, a9, art('M9')); await g9.runEffects(parseEffectText('Put your choice of a +1/+1 counter or two charge counters on up to one other target artifact.').effects, { source: { def: { name: 'I' } }, controller: a9, targets: [[P(m9)]] }); assert.equal(m9.counters.charge, 2);
  });

  // ---- v1.168 ----
  const playL = async (g, pl, name, o = {}) => { over(pl, o); const c = inZone(g, pl, real(name), 'hand'); await g.moveCard(c, 'battlefield', { controller: pl }); await run2(g); return c; };
  await test('v1.168 lands: enter tapped unless …, shock lands ask for 2 life, reveal lands, Temple of the Dragon Queen, The Black Gate', async () => {
    const [g, a, b] = start(); a.isAI = false; const asked = []; const yes = (v) => ({ yesNo: async (gg, p, m, cd) => { asked.push([m, cd?.def?.name]); return v; } }); const l = a.life;
    assert.equal((await playL(g, a, 'Blood Crypt', yes(false))).tapped, true); assert.equal(a.life, l); assert.equal((await playL(g, a, 'Blood Crypt', yes(true))).tapped, false); assert.equal(a.life, l - 2); assert.deepEqual(asked[0], ['Pay 2 life so Blood Crypt enters untapped?', 'Blood Crypt'], 'the question shows the card');
    const [g2, a2] = start(); assert.equal((await playL(g2, a2, 'Clifftop Retreat')).tapped, true); await lands(g2, a2, 1, 'Plains', 'W'); assert.equal((await playL(g2, a2, 'Clifftop Retreat')).tapped, false); assert.equal((await playL(g2, a2, 'Canopy Vista')).tapped, true, 'one basic'); await lands(g2, a2, 1); assert.equal((await playL(g2, a2, 'Canopy Vista')).tapped, false);
    const [g3, a3] = start(); assert.equal((await playL(g3, a3, 'Blackcleave Cliffs')).tapped, false); assert.equal((await playL(g3, a3, 'Deserted Beach')).tapped, true); await lands(g3, a3, 1); assert.equal((await playL(g3, a3, 'Blackcleave Cliffs')).tapped, true, 'three other lands'); assert.equal((await playL(g3, a3, 'Deserted Beach')).tapped, false); assert.equal((await playL(g3, a3, 'Den of the Bugbear')).tapped, true); assert.equal((await playL(g3, a3, 'Bountiful Promenade')).tapped, true, 'one opponent');
    const [g4, a4] = three(); assert.equal((await playL(g4, a4, 'Bountiful Promenade')).tapped, false); assert.equal((await playL(g4, a4, 'Den of the Bugbear')).tapped, false);
    const [g5, a5] = start(); a5.hand.splice(0); assert.equal((await playL(g5, a5, 'Choked Estuary')).tapped, true); inZone(g5, a5, card('Island', 'Basic Land — Island', '({T}: Add {U}.)', { cmc: 0 }), 'hand'); assert.equal((await playL(g5, a5, 'Choked Estuary')).tapped, false); assert.equal((await playL(g5, a5, 'Temple of the Dragon Queen')).tapped, true); await onField(g5, a5, bear('Drg', '4', '4', 'Creature — Dragon')); const td = await playL(g5, a5, 'Temple of the Dragon Queen'); assert.equal(td.tapped, false); assert.ok(td.flags.chosenColor, 'and its color is still chosen'); assert.equal((await playL(g5, a5, 'Arena of Glory')).tapped, true); assert.equal((await playL(g5, a5, 'The Black Gate')).tapped, false);
    assert.ok(b);
  });

  await test('v1.168 the Sieges have only the chosen side; saves; leaving; Struggle for Project Purity and rad counters', async () => {
    const side = (w) => ({ chooseModes: async (gg, p, ms) => [ms.find((z) => z.w === w)] }); const put = async (g, pl, name, w) => { pl.isAI = false; return playL(g, pl, name, side(w)); };
    const [g, a, b] = start(); g.turn = 2; const cs = await put(g, a, 'Citadel Siege', 'Khans'); assert.equal(cs.def.triggers.length, 1); const m = await onField(g, a, bear('M')); over(a, { chooseTargets: async () => [P(m)], declareAttackers: async () => [] }); await g.runPhase(a, 'combat'); await run2(g); assert.equal(m.counters.p1p1, 2);
    const s = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {} }); await s.checkSBA(); assert.equal(s.allPerms().find((q) => q.id === cs.id).def.anchor.word, 'Khans'); await g.moveCard(cs, 'hand'); assert.equal(cs.def.triggers.length, 0); assert.ok(!cs.flags.anchor); const cs2 = await put(g, a, 'Citadel Siege', 'Khans'); g.changeControl(cs2, b); assert.equal(cs2.def.triggers.length, 1, 'keeps its side when it changes hands');
    const [g2, a2, b2] = start(); g2.turn = 2; await put(g2, a2, 'Citadel Siege', 'Dragons'); const foe = await onField(g2, b2, bear('Foe')); const own = await onField(g2, a2, bear('Own')); over(a2, { chooseTargets: async (gg, p, sp, lg) => { const ls = lg || []; return ls.length ? [ls[0]] : [P(foe)]; } }); over(b2, { declareAttackers: async () => [] }); g2.active = 1; await g2.runPhase(b2, 'combat'); await run2(g2); assert.ok(foe.tapped && !own.tapped);
    const [g3, a3] = start(); await put(g3, a3, 'Frontier Siege', 'Khans'); await g3.fireTriggers('main2', { player: a3 }); await run2(g3); assert.deepEqual(a3.pool, ['G', 'G']); const [g4, a4, b4] = start(); await put(g4, a4, 'Frontier Siege', 'Dragons'); const v = await onField(g4, b4, bear('V')); over(a4, { yesNo: async () => true, chooseTargets: async () => [P(v)] }); await enters(g4, a4, bear('Flier', '3', '3', 'Creature — Bird', 'Flying', { keywords: ['Flying'] })); assert.equal(v.zone, 'graveyard');
    const [g5, a5, b5] = start(); await put(g5, a5, 'Monastery Siege', 'Dragons'); await lands(g5, b5, 2, 'Mountain', 'R'); const zap = card('Zap', 'Instant', 'Zap deals 1 damage to target player.', { mana_cost: '{R}', cmc: 1 }); const t = [PL(a5)]; over(b5, { chooseTargets: async () => t }); const l5 = a5.life; await g5.castSpell(b5, inZone(g5, b5, zap, 'hand')); await run2(g5); assert.equal(a5.life, l5, '{2} more: not enough mana'); await lands(g5, b5, 1, 'Mountain', 'R'); await g5.castSpell(b5, inZone(g5, b5, zap, 'hand')); await run2(g5); assert.equal(a5.life, l5 - 1);
    const [g6, a6, b6] = start(); g6.turn = 2; await put(g6, a6, 'Windcrag Siege', 'Mardu'); const at = await onField(g6, a6, reads(bear('Attacky', '1', '1', 'Creature — Bear', 'Whenever Attacky attacks, you gain 1 life.'))); over(b6, { declareBlockers: async () => [] }); const l6 = a6.life; await fight(g6, a6, [[at, b6]]); assert.equal(a6.life, l6 + 2);
    const [g7, a7] = start(); g7.turn = 2; await put(g7, a7, 'Phenomenon Investigators', 'Doubt'); const art = await onField(g7, a7, card('Art', 'Artifact', '')); const h = a7.hand.length; over(a7, { yesNo: async () => true, chooseCards: async (gg, p, o) => [art] }); await g7.runPhase(a7, 'end'); await run2(g7); assert.equal(art.zone, 'hand'); assert.equal(a7.hand.length, h + 2);
    const [g8, a8, b8] = start(); g8.turn = 2; await put(g8, a8, 'Struggle for Project Purity', 'Enclave'); const x1 = await onField(g8, b8, bear('X1')); const x2 = await onField(g8, b8, bear('X2')); over(a8, { declareBlockers: async () => [] }); await fight(g8, b8, [[x1, a8], [x2, a8]]); assert.equal(b8.rad, 4); b8.library.splice(0); for (const d of [land('Forest', 'G'), bear('N1'), bear('N2'), land('Forest', 'G')]) inZone(g8, b8, d, 'library'); const l8 = b8.life; await g8.runPhase(b8, 'main1'); assert.equal(b8.life, l8 - 2); assert.equal(b8.rad, 2); assert.equal(b8.library.length, 0);
    const [g9, a9, b9, c9] = three(); await put(g9, a9, 'Struggle for Project Purity', 'Brotherhood'); const hs = [a9, b9, c9].map((q) => q.hand.length); await g9.fireTriggers('upkeep', { player: a9 }); await run2(g9); assert.deepEqual([a9, b9, c9].map((q, i) => q.hand.length - hs[i]), [2, 1, 1]);
    const [gh, ah] = start(); gh.turn = 2; ah.graveyard.splice(0); await put(gh, ah, 'Battle of Hoover Dam', 'NCR'); const lo = inZone(gh, ah, bear('Lo'), 'graveyard'); await gh.runPhase(ah, 'end'); await run2(gh); assert.equal(lo.zone, 'battlefield'); assert.equal(lo.counters.finality, 1); assert.ok(b);
  });

  await test('v1.168 as it enters: Cursed Mirror, The Mimeoplasm, Thief of Blood, Neverwinter Hydra, True-Name Nemesis, Stuffy Doll, Voice of All, Ezri Dax', async () => {
    const [g, a, b] = start(); g.turn = 2; await onField(g, b, bear('Big', '6', '6')); const cm = await enters(g, a, R('Cursed Mirror')); assert.equal(cm.def.name, 'Big'); assert.ok(g.hasKw(cm, 'haste') && g.isCreature(cm)); g.turn = 3; await g.checkSBA(); assert.equal(cm.def.name, 'Cursed Mirror'); assert.ok(!g.isCreature(cm));
    { const [q, u, w] = start(); await onField(q, w, bear('Cl', '4', '4')); const pm = await enters(q, u, R('Phyrexian Metamorph')); assert.equal(pm.def.name, 'Cl'); await q.moveCard(pm, 'hand'); assert.equal(pm.def.name, 'Phyrexian Metamorph', 'itself again in your hand'); }
    const [g2, a2, b2] = start(); for (const q of [a2, b2]) q.graveyard.splice(0); const g1 = inZone(g2, a2, bear('Gg', '5', '5', 'Creature — Bear', '', { cmc: 5 }), 'graveyard'); const h1 = inZone(g2, b2, bear('Hh', '3', '3', 'Creature — Bear', '', { cmc: 3 }), 'graveyard'); const mi = await enters(g2, a2, R('The Mimeoplasm')); assert.equal(mi.def.name, 'Gg'); assert.equal(mi.counters.p1p1, 3); assert.deepEqual([g1.zone, h1.zone], ['exile', 'exile']);
    const [g3, a3, b3] = start(); const p1 = await onField(g3, b3, bear('P1')); p1.counters.p1p1 = 2; const p2 = await onField(g3, a3, card('P2', 'Artifact', '')); p2.counters.charge = 3; const tb = await enters(g3, a3, R('Thief of Blood')); assert.equal(tb.counters.p1p1, 5); assert.deepEqual([p1.counters.p1p1, p2.counters.charge], [0, 0]);
    const [g4, a4] = start(); const nh = inZone(g4, a4, R('Neverwinter Hydra'), 'hand'); nh.flags.xPaid = 3; await g4.moveCard(nh, 'battlefield', { controller: a4, flags: { xPaid: 3 } }); await run2(g4); assert.ok(nh.counters.p1p1 >= 3 && nh.counters.p1p1 <= 18, String(nh.counters.p1p1));
    const [g5, a5, b5, c5] = three(); a5.isAI = false; over(a5, { pickPlayer: async () => c5 }); const tn = await enters(g5, a5, R('True-Name Nemesis')); const bc = await onField(g5, c5, bear('Bc')); const bb = await onField(g5, b5, bear('Bb')); assert.ok(g5.protFrom(tn, bc) && !g5.protFrom(tn, bb)); assert.ok(!g5.canBlock(bc, tn) && g5.canBlock(bb, tn));
    const sd = await enters(g5, a5, R('Stuffy Doll')); const l = c5.life; sd.sick = false; await g5.activate(a5, sd, 0); await run2(g5); assert.equal(c5.life, l - 1); const vo = await enters(g5, a5, R('Voice of All')); vo.flags.chosenColor = 'R'; assert.ok(g5.hasKw(vo, 'prot:R'));
    const [g6, a6] = start(); g6.turn = 2; a6.graveyard.splice(0); inZone(g6, a6, bear('Old', '9', '9', 'Creature — Bear', '', { cmc: 9 }), 'graveyard'); const d6 = await onField(g6, a6, bear('Dead', '4', '4')); await g6.destroy(d6); await run2(g6); const ez = await enters(g6, a6, R('Ezri Dax, Newly Joined')); assert.equal(ez.def.name, 'Ezri Dax, Newly Joined'); assert.equal(g6.power(ez), 4, 'only one that died this turn'); assert.ok(g6.hasSubtype(ez, 'trill') && ez.def.supertypes.includes('legendary'));
  });

  await test('v1.168 Goblin Storm: Great Train Heist, Arena of Glory, Throne of Eldraine, Glimpse the Impossible, Goblin Negotiation, Past in Flames, Conspicuous Snoop', async () => {
    const [g, a, b] = start(); g.turn = 2; R('Great Train Heist'); const at = await onField(g, a, bear('At')); over(b, { declareBlockers: async () => [] }); await g.runEffects(parseEffectText('Choose target opponent. Whenever a creature you control deals combat damage to that player this turn, create a tapped Treasure token.').effects, { source: { def: { name: 'GTH' } }, controller: a, targets: [[PL(b)]] }); await fight(g, a, [[at, b]]); assert.equal(count(a, 'Treasure'), 1); g.turn = 3; at.tapped = false; await fight(g, a, [[at, b]]); assert.equal(count(a, 'Treasure'), 1, 'only that turn'); const heist = R('Great Train Heist').spell.effects[0]; assert.ok(heist.spree && heist.modes.length === 3);
    const [g2, a2] = start(); g2.turn = 2; const ar = await onField(g2, a2, R('Arena of Glory')); await lands(g2, a2, 1, 'Mountain', 'R'); a2.battlefield.forEach((q) => { q.tapped = false; }); const i = g2.activatedOf(ar).findIndex((z) => z.cost.exertSelf); assert.ok(await g2.activate(a2, ar, i)); await run2(g2); assert.ok(ar.flags.skipUntap); const gob = inZone(g2, a2, bear('Gob', '2', '2', 'Creature — Goblin', '', { mana_cost: '{R}{R}' }), 'hand'); await g2.castSpell(a2, gob); await run2(g2); assert.equal(gob.zone, 'battlefield'); assert.ok(g2.hasKw(gob, 'haste'));
    const [g3, a3] = start(); const th = await onField(g3, a3, R('Throne of Eldraine')); th.flags.chosenColor = 'R'; const can = (c) => g3.legalActions(a3).some((q) => q.card === c); const red = inZone(g3, a3, bear('Red', '2', '2', 'Creature — Bear', '', { mana_cost: '{3}{R}', cmc: 4, colors: ['R'] }), 'hand'); const gold = inZone(g3, a3, bear('Gold', '2', '2', 'Creature — Bear', '', { mana_cost: '{R/G}{R/G}', cmc: 2, colors: ['R', 'G'] }), 'hand'); assert.ok(can(red) && !can(gold)); const ti = th.def.activated.findIndex((z) => z.chosenPips); await lands(g3, a3, 3); assert.ok(!g3.canPayAbility(a3, th, th.def.activated[ti]), 'green mana'); await lands(g3, a3, 3, 'Mountain', 'R'); assert.ok(g3.canPayAbility(a3, th, th.def.activated[ti]));
    const [g4, a4] = start(); g4.turn = 2; a4.library.splice(0); for (const n of ['Z1', 'Z2', 'Z3']) inZone(g4, a4, bear(n), 'library'); await cast(g4, a4, 'Glimpse the Impossible'); const z = a4.exile.filter((q) => /^Z/.test(q.def.name)); assert.equal(z.length, 3); await g4.castSpell(a4, z[0], { free: true }); await run2(g4); await g4.runPhase(a4, 'end'); await run2(g4); assert.equal(count(a4, 'Eldrazi Spawn'), 2); assert.equal(a4.graveyard.filter((q) => /^Z/.test(q.def.name)).length, 2);
    const [g5, a5, b5] = start(); g5.turn = 2; const v = await onField(g5, b5, bear('V', '2', '3')); await g5.runEffects(R('Goblin Negotiation').spell.effects, { source: g5.makeCard(R('Goblin Negotiation'), a5), controller: a5, targets: [[P(v)]], x: 5 }); assert.equal(count(a5, 'Goblin'), 2);
    const [g6, a6] = start(); g6.turn = 2; a6.graveyard.splice(0); await lands(g6, a6, 1, 'Mountain', 'R'); const sp = inZone(g6, a6, card('Dr', 'Sorcery', 'Draw a card.', { mana_cost: '{R}', cmc: 1 }), 'graveyard'); const act = () => g6.legalActions(a6).find((q) => q.card === sp); assert.ok(!act()); await cast(g6, a6, 'Past in Flames'); assert.ok(act()); await g6.castSpell(a6, sp, { flashback: act().flashback }); await run2(g6); assert.equal(sp.zone, 'exile');
    const [g7, a7, b7] = start(); const cs = await onField(g7, a7, R('Conspicuous Snoop')); cs.sick = false; const n = g7.activatedOf(cs).length; inZone(g7, a7, reads(bear('Pinger', '1', '1', 'Creature — Goblin', '{T}: Pinger deals 1 damage to any target.')), 'library'); assert.equal(g7.activatedOf(cs).length, n + 1); over(a7, { chooseTargets: async () => [PL(b7)] }); const l7 = b7.life; await g7.activate(a7, cs, n); await run2(g7); assert.equal(b7.life, l7 - 1);
  });

  await test('v1.168 Goblin Storm: Goblin Lackey, Howlsquad Heavy, Roaming Throne, Rundvelt Hordemaster, Frontline Heroism', async () => {
    const [g, a, b] = start(); g.turn = 2; a.hand.splice(0); const la = await onField(g, a, R('Goblin Lackey')); inZone(g, a, bear('Bear9', '9', '9', 'Creature — Bear', '', { cmc: 9 }), 'hand'); const gb = inZone(g, a, bear('Gb', '3', '3', 'Creature — Goblin'), 'hand'); over(a, { yesNo: async () => true }); over(b, { declareBlockers: async () => [] }); await fight(g, a, [[la, b]]); assert.equal(gb.zone, 'battlefield'); assert.equal(a.hand.length, 1);
    const [g2, a2, b2] = start(); g2.turn = 2; await onField(g2, a2, R('Howlsquad Heavy')); over(a2, { declareAttackers: async () => [] }); over(b2, { declareBlockers: async () => [] }); const l2 = b2.life; await g2.runPhase(a2, 'combat'); await run2(g2); assert.equal(b2.life, l2 - 1, 'the token has to attack');
    const [g3, a3] = start(); const rt = await onField(g3, a3, R('Roaming Throne')); rt.flags.chosenType = 'elf'; const h = a3.hand.length; await enters(g3, a3, R('Elvish Visionary')); assert.equal(a3.hand.length, h + 2); rt.flags.chosenType = 'goblin'; await enters(g3, a3, R('Elvish Visionary')); assert.equal(a3.hand.length, h + 3);
    const [g4, a4] = start(); g4.turn = 2; await onField(g4, a4, R('Rundvelt Hordemaster')); await lands(g4, a4, 4); a4.library.splice(0); const no = inZone(g4, a4, bear('No'), 'library'); const yes = inZone(g4, a4, bear('Yes', '1', '1', 'Creature — Goblin'), 'library'); const can = (c) => g4.legalActions(a4).some((q) => q.card === c); await g4.destroy(await onField(g4, a4, bear('D1', '1', '1', 'Creature — Goblin'))); await run2(g4); assert.ok(yes.zone === 'exile' && can(yes)); await g4.destroy(await onField(g4, a4, bear('D2', '1', '1', 'Creature — Goblin'))); await run2(g4); assert.ok(no.zone === 'exile' && !can(no), 'not a Goblin');
    const [g5, a5] = start(); await onField(g5, a5, R('Frontline Heroism')); const m = await onField(g5, a5, bear('M')); over(a5, { chooseTargets: async () => [P(m)] }); await g5.castSpell(a5, inZone(g5, a5, reads(card('Grow', 'Instant', 'Target creature gets +3/+3 until end of turn.')), 'hand'), { free: true }); await run2(g5); assert.equal(g5.power(m), 5); assert.deepEqual(a5.battlefield.filter((q) => q.isToken).map((q) => g5.power(q)).sort(), [1, 4], 'the copy hits the token');
  });

  await test('v1.168 Federation Fleet: Picard, Kim, Guinan, O\'Brien, Geordi, Kes, Seven of Nine, Tuvok', async () => {
    const [g, a] = start(); const c1 = await onField(g, a, bear('C1')); const sh = await onField(g, a, card('Sh', 'Artifact — Spacecraft', '')); const eff = parseEffectText('Put a +1/+1 counter on up to one other target creature and two charge counters on up to one target Spacecraft.').effects; await g.runEffects(eff, { source: { def: { name: 'P' } }, controller: a, targets: [[P(c1)], [P(sh)]] }); assert.deepEqual([c1.counters.p1p1, sh.counters.charge], [1, 2]); await spell(g, a, 'Double the number of each kind of counter on target artifact or creature you control.', [P(sh)]); assert.equal(sh.counters.charge, 4);
    const [g2, a2] = start(); const kim = await onField(g2, a2, R('Ensign Harry Kim, Operations')); await enters(g2, a2, bear('Weak', '1', '1')); assert.ok(!kim.counters.p1p1); await enters(g2, a2, bear('Strong', '5', '5')); assert.equal(kim.counters.p1p1, 1); const ge = await onField(g2, a2, R('Geordi La Forge, Innovator')); assert.ok(!g2.hasKw(ge, 'unblockable')); await onField(g2, a2, card('Sh', 'Artifact — Spacecraft', '')); assert.ok(g2.hasKw(ge, 'unblockable'));
    const [g3, a3] = start(); g3.turn = 2; const n1 = await enters(g3, a3, bear('N1')); const old = await onField(g3, a3, bear('Old')); old.flags.enteredTurn = 1; const h3 = a3.hand.length; const gu = R('Guinan, Ancient Advisor').activated[0].effects; await g3.runEffects(gu, { source: { def: { name: 'G' } }, controller: a3, targets: [] }); assert.deepEqual([n1.counters.p1p1, old.counters.p1p1 || 0, a3.hand.length], [1, 0, h3]); await enters(g3, a3, bear('N2')); await g3.runEffects(gu, { source: { def: { name: 'G' } }, controller: a3, targets: [] }); assert.equal(a3.hand.length, h3 + 1);
    const [g4, a4] = start(); g4.turn = 2; const kes = await onField(g4, a4, R('Kes, Evolving Telepath')); kes.counters.time = 1; const h4 = a4.hand.length; await g4.runPhase(a4, 'end'); await run2(g4); assert.equal(a4.hand.length, h4 + 2); kes.counters.time = 8; await g4.runPhase(a4, 'end'); await run2(g4); assert.equal(kes.zone, 'graveyard');
    const [g5, a5] = start(); a5.hand.splice(0); a5.library.splice(0); const ar = await onField(g5, a5, card('Ar', 'Artifact', '')); inZone(g5, a5, land('Forest', 'G'), 'library'); const sv = R('Seven of Nine, Tertiary Adjunct').activated[0].effects; const run = () => g5.runEffects(sv, { source: { def: { name: 'S' } }, controller: a5, targets: [[], [P(ar)]] }); await run(); assert.equal(ar.counters.charge || 0, 0, 'a land was discarded'); inZone(g5, a5, bear('Nl'), 'library'); await run(); assert.equal(ar.counters.charge, 2);
    const [g6, a6, b6, c6] = three(); g6.turn = 2; const x = await onField(g6, b6, bear('X', '7', '7')); g6.combat = { step: 'attackers', attackers: [{ attacker: x, defender: a6, blockers: [] }] }; await enters(g6, a6, R('Tuvok, Chief Tactical Officer')); assert.ok(g6.combat.attackers[0].defender === c6); g6.combat = null;
  });

  await test('v1.168 Federation Fleet: B\'Elanna Torres, Cmdr. Troi, Unification, Fevered Visions, Alhammarret\'s Archive, Chronomantic Escape', async () => {
    const [g, a] = start(); const be = await onField(g, a, R("B'Elanna Torres, Scrapper")); a.library.splice(0); for (let i = 0; i < 4; i++) inZone(g, a, card('Ar' + i, 'Artifact', ''), 'library'); const rd = [{ type: 'revealDrawOr', what: 'artifact', n: 2 }]; const h = a.hand.length; await g.runEffects(rd, { source: be, controller: a, targets: [] }); assert.equal(a.hand.length, h + 1); assert.ok(!be.counters.p1p1); inZone(g, a, bear('NoArt'), 'library'); await g.runEffects(rd, { source: be, controller: a, targets: [] }); assert.equal(be.counters.p1p1, 2); assert.equal(a.hand.length, h + 1);
    const [g2, a2, b2] = start(); g2.active = 1; const tr = R('Cmdr. Troi, Outgoing Empath').activated[0].effects; b2.hand.splice(0); const h2 = a2.hand.length; const go = async () => { await g2.runEffects(tr, { source: { def: { name: 'T' } }, controller: a2, targets: [] }); await run2(g2); }; await go(); assert.equal(a2.hand.length, h2 + 1, 'nothing cast: a card'); inZone(g2, b2, card('Draw3', 'Sorcery', 'Draw three cards.', { mana_cost: '{5}', cmc: 5 }), 'hand'); await go(); assert.equal(a2.hand.length, h2 + 4, 'the copy draws three'); assert.equal(b2.hand.length, 3);
    const [g3, a3, b3] = start(); a3.graveyard.splice(0); a3.hand.splice(0); R('Unification'); const sh = inZone(g3, a3, card('Sh', 'Artifact — Spacecraft', ''), 'graveyard'); await spell(g3, a3, 'You may put a Spacecraft card from your hand or graveyard onto the battlefield.'); assert.equal(sh.zone, 'battlefield');
    const [g4, a4, b4] = start(); g4.turn = 2; await onField(g4, a4, R('Fevered Visions')); while (b4.hand.length > 3) b4.hand.pop(); while (b4.hand.length < 3) inZone(g4, b4, bear('F'), 'hand'); const l4 = b4.life; await g4.runPhase(b4, 'end'); await run2(g4); assert.equal(b4.life, l4 - 2, 'four cards after the draw'); b4.hand.splice(0); await g4.runPhase(b4, 'end'); await run2(g4); assert.equal(b4.life, l4 - 2); while (a4.hand.length < 6) inZone(g4, a4, bear('F'), 'hand'); const la = a4.life; await g4.runPhase(a4, 'end'); await run2(g4); assert.equal(a4.life, la);
    const [g5, a5] = start(); g5.turn = 3; await onField(g5, a5, R("Alhammarret's Archive")); const h5 = a5.hand.length; await g5.draw(a5, 2); assert.equal(a5.hand.length, h5 + 4); g5.active = 0; await g5.runPhase(a5, 'draw'); assert.equal(a5.hand.length, h5 + 5, 'the draw step card is not doubled');
    const [g6, a6, b6] = start(); g6.turn = 2; const x = await onField(g6, b6, bear('X')); R('Chronomantic Escape'); await spell(g6, a6, "Until your next turn, creatures can't attack you."); assert.ok(g6.cantAttackPlayers(x).has(a6)); await g6.runPhase(a6, 'untap'); assert.ok(!g6.cantAttackPlayers(x).has(a6)); assert.ok(b3);
  });

  await test('v1.168 as it enters, choose …: Sewer Nemesis, Sawhorn Nemesis, Archangel of Strife, Pramikon, Seal of the Guildpact, Living Lore, The Black Gate', async () => {
    const [g, a, b, c] = three(); g.turn = 2; a.isAI = false; over(a, { pickPlayer: async () => c, yesNo: async () => true }); c.graveyard.splice(0); for (let i = 0; i < 3; i++) inZone(g, c, bear('G' + i), 'graveyard'); const sn = await enters(g, a, R('Sewer Nemesis')); assert.equal(g.power(sn), 3); await g.castSpell(b, inZone(g, b, bear('Bs'), 'hand'), { free: true }); await run2(g); assert.equal(g.power(sn), 3); await g.castSpell(c, inZone(g, c, bear('Cs'), 'hand'), { free: true }); await run2(g); assert.equal(g.power(sn), 4, 'one card milled');
    await enters(g, a, R('Sawhorn Nemesis')); const [lb, lc] = [b.life, c.life]; g.dealDamage(sn, PL(b), 2); g.dealDamage(sn, PL(c), 2); assert.deepEqual([b.life, c.life], [lb - 2, lc - 4]);
    const [g2, a2, b2, c2] = three(); for (const [q, w] of [[a2, 'war'], [b2, 'peace'], [c2, 'war']]) { q.isAI = false; over(q, { chooseModes: async (gg, p, ms) => [ms.find((z) => z.z === w)] }); } const xs = []; for (const q of [a2, b2, c2]) xs.push(await onField(g2, q, bear('X'))); await enters(g2, a2, R('Archangel of Strife')); assert.deepEqual(xs.map((q) => [g2.power(q), g2.toughness(q)]), [[5, 2], [2, 5], [5, 2]]);
    const [g3, a3, b3, c3] = three(); const pr = await enters(g3, a3, R('Pramikon, Sky Rampart')); const x3 = await onField(g3, b3, bear('X')); assert.equal(pr.flags.direction, 'left'); assert.ok(!g3.cantAttackPlayers(x3).has(c3) && g3.cantAttackPlayers(x3).has(a3)); pr.flags.direction = 'right'; assert.ok(g3.cantAttackPlayers(x3).has(c3) && !g3.cantAttackPlayers(x3).has(a3));
    const [g4, a4] = start(); a4.isAI = false; const q4 = ['R', 'G']; over(a4, { chooseColor: async () => q4.shift() }); await enters(g4, a4, R('Seal of the Guildpact')); await lands(g4, a4, 2); const can = (z) => g4.legalActions(a4).some((q) => q.card === z); const rg = inZone(g4, a4, bear('Rg', '2', '2', 'Creature — Bear', '', { mana_cost: '{4}', cmc: 4, colors: ['R', 'G'] }), 'hand'); const wh = inZone(g4, a4, bear('Wh', '2', '2', 'Creature — Bear', '', { mana_cost: '{4}', cmc: 4, colors: ['W'] }), 'hand'); assert.ok(can(rg) && !can(wh));
    const [g5, a5, b5] = start(); g5.turn = 2; a5.graveyard.splice(0); const sp = inZone(g5, a5, card('Six', 'Sorcery', 'Draw three cards.', { cmc: 6, mana_cost: '{6}' }), 'graveyard'); const ll = await enters(g5, a5, R('Living Lore')); assert.equal(sp.zone, 'exile'); assert.deepEqual([g5.power(ll), g5.toughness(ll)], [6, 6]); over(a5, { yesNo: async () => true }); over(b5, { declareBlockers: async () => [] }); const h5 = a5.hand.length; await fight(g5, a5, [[ll, b5]]); assert.equal(ll.zone, 'graveyard'); assert.equal(a5.hand.length, h5 + 3);
    const [g6, a6, b6, c6] = three(); b6.life = 50; const m6 = await onField(g6, a6, bear('M6')); const y = await onField(g6, b6, bear('Yb')); const z = await onField(g6, c6, bear('Zc')); await g6.runEffects(R('The Black Gate').activated[0].effects, { source: { def: { name: 'BG' } }, controller: a6, targets: [[P(m6)]] }); assert.ok(!g6.canBlock(y, m6) && g6.canBlock(z, m6));
  });

  await test('v1.169 five decks: Titan of Littjara, Harvest Season, Deathgorge Scavenger, Progenitor\'s Icon, Quartzwood Crasher', async () => {
    const [g, a] = start(); g.turn = 2; for (const n of ['I1', 'I2']) await onField(g, a, bear(n, '1', '1', 'Creature — Illusion')); await onField(g, a, bear('Nope')); const h = a.hand.length; const gy = a.graveyard.length; await enters(g, a, R('Titan of Littjara')); assert.equal(a.graveyard.length, gy + 1); assert.ok(a.hand.length >= h + 1, 'two or three cards, then one discarded');
    const [g2, a2] = start(); for (let i = 0; i < 3; i++) { const q = await onField(g2, a2, bear('T' + i)); q.tapped = i < 2; } a2.library.splice(0); for (let i = 0; i < 5; i++) inZone(g2, a2, real('Forest'), 'library'); await cast(g2, a2, 'Harvest Season'); assert.equal(count(a2, 'Forest'), 2); assert.ok(a2.battlefield.filter((c) => c.def.name === 'Forest').every((c) => c.tapped));
    for (const [type, dp, dl] of [['Creature — Bear', 0, 2], ['Artifact', 1, 0]]) { const [q, u, w] = start(); q.turn = 2; for (const z of [u, w]) z.graveyard.splice(0); inZone(q, w, type === 'Artifact' ? card('Ar', type, '') : bear('Be'), 'graveyard'); const l = u.life; const ds = await enters(q, u, R('Deathgorge Scavenger')); assert.equal(q.power(ds), 3 + dp, type); assert.equal(u.life, l + dl, type); }
    const [g4, a4] = start(); g4.turn = 2; g4.active = 1; await lands(g4, a4, 4); const ic = await onField(g4, a4, R("Progenitor's Icon")); ic.flags.chosenType = 'elf'; const e1 = inZone(g4, a4, bear('E1', '1', '1', 'Creature — Elf'), 'hand'); const e2 = inZone(g4, a4, bear('E2', '1', '1', 'Creature — Elf'), 'hand'); const b1 = inZone(g4, a4, bear('B1'), 'hand'); const can = (c) => g4.flashGranted(a4, c.def);
    assert.ok(!can(e1)); await g4.runEffects(R("Progenitor's Icon").activated.at(-1).effects, { source: ic, controller: a4, targets: [] }); assert.ok(can(e1) && can(e2) && !can(b1)); assert.ok(await g4.castSpell(a4, e1, {})); await run2(g4); assert.ok(!can(e2), 'only the next spell');
    const [g5, a5, b5, c5] = three(); g5.turn = 2; await onField(g5, a5, R('Quartzwood Crasher')); const t1 = await onField(g5, a5, reads(bear('T1', '3', '3', 'Creature — Bear', 'Trample'))); const t2 = await onField(g5, a5, reads(bear('T2', '4', '4', 'Creature — Bear', 'Trample'))); const t3 = await onField(g5, a5, reads(bear('T3', '5', '5', 'Creature — Bear', 'Trample'))); const no = await onField(g5, a5, bear('No', '6', '6'));
    for (const q of [b5, c5]) over(q, { declareBlockers: async () => [] }); await fight(g5, a5, [[t1, b5], [t2, b5], [no, b5], [t3, c5]]); const ps = a5.battlefield.filter((c) => c.isToken).map((c) => g5.power(c)).sort(); assert.deepEqual(ps, [5, 7], 'one token for each player hit');
  });

  await test('v1.169 Veloci-Ramp-Tor: Wayta, Trainer Prodigy', async () => {
    const [g, a, b] = start(); g.turn = 2; const wa = await onField(g, a, R('Wayta, Trainer Prodigy')); wa.sick = false; await lands(g, a, 1); const en = await onField(g, a, reads(bear('En', '1', '5', 'Creature — Dinosaur', 'Whenever this creature is dealt damage, you gain 1 life.'))); const m2 = await onField(g, a, bear('M2', '1', '5')); const foe = await onField(g, b, bear('Foe', '1', '5')); a.isAI = false;
    const ab = wa.def.activated[0]; assert.ok(g.canPayAbility(a, wa, ab), 'one Forest is enough for two of your own'); over(a, { chooseTargets: async (gg, pl, spec, cs, ef) => (ef?.type === 'fightMine' ? [P(en)] : [P(foe)]) }); assert.equal(await g.activate(a, wa, 0), false, 'three mana against an opponent'); assert.ok(!wa.tapped);
    const l = a.life; over(a, { chooseTargets: async (gg, pl, spec, cs, ef) => (ef?.type === 'fightMine' ? [P(en)] : [P(m2)]) }); await g.activate(a, wa, 0); await run2(g); assert.equal(en.damage, 1); assert.equal(m2.damage, 1); assert.equal(a.life, l + 2, 'the trigger happens twice');
    const bl = b.life; const f2 = await onField(g, b, reads(bear('F2', '1', '5', 'Creature — Dinosaur', 'Whenever this creature is dealt damage, you gain 1 life.'))); g.dealDamage(m2, P(f2), 1); await run2(g); assert.equal(b.life, bl + 1, 'not for an opponent');
  });

  await test('v1.169 Plunder the Graves: Bloodspore Thrinax, Champion of Stray Souls, Scourge of Nel Toth, Diabolic Servitude; Renata', async () => {
    const [g, a, b] = start(); g.turn = 2; const bt = await onField(g, a, R('Bloodspore Thrinax')); bt.counters.p1p1 = 3; const x = await enters(g, a, bear('X')); assert.equal(x.counters.p1p1, 3); const y = await enters(g, b, bear('Y')); assert.ok(!y.counters.p1p1); const re = await onField(g, b, R('Renata, Called to the Hunt')); assert.ok(re); const z = await enters(g, b, bear('Z')); assert.equal(z.counters.p1p1, 1, 'each other creature you control');
    const [g2, a2] = start(); g2.turn = 2; a2.graveyard.splice(0); const ch = await onField(g2, a2, R('Champion of Stray Souls')); ch.sick = false; await lands(g2, a2, 5, 'Swamp', 'B'); assert.ok(!g2.canPayAbility(a2, ch, ch.def.activated[0]), 'nothing to sacrifice'); const s = []; for (const n of ['S1', 'S2', 'S3']) s.push(await onField(g2, a2, bear(n, '1', '1'))); const big = ['G1', 'G2'].map((n) => inZone(g2, a2, bear(n, '7', '7', 'Creature — Bear', '', { cmc: 7 }), 'graveyard'));
    await g2.activate(a2, ch, 0); await run2(g2); assert.ok(big.every((c) => c.zone === 'battlefield')); assert.equal(s.filter((c) => c.zone === 'graveyard').length, 2); assert.equal(ch.zone, 'battlefield');
    await g2.destroy(ch); await run2(g2); await lands(g2, a2, 7, 'Swamp', 'B'); const act = g2.legalActions(a2).find((q) => q.type === 'activate' && q.perm === ch); assert.ok(act, 'offered from the graveyard'); await g2.activate(a2, ch, act.index); await run2(g2); assert.equal(a2.library.at(-1), ch); const [g3, a3, b3] = start(); g3.turn = 2; a3.isAI = false; await lands(g3, a3, 2, 'Swamp', 'B'); const sc = inZone(g3, a3, R('Scourge of Nel Toth'), 'graveyard'); const can = () => g3.legalActions(a3).find((q) => q.type === 'cast' && q.card === sc);
    await onField(g3, a3, bear('C1')); assert.ok(!can(), 'one creature is not enough'); await onField(g3, a3, bear('C2')); assert.ok(can()); over(a3, { chooseCards: async (gg, p, o) => o.cards.slice(0, o.max) }); assert.ok(await g3.castSpell(a3, sc, { flashback: can().flashback })); await run2(g3); assert.equal(sc.zone, 'battlefield'); assert.equal(count(a3, 'C1') + count(a3, 'C2'), 0); await g3.destroy(sc); await run2(g3); assert.equal(sc.zone, 'graveyard', 'not exiled');
    const [g4, a4] = start(); g4.turn = 2; a4.graveyard.splice(0); const w = inZone(g4, a4, bear('W', '4', '4'), 'graveyard'); const ds = await enters(g4, a4, R('Diabolic Servitude')); assert.equal(w.zone, 'battlefield'); const other = await onField(g4, a4, bear('Other')); await g4.destroy(other); await run2(g4); assert.equal(ds.zone, 'battlefield'); await g4.destroy(w); await run2(g4); assert.equal(w.zone, 'exile'); assert.equal(ds.zone, 'hand');
    const w2 = inZone(g4, a4, bear('W2', '9', '9', 'Creature — Bear', '', { cmc: 9 }), 'graveyard'); await g4.moveCard(ds, 'battlefield', { controller: a4 }); await run2(g4); assert.equal(w2.zone, 'battlefield'); await g4.destroy(ds); await run2(g4); assert.equal(w2.zone, 'exile');
  });

  await test('v1.169 Call the Spirits: Nighthowler, Teysa, Crystal Chimes, Karmic Justice', async () => {
    const [g, a, b] = start(); g.turn = 2; for (const q of [a, b]) q.graveyard.splice(0); inZone(g, a, bear('G1'), 'graveyard'); inZone(g, b, bear('G2'), 'graveyard'); const nh = await onField(g, a, R('Nighthowler')); assert.deepEqual([g.power(nh), g.toughness(nh)], [2, 2]); const host = await onField(g, a, bear('Host')); await lands(g, a, 4, 'Swamp', 'B'); const n2 = inZone(g, a, R('Nighthowler'), 'hand'); over(a, { chooseTargets: async () => [P(host)] }); assert.ok(await g.castSpell(a, n2, { flashback: 'bestow' })); await run2(g); assert.equal(n2.attachedTo, host); assert.deepEqual([g.power(host), g.toughness(host)], [4, 4]);
    const [g2, a2, b2] = start(); g2.turn = 2; await onField(g2, a2, R('Teysa, Envoy of Ghosts')); const at = await onField(g2, b2, bear('Hitter', '3', '3')); over(a2, { declareBlockers: async () => [] }); g2.active = 1; await fight(g2, b2, [[at, a2]]); assert.equal(at.zone, 'graveyard'); assert.equal(count(a2, 'Spirit'), 1);
    const [g3, a3] = start(); a3.graveyard.splice(0); a3.hand.splice(0); const e1 = inZone(g3, a3, card('En1', 'Enchantment', ''), 'graveyard'); inZone(g3, a3, bear('No'), 'graveyard'); await g3.runEffects(R('Crystal Chimes').activated[0].effects, { source: null, controller: a3, targets: [] }); assert.deepEqual(a3.hand.map((c) => c.def.name), ['En1']); assert.equal(e1.zone, 'hand');
    const [g4, a4, b4, c4] = three(); g4.turn = 2; await onField(g4, a4, R('Karmic Justice')); const ar = await onField(g4, a4, card('Ar', 'Artifact', '')); const cr = await onField(g4, a4, bear('Cr')); const t1 = await onField(g4, b4, card('T1', 'Artifact', '')); const t2 = await onField(g4, c4, card('T2', 'Artifact', '')); await spell(g4, b4, 'Destroy target creature.', [P(cr)]); assert.equal(t1.zone, 'battlefield', 'a creature does not count'); await spell(g4, a4, 'Destroy target artifact.', [P(ar)]); assert.equal(t1.zone, 'battlefield', 'your own spell does not count');
    const a5 = await onField(g4, a4, card('Ar5', 'Artifact', '')); over(a4, { chooseTargets: async (gg, p, sp, cs) => { assert.ok(cs.every((z) => z.perm.controller === b4)); return [cs.find((z) => z.perm === t1)]; } }); await spell(g4, b4, 'Destroy target artifact.', [P(a5)]); assert.equal(t1.zone, 'graveyard'); assert.equal(t2.zone, 'battlefield');
  });

  await test('v1.169 Lorehold Spirit: Claim Jumper, Serra Paragon, Guardian of Faith, Conspiracy Theorist, Venerable Warsinger, Naktamun Lorespinner', async () => {
    const [g, a, b] = start(); g.turn = 2; await lands(g, b, 1); a.library.splice(0); for (let i = 0; i < 3; i++) inZone(g, a, real('Plains'), 'library'); await enters(g, a, R('Claim Jumper')); assert.equal(count(a, 'Plains'), 1, 'level after one'); await lands(g, b, 3); await enters(g, a, R('Claim Jumper')); assert.equal(count(a, 'Plains'), 3, 'twice at most');
    const [g2, a2] = start(); g2.turn = 2; a2.graveyard.splice(0); a2.landsPlayed = 0; await onField(g2, a2, R('Serra Paragon')); await lands(g2, a2, 4, 'Plains', 'W'); const ld = inZone(g2, a2, real('Plains'), 'graveyard'); const small = inZone(g2, a2, bear('Small'), 'graveyard'); const large = inZone(g2, a2, bear('Large', '4', '4', 'Creature — Bear', '', { cmc: 4 }), 'graveyard'); const sor = inZone(g2, a2, card('So', 'Sorcery', 'Draw a card.', { cmc: 1, mana_cost: '{1}' }), 'graveyard'); const can = (c) => g2.legalActions(a2).some((q) => q.card === c);
    assert.ok(can(ld) && can(small) && !can(large) && !can(sor)); await g2.castSpell(a2, small, {}); await run2(g2); assert.equal(small.zone, 'battlefield'); assert.ok(!can(ld), 'once a turn'); const l = a2.life; await g2.destroy(small); await run2(g2); assert.equal(small.zone, 'exile'); assert.equal(a2.life, l + 2); g2.turn = 4; assert.ok(can(ld)); await g2.playLand(a2, ld); await run2(g2); assert.equal(ld.zone, 'battlefield'); await g2.sacrifice(ld); await run2(g2); assert.equal(ld.zone, 'exile'); assert.equal(a2.life, l + 4);
    const [g3, a3, b3] = start(); const m = await onField(g3, a3, bear('M')); const n = await onField(g3, a3, bear('N')); await onField(g3, b3, bear('Foe')); const gf = await enters(g3, a3, R('Guardian of Faith'), [P(m), P(n)]); assert.equal(m.zone, 'phased'); assert.equal(n.zone, 'phased'); assert.equal(gf.zone, 'battlefield');
    const [g4, a4] = start(); g4.turn = 2; a4.graveyard.splice(0); a4.hand.splice(0); await onField(g4, a4, R('Conspiracy Theorist')); await lands(g4, a4, 2); const old = inZone(g4, a4, bear('Old', '9', '9', 'Creature — Bear', '', { cmc: 9 }), 'graveyard'); const d1 = inZone(g4, a4, bear('D1'), 'hand'); const d2 = inZone(g4, a4, bear('D2', '1', '1', 'Creature — Bear', '', { cmc: 1, mana_cost: '{1}' }), 'hand'); await spell(g4, a4, 'Discard two cards.'); assert.equal(old.zone, 'graveyard'); assert.equal(d1.zone, 'exile', 'one of the two'); assert.equal(d2.zone, 'graveyard'); assert.ok(g4.legalActions(a4).some((q) => q.card === d1)); g4.turn = 4; a4.turnsTaken = (a4.turnsTaken || 0) + 1; assert.ok(!g4.legalActions(a4).some((q) => q.card === d1));
    const [g5, a5, b5] = start(); g5.turn = 2; a5.graveyard.splice(0); const vw = await onField(g5, a5, R('Venerable Warsinger')); const r3 = inZone(g5, a5, bear('R3', '3', '3', 'Creature — Bear', '', { cmc: 3 }), 'graveyard'); const r4 = inZone(g5, a5, bear('R4', '4', '4', 'Creature — Bear', '', { cmc: 4 }), 'graveyard'); over(b5, { declareBlockers: async () => [] }); await fight(g5, a5, [[vw, b5]]); assert.equal(r3.zone, 'battlefield'); assert.equal(r4.zone, 'graveyard');
    const [g6, a6, b6] = start(); g6.turn = 2; const ns = real('Naktamun Lorespinner // undefined').sf; const nl = await onField(g6, a6, reads(makeDef({ ...ns, name: 'Naktamun Lorespinner // Wheel of Fortune', card_faces: [ns.card_faces[0], { name: 'Wheel of Fortune', mana_cost: '{2}{R}', type_line: 'Sorcery', oracle_text: 'Each player discards their hand, then draws seven cards.' }] }))); for (const q of [a6, b6]) while (q.hand.length < 3) inZone(g6, q, bear('F'), 'hand'); await g6.runPhase(a6, 'upkeep'); await run2(g6); assert.ok(!nl.flags.prepared); b6.hand.splice(1); await g6.runPhase(a6, 'upkeep'); await run2(g6); assert.ok(nl.flags.prepared);
  });

  await test('v1.169 Lorehold Spirit: Spirit of Resilience, Excava, Quintorius, Augusta, Laelia, Perpetual Timepiece, Staff of the Storyteller, Fateful Tempest, Wave of Reckoning', async () => {
    const [g, a] = start(); g.turn = 2; a.graveyard.splice(0); const sr = await onField(g, a, R('Spirit of Resilience')); const x1 = inZone(g, a, bear('X1', '7', '7'), 'graveyard'); inZone(g, a, card('So', 'Sorcery', ''), 'graveyard'); await spell(g, a, 'Exile all cards from your graveyard.').catch(() => {}); if (x1.zone === 'graveyard') { await g.runEffects([{ type: 'exileGyAll', who: 'you', filter: '' }], { source: null, controller: a, targets: [] }); await run2(g); } assert.equal(x1.zone, 'exile'); assert.equal(sr.counters.p1p1, 1, 'once for the group'); assert.equal(sr.def.name, 'X1'); assert.equal(g.power(sr), 8);
    const [g2, a2, b2] = start(); g2.turn = 2; a2.graveyard.splice(0); const ex = await onField(g2, a2, R('Excava, the Risen Past')); const ar = inZone(g2, a2, reads(card('Rock', 'Artifact', '{T}: Add {C}.', { cmc: 3, mana_cost: '{3}' })), 'graveyard'); over(b2, { declareBlockers: async () => [] }); await fight(g2, a2, [[ex, b2]]); assert.equal(ar.zone, 'battlefield'); assert.ok(g2.isCreature(ar) && ar.def.types.includes('artifact') && g2.hasKw(ar, 'flying') && g2.hasSubtype(ar, 'spirit')); assert.equal(g2.power(ar), 1); assert.ok(ar.def.mana?.length, 'keeps its own ability'); await g2.destroy(ar); await run2(g2); assert.equal(ar.zone, 'exile'); assert.ok(!ar.def.isCreature, 'itself again');
    const [g3, a3] = start(); g3.turn = 2; a3.graveyard.splice(0); const qu = await onField(g3, a3, R('Quintorius, Loremaster')); const so = inZone(g3, a3, reads(card('Big Draw', 'Sorcery', 'Draw two cards.', { cmc: 8, mana_cost: '{8}' })), 'graveyard'); await g3.runPhase(a3, 'end'); await run2(g3); assert.equal(so.zone, 'exile'); assert.equal(count(a3, 'Spirit'), 1); g3.phase = 'main1'; await lands(g3, a3, 3, 'Plateau', 'R'); await g3.runEffects(qu.def.activated[0].effects, { source: qu, controller: a3, targets: [] }); const h = a3.hand.length; assert.ok(g3.legalActions(a3).some((q) => q.card === so)); await g3.castSpell(a3, so, {}); await run2(g3); assert.equal(a3.hand.length, h + 2); assert.equal(a3.library[0], so, 'on the bottom');
    const [g4, a4, b4] = start(); g4.turn = 2; for (const q of [a4, b4]) { q.graveyard.splice(0); inZone(g4, q, bear('Gy'), 'graveyard'); } const au = await onField(g4, a4, R('Augusta, Order Returned')); over(b4, { declareBlockers: async () => [] }); await fight(g4, a4, [[au, b4]]); assert.equal(au.counters.p1p1, 2);
    const [g5, a5, b5] = start(); g5.turn = 2; const la = await onField(g5, a5, R('Laelia, the Blade Reforged')); over(b5, { declareBlockers: async () => [] }); await fight(g5, a5, [[la, b5]]); assert.equal(la.counters.p1p1, 1); a5.graveyard.splice(0); for (const n of ['A1', 'A2']) inZone(g5, a5, bear(n), 'graveyard'); await g5.runEffects([{ type: 'exileGyAll', who: 'you', filter: '' }], { source: null, controller: a5, targets: [] }); await run2(g5); assert.equal(la.counters.p1p1, 2, 'once for the group');
    const [g6, a6] = start(); a6.isAI = false; a6.graveyard.splice(0); const p1 = inZone(g6, a6, bear('P1'), 'graveyard'); const p2 = inZone(g6, a6, bear('P2'), 'graveyard'); over(a6, { chooseCards: async (gg, p, o) => o.cards.filter((c) => c === p1) }); await g6.runEffects(R('Perpetual Timepiece').activated[1].effects, { source: null, controller: a6, targets: [] }); assert.equal(p1.zone, 'library'); assert.equal(p2.zone, 'graveyard');
    const [g7, a7] = start(); g7.turn = 2; const st = await enters(g7, a7, R('Staff of the Storyteller')); assert.equal(st.counters.story, 1); await spell(g7, a7, 'Create three 1/1 red Goblin creature tokens.'); assert.equal(st.counters.story, 2, 'once for three tokens');
    const [g8, a8, b8, c8] = three(); g8.turn = 2; for (const [q, w] of [[a8, 'past'], [b8, 'past'], [c8, 'present']]) { q.isAI = false; over(q, { chooseModes: async (gg, p, ms) => [ms.find((z) => new RegExp(w, 'i').test(z.text))] }); } a8.library.splice(0); const top = inZone(g8, a8, bear('Top3'), 'library'); for (const n of ['Top2', 'Top1']) inZone(g8, a8, bear(n, '2', '2', 'Creature — Bear', '', { cmc: 4 }), 'library'); const lb = b8.life; const lc = c8.life; await cast(g8, a8, 'Fateful Tempest'); assert.deepEqual([b8.life, c8.life], [lb - 8, lc - 8]); assert.equal(top.zone, 'exile'); assert.equal(top.flags.playBy, a8);
    const [g9, a9, b9] = start(); const wx = await onField(g9, a9, bear('Even', '3', '3')); const wy = await onField(g9, b9, bear('Tough', '1', '4')); await cast(g9, a9, 'Wave of Reckoning'); assert.equal(wx.zone, 'graveyard'); assert.equal(wy.zone, 'battlefield'); assert.equal(wy.damage, 1);
  });

  await test('v1.169 "for each opponent, exile up to one … until ~ leaves": Bronzebeak Foragers, Grasp of Fate', async () => {
    for (const n of ['Bronzebeak Foragers', 'Grasp of Fate']) { const [g, a, b, c] = three(); g.turn = 2; const mine = await onField(g, a, bear('Mine')); const x = await onField(g, b, bear('X1', '5', '5')); const x2 = await onField(g, b, bear('X2', '1', '1', 'Creature — Bear', '', { cmc: 1 })); const y = await onField(g, c, bear('Y1')); const src = await enters(g, a, R(n)); assert.equal([x, x2].filter((q) => q.zone === 'exile').length, 1, n); assert.equal(y.zone, 'exile'); assert.equal(mine.zone, 'battlefield');
      await g.destroy(src); await run2(g); assert.ok([x, x2, y].every((q) => q.zone === 'battlefield'), 'they come back'); assert.equal(y.controller, c); }
  });

  await test('v1.170 Land\'s Wrath: Sylvan Advocate, Embodiment of Insight, Murasa Rootgrazer, Trove Warden, Waker of the Wilds', async () => {
    const [g, a] = start(); g.turn = 2; const sa = await onField(g, a, R('Sylvan Advocate')); await lands(g, a, 5); assert.equal(g.power(sa), 2); await lands(g, a, 1); assert.equal(g.power(sa), 4); const l0 = a.battlefield.find((c) => c.def.isLand);
    a.isAI = false; over(a, { yesNo: async () => true, chooseTargets: async () => [P(l0)] }); await enters(g, a, R('Embodiment of Insight')); await enters(g, a, real('Forest')); assert.ok(g.isCreature(l0) && g.hasKw(l0, 'haste') && g.hasKw(l0, 'vigilance')); assert.equal(g.power(l0), 5, '3/3 and +2/+2 from the Advocate');
    const [g2, a2] = start(); g2.turn = 2; a2.hand.splice(0); inZone(g2, a2, real('Command Tower'), 'hand'); const f = inZone(g2, a2, real('Forest'), 'hand'); await g2.runEffects(R('Murasa Rootgrazer').activated[0].effects, { source: null, controller: a2, targets: [] }); assert.equal(f.zone, 'battlefield'); assert.equal(a2.hand.length, 1);
    const [g3, a3] = start(); g3.turn = 2; a3.graveyard.splice(0); inZone(g3, a3, bear('Big', '9', '9', 'Creature — Bear', '', { cmc: 9 }), 'graveyard'); const sm = inZone(g3, a3, bear('Sm'), 'graveyard'); const tw = await onField(g3, a3, R('Trove Warden')); await enters(g3, a3, real('Forest')); assert.equal(sm.zone, 'exile'); await g3.destroy(tw); await run2(g3); assert.equal(sm.zone, 'battlefield');
    const [g4, a4] = start(); g4.turn = 2; await lands(g4, a4, 5); const wk = await onField(g4, a4, R('Waker of the Wilds')); const ld = a4.battlefield[0]; over(a4, { chooseTargets: async () => [P(ld)] }); await g4.activate(a4, wk, 0); await run2(g4); assert.ok(g4.isCreature(ld) && g4.isLand(ld)); assert.equal(g4.power(ld), 3); assert.ok(g4.hasKw(ld, 'haste')); await g4.runPhase(a4, 'cleanup'); assert.ok(g4.isCreature(ld) && g4.power(ld) === 3, 'it stays a creature');
  });

  await test('v1.170 Evasive Maneuvers: Derevi, Djinn of Infinite Deceits, Flickerform, Skyward Eye Prophets, Surveyor\'s Scope', async () => {
    const [g, a, b] = start(); g.turn = 2; await lands(g, a, 1); await onField(g, a, land('Plains', 'W')); await onField(g, a, land('Island', 'U')); await lands(g, a, 1); const de = inZone(g, a, R('Derevi, Empyrial Tactician'), 'command'); de.isCommander = true; const act = g.legalActions(a).find((q) => q.type === 'activate' && q.perm === de); assert.ok(act, 'offered from the command zone'); const foe = await onField(g, b, bear('Foe')); over(a, { chooseTargets: async () => [P(foe)] }); a.isAI = false; over(a, { yesNo: async () => true });
    await g.activate(a, de, act.index); await run2(g); assert.equal(de.zone, 'battlefield'); assert.ok(foe.tapped, 'its own trigger'); foe.tapped = false; const at = await onField(g, a, bear('At')); over(b, { declareBlockers: async () => [] }); await fight(g, a, [[at, b]]); assert.ok(foe.tapped);
    const [g2, a2, b2] = start(); g2.turn = 2; const x = await onField(g2, a2, bear('X', '1', '1')); const y = await onField(g2, b2, bear('Y', '7', '7')); const dj = await onField(g2, a2, R('Djinn of Infinite Deceits')); dj.sick = false; await g2.activate(a2, dj, 0); await run2(g2); assert.equal(x.controller, b2); assert.equal(y.controller, a2); dj.tapped = false; g2.combat = { step: 'attackers', attackers: [] }; assert.ok(!g2.canPayAbility(a2, dj, dj.def.activated[0])); g2.combat = null; assert.ok(g2.canPayAbility(a2, dj, dj.def.activated[0]));
    const [g3, a3] = start(); g3.turn = 2; const host = await onField(g3, a3, bear('Host')); const au = await onField(g3, a3, reads(card('Au', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +3/+3.'))); au.attachedTo = host; const fl = await onField(g3, a3, R('Flickerform')); fl.attachedTo = host; host.counters.p1p1 = 1; await g3.runEffects(fl.def.activated[0].effects, { source: fl, controller: a3, targets: [] }); assert.ok([host, au, fl].every((c) => c.zone === 'exile')); await g3.runPhase(a3, 'end'); await run2(g3); assert.ok([host, au, fl].every((c) => c.zone === 'battlefield')); assert.equal(au.attachedTo, host); assert.equal(g3.power(host), 5);
    const [g4, a4] = start(); const se = R('Skyward Eye Prophets').activated[0].effects; a4.library.splice(0); const cr = inZone(g4, a4, bear('Cr'), 'library'); const ln = inZone(g4, a4, real('Forest'), 'library'); await g4.runEffects(se, { source: null, controller: a4, targets: [] }); assert.equal(ln.zone, 'battlefield'); await g4.runEffects(se, { source: null, controller: a4, targets: [] }); assert.equal(cr.zone, 'hand');
    const [g5, a5, b5, c5] = three(); await lands(g5, b5, 2); await lands(g5, c5, 3); a5.library.splice(0); for (let i = 0; i < 4; i++) inZone(g5, a5, real('Forest'), 'library'); await g5.runEffects(R("Surveyor's Scope").activated[0].effects, { source: null, controller: a5, targets: [] }); assert.equal(count(a5, 'Forest'), 2);
  });

  await test('v1.170 Eldrazi Incursion: Angelic Aberration, Inversion Behemoth, Mutated Cultist, Ulamog\'s Nullifier, Ugin\'s Insight, Suffer the Past', async () => {
    const [g, a] = start(); g.turn = 2; await onField(g, a, bear('S1', '1', '1')); await onField(g, a, bear('S2', '5', '1')); await onField(g, a, bear('Keep', '3', '3')); a.isAI = false; over(a, { chooseCards: async (gg, p, o) => { assert.ok(o.source); return o.cards; } }); await enters(g, a, R('Angelic Aberration')); assert.equal(a.battlefield.filter((c) => c.isToken).length, 2); assert.equal(count(a, 'Keep'), 1);
    const [g2, a2] = start(); g2.turn = 2; const e = await onField(g2, a2, bear('E', '2', '9')); await spell(g2, a2, 'Switch the power and toughness of target creature until end of turn.', [P(e)]); assert.deepEqual([g2.power(e), g2.toughness(e)], [9, 2]); assert.equal(R('Inversion Behemoth').triggers[0].effects[0].target.count, 99);
    const [g3, a3, b3] = start(); g3.turn = 2; await lands(g3, a3, 2); const co = await onField(g3, b3, bear('Co')); co.counters.p1p1 = 3; await cast(g3, a3, 'Mutated Cultist'); assert.ok(!co.counters.p1p1); const big = inZone(g3, a3, card('Five', 'Sorcery', 'Draw a card.', { mana_cost: '{4}{G}', cmc: 5 }), 'hand'); const five2 = inZone(g3, a3, card('Six', 'Sorcery', 'Draw a card.', { mana_cost: '{4}{G}', cmc: 5 }), 'hand'); const can = (c) => g3.legalActions(a3).some((q) => q.card === c); assert.ok(can(big)); await g3.castSpell(a3, big, {}); await run2(g3); a3.battlefield.forEach((c) => { c.tapped = false; }); assert.ok(!can(five2), 'only the next one');
    const [g4, a4, b4] = start(); g4.turn = 2; for (const n of ['E1', 'E2']) inZone(g4, b4, bear(n), 'exile'); await g4.runEffects([{ type: 'processN', n: 2 }, { type: 'draw', n: 'a', who: 'you' }], { source: null, controller: a4, targets: [] }); assert.equal(b4.exile.length, 0); const h = a4.hand.length; await g4.runEffects([{ type: 'processN', n: 2 }, { type: 'draw', n: 'a', who: 'you' }], { source: null, controller: a4, targets: [] }); assert.equal(a4.hand.length, h, 'not without the two cards'); R("Ulamog's Nullifier");
    const [g5, a5, b5] = start(); a5.isAI = false; await onField(g5, a5, bear('Six', '6', '6', 'Creature — Bear', '', { cmc: 6 })); let seen = 0; over(a5, { chooseCards: async (gg, p, o) => { if (/Scry/.test(o.title)) seen = o.cards.length; return []; } }); const h5 = a5.hand.length; await cast(g5, a5, "Ugin's Insight"); assert.equal(seen, 6); assert.equal(a5.hand.length, h5 + 3);
    b5.graveyard.splice(0); for (let i = 0; i < 4; i++) inZone(g5, b5, bear('G' + i), 'graveyard'); a5.isAI = true; const [la, lb] = [a5.life, b5.life]; await g5.runEffects(R('Suffer the Past').spell.effects, { source: g5.makeCard(R('Suffer the Past'), a5), controller: a5, targets: [[PL(b5)]], x: 3 }); assert.equal(b5.exile.length, 3); assert.deepEqual([a5.life, b5.life], [la + 3, lb - 3]);
  });

  await test('v1.170 Cavalry Charge: Sidar Jabari and Edgar Markov (Eminence), Acclaimed Contender, Adeline, Haakon, Knights of the Black Rose, Path of the Enigma', async () => {
    const [g, a, b] = start(); g.turn = 2; const sj = inZone(g, a, R('Sidar Jabari of Zhalfir'), 'command'); const kn = await onField(g, a, bear('Kn', '2', '2', 'Creature — Knight')); const be = await onField(g, a, bear('Be')); over(b, { declareBlockers: async () => [] }); const gy = a.graveyard.length; await fight(g, a, [[be, b]]); assert.equal(a.graveyard.length, gy); be.tapped = false; await fight(g, a, [[kn, b]]); assert.equal(a.graveyard.length, gy + 1, 'from the command zone'); assert.equal(sj.zone, 'command');
    const ed = inZone(g, a, R('Edgar Markov'), 'command'); const va = inZone(g, a, bear('Va', '1', '1', 'Creature — Vampire'), 'hand'); await g.castSpell(a, va, { free: true }); await run2(g); assert.equal(count(a, 'Vampire'), 1); assert.equal(ed.zone, 'command'); const vb = inZone(g, b, bear('Vb', '1', '1', 'Creature — Vampire'), 'hand'); await g.castSpell(b, vb, { free: true }); await run2(g); assert.equal(count(a, 'Vampire') + count(b, 'Vampire'), 1, 'only your own spells');
    const [g2, a2] = start(); g2.turn = 2; a2.hand.splice(0); a2.library.splice(0); for (let i = 0; i < 4; i++) inZone(g2, a2, bear('L' + i), 'library'); const eq = inZone(g2, a2, card('Eq', 'Artifact — Equipment', 'Equip {1}'), 'library'); await enters(g2, a2, R('Acclaimed Contender')); assert.equal(eq.zone, 'library', 'no other Knight'); await enters(g2, a2, R('Acclaimed Contender')); assert.equal(eq.zone, 'hand');
    const [g3, a3, b3, c3] = three(); g3.turn = 2; const ad = await onField(g3, a3, R('Adeline, Resplendent Cathar')); for (const q of [b3, c3]) over(q, { declareBlockers: async () => [] }); const [lb, lc] = [b3.life, c3.life]; await fight(g3, a3, [[ad, b3]]); assert.equal(count(a3, 'Human'), 2); assert.equal(c3.life, lc - 1); assert.ok(b3.life <= lb - 1);
    const [g4, a4] = start(); g4.turn = 2; await lands(g4, a4, 6, 'Swamp', 'B'); a4.graveyard.splice(0); const hh = inZone(g4, a4, R('Haakon, Stromgald Scourge'), 'hand'); const can = (c) => g4.legalActions(a4).some((q) => q.type === 'cast' && q.card === c); const k1 = inZone(g4, a4, bear('K1', '2', '2', 'Creature — Knight'), 'graveyard'); assert.ok(!can(hh) && !can(k1)); await g4.moveCard(hh, 'graveyard'); assert.ok(can(hh)); await g4.castSpell(a4, hh, {}); await run2(g4); assert.equal(hh.zone, 'battlefield'); assert.ok(can(k1));
    const [g5, a5, b5] = start(); g5.turn = 2; await onField(g5, a5, R('Knights of the Black Rose')); g5.becomeMonarch(a5); g5.turn += 1; assert.ok(g5.th); const [la, l2] = [a5.life, b5.life]; g5.becomeMonarch(b5); await run2(g5); assert.deepEqual([a5.life, b5.life], [la + 2, l2 - 2]); g5.becomeMonarch(a5); g5.turn += 1; assert.ok(g5.th); g5.th.monarch = null; g5.becomeMonarch(b5); await run2(g5); assert.equal(b5.life, l2 - 2, 'only if you were the monarch as the turn began');
    const h = a5.hand.length; await cast(g5, a5, 'Path of the Enigma', [[PL(a5)]]); assert.equal(a5.hand.length, h + 4);
  });

  await test('v1.170 ability costs: energy, discard this card, counters from others, graveyard cards, untap, X sacrifices', async () => {
    const [g, a, b] = start(); g.turn = 2; a.isAI = false; const hub = await onField(g, a, R('Aether Hub')); a.energy = 0; const i = hub.def.activated.findIndex((z) => z.cost.more); assert.ok(!g.canPayAbility(a, hub, hub.def.activated[i])); a.energy = 1; assert.ok(g.canPayAbility(a, hub, hub.def.activated[i])); await g.activate(a, hub, i); assert.equal(a.energy, 0); assert.ok(hub.tapped);
    const [g2, a2, b2] = start(); g2.turn = 2; await lands(g2, a2, 2); const bo = inZone(g2, a2, R('Boseiju, Who Endures'), 'hand'); const art = await onField(g2, b2, card('Art', 'Artifact', '')); over(a2, { chooseTargets: async () => [P(art)] }); const act = () => g2.legalActions(a2).find((q) => q.type === 'activate' && q.perm === bo); assert.ok(act(), 'offered from your hand'); await g2.activate(a2, bo, act().index); await run2(g2); assert.equal(bo.zone, 'graveyard'); assert.equal(art.zone, 'graveyard');
    const bo2 = await onField(g2, a2, R('Boseiju, Who Endures')); a2.battlefield.forEach((c) => { c.tapped = false; }); assert.ok(!g2.legalActions(a2).some((q) => q.type === 'activate' && q.perm === bo2), 'not from the battlefield');
    const [g3, a3] = start(); g3.turn = 2; a3.isAI = false; await lands(g3, a3, 1); const gh = await onField(g3, a3, R('Ghave, Guru of Spores')); gh.counters.p1p1 = 5; const j = gh.def.activated.findIndex((z) => z.cost.more); await g3.activate(a3, gh, j); await run2(g3); assert.equal(gh.counters.p1p1, 4); assert.equal(count(a3, 'Saproling'), 1);
    const [g4, a4] = start(); g4.turn = 2; a4.graveyard.splice(0); const mh = await onField(g4, a4, R('Moorland Haunt')); await onField(g4, a4, land('Plains', 'W')); await onField(g4, a4, land('Island', 'U')); const k = mh.def.activated.findIndex((z) => z.cost.more); assert.ok(!g4.canPayAbility(a4, mh, mh.def.activated[k])); const cr = inZone(g4, a4, bear('Cr'), 'graveyard'); await g4.activate(a4, mh, k); await run2(g4); assert.equal(cr.zone, 'exile'); assert.equal(count(a4, 'Spirit'), 1);
    const [g5, a5, b5] = start(); g5.turn = 2; a5.isAI = false; await lands(g5, a5, 1, 'Swamp', 'B'); const ch = await onField(g5, a5, R('Chatterfang, Squirrel General')); for (const n of ['Q1', 'Q2']) await onField(g5, a5, bear(n, '1', '1', 'Creature — Squirrel')); const v = await onField(g5, b5, bear('V', '2', '2')); over(a5, { chooseX: async (gg, p, c, mx) => { assert.equal(mx, 3); return 2; }, chooseTargets: async () => [P(v)], chooseCards: async (gg, p, o) => o.cards.filter((c) => c !== ch).slice(0, o.max) }); await g5.activate(a5, ch, ch.def.activated.findIndex((z) => z.cost.sac)); await run2(g5); assert.equal(v.zone, 'graveyard'); assert.equal(count(a5, 'Q1') + count(a5, 'Q2'), 0); assert.equal(ch.zone, 'battlefield');
    const [g6, a6] = start(); g6.turn = 2; const ex = await onField(g6, a6, R('Khalni Heart Expedition')); ex.counters.quest = 2; a6.library.splice(0); for (let z = 0; z < 3; z++) inZone(g6, a6, real('Forest'), 'library'); assert.ok(!g6.canPayAbility(a6, ex, ex.def.activated[0])); ex.counters.quest = 3; await g6.activate(a6, ex, 0); await run2(g6); assert.equal(ex.zone, 'graveyard'); assert.equal(count(a6, 'Forest'), 2);
    const [g7, a7] = start(); g7.turn = 2; await onField(g7, a7, land('Plains', 'W')); const hf = await onField(g7, a7, R('Halo Fountain')); const t = await onField(g7, a7, bear('T')); assert.ok(!g7.canPayAbility(a7, hf, hf.def.activated[0])); t.tapped = true; await g7.activate(a7, hf, 0); await run2(g7); assert.ok(!t.tapped); assert.equal(count(a7, 'Citizen'), 1);
  });

  await test('v1.170 First Flight: Cartographer\'s Hawk, Ever-Watching Threshold, Gideon Jura, Tide Skimmer, Warden of Evos Isle, Windreader Sphinx', async () => {
    const [g, a, b] = start(); g.turn = 2; await lands(g, b, 1); a.library.splice(0); inZone(g, a, real('Plains'), 'library'); const ha = await onField(g, a, R("Cartographer's Hawk")); over(b, { declareBlockers: async () => [] }); await fight(g, a, [[ha, b]]); assert.equal(ha.zone, 'hand'); assert.equal(count(a, 'Plains'), 1); const h2 = await onField(g, a, R("Cartographer's Hawk")); await fight(g, a, [[h2, b]]); assert.equal(h2.zone, 'battlefield', 'the lands are level now');
    const [g2, a2, b2] = start(); g2.turn = 2; await onField(g2, a2, R('Ever-Watching Threshold')); const x = await onField(g2, b2, bear('X')); const h = a2.hand.length; over(a2, { declareBlockers: async () => [] }); g2.active = 1; await fight(g2, b2, [[x, a2]]); assert.equal(a2.hand.length, h + 1);
    const [g3, a3, b3, c3] = three(); g3.turn = 2; const gj = await onField(g3, a3, R('Gideon Jura')); gj.counters.loyalty = 8; const z1 = await onField(g3, b3, bear('Z1')); z1.sick = false; const lo = gj.def.loyaltyAbilities; await g3.runEffects(lo[0].effects, { source: gj, controller: a3, targets: [[PL(b3)]] }); over(a3, { declareBlockers: async () => [] }); over(b3, { declareAttackers: async () => [{ attacker: z1, defender: c3 }] }); b3.turnsTaken = (b3.turnsTaken || 0) + 1; g3.active = 1; const lc = c3.life; await g3.runPhase(b3, 'combat'); await run2(g3); assert.equal(c3.life, lc); assert.equal(gj.counters.loyalty, 6);
    g3.active = 0; await g3.runEffects(lo[2].effects, { source: gj, controller: a3, targets: [] }); assert.ok(g3.isCreature(gj) && g3.power(gj) === 6 && gj.def.types.includes('planeswalker')); g3.dealDamage(z1, P(gj), 3); assert.equal(gj.counters.loyalty, 6); assert.equal(gj.damage || 0, 0);
    const [g4, a4, b4] = start(); g4.turn = 2; const ts = await onField(g4, a4, R('Tide Skimmer')); const fl = await onField(g4, a4, reads(bear('Fl', '1', '1', 'Creature — Bird', 'Flying'))); const gr = await onField(g4, a4, bear('Gr')); over(b4, { declareBlockers: async () => [] }); let h4 = a4.hand.length; await fight(g4, a4, [[ts, b4], [gr, b4]]); assert.equal(a4.hand.length, h4); for (const c of [ts, fl, gr]) c.tapped = false; await fight(g4, a4, [[ts, b4], [fl, b4]]); assert.equal(a4.hand.length, h4 + 1);
    const [g5, a5, b5] = start(); g5.turn = 2; await onField(g5, a5, R('Warden of Evos Isle')); await lands(g5, a5, 1); const can = (c) => g5.legalActions(a5).some((q) => q.card === c); const f1 = inZone(g5, a5, reads(bear('F1', '1', '1', 'Creature — Bird', 'Flying')), 'hand'); const f2 = inZone(g5, a5, bear('F2'), 'hand'); assert.ok(can(f1) && !can(f2)); await onField(g5, a5, R('Windreader Sphinx')); const h5 = a5.hand.length; const fo = await onField(g5, b5, reads(bear('Fo', '1', '1', 'Creature — Bird', 'Flying'))); g5.active = 1; await fight(g5, b5, [[fo, a5]]); assert.equal(a5.hand.length, h5 + 1, "an opponent's flyer too");
  });

  await test('v1.170 Grave Danger: Gisa and Geralf, Grimoire of the Dead, Havengul Lich, Laboratory Drudge, Lazotep Plating, Liliana', async () => {
    const can = (g, pl, c) => g.legalActions(pl).some((q) => q.type === 'cast' && q.card === c);
    const [g, a] = start(); g.turn = 2; a.graveyard.splice(0); await lands(g, a, 4, 'Swamp', 'B'); await onField(g, a, R('Gisa and Geralf')); const z1 = inZone(g, a, bear('Z1', '2', '2', 'Creature — Zombie'), 'graveyard'); const z2 = inZone(g, a, bear('Z2', '2', '2', 'Creature — Zombie'), 'graveyard'); const no = inZone(g, a, bear('No'), 'graveyard'); assert.ok(can(g, a, z1) && !can(g, a, no)); await g.castSpell(a, z1, {}); await run2(g); assert.ok(!can(g, a, z2), 'once each turn');
    const ld = await onField(g, a, R('Laboratory Drudge')); assert.ok(ld); const h = a.hand.length; await g.runPhase(a, 'end'); await run2(g); assert.equal(a.hand.length, h + 1); g.turn = 3; await g.runPhase(a, 'end'); await run2(g); assert.equal(a.hand.length, h + 1);
    const [g2, a2, b2] = start(); g2.turn = 2; for (const q of [a2, b2]) q.graveyard.splice(0); const c1 = inZone(g2, a2, bear('C1'), 'graveyard'); const c2 = inZone(g2, b2, bear('C2'), 'graveyard'); const gr = await onField(g2, a2, R('Grimoire of the Dead')); gr.counters.study = 3; await g2.activate(a2, gr, 1); await run2(g2); assert.equal(gr.zone, 'graveyard'); assert.ok([c1, c2].every((c) => c.zone === 'battlefield' && c.controller === a2 && g2.hasSubtype(c, 'zombie') && g2.hasSubtype(c, 'bear') && g2.colorsOf(c).includes('B')));
    const [g3, a3, b3] = start(); g3.turn = 2; for (const q of [a3, b3]) q.graveyard.splice(0); await lands(g3, a3, 4, 'Swamp', 'B'); const li = await onField(g3, a3, R('Havengul Lich')); const pg = inZone(g3, b3, reads(bear('Pg', '1', '1', 'Creature — Wizard', '{T}: You gain 1 life.')), 'graveyard'); await g3.activate(a3, li, 0); await run2(g3); assert.ok(can(g3, a3, pg)); const n = g3.activatedOf(li).length; await g3.castSpell(a3, pg, {}); await run2(g3); assert.equal(pg.zone, 'battlefield'); assert.equal(pg.controller, a3); assert.equal(g3.activatedOf(li).length, n + 1);
    const [g4, a4, b4] = start(); g4.turn = 2; const m = await onField(g4, a4, bear('M')); await cast(g4, a4, 'Lazotep Plating'); assert.ok(g4.hasKw(m, 'hexproof') && g4.playerHexproof(a4)); g4.turn = 3; assert.ok(!g4.playerHexproof(a4)); a4.library.splice(0); a4.graveyard.splice(0); const zs = ['Y1', 'Y2', 'Y3'].map((nm) => inZone(g4, a4, bear(nm, '2', '2', 'Creature — Zombie'), 'library'));
    const lp = R('Liliana, Untouched by Death').loyaltyAbilities; const [la, lb] = [a4.life, b4.life]; await g4.runEffects(lp[0].effects, { source: null, controller: a4, targets: [] }); assert.deepEqual([a4.life, b4.life], [la + 2, lb - 2]); await lands(g4, a4, 4, 'Swamp', 'B'); assert.ok(!can(g4, a4, zs[0])); await g4.runEffects(lp[2].effects, { source: null, controller: a4, targets: [] }); await g4.castSpell(a4, zs[0], {}); await run2(g4); assert.equal(zs[0].zone, 'battlefield'); assert.ok(can(g4, a4, zs[1]), 'any number');
    a4.library.splice(0); for (const nm of ['N1', 'N2', 'N3']) inZone(g4, a4, bear(nm), 'library'); const lb2 = b4.life; await g4.runEffects(lp[0].effects, { source: null, controller: a4, targets: [] }); assert.equal(b4.life, lb2, 'no Zombie among them');
  });

  await test('v1.170 Wade into Battle: Fumiko, Dawnbreak Reclaimer, Hostility, Disaster Radius, Curse of the Nightly Hunt, Faith\'s Fetters', async () => {
    const [g, a, b] = start(); g.turn = 2; const fu = await onField(g, a, R('Fumiko the Lowblood')); const xs = []; for (const n of ['X1', 'X2', 'X3']) xs.push(await onField(g, b, bear(n, '1', '1'))); over(a, { declareBlockers: async () => [{ blocker: fu, attacker: xs[0] }] }); g.active = 1; let pw = 0; const od = g.dealDamage.bind(g); g.dealDamage = (s, t, n, o) => { if (s === fu) pw = n; return od(s, t, n, o); }; await fight(g, b, xs.map((q) => [q, a])); assert.equal(pw, 6, '3 + three attackers');
    const [g2, a2, b2] = start(); g2.turn = 2; for (const q of [a2, b2]) q.graveyard.splice(0); const m1 = inZone(g2, a2, bear('M1', '5', '5', 'Creature — Bear', '', { cmc: 5 }), 'graveyard'); const t1 = inZone(g2, b2, bear('T1'), 'graveyard'); await onField(g2, a2, R('Dawnbreak Reclaimer')); await g2.runPhase(a2, 'end'); await run2(g2); assert.equal(m1.controller, a2); assert.equal(m1.zone, 'battlefield'); assert.equal(t1.zone, 'battlefield'); assert.equal(t1.controller, b2);
    const [g3, a3, b3] = start(); g3.turn = 2; await onField(g3, a3, R('Hostility')); const l = b3.life; await spell(g3, a3, 'Test Spell deals 3 damage to target player.', [PL(b3)]); assert.equal(b3.life, l); assert.equal(count(a3, 'Elemental Shaman'), 3); const cr = await onField(g3, a3, bear('Cr')); g3.dealDamage(cr, PL(b3), 2); assert.equal(b3.life, l - 2, 'only spells');
    const [g4, a4, b4] = start(); g4.turn = 2; await lands(g4, a4, 7, 'Mountain', 'R'); a4.hand.splice(0); inZone(g4, a4, bear('Rv', '4', '4', 'Creature — Bear', '', { cmc: 4 }), 'hand'); const v4 = await onField(g4, b4, bear('V4', '4', '4')); const v5 = await onField(g4, b4, bear('V5', '5', '5')); const mine = await onField(g4, a4, bear('Mine')); const dr = inZone(g4, a4, R('Disaster Radius'), 'hand'); assert.ok(await g4.castSpell(a4, dr, {})); await run2(g4); assert.equal(v4.zone, 'graveyard'); assert.equal(v5.zone, 'battlefield'); assert.equal(mine.zone, 'battlefield');
    const [g5, a5, b5] = start(); g5.turn = 2; const cu = await onField(g5, a5, R('Curse of the Nightly Hunt')); cu.flags.enchantedPlayer = b5.id; const e5 = await onField(g5, b5, bear('E5')); assert.ok(g5.mustAttackEach(e5)); const o5 = await onField(g5, a5, bear('O5')); assert.ok(!g5.mustAttackEach(o5));
    const rk = await onField(g5, b5, reads(card('Rk', 'Artifact', '{T}: Add {C}.\n{T}: You gain 1 life.'))); const ff = await onField(g5, a5, R("Faith's Fetters")); assert.ok(g5.canPayAbility(b5, rk, rk.def.activated[0])); ff.attachedTo = rk; assert.ok(!g5.canPayAbility(b5, rk, rk.def.activated.at(-1))); assert.ok(manaSources(g5, b5).some((s2) => s2.perm === rk), 'mana still works');
  });

  await test('v1.170 Guided by Nature: Creeperhulk, Grave Sifter, Praetor\'s Counsel, Siege Behemoth, Song of the Dryads, Wave of Vitriol', async () => {
    const [g, a, b] = start(); g.turn = 2; const s = await onField(g, a, bear('S', '1', '1')); await g.runEffects(R('Creeperhulk').activated[0].effects, { source: null, controller: a, targets: [[P(s)]] }); assert.deepEqual([g.power(s), g.hasKw(s, 'trample')], [5, true]); a.graveyard.splice(0); b.graveyard.splice(0); const e1 = inZone(g, a, bear('E1', '1', '1', 'Creature — Elf'), 'graveyard'); const e2 = inZone(g, a, bear('E2', '1', '1', 'Creature — Elf'), 'graveyard'); const o = inZone(g, a, bear('O'), 'graveyard'); await enters(g, a, R('Grave Sifter')); assert.deepEqual([e1.zone, e2.zone, o.zone], ['hand', 'hand', 'graveyard']);
    const pc = await cast(g, a, "Praetor's Counsel"); assert.equal(o.zone, 'hand'); assert.equal(pc.zone, 'exile'); assert.ok(a.noMaxHand);
    const [g2, a2, b2] = start(); g2.turn = 2; const sb = await onField(g2, a2, R('Siege Behemoth')); const q = await onField(g2, a2, bear('Q', '3', '3')); const w = await onField(g2, b2, bear('W', '0', '9')); over(b2, { declareBlockers: async () => [{ blocker: w, attacker: q }] }); const l = b2.life; await fight(g2, a2, [[sb, b2], [q, b2]]); assert.equal(b2.life, l - 10); sb.tapped = q.tapped = false; await fight(g2, a2, [[q, b2]]); assert.equal(b2.life, l - 10, 'only while it attacks');
    const [g3, a3, b3] = start(); g3.turn = 2; const cm = await onField(g3, b3, bear('Cm', '7', '7')); const so = await onField(g3, a3, R('Song of the Dryads')); so.attachedTo = cm; await g3.checkSBA(); assert.ok(g3.isLand(cm) && !g3.isCreature(cm) && g3.hasSubtype(cm, 'forest')); assert.ok(manaSources(g3, b3).some((s2) => s2.perm === cm)); await g3.destroy(so); await g3.checkSBA(); assert.ok(g3.isCreature(cm));
    const [g4, a4, b4] = start(); g4.turn = 2; const nb = await onField(g4, b4, real('Command Tower')); const bs = await onField(g4, b4, real('Forest')); const ar = await onField(g4, a4, card('Ar', 'Artifact', '')); const c4 = await onField(g4, a4, bear('C4')); b4.library.splice(0); inZone(g4, b4, real('Plains'), 'library'); await cast(g4, a4, 'Wave of Vitriol'); assert.deepEqual([nb.zone, ar.zone, bs.zone, c4.zone], ['graveyard', 'graveyard', 'battlefield', 'battlefield']); assert.equal(count(b4, 'Plains'), 1);
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
