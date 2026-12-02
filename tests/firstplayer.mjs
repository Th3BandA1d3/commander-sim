// Who goes first (v1.77). Run with: node tests/firstplayer.mjs
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const deck = () => { const d = monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears']); return { commanders: d.commanders.map((c) => makeDef(trim(c))), cards: d.cards.map((c) => makeDef(trim(c))) }; };
const ai = (name) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: deck() });
const human = (name, ctrl = {}) => ({ name, isAI: false, ctrl, deck: deck() });

await test('highest d20 wins; ties roll again; AI winner goes first', async () => {
  const firsts = new Map();
  for (let seed = 1; seed <= 200; seed++) {
    let seen;
    const g = new Game({ players: [ai('A'), ai('B'), ai('C'), ai('D')], seed, io: { firstRoll: async (i) => { seen = i; } } });
    const f = await g.rollForFirst();
    const last = seen.rounds.at(-1); const top = Math.max(...last.map((r) => r.n));
    assert.equal(last.filter((r) => r.n === top).length, 1, 'one winner in the last round');
    assert.equal(seen.winner, last.find((r) => r.n === top).player);
    assert.equal(f, seen.winner);
    for (let k = 1; k < seen.rounds.length; k++) { const prev = seen.rounds[k - 1]; const m = Math.max(...prev.map((r) => r.n)); assert.deepEqual(seen.rounds[k].map((r) => r.player), prev.filter((r) => r.n === m).map((r) => r.player)); }
    assert.ok(seen.rounds.flat().every((r) => r.n >= 1 && r.n <= 20));
    assert.equal(seen.choose, false);
    firsts.set(f.name, (firsts.get(f.name) || 0) + 1);
  }
  for (const n of ['A', 'B', 'C', 'D']) assert.ok(firsts.get(n) > 25, `${n} went first ${firsts.get(n)}/200`);
});
await test('a local human who wins picks who goes first', async () => {
  let done = 0;
  for (let seed = 1; seed <= 60 && done < 3; seed++) {
    const g = new Game({ players: [human('Me'), ai('Bot')], seed, io: { firstRoll: async (i) => (i.choose ? i.players[1] : null) } });
    const f = await g.rollForFirst();
    const won = g.logLines.some((l) => /Me wins the roll/.test(l.msg));
    if (won) { assert.equal(f.name, 'Bot'); assert.ok(g.logLines.some((l) => /chooses Bot to go first/.test(l.msg))); done++; }
    else assert.equal(f.name, 'Bot');
  }
  assert.equal(done, 3);
});
await test('an online player who wins is asked, and can go second', async () => {
  let asked = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = new Game({ players: [ai('Host'), human('Guest', { remote: true, yesNo: async () => { asked++; return false; } })], seed, io: {} });
    const f = await g.rollForFirst();
    if (g.logLines.some((l) => /Guest wins the roll/.test(l.msg))) assert.equal(f.name, 'Host');
  }
  assert.ok(asked > 0);
});
await test('goldfish do not roll', async () => {
  const p = ai('Goldfish'); p.goldfish = true;
  const g = new Game({ players: [human('Me'), p], seed: 3, io: { firstRoll: async () => { throw new Error('no roll expected'); } } });
  assert.equal((await g.rollForFirst()).name, 'Me');
});
await test('a full game starts with the roll in the log', async () => {
  const g = new Game({ players: [ai('A'), ai('B')], seed: 5, io: {}, settings: { maxTurns: 6 } });
  await g.run();
  assert.ok(g.logLines.some((l) => /Rolling for who goes first: A \d+, B \d+/.test(l.msg)));
  assert.ok(g.logLines.some((l) => /wins the roll and goes first/.test(l.msg)));
});
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
