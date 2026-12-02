// Planeswalker commanders (house rule, v1.75). Run with: node tests/walkers.mjs
import assert from 'node:assert/strict';
import { makeDef, commanderKind, canLeadDeck } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game, validateDeck } from '../js/engine.js';
import { borrowDeck } from '../js/edhrec.js';
import { byName, monoDeck } from './fixtures.mjs';
import { AIController } from '../js/ai.js';
const RULE_PLAYER = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const def = (n) => makeDef(trim(byName[n]));

await test('who can lead a deck', () => {
  assert.equal(commanderKind('Legendary Creature — Cat Warrior'), 'legal');
  assert.equal(commanderKind('Legendary Planeswalker — Ajani'), 'walker');
  assert.equal(commanderKind('Legendary Planeswalker — Teferi', 'Teferi, Temporal Archmage can be your commander.'), 'legal');
  assert.equal(commanderKind('Legendary Artifact — Vehicle', '', true), 'legal');
  assert.equal(commanderKind('Legendary Artifact — Vehicle', '', false), '');
  assert.equal(commanderKind('Planeswalker — Ajani'), '');
  assert.equal(commanderKind('Creature — Bear'), '');
  assert.equal(commanderKind('Legendary Enchantment'), '');
  assert.ok(canLeadDeck(def('Liliana of the Veil')));
  assert.ok(!canLeadDeck(def('Grizzly Bears')));
});
await test('a planeswalker commander passes deck checks', () => {
  const d = monoDeck('Liliana of the Veil', 'B', ['Doom Blade', 'Murder']);
  const w = validateDeck(d.commanders.map((c) => makeDef(trim(c))), d.cards.map((c) => makeDef(trim(c))));
  assert.ok(!w.some((x) => /legal commander/.test(x)), w.join(' | '));
});
await test('borrowed EDHREC deck is led by the walker and stays at 100', () => {
  const d = { title: 'x', commanders: [{ name: 'Selvala', qty: 1 }], cards: [{ name: 'Sol Ring', qty: 1 }, { name: 'Ajani, Mentor of Heroes', qty: 1 }, { name: 'Forest', qty: 50 }, { name: 'Plains', qty: 47 }], warnings: [] };
  const b = borrowDeck(d, 'Ajani, Mentor of Heroes', 'Selvala');
  assert.deepEqual(b.commanders, [{ name: 'Ajani, Mentor of Heroes', qty: 1 }]);
  assert.ok(!b.cards.some((c) => c.name.startsWith('Ajani')));
  assert.equal(b.cards.reduce((a, c) => a + c.qty, 0), 99);
  assert.equal(b.borrowedFrom, 'Selvala');
  assert.equal(d.cards.find((c) => c.name === 'Forest').qty, 50, 'input not changed');
});
for (let seed = 1; seed <= 6; seed++) await test(`full game with a planeswalker commander (seed ${seed})`, async () => {
  const ps = [RULE_PLAYER('Liliana', monoDeck('Liliana of the Veil', 'B', ['Doom Blade', "Night's Whisper", 'Vampire Nighthawk', 'Gravedigger', 'Murder', 'Sol Ring', 'Mind Stone'])),
    RULE_PLAYER('Green', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Llanowar Elves', 'Grizzly Bears', 'Craw Wurm', 'Sol Ring']))];
  const g = new Game({ players: ps, seed, io: { assist: async () => {} }, settings: { maxTurns: 30 } });
  await g.run();
  const lili = g.players[0];
  globalThis.__cast = (globalThis.__cast || 0) + ((lili.commanderCasts || lili.cmdCasts || 0) || [...lili.battlefield, ...lili.graveyard].some((c) => c.def.name === 'Liliana of the Veil') ? 1 : 0);
  assert.ok(g.over, 'game finished');
  for (const p of g.players) for (const z of ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield']) for (const c of p[z]) assert.equal(c.zone, z);
});
await test('the AI casts its planeswalker commander', () => assert.ok(globalThis.__cast >= 3, `cast in ${globalThis.__cast}/6 games`));
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
