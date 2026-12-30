// Big systems built in small steps (docs/systems-plan.md). Run with: node tests/systems.mjs
// Each system is tested with its switch turned on locally (and back off); with the switch off nothing changes.
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { SYSTEMS } from '../js/systems.js';
import { runVote, choiceName } from '../js/vote.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const game = (n = 4) => { const decks = [['Goreclaw, Terror of Qal Sisma', 'G'], ['Isamaru, Hound of Konda', 'W'], ['Goreclaw, Terror of Qal Sisma', 'G'], ['Isamaru, Hound of Konda', 'W']].slice(0, n);
  const g = new Game({ players: decks.map(([c, col], i) => mkP('P' + (i + 1), monoDeck(c, col, ['Grizzly Bears']))), seed: 5, io: { assist: async () => {} } }); g.active = 0; g.phase = 'main1'; return g; };
const withLog = (g) => { const seen = []; const old = g.log.bind(g); g.log = (m, ...r) => { seen.push(m); return old(m, ...r); }; return seen; };

console.log('Big systems (docs/systems-plan.md)');
await test('every switch is off until its release step', async () => {
  for (const k of ['voting', 'piles', 'turnOrder', 'ixidron', 'mindslaver']) assert.equal(SYSTEMS[k], false, k);
});

console.log('1. Voting — 1a: the vote engine');
await test('1a: each player votes once, starting with the given player and going in turn order', async () => {
  SYSTEMS.voting = true; try {
    const g = game(4); const [p1, p2, p3, p4] = g.players; const order = [];
    const r = await g.runVote({ choices: ['grace', 'condemnation'], starter: p3, pick: async (v) => { order.push(v.name); return v === p1 ? 'condemnation' : 'grace'; } });
    assert.deepEqual(order, ['P3', 'P4', 'P1', 'P2']); assert.deepEqual(r.tally.map((t) => t.n), [3, 1]); assert.deepEqual(r.winners, ['grace']); assert.equal(r.most, 3); assert.equal(r.votes.length, 4); assert.ok(p2 && p4);
  } finally { SYSTEMS.voting = false; }
});
await test('1a: ties give every tied choice; extra votes count; a vote outside the choices goes to the first choice', async () => {
  SYSTEMS.voting = true; try {
    const g = game(4); const [p1, p2] = g.players; const seen = withLog(g);
    const r = await g.runVote({ choices: ['time', 'money'], starter: p1, pick: async (v) => (v.index % 2 ? 'money' : 'time') }); assert.deepEqual(r.winners, ['time', 'money'], 'two each: tied'); assert.ok(seen.some((m) => /tied: Time and Money/.test(m)), 'the result is in the log');
    const r2 = await g.runVote({ choices: ['time', 'money'], starter: p1, extraVotes: { [p2.index]: 2 }, pick: async (v) => (v === p2 ? 'money' : 'time') }); assert.deepEqual(r2.tally.map((t) => t.n), [3, 3]); assert.equal(r2.votes.filter((z) => z.voter === p2).length, 3);
    const r3 = await g.runVote({ choices: ['time', 'money'], starter: p1, pick: async () => 'nonsense' }); assert.deepEqual(r3.winners, ['time']);
  } finally { SYSTEMS.voting = false; }
});
await test('1a: cards and permanents can be voted for; players who lost the game do not vote', async () => {
  SYSTEMS.voting = true; try {
    const g = game(3); const [p1, p2, p3] = g.players; p2.lost = true; const a = p1.battlefield[0] || { def: { name: 'Card A' } }; const b = { def: { name: 'Card B' } };
    const r = await g.runVote({ choices: [a, b], starter: p1, pick: async () => b }); assert.equal(r.votes.length, 2); assert.deepEqual(r.winners, [b]); assert.equal(choiceName(b), 'Card B'); assert.ok(p3);
    const r0 = await g.runVote({ choices: [], starter: p1 }); assert.deepEqual(r0.winners, []);
  } finally { SYSTEMS.voting = false; }
});
await test('1a: with no pick given, a player votes through their controller (chooseVote), else for the first choice', async () => {
  const g = game(2); const [p1, p2] = g.players; p2.ctrl = { ...p2.ctrl, chooseVote: async (_g, _p, cs) => cs[1] };
  const r = await runVote(g, { choices: ['a', 'b'], starter: p1 }); assert.ok(!p1.ctrl.chooseVote, 'the AI has no voting yet (step 1b)'); assert.deepEqual(r.votes.map((z) => z.choice), ['a', 'b']);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
