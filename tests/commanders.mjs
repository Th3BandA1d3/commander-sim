// Who can be a commander (official rules only). Run with: node tests/commanders.mjs
import assert from 'node:assert/strict';
import { makeDef, commanderKind, canLeadDeck } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { validateDeck } from '../js/engine.js';
import { byName, monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const def = (n) => makeDef(trim(byName[n]));

await test('only legal commanders can lead a deck', () => {
  assert.equal(commanderKind('Legendary Creature — Cat Warrior'), 'legal');
  assert.equal(commanderKind('Legendary Planeswalker — Teferi', 'Teferi, Temporal Archmage can be your commander.'), 'legal');
  assert.equal(commanderKind('Legendary Artifact — Vehicle', '', true), 'legal');
  assert.equal(commanderKind('Legendary Artifact — Vehicle', '', false), '');
  assert.equal(commanderKind('Legendary Planeswalker — Ajani'), '');
  assert.equal(commanderKind('Creature — Bear'), '');
  assert.ok(!canLeadDeck(def('Liliana of the Veil')));
});
await test('an ordinary planeswalker commander gets a warning', () => {
  const d = monoDeck('Liliana of the Veil', 'B', ['Doom Blade', 'Murder']);
  const w = validateDeck(d.commanders.map((c) => makeDef(trim(c))), d.cards.map((c) => makeDef(trim(c))));
  assert.ok(w.some((x) => /Liliana of the Veil may not be a legal commander/.test(x)), w.join(' | '));
});
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
