// node tests/fill.mjs — "Fill the rest" planning (js/fill.js).
import assert from 'node:assert/strict';
import { planFill, mergeNameVariants, cleanName } from '../js/fill.js';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.message); } };

// An average deck: 50 spells, 12 non-basic lands, 25 Forest + 12 Mountain (37 basics) = 99.
const T = {};
const avg = [];
for (let i = 0; i < 50; i++) { T['Spell ' + i] = 'Creature — Dinosaur'; avg.push({ name: 'Spell ' + i, qty: 1 }); }
for (let i = 0; i < 12; i++) { T['Land ' + i] = 'Land'; avg.push({ name: 'Land ' + i, qty: 1 }); }
T.Forest = 'Basic Land — Forest'; T.Mountain = 'Basic Land — Mountain'; T.Plains = 'Basic Land — Plains';
avg.push({ name: 'Forest', qty: 25 }, { name: 'Mountain', qty: 12 });
T['Extra 1'] = 'Instant'; T['Extra 2'] = 'Sorcery'; T['MDFC'] = 'Instant // Land';
const top = [{ name: 'Spell 49', inclusion: 9000 }, { name: 'Extra 1', inclusion: 5000 }, { name: 'Extra 2', inclusion: 4000 }];
const typeOf = (n) => T[n];
const count = (p) => p.spells.length + p.lands.length + Object.values(p.basics).reduce((s, k) => s + k, 0);

await test('an empty deck becomes a full 100 with the average deck\'s land count', () => {
  const have = new Map([['Zilortha', 1]]);
  const p = planFill({ have, need: 99, avg, top, typeOf, ci: 'RG' });
  assert.equal(count(p), 99); assert.equal(p.total, 99);
  const lands = p.lands.length + Object.values(p.basics).reduce((s, k) => s + k, 0);
  assert.equal(lands, 47); // target 42 (avg has 49, clamped) + 5 more because only 52 spells exist
});

await test('land target is clamped to 30–42', () => {
  const p = planFill({ have: new Map([['Zilortha', 1]]), need: 99, avg, top, typeOf, ci: 'RG' });
  const lands = p.lands.length + Object.values(p.basics).reduce((s, k) => s + k, 0);
  assert.ok(lands >= 42, `lands ${lands}`); // only 52 spells exist (50 + 2 extras), so the rest is lands
  assert.equal(p.spells.length, 52);
});

await test('cards already in the deck are never added again, and lands already there count', () => {
  const have = new Map([['Zilortha', 1], ['Spell 0', 1], ['Spell 1', 1], ['Land 0', 1], ['Forest', 10]]);
  const need = 100 - 14;
  const p = planFill({ have, need, avg, top, typeOf, ci: 'RG' });
  assert.equal(count(p), need);
  assert.ok(!p.spells.includes('Spell 0') && !p.spells.includes('Spell 1') && !p.lands.includes('Land 0'));
  assert.equal(new Set(p.spells).size, p.spells.length);
});

await test('a mostly built deck gets the most played spells first', () => {
  const have = new Map([['Zilortha', 1]]);
  for (let i = 0; i < 48; i++) have.set('Spell ' + i, 1);
  for (let i = 0; i < 12; i++) have.set('Land ' + i, 1);
  have.set('Forest', 25); have.set('Mountain', 12);
  const p = planFill({ have, need: 2, avg, top, typeOf, ci: 'RG' }); // 49 lands already: no more lands
  assert.equal(p.spells[0], 'Spell 49'); // ranked first by inclusion
  assert.equal(count(p), 2);
});

await test('basics follow the average deck\'s split and the commander\'s colours', () => {
  const have = new Map([['Zilortha', 1]]);
  for (let i = 0; i < 50; i++) have.set('Spell ' + i, 1);
  const p = planFill({ have, need: 49, avg, top: [], typeOf, ci: 'RG' });
  assert.ok(p.basics.Forest > p.basics.Mountain, JSON.stringify(p.basics));
  assert.ok(!p.basics.Plains);
});

await test('no average deck data: 37 lands, basics evenly across colours', () => {
  const p = planFill({ have: new Map([['X', 1]]), need: 99, avg: [], top: [], typeOf, ci: 'RG' });
  assert.equal(p.basics.Forest + p.basics.Mountain, 99); // no spells known → all lands, still 99 cards
  assert.ok(Math.abs(p.basics.Forest - p.basics.Mountain) <= 1);
});

await test('colourless commander gets Wastes; a modal spell // land counts as a spell', () => {
  const p = planFill({ have: new Map([['K', 1]]), need: 40, avg: [], top: [{ name: 'MDFC' }], typeOf, ci: '' });
  assert.deepEqual(p.spells, ['MDFC']);
  assert.equal(p.basics.Wastes, 39);
});

await test('nothing to add when the deck is full', () => {
  assert.equal(planFill({ have: new Map(), need: 0, avg, top, typeOf }).total, 0);
});

await test('v1.63: a card added from search as "X // X" is not added again by Fill the rest', () => {
  T['Command Tower'] = 'Land'; T['Birds of Paradise'] = 'Creature — Bird';
  const avg2 = [...avg, { name: 'Command Tower', qty: 1 }, { name: 'Birds of Paradise', qty: 1 }];
  const have = new Map([['Ramos', 1], ['Command Tower // Command Tower', 1], ['Birds of Paradise // Birds of Paradise', 1], ['command tower', 0]]);
  const p = planFill({ have, need: 97, avg: avg2, top, typeOf, ci: 'WUBRG' });
  assert.ok(!p.spells.includes('Birds of Paradise'), 'Birds added twice');
  assert.ok(!p.lands.includes('Command Tower'), 'Command Tower added twice');
});

await test('v1.63: repairing a deck merges spellings and drops the extra copy', () => {
  const deck = { commanders: [{ name: 'Ramos, Dragon Engine', qty: 1 }], cards: [
    { name: 'Command Tower // Command Tower', qty: 1 }, { name: 'Command Tower', qty: 1 }, { name: 'Reliquary Tower', qty: 1 }, { name: 'Reliquary Tower', qty: 1 },
    { name: 'Birds of Paradise // Birds of Paradise', qty: 1 }, { name: 'Forest', qty: 5 }, { name: 'Forest', qty: 3 }, { name: 'Relentless Rats', qty: 10 }, { name: 'Relentless Rats', qty: 5 },
    { name: 'Fire // Ice', qty: 1 } ] };
  const gone = mergeNameVariants(deck);
  assert.equal(gone, 2);
  const m = Object.fromEntries(deck.cards.map((c) => [c.name, c.qty]));
  assert.deepEqual(m, { 'Command Tower': 1, 'Reliquary Tower': 1, 'Birds of Paradise': 1, Forest: 8, 'Relentless Rats': 15, 'Fire // Ice': 1 });
  assert.equal(cleanName('Fire // Ice'), 'Fire // Ice'); // real split cards keep both halves
});

await test('v1.63: typed lowercase names match ("Command tower" = "Command Tower"), proper spelling kept', () => {
  T['Command Tower'] = 'Land'; T['Reliquary Tower'] = 'Land'; T['Sol Ring'] = 'Artifact';
  const avg2 = [...avg, { name: 'Command Tower', qty: 1 }, { name: 'Reliquary Tower', qty: 1 }, { name: 'Sol Ring', qty: 1 }];
  const p = planFill({ have: new Map([['Ramos', 1], ['Command tower', 1], ['Reliquary tower', 1], ['Sol ring', 1]]), need: 97, avg: avg2, top, typeOf, ci: 'WUBRG' });
  assert.ok(!p.lands.includes('Command Tower') && !p.lands.includes('Reliquary Tower') && !p.spells.includes('Sol Ring'));
  const deck = { commanders: [{ name: 'Ramos', qty: 1 }], cards: [{ name: 'Command tower', qty: 1 }, { name: 'Command Tower', qty: 1 }, { name: 'Reliquary tower', qty: 1 }, { name: 'Reliquary Tower', qty: 1 }] };
  assert.equal(mergeNameVariants(deck), 2);
  assert.deepEqual(deck.cards.map((c) => c.name), ['Command Tower', 'Reliquary Tower']);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
