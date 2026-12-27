// The Dictionary (v1.191): node tests/dictionary.mjs
import assert from 'node:assert/strict';
import { dictionary, searchDictionary, wordsOn, KINDS } from '../js/dictionary.js';
import { CREATURE_TYPES } from '../js/data/creaturetypes.js';
import { CREATURE_TYPES as OFFICIAL } from '../js/data/creature-types.js';
import { KEYWORDS } from '../js/data/keywords.js';
let pass = 0; let fail = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ✓ ' + name); } catch (e) { fail++; console.log('  ✗ ' + name + '\n    ' + e.message); } };
const first = (q, o) => searchDictionary(q, o).hits[0]?.n; const D = dictionary(); const names = D.map((e) => e.n.toLowerCase());
test('every entry has a name, a known kind and words; no name twice', () => { const kinds = new Set(KINDS.map((k) => k[0])); for (const e of D) { assert.ok(e.n && kinds.has(e.k) && String(e.t).trim().length > 5, e.n); assert.ok(!/undefined|unconfirmed/.test(e.t), e.n); } assert.equal(new Set(names).size, names.length); });
test('every keyword and creature type is in it', () => { for (const k of KEYWORDS) assert.ok(names.includes(k.n.toLowerCase()), k.n); for (const [t] of CREATURE_TYPES) assert.ok(names.some((n) => n === t.toLowerCase() || n === `${t.toLowerCase()} (creature type)`), t); });
test('every type you can choose in a game is in it', () => { for (const t of OFFICIAL) assert.ok(names.some((n) => n.replace(' (creature type)', '') === String(t).toLowerCase().replace('time-lord', 'time lord')), t); });
test('the turn steps are in turn order', () => { assert.deepEqual(D.filter((e) => e.k === 'step').map((e) => e.n).slice(0, 4), ['Untap step', 'Upkeep', 'Draw step', 'Main phase 1']); });
test('the exact word comes first', () => { for (const q of ['Upkeep', 'scry', 'Poison', 'Elf', 'Flying', 'Treasure token', '+1/+1 counter', 'Goblin']) assert.equal(first(q)?.toLowerCase(), q.toLowerCase()); });
test('plurals, numbers, other names and misspellings find it too', () => { for (const [q, n] of [['goblins', 'Goblin'], ['elves', 'Elf'], ['scry 2', 'Scry'], ['etb', 'Enters'], ['cmc', 'Mana value'], ['sac', 'Sacrifice'], ['treasure', 'Treasure token'], ['upkep', 'Upkeep'], ['vigilence', 'Vigilance']]) assert.equal(first(q), n, q); assert.equal(searchDictionary('upkep').near, true); });
test('odd input is safe; nonsense finds nothing', () => { for (const q of ['', '   ', '(', '[a', '*', '\\', '<b>', '{T}', 'zzzzzz']) assert.ok(Array.isArray(searchDictionary(q).hits)); assert.equal(searchDictionary('zzzzzz').hits.length, 0); });
test('a tab only shows its own kind', () => { assert.ok(searchDictionary('', { kind: 'type' }).hits.every((e) => e.k === 'type')); assert.equal(first('zombie', { kind: 'keyword' }) === 'Zombie', false); });
test('"In this game" picks the words on the cards given, and only those', () => { const w = wordsOn([{ text: 'Flying, toxic 1\nWhen this creature enters, scry 2 and create a Treasure token.', subtypes: ['phyrexian', 'bird'] }]).map((e) => e.n); for (const n of ['Flying', 'Toxic', 'Scry', 'Treasure token', 'Phyrexian', 'Bird']) assert.ok(w.includes(n), n); for (const n of ['Create', 'Goblin', 'Trample', 'Upkeep']) assert.ok(!w.includes(n), n); assert.deepEqual(wordsOn([]), []); });
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
