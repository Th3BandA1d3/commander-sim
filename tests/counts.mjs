// node tests/counts.mjs — the shared list of things the game can count (js/counts.js, v1.65).
import assert from 'node:assert/strict';
import { COUNT_RULES, countRule, countable, countPhrases, whyNot } from '../js/counts.js';
import { COUNTS } from '../js/devfixes.js';
import { makeDef, unhandledOf } from '../js/cards.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { trim } from '../js/scryfall.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 3).join('\n     ')); } };
const card = (name, type_line, oracle_text, extra = {}) => makeDef({ name, type_line, oracle_text, oracle_id: 'o:' + name, cmc: 2, color_identity: [], mana_cost: '{2}', ...extra });
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const game = () => new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
const onField = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'battlefield'); await g.enterBattlefield(c, {}); return c; };

await test('every rule counts its own example', () => {
  for (const r of COUNT_RULES) assert.equal(countRule(r.example)?.rule.id, r.id, r.example);
});
await test('the fix builder only offers counts the game can count', () => {
  for (const c of COUNTS) assert.ok(countable(c), c);
});
await test('common wordings are countable; nonsense and unknown words are not', () => {
  for (const t of ['creatures you control', 'other Dragons you control', 'Elves you control', 'artifacts and/or enchantments you control', 'nonland permanents you control', 'the number of lands you control', 'creature cards in your graveyard', 'color among permanents you control', 'basic land type among lands you control', 'attacking creature you control', 'opponent you have'])
    assert.ok(countable(t), t);
  for (const t of ['time you attacked this turn', 'color among permanents with flying you control', 'card name among cards in your graveyard', 'flimsy creature you control'])
    assert.ok(!countable(t), t);
  // "tapped creature you control" is countable since v1.112 (tapped/untapped permanents), so the unknown-word check uses another word (v1.114).
  assert.ok(countable('tapped creature you control'));
  assert.match(whyNot('flimsy creature you control'), /"flimsy"/);
});
await test('finds count phrases in card text (name read as ~)', () => {
  assert.deepEqual(countPhrases('Vigilance\nFaeburrow Elder gets +1/+1 for each color among permanents you control.\n{T}: For each color among permanents you control, add one mana of that color.', 'Faeburrow Elder'), ['color among permanents you control']);
  assert.deepEqual(countPhrases('Put a +1/+1 counter on each creature for each artifacts, creatures, or enchantments you control.'), ['artifacts, creatures, or enchantments you control']);
  assert.deepEqual(countPhrases("Draw cards equal to the number of creatures you control."), ['creatures you control']);
  assert.deepEqual(countPhrases('Deal X damage, where X is the greatest power among creatures you control.'), ['the greatest power among creatures you control']);
});
await test('a size the game can\'t count is a Manual step, and the creature does not die at 0 toughness', async () => {
  const d = card('Odd Elder', 'Creature — Treefolk', 'Odd Elder gets +1/+1 for each time you attacked this turn.', { power: '0', toughness: '0' });
  assert.ok(unhandledOf(d).length, 'should be listed as not automated');
  assert.ok(d.statics.some((s) => s.kind === 'ptManual'));
  const g = game(); const a = g.players[0];
  const lines = []; const old = g.log.bind(g); g.log = (t, k) => { lines.push(t); return old(t, k); };
  const e = await onField(g, a, d);
  await g.checkSBA();
  assert.equal(e.zone, 'battlefield');
  assert.ok(lines.some((l) => /Manual step: Odd Elder's size/.test(l)), lines.join(' | '));
  e.damage = 1; await g.checkSBA(); // damage still kills it
  assert.equal(e.zone, 'graveyard');
});
await test('an effect that counts an unknown phrase logs a Manual step once instead of failing silently', () => {
  const g = game(); const a = g.players[0];
  const lines = []; const old = g.log.bind(g); g.log = (t, k) => { lines.push(t); return old(t, k); };
  assert.equal(g.countFor(a, 'time you attacked this turn', { def: { name: 'X' } }), 0);
  g.countFor(a, 'time you attacked this turn', { def: { name: 'X' } });
  assert.equal(lines.filter((l) => /can't count/.test(l)).length, 1);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
