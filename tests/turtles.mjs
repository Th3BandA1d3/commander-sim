// node tests/turtles.mjs — the Turtle Power! deck check (#41, v1.78): Bebop's counter draw and The Red Terror.
import assert from 'node:assert/strict';
import { makeDef, unhandledOf } from '../js/cards.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { trim } from '../js/scryfall.js';
import { explainTrigger } from '../js/ui/explain.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const card = (name, type_line, oracle_text, extra = {}) => makeDef({ name, type_line, oracle_text, oracle_id: 'o:' + name, cmc: 3, color_identity: [], mana_cost: '{3}', colors: [], ...extra });
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const game = () => new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 5, io: { assist: async () => {} } });
const onField = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'battlefield'); await g.enterBattlefield(c, {}); return c; };
const clear = (g) => { for (const q of g.players) for (const c of [...q.battlefield, ...q.hand]) g.remove(c); };
const settle = async (g) => { await g.flushEvents(); for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack(); };

const T = {
  bebop: ['Bebop, Skull & Crossbones', 'Legendary Creature — Boar Mutant', 'Partner with Rocksteady, Mutant Marauder (When this creature enters, target player may put Rocksteady into their hand from their library, then shuffle.)\nDeathtouch\nWhenever Bebop deals combat damage to a player, you may draw X cards, where X is the number of counters on Bebop. If you do, you lose X life.', { power: '2', toughness: '1', colors: ['B'], mana_cost: '{1}{B}' }],
  terror: ['The Red Terror', 'Legendary Creature — Tyranid', 'Advanced Species — Whenever a red source you control deals damage to one or more permanents and/or players, put a +1/+1 counter on The Red Terror.', { power: '4', toughness: '3', colors: ['R'], mana_cost: '{3}{R}' }],
};
const D = (k) => card(...T[k]);
const redBear = () => card('Red Bear', 'Creature — Bear', '', { power: '2', toughness: '2', colors: ['R'] });
const greenBear = () => card('Green Bear', 'Creature — Bear', '', { power: '2', toughness: '2', colors: ['G'] });

await test('both flagged cards read as fully automated', () => {
  assert.deepEqual(Object.keys(T).map((k) => [k, unhandledOf(D(k))]).filter(([, u]) => u.length), []);
  assert.equal(explainTrigger(D('terror').triggers[0]), 'a red source you control deals damage (once for each batch of damage)');
});

console.log('The Red Terror');
await test('a red creature you control dealing damage puts one counter on it; green or an opponent\'s red source does not', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const rt = await onField(g, a, D('terror'));
  const rb = await onField(g, a, redBear());
  g.dealDamage(rb, { kind: 'player', player: b }, 2); await settle(g);
  assert.equal(rt.counters.p1p1 || 0, 1);
  const gb = await onField(g, a, greenBear());
  g.dealDamage(gb, { kind: 'player', player: b }, 2); await settle(g);
  assert.equal(rt.counters.p1p1 || 0, 1, 'green source');
  const ob = await onField(g, b, redBear());
  g.dealDamage(ob, { kind: 'player', player: a }, 2); await settle(g);
  assert.equal(rt.counters.p1p1 || 0, 1, "opponent's red source");
  g.dealDamage(rt, { kind: 'perm', perm: ob }, 4); await settle(g);
  assert.equal(rt.counters.p1p1 || 0, 2, 'The Red Terror itself is a red source');
});
await test('one red spell hitting several permanents and players = one counter', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const rt = await onField(g, a, D('terror'));
  const v1 = await onField(g, b, greenBear()); const v2 = await onField(g, b, greenBear());
  const spell = g.makeCard(card('Red Blast', 'Sorcery', 'Red Blast deals 1 damage to each creature and each player.', { colors: ['R'] }), a); spell.zone = 'stack';
  for (const z of [{ kind: 'perm', perm: v1 }, { kind: 'perm', perm: v2 }, { kind: 'player', player: b }]) g.dealDamage(spell, z, 1);
  await settle(g);
  assert.equal(rt.counters.p1p1 || 0, 1);
});

console.log('Bebop');
await test('combat damage to a player: may draw X (all counters on Bebop) and lose X life', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const bb = await onField(g, a, D('bebop'));
  bb.counters.p1p1 = 2; bb.counters.shield = 1;
  const tr = bb.def.triggers.find((t) => t.on.some((o) => o.event === 'combatDamage'));
  assert.ok(tr.optional);
  assert.ok(g.trigMatches(tr.on[0], bb, 'combatDamage', { subject: bb, player: a, that: b }));
  const hand = a.hand.length; const life = a.life;
  await g.runEffects(tr.effects, { source: bb, controller: a, targets: [] });
  assert.equal(a.hand.length, hand + 3);
  assert.equal(a.life, life - 3);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
