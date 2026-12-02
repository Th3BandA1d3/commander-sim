// node tests/ring.mjs — "the Ring tempts you" (v1.66): levels, Ring-bearer, the four abilities, Nazgûl.
import assert from 'node:assert/strict';
import { makeDef, unhandledOf } from '../js/cards.js';
import { Game, validateDeck } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { trim } from '../js/scryfall.js';
import { snapshot, gameFromSnapshot } from '../js/save.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 3).join('\n     ')); } };
const card = (name, type_line, oracle_text, extra = {}) => makeDef({ name, type_line, oracle_text, oracle_id: 'o:' + name, cmc: 3, color_identity: [], mana_cost: '{3}', ...extra });
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const game = () => new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
const onField = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'battlefield'); await g.enterBattlefield(c, {}); return c; };
const clear = (g) => { for (const q of g.players) for (const c of [...q.battlefield]) g.remove(c); };
const NAZGUL = () => card('Nazgûl', 'Creature — Wraith Knight', 'Deathtouch\nWhen this creature enters, the Ring tempts you.\nWhenever the Ring tempts you, put a +1/+1 counter on each Wraith you control.\nA deck can have up to nine cards named Nazgûl.', { power: '1', toughness: '2', color_identity: ['B'] });
const bear = (n = 'Bear', p = '2', t = '2') => card(n, 'Creature — Bear', '', { power: p, toughness: t });

await test('Nazgûl reads as fully automated', () => { assert.deepEqual(unhandledOf(NAZGUL()), []); });

await test('Nazgûl enters: the Ring tempts you (level 1), it becomes Ring-bearer, legendary, and gets a counter', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const n = await onField(g, a, NAZGUL());
  await g.resolveAll?.();
  for (let i = 0; i < 5 && g.stack?.length; i++) await g.resolveTop?.();
  assert.equal(a.ringLevel, 1);
  assert.ok(n.flags.ringBearer);
  assert.ok(g.isLegend(n));
  assert.equal(n.counters.p1p1 || 0, 1, 'Whenever the Ring tempts you → +1/+1 counter on each Wraith');
});

await test('tempting goes up to four abilities; it still counts with no creatures', async () => {
  const g = game(); clear(g); const a = g.players[0];
  for (let i = 0; i < 6; i++) await g.ringTempt(a);
  assert.equal(a.ringLevel, 4); assert.equal(a.ringTempts, 6);
});

await test('the AI keeps one Ring-bearer and prefers the bigger creature', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const small = await onField(g, a, bear('Cub', '1', '1')); const big = await onField(g, a, bear('Huge', '5', '5'));
  await g.ringTempt(a);
  assert.ok(big.flags.ringBearer); assert.ok(!small.flags.ringBearer);
});

await test('level 1: can\'t be blocked by creatures with greater power', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const rb = await onField(g, a, bear('Bearer', '2', '2')); await g.ringTempt(a);
  const smallB = await onField(g, b, bear('Small', '2', '2')); const bigB = await onField(g, b, bear('Big', '4', '4'));
  assert.ok(g.canBlock(smallB, rb)); assert.ok(!g.canBlock(bigB, rb));
});

await test('levels 2–4 in combat: loot on attack, blockers sacrificed, 3 life from each opponent on a hit', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const rb = await onField(g, a, bear('Bearer', '3', '3')); rb.sick = false;
  for (let i = 0; i < 4; i++) await g.ringTempt(a);
  const blocker = await onField(g, b, bear('Wall', '1', '5'));
  const hand0 = a.hand.length; const gy0 = a.graveyard.length;
  a.ctrl.declareAttackers = async () => [{ attacker: rb, defender: b }];
  b.ctrl.declareBlockers = async () => [{ blocker, attacker: rb }];
  await g.combatPhase(a);
  assert.equal(a.hand.length, hand0, 'drew one, discarded one'); assert.equal(a.graveyard.length, gy0 + 1);
  assert.equal(blocker.zone, 'graveyard', 'blocker sacrificed at end of combat');
  // Next combat: unblocked hit → each opponent loses 3 more.
  const life0 = b.life;
  b.ctrl.declareBlockers = async () => [];
  rb.tapped = false; rb.sick = false;
  await g.combatPhase(a);
  assert.equal(b.life, life0 - 3 - 3, '3 combat damage + 3 from the Ring');
});

await test('the Ring level and Ring-bearer survive save and resume', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const rb = await onField(g, a, bear('Bearer'));
  await g.ringTempt(a); await g.ringTempt(a);
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { players: g.players.map((p) => ({ name: p.name, isAI: true, ctrl: new AIController('normal') })) });
  const a2 = g2.players[0];
  assert.equal(a2.ringLevel, 2);
  assert.ok(a2.battlefield.find((c) => c.def.name === rb.def.name)?.flags.ringBearer);
});

await test('a deck may have up to nine Nazgûl (ten is flagged)', () => {
  const cmd = card('Witch-king', 'Legendary Creature — Wraith Noble', '', { power: '5', toughness: '5' });
  const r9 = JSON.stringify(validateDeck([cmd], Array.from({ length: 9 }, NAZGUL)));
  assert.ok(!r9.includes('More than one copy'), r9);
  assert.ok(JSON.stringify(validateDeck([cmd], Array.from({ length: 10 }, NAZGUL))).includes('More than one copy'));
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
