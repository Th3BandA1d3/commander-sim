// Bounty mode (Outlaws of Thunder Junction Commander mini-game). Run with: node tests/bounty.mjs
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { snapshot, gameFromSnapshot } from '../js/save.js';
import { BOUNTIES, BOUNTY_REWARDS } from '../js/data/bounties.js';
import { CHECKS, bountyTurnStart, bountyEndStep, bountyMet, bountyTally, bountyTargets } from '../js/bounty.js';
import { posterHtml, bountySheetHtml } from '../js/ui/bountyui.js';
import { buildRecap } from '../js/recap.js';
import { monoDeck, byName } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const deck = (cmd = 'Goreclaw, Terror of Qal Sisma', color = 'G', spells = ['Grizzly Bears', 'Llanowar Elves', 'Craw Wurm']) => { const d = monoDeck(cmd, color, spells); return { commanders: d.commanders.map((c) => makeDef(trim(c))), cards: d.cards.map((c) => makeDef(trim(c))) }; };
const ai = (name, d = deck()) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: d });
const def = (n) => makeDef(trim(byName[n]));
const treasures = (pl) => pl.battlefield.filter((p) => /Treasure/.test(p.def.name)).length;

// A 3-player game set up by hand (no game loop): player 0 is active, Bounties are on and started.
async function table(bountyId, { level = 1 } = {}) {
  const g = new Game({ players: [ai('A'), ai('B'), ai('C')], seed: 7, io: {}, settings: { bounties: true } });
  g.turn = 9; g.active = 0; g.stats.firstPlayer = 0;
  for (const p of g.players) p.turnsTaken = 3;
  const pl = g.players[0];
  g.bounty = { pile: BOUNTIES.map((b) => b.id).filter((id) => id !== bountyId), cur: bountyId, level, out: [], caught: [], started: true, claimedTurn: null, snap: null };
  const alive = [0, 1, 2]; g.bounty.snap = { turn: g.turn, p: 0, alive, left: 1, mostCards: [2], mostLife: [1] };
  return { g, pl };
}
const hit = (g, from, toP) => g.th.damage.push({ src: null, s: null, srcCtl: from, toP, n: 3, combat: true });

await test('the data file has the 12 Bounties, each with a check that exists', async () => {
  assert.equal(BOUNTIES.length, 12);
  assert.equal(new Set(BOUNTIES.map((b) => b.id)).size, 12);
  for (const b of BOUNTIES) { assert.ok(CHECKS[b.check], `${b.name}: check ${b.check}`); assert.match(b.text, /^At the beginning of your end step, if .*collect your reward\.$/); assert.ok(b.short.length < 70, b.name); }
  assert.deepEqual(BOUNTY_REWARDS.slice(1).map((r) => [r.treasures, r.draw || 0, !!r.choose]), [[1, 0, false], [2, 0, false], [2, 1, true], [2, 1, false]]);
});

await test('with Bounties off nothing happens', async () => {
  const g = new Game({ players: [ai('A'), ai('B')], seed: 3, io: {}, settings: { maxTurns: 6 } });
  await g.run();
  assert.equal(g.bounty, undefined);
  assert.ok(!g.logLines.some((l) => /WANTED|Bounty/.test(l.msg)));
});

await test("the first Bounty is revealed as the starting player's third turn begins", async () => {
  const g = new Game({ players: [ai('A'), ai('B'), ai('C')], seed: 11, io: {}, settings: { bounties: true, maxTurns: 4 } });
  await g.run();
  const first = g.players[g.stats.firstPlayer];
  const lines = g.logLines.map((l) => l.msg);
  const reveal = lines.findIndex((m) => /^WANTED: /.test(m));
  assert.ok(reveal > 0, 'a Bounty was revealed');
  const roundLine = lines.slice(0, reveal).reverse().find((m) => /^— Round /.test(m));
  assert.equal(roundLine, `— Round 3: ${first.name} —`);
});

await test('an unclaimed Bounty goes up a level each turn, to 4 at most', async () => {
  const { g } = await table('sovka');
  for (let k = 0; k < 5; k++) { g.turn++; await bountyTurnStart(g, g.players[g.turn % 3]); }
  assert.equal(g.bounty.level, 4);
  assert.equal(g.bounty.cur, 'sovka');
});

await test('Sleepy Sovka: no spells cast pays the level reward (level 2 = two Treasures)', async () => {
  const { g, pl } = await table('sovka', { level: 2 });
  await bountyEndStep(g, pl);
  assert.equal(treasures(pl), 2);
  assert.equal(g.bounty.cur, null); assert.deepEqual(g.bounty.out, ['sovka']);
  assert.deepEqual(g.bounty.caught.map((c) => [c.id, c.p, c.level]), [['sovka', 0, 2]]);
  assert.deepEqual(bountyTally(g), { 0: 1 });
});

await test('Sleepy Sovka: casting a spell means no capture', async () => {
  const { g, pl } = await table('sovka');
  g.th.casts.push({ p: 0, c: { types: ['creature'] }, from: 'hand' });
  await bountyEndStep(g, pl);
  assert.equal(treasures(pl), 0); assert.equal(g.bounty.cur, 'sovka');
});

await test('level 4 gives two Treasures and a card; level 3 lets the player choose', async () => {
  const { g, pl } = await table('sovka', { level: 4 });
  const hand = pl.hand.length; pl.library.push(g.makeCard(def('Forest'), pl));
  await bountyEndStep(g, pl);
  assert.equal(treasures(pl), 2); assert.equal(pl.hand.length, hand + 1);
  const t3 = await table('sovka', { level: 3 }); const p3 = t3.pl; p3.isAI = false;
  let asked = null; p3.ctrl = { chooseModes: async (gg, who, modes) => { asked = modes.map((m) => m.text); return [modes[1]]; } };
  p3.library.push(t3.g.makeCard(def('Forest'), p3));
  await bountyEndStep(t3.g, p3);
  assert.equal(asked.length, 2); assert.equal(treasures(p3), 0); assert.equal(p3.hand.length, 1);
});

await test('only one reward a turn', async () => {
  const { g, pl } = await table('sovka');
  await bountyEndStep(g, pl);
  g.bounty.cur = 'outsider'; g.bounty.level = 1;
  assert.equal(bountyMet(g, pl), false);
});

await test('jailbreak: an empty pile is refilled from the claimed Bounties', async () => {
  const { g, pl } = await table('sovka');
  g.bounty.pile = []; g.bounty.out = BOUNTIES.map((b) => b.id).filter((id) => id !== 'sovka');
  await bountyEndStep(g, pl);
  g.turn++; await bountyTurnStart(g, g.players[1]);
  assert.ok(g.logLines.some((l) => /Jailbreak!/.test(l.msg)));
  assert.equal(g.bounty.pile.length + 1, 12); assert.ok(g.bounty.cur); assert.equal(g.bounty.level, 1); assert.equal(g.bounty.out.length, 0);
});

await test('the turn-start notes: most cards, most life, left neighbour', async () => {
  const { g } = await table('frankie');
  const [a, b, c] = g.players; a.life = 30; b.life = 40; c.life = 40; c.hand.push(g.makeCard(def('Forest'), c));
  g.bounty.cur = null; g.turn++; await bountyTurnStart(g, a);
  assert.deepEqual(g.bounty.snap.mostLife, [1, 2]); assert.deepEqual(g.bounty.snap.mostCards, [2]); assert.equal(g.bounty.snap.left, 1);
});

await test('each combat Bounty reads combat damage to the right player', async () => {
  let t = await table('frankie'); assert.equal(CHECKS.hitMostLife(t.g, t.pl, t.g.bounty), false); hit(t.g, 0, 1); assert.equal(CHECKS.hitMostLife(t.g, t.pl, t.g.bounty), true);
  t = await table('lyssa'); hit(t.g, 0, 1); assert.equal(CHECKS.hitMostCards(t.g, t.pl, t.g.bounty), false); hit(t.g, 0, 2); assert.equal(CHECKS.hitMostCards(t.g, t.pl, t.g.bounty), true);
  t = await table('miron'); hit(t.g, 0, 2); assert.equal(CHECKS.hitLeft(t.g, t.pl, t.g.bounty), false); hit(t.g, 0, 1); assert.equal(CHECKS.hitLeft(t.g, t.pl, t.g.bounty), true);
  t = await table('vara'); hit(t.g, 0, 1); assert.equal(CHECKS.hitRight(t.g, t.pl, t.g.bounty), false); hit(t.g, 0, 2); assert.equal(CHECKS.hitRight(t.g, t.pl, t.g.bounty), true);
  t = await table('gorra'); hit(t.g, 0, 1); assert.equal(CHECKS.hitAll(t.g, t.pl), false); hit(t.g, 0, 2); assert.equal(CHECKS.hitAll(t.g, t.pl), true);
  t = await table('gorra'); t.g.th.damage.push({ srcCtl: 0, toP: 1, n: 2, combat: false }, { srcCtl: 0, toP: 2, n: 2, combat: false }); assert.equal(CHECKS.hitAll(t.g, t.pl), false, 'noncombat damage does not count');
});

await test('The Outsider, Rissa, Paq, Lord Fajjal, Squeakers and Eriana', async () => {
  let t = await table('outsider'); t.g.th.casts.push({ p: 0, c: { types: ['creature'] }, from: 'hand' }); assert.equal(CHECKS.castNotHand(t.g, t.pl), false);
  t.g.th.casts.push({ p: 0, c: { types: ['creature'] }, from: 'command' }); assert.equal(CHECKS.castNotHand(t.g, t.pl), true);
  t = await table('rissa'); t.g.th.casts.push({ p: 0, c: { types: ['instant'] }, from: 'hand', gyIS: 1 }); assert.equal(CHECKS.spellWithGy(t.g, t.pl), false);
  t.g.th.casts.push({ p: 0, c: { types: ['sorcery'] }, from: 'hand', gyIS: 2 }); assert.equal(CHECKS.spellWithGy(t.g, t.pl), true);
  t = await table('paq'); for (const n of ['Forest', 'Grizzly Bears', 'Lightning Bolt']) t.pl.graveyard.push(t.g.makeCard(def(n), t.pl)); assert.equal(CHECKS.gyFourTypes(t.g, t.pl), false);
  t.pl.graveyard.push(t.g.makeCard(def('Sol Ring'), t.pl)); assert.equal(CHECKS.gyFourTypes(t.g, t.pl), true);
  t = await table('fajjal'); t.g.th.toGy.push({ c: { isLand: true }, owner: 1 }); assert.equal(CHECKS.landToGy(t.g, t.pl), false);
  t.g.th.toGy.push({ c: { isLand: true }, owner: 0 }); assert.equal(CHECKS.landToGy(t.g, t.pl), true);
  t = await table('squeakers'); t.g.th.attacks.push({ p: 0, ids: ['a', 'b'], cs: [{ isLegendary: true, isCreature: true }, { isCreature: true }] }); assert.equal(CHECKS.legendAlone(t.g, t.pl), false);
  t.g.th.attacks.push({ p: 0, ids: ['a'], cs: [{ isLegendary: true, isCreature: true }] }); assert.equal(CHECKS.legendAlone(t.g, t.pl), true);
  t = await table('eriana'); assert.equal(CHECKS.crime(t.g, t.pl), false); (t.g.th.crimes ||= []).push(0); assert.equal(CHECKS.crime(t.g, t.pl), true);
});

await test('the engine notes crimes (Eriana)', async () => {
  const g = new Game({ players: [ai('A'), ai('B')], seed: 5, io: {}, settings: { bounties: true } });
  const [a, b] = g.players;
  await g.targetEvents(a, { targets: [[{ player: b }]] });
  assert.deepEqual(g.th.crimes, [0]);
  await g.targetEvents(a, { targets: [[{ player: a }]] });
  assert.deepEqual(g.th.crimes, [0]);
});

await test('Bounty state is saved and restored with the game', async () => {
  const { g } = await table('miron', { level: 3 });
  g.bounty.caught.push({ id: 'sovka', p: 1, round: 2, level: 1 });
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {}, makeCtrl: () => new AIController('normal') });
  assert.deepEqual(g2.bounty, g.bounty);
});

await test('whole AI games with Bounties on run without errors and pay rewards', async () => {
  let caught = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const g = new Game({ players: [ai('A'), ai('B', deck('Krenko, Mob Boss', 'R', ['Raging Goblin', 'Lightning Bolt', 'Goblin Instigator'])), ai('C')], seed, io: {}, settings: { bounties: true, maxTurns: 14 } });
    await g.run();
    assert.ok(g.bounty?.started, `seed ${seed}: Bounties started`);
    caught += g.bounty.caught.length;
    assert.equal(g.bounty.pile.length + g.bounty.out.length + (g.bounty.cur ? 1 : 0), 12, 'no Bounty lost or doubled');
  }
  assert.ok(caught > 0, 'someone captured a Bounty');
});

await test('the AI gets a small nudge toward the opponent the Bounty wants hit', async () => {
  const { g, pl } = await table('miron');
  assert.deepEqual(bountyTargets(g, pl), [1]);
  hit(g, 0, 1); assert.deepEqual(bountyTargets(g, pl), [], 'nothing more to chase once it is met');
  const t2 = await table('sovka'); assert.deepEqual(bountyTargets(t2.g, t2.pl), []);
  const off = new Game({ players: [ai('A'), ai('B')], seed: 2, io: {} }); off.turn = 1; assert.deepEqual(bountyTargets(off, off.players[0]), []);
});

await test('the poster, its sheet and the recap line', async () => {
  const { g, pl } = await table('frankie', { level: 3 });
  assert.match(posterHtml(g), /WANTED.*Frankie the Fang.*★★★☆/s);
  assert.match(bountySheetHtml(g), /Level 3: Create two Treasure tokens or draw a card\./);
  await bountyEndStep(g, pl); // not met: no capture
  hit(g, 0, 1); await bountyEndStep(g, pl);
  assert.match(posterHtml(g), /CAPTURED/);
  const rc = buildRecap(g, pl, null);
  assert.deepEqual(rc.bounties.map((x) => x.caught.length), [1, 0, 0]);
  assert.match(rc.text, /Bounties captured: A 1 · B 0 · C 0/);
  for (const html of [posterHtml(g), bountySheetHtml(g)]) assert.ok(!/undefined|NaN|null/.test(html));
  const off = new Game({ players: [ai('A'), ai('B')], seed: 2, io: {} });
  assert.equal(posterHtml(off), ''); assert.equal(buildRecap(off, off.players[0], null).bounties, null);
  const idle = new Game({ players: [ai('A'), ai('B')], seed: 2, io: {}, settings: { bounties: true } });
  assert.match(posterHtml(idle), /start on round 3/);
});

await test('the new files are in the offline list', async () => {
  const sw = (await import('node:fs')).readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const f of ['js/bounty.js', 'js/data/bounties.js', 'js/ui/bountyui.js']) assert.ok(sw.includes(`'${f}'`), f);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
