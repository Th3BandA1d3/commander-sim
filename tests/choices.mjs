// Run with: node tests/choices.mjs — player choices the engine used to make for you (v1.52).
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { planPayment, planWith, executePayment, costLabel } from '../js/mana.js';
import { byName, monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const def = (n) => makeDef(trim(byName[n]));
const cardDef = (name, type_line, oracle_text, mana_cost = '{2}') => makeDef(trim({ name, mana_cost, cmc: 2, type_line, oracle_text, oracle_id: 'cx-' + name, colors: [], color_identity: [], power: '2', toughness: '2' }));
const mkP = (name, deck, ctrl, isAI) => ({ name, isAI, ctrl, deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
function game(humanCtrl) {
  const g = new Game({ players: [mkP('Me', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Llanowar Elves']), humanCtrl, false), mkP('AI', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']), new AIController('normal'), true)], seed: 1, io: {} });
  return g;
}

console.log('Choose a creature type');
await test('a person is asked, with their deck\'s types suggested first', async () => {
  let asked = null;
  const g = game({ async chooseCreatureType(gm, pl, info) { asked = info; return 'Merfolk'; } });
  const me = g.players[0];
  const t = await g.pickCreatureType(me, { def: { name: 'Test Card' } });
  assert.equal(t, 'merfolk');
  assert.ok(asked.suggestions.includes('elf'), 'the deck\'s Elves are suggested');
  assert.match(asked.title, /Test Card/);
});
await test('"As ~ enters, choose a creature type" uses the person\'s pick', async () => {
  const g = game({ async chooseCreatureType() { return 'goblin'; } });
  const me = g.players[0];
  const c = g.makeCard(cardDef('Type Chooser', 'Artifact', 'As Type Chooser enters, choose a creature type.'), me);
  assert.ok(c.def.flags.choosesType);
  await g.moveCard(c, 'battlefield', { controller: me });
  assert.equal(c.flags.chosenType, 'goblin');
});
await test('the AI still picks its favourite type without asking', async () => {
  const g = game({});
  const ai = g.players[1];
  assert.equal(await g.pickCreatureType(ai, null), g.favouriteType(ai));
});

console.log('Choose what taps for mana');
await test('only the chosen sources are used', async () => {
  const g = game({});
  const me = g.players[0];
  const forest = g.makeCard(def('Forest'), me); g.put(forest, me, 'battlefield');
  const elf = g.makeCard(def('Llanowar Elves'), me); g.put(elf, me, 'battlefield'); elf.sick = false;
  const ring = g.makeCard(def('Sol Ring'), me); g.put(ring, me, 'battlefield');
  const plan = planPayment(g, me, def('Rampant Growth').cost);
  assert.ok(plan.req, 'the plan remembers what it pays for');
  assert.equal(costLabel(plan.req), '{1}{G}');
  const p2 = planWith(g, me, plan.req, [elf, ring]);
  assert.deepEqual(p2.sources.map((s) => s.perm.def.name).sort(), ['Llanowar Elves', 'Sol Ring']);
  assert.equal(planWith(g, me, plan.req, [ring]), null, 'Sol Ring alone can\'t make {G}');
});
await test('the controller is asked before paying, and its plan is the one paid', async () => {
  let asked = 0;
  const ctrl = { async choosePayment(gm, pl, plan) { asked++; return planWith(gm, pl, plan.req, pl.battlefield.filter((c) => c.def.name === 'Llanowar Elves')); } };
  const g = game(ctrl);
  const me = g.players[0];
  const forest = g.makeCard(def('Forest'), me); g.put(forest, me, 'battlefield');
  const elf = g.makeCard(def('Llanowar Elves'), me); g.put(elf, me, 'battlefield'); elf.sick = false;
  await executePayment(g, me, planPayment(g, me, { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 1, C: 0, X: 0, hybrid: [], phyrexian: [] }));
  assert.equal(asked, 1);
  assert.ok(elf.tapped && !forest.tapped, 'the elf paid, the Forest stayed untapped');
});
await test('the AI is never asked', async () => {
  const g = game({});
  const ai = g.players[1];
  ai.ctrl.choosePayment = async () => { throw new Error('asked'); };
  const p = g.makeCard(def('Plains'), ai); g.put(p, ai, 'battlefield');
  assert.ok(await executePayment(g, ai, planPayment(g, ai, { generic: 1, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] })));
  assert.ok(p.tapped);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
