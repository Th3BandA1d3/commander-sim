// Planechase mode (casual Magic variant, Comprehensive Rules 901). Run with: node tests/planechase.mjs
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { snapshot, gameFromSnapshot } from '../js/save.js';
import { PLANES, PLANECHASE_RULES, planeById } from '../js/data/planes.js';
import { planeRead, planechaseTurnStart, rollAction, rollPlanarDie, rollCost, canRoll, currentPlane, planeswalk } from '../js/planechase.js';
import { planeHtml, planeSheetHtml } from '../js/ui/planeui.js';
import { buildRecap } from '../js/recap.js';
import { monoDeck, byName } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const deck = (cmd = 'Goreclaw, Terror of Qal Sisma', color = 'G', spells = ['Grizzly Bears', 'Llanowar Elves', 'Craw Wurm']) => { const d = monoDeck(cmd, color, spells); return { commanders: d.commanders.map((c) => makeDef(trim(c))), cards: d.cards.map((c) => makeDef(trim(c))) }; };
const ai = (name, d = deck()) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: d });
const def = (n) => makeDef(trim(byName[n]));
const onField = (g, pl, n) => { const c = g.makeCard(def(n), pl); g.put(c, pl, 'battlefield'); c.sick = false; return c; };
const lands = (g, pl, k) => { for (let i = 0; i < k; i++) onField(g, pl, 'Forest'); };
const named = (pl, re) => pl.battlefield.filter((p) => re.test(p.def.name)).length;

// A 3-player game set up by hand (no game loop): player 0 is active in their first main phase, on the plane `id`.
function table(id = 'krosa') {
  const g = new Game({ players: [ai('A'), ai('B'), ai('C')], seed: 7, io: {}, settings: { planechase: true } });
  g.turn = 5; g.active = 0; g.phase = 'main1'; g.stats.firstPlayer = 0;
  planechaseTurnStart(g);
  const pc = g.planechase; if (pc.cur !== id) { pc.deck = pc.deck.filter((x) => x !== id); pc.deck.unshift(pc.cur); pc.cur = id; }
  return { g, pl: g.players[0] };
}
// Put `id` on top of the planar deck, so the next planeswalk goes there.
const onTop = (g, id) => { const pc = g.planechase; pc.deck = pc.deck.filter((x) => x !== id); pc.deck.push(id); };

await test('the starter planar deck: 22 planes and 2 phenomena, every line read by the card reader', async () => {
  assert.equal(PLANES.length, 24);
  assert.equal(PLANES.filter((p) => p.kind === 'phenomenon').length, 2);
  assert.equal(new Set(PLANES.map((p) => p.id)).size, 24);
  assert.equal(new Set(PLANES.map((p) => p.name)).size, 24);
  for (const p of PLANES) {
    const r = planeRead(p);
    assert.deepEqual(r.unread, [], `${p.name}: unread lines`);
    const lines = p.text.replace(/\s*\([^)]*\)/g, '').split('\n').filter((s) => s.trim()).length;
    const upkeepToo = (p.text.match(/(?:and|or) at the beginning of your upkeep/g) || []).length;
    assert.equal(r.def.triggers.length + r.anthems.length, lines + upkeepToo, `${p.name}: one ability per line`);
    if (p.kind === 'plane') assert.ok(r.def.triggers.some((t) => t.on[0].event === 'planarChaos'), `${p.name}: a chaos ability`);
    assert.ok(p.short && p.short.length < 80, `${p.name}: short text`);
  }
  assert.ok(PLANECHASE_RULES.length >= 4);
});

await test('with Planechase off nothing happens', async () => {
  const g = new Game({ players: [ai('A'), ai('B')], seed: 3, io: {}, settings: { maxTurns: 6 } });
  await g.run();
  assert.equal(g.planechase, undefined);
  assert.ok(!g.logLines.some((l) => /Planechase|planar die|planeswalks/.test(l.msg)));
  assert.equal(planeHtml(g), '');
  assert.equal(buildRecap(g, g.players[0], null).planes, null);
});

await test('the game starts on a plane (never a phenomenon), and nothing triggers then', async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const g = new Game({ players: [ai('A'), ai('B')], seed, io: {}, settings: { planechase: true } });
    g.turn = 1; g.active = 0;
    planechaseTurnStart(g);
    assert.equal(planeById(g.planechase.cur).kind, 'plane');
    assert.equal(g.planechase.deck.length + 1, PLANES.length);
    assert.deepEqual(g.planechase.seen, [g.planechase.cur]);
    planechaseTurnStart(g); // a second turn start sets nothing up again
    assert.equal(g.planechase.seen.length, 1);
  }
});

await test('the first roll each turn is free, then {1}, then {2}; a new turn starts at free again', async () => {
  const { g, pl } = table('goldmeadow'); lands(g, pl, 3);
  assert.deepEqual([rollAction(g, pl).cost, rollAction(g, pl).label], [0, 'Roll the planar die (free)']);
  await rollPlanarDie(g, pl); assert.equal(rollCost(g), 1);
  assert.equal(rollAction(g, pl).label, 'Roll the planar die ({1})');
  if (g.planechase.cur !== 'goldmeadow') { g.planechase.cur = 'goldmeadow'; }
  await rollPlanarDie(g, pl); assert.equal(rollCost(g), 2);
  assert.equal(pl.battlefield.filter((p) => g.isLand(p) && p.tapped).length, 1, 'paid {1}');
  g.turn++; assert.equal(rollCost(g), 0);
});

await test("a roll you can't pay for isn't offered", async () => {
  const { g, pl } = table('goldmeadow');
  await rollPlanarDie(g, pl, { face: 'blank' });
  assert.equal(rollAction(g, pl), null, 'no lands, so no {1} roll');
  lands(g, pl, 1); assert.equal(rollAction(g, pl).cost, 1);
});

await test("only the player whose turn it is rolls, in a main phase, with an empty stack", async () => {
  const { g, pl } = table();
  assert.ok(canRoll(g, pl));
  assert.ok(!canRoll(g, g.players[1]), 'not on someone else\'s turn');
  g.phase = 'combat'; assert.ok(!canRoll(g, pl), 'not in combat');
  g.phase = 'main2'; assert.ok(canRoll(g, pl), 'second main phase is fine');
  g.stack.push({ kind: 'ability' }); assert.ok(!canRoll(g, pl), 'not with something on the stack');
  g.stack.pop();
  assert.ok(g.legalActions(pl).some((a) => a.type === 'planarDie'));
  assert.ok(!g.legalActions(g.players[1]).some((a) => a.type === 'planarDie'));
});

await test('chaos: the plane\'s chaos ability goes off for the player whose turn it is', async () => {
  let t = table('goldmeadow');
  await rollPlanarDie(t.g, t.pl, { face: 'chaos' });
  assert.equal(named(t.pl, /Goat/), 1);
  assert.equal(named(t.g.players[1], /Goat/), 0);
  t = table('fourth-sphere');
  await rollPlanarDie(t.g, t.pl, { face: 'chaos' });
  assert.equal(named(t.pl, /Zombie/), 1);
  t = table('panopticon'); const h = t.pl.hand.length; t.pl.library.push(t.g.makeCard(def('Forest'), t.pl));
  await rollPlanarDie(t.g, t.pl, { face: 'chaos' });
  assert.equal(t.pl.hand.length, h + 1);
});

await test('a blank roll does nothing but count', async () => {
  const { g, pl } = table('goldmeadow');
  await rollPlanarDie(g, pl, { face: 'blank' });
  assert.equal(named(pl, /Goat/), 0); assert.equal(g.planechase.cur, 'goldmeadow');
  assert.deepEqual(g.planechase.last, { face: 'blank', p: 0, turn: 5 });
});

await test('planeswalk: the plane goes to the bottom, the top card turns up and its arrival ability goes off', async () => {
  const { g, pl } = table('krosa');
  onTop(g, 'riptide-island');
  await rollPlanarDie(g, pl, { face: 'planeswalk' });
  assert.equal(g.planechase.cur, 'riptide-island');
  assert.equal(g.planechase.deck[0], 'krosa', 'Krosa went to the bottom');
  assert.equal(named(pl, /Sliver/), 2);
  assert.equal(g.planechase.walks, 1);
  assert.deepEqual(g.planechase.seen.slice(-1), ['riptide-island']);
  assert.equal(g.planechase.deck.length + 1, PLANES.length, 'no card lost');
});

await test('a phenomenon happens, then the player planeswalks away from it', async () => {
  const { g, pl } = table('krosa');
  for (const p of g.players) for (let i = 0; i < 6; i++) p.library.push(g.makeCard(def('Forest'), p));
  const hands = g.players.map((p) => p.hand.length);
  onTop(g, 'panopticon'); onTop(g, 'mutual-epiphany');
  await planeswalk(g, pl);
  assert.deepEqual(g.players.map((p) => p.hand.length), hands.map((n, i) => n + 4 + (i === 0 ? 1 : 0)), 'everyone drew four, then A drew one for Panopticon');
  assert.equal(g.planechase.cur, 'panopticon');
  assert.equal(g.planechase.walks, 2);
});

await test('Planewide Disaster destroys all creatures', async () => {
  const { g, pl } = table('krosa');
  onField(g, pl, 'Grizzly Bears'); onField(g, g.players[1], 'Craw Wurm');
  onTop(g, 'goldmeadow'); onTop(g, 'planewide-disaster');
  await planeswalk(g, pl);
  assert.equal(g.players.reduce((n, p) => n + p.battlefield.filter((q) => g.isCreature(q)).length, 0), 0);
  assert.equal(g.planechase.cur, 'goldmeadow');
});

await test('always-on plane abilities: Krosa gives +2/+2, Gavony vigilance, Sokenzan +1/+1 and haste', async () => {
  let t = table('krosa'); const b = onField(t.g, t.g.players[1], 'Grizzly Bears');
  assert.deepEqual([t.g.power(b), t.g.toughness(b)], [4, 4]);
  t.g.planechase.cur = 'goldmeadow'; assert.deepEqual([t.g.power(b), t.g.toughness(b)], [2, 2], 'gone when the plane leaves');
  t = table('gavony'); const v = onField(t.g, t.pl, 'Grizzly Bears'); assert.ok(t.g.hasKw(v, 'vigilance'));
  t = table('sokenzan'); const s = onField(t.g, t.pl, 'Grizzly Bears'); assert.ok(t.g.hasKw(s, 'haste')); assert.equal(t.g.power(s), 3);
});

await test('"your upkeep" on a plane means the player whose turn it is', async () => {
  const { g } = table('unit-hq');
  g.active = 1; const b = g.players[1];
  await g.fireTriggers('upkeep', { player: b }); await g.flushEvents?.();
  assert.equal(named(b, /Soldier/), 1);
  assert.equal(named(g.players[0], /Soldier/), 0);
});

await test('cards that say "planeswalk", "chaos ensues" or "roll the planar die" work in Planechase games', async () => {
  const { g, pl } = table('goldmeadow');
  await g.runEffect({ type: 'planarNothing', what: 'chaos' }, { controller: pl, source: null });
  assert.equal(named(pl, /Goat/), 1);
  const before = g.planechase.rolls;
  await rollPlanarDie(g, pl, { free: true, face: 'blank' });
  assert.equal(g.planechase.rolls, before, 'a card\'s roll costs nothing and does not raise the cost');
  onTop(g, 'gavony'); await g.runEffect({ type: 'planarNothing', what: 'planeswalk' }, { controller: pl, source: null });
  assert.equal(g.planechase.cur, 'gavony');
  const off = new Game({ players: [ai('A'), ai('B')], seed: 2, io: {} }); off.turn = 1;
  await off.runEffect({ type: 'planarNothing', what: 'planeswalk' }, { controller: off.players[0], source: null });
  assert.match(off.logLines.at(-1).msg, /isn't a Planechase game/);
});

await test("every starter plane's chaos and arrival abilities run on a busy board without errors", async () => {
  for (const p of PLANES) {
    const { g, pl } = table(p.id === 'krosa' ? 'gavony' : 'krosa');
    for (const q of g.players) { lands(g, q, 3); onField(g, q, 'Grizzly Bears'); onField(g, q, 'Llanowar Elves'); g.put(g.makeCard(def('Craw Wurm'), q), q, 'graveyard'); for (let i = 0; i < 12; i++) g.put(g.makeCard(def(i % 3 ? 'Forest' : 'Grizzly Bears'), q), q, 'library'); }
    onTop(g, p.id); await planeswalk(g, pl);
    if (p.kind === 'plane') { assert.equal(g.planechase.cur, p.id); await rollPlanarDie(g, pl, { face: 'chaos' }); }
    assert.ok(!g.logLines.some((l) => /error|undefined|NaN/i.test(l.msg)), `${p.name}: ${g.logLines.slice(-3).map((l) => l.msg).join(' / ')}`);
  }
});

await test('Planechase is saved and restored with the game', async () => {
  const { g, pl } = table('krosa');
  await rollPlanarDie(g, pl, { face: 'planeswalk' });
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), { io: {}, makeCtrl: () => new AIController('normal') });
  assert.deepEqual(g2.planechase, g.planechase);
  assert.ok(g2.settings.planechase);
});

await test('the AI rolls its free roll first thing, and pays for more only after combat', async () => {
  const { g, pl } = table('goldmeadow'); lands(g, pl, 6);
  const a = rollAction(g, pl);
  assert.ok(pl.ctrl.scoreAction(g, pl, a) > 10, 'free roll in the first main phase');
  await rollPlanarDie(g, pl, { face: 'blank' });
  assert.ok(pl.ctrl.scoreAction(g, pl, rollAction(g, pl)) < 0, 'no paid roll before combat');
  g.phase = 'main2'; assert.ok(pl.ctrl.scoreAction(g, pl, rollAction(g, pl)) > 0.4, 'a {1} roll with spare mana after combat');
  await rollPlanarDie(g, pl, { face: 'blank' }); await rollPlanarDie(g, pl, { face: 'blank' });
  assert.ok(pl.ctrl.scoreAction(g, pl, rollAction(g, pl)) < 0, 'never {3} or more');
});

await test('whole AI games with Planechase on run without errors, roll and planeswalk', async () => {
  let walks = 0; let rolls = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const g = new Game({ players: [ai('A'), ai('B', deck('Krenko, Mob Boss', 'R', ['Raging Goblin', 'Lightning Bolt', 'Goblin Instigator'])), ai('C')], seed, io: {}, settings: { planechase: true, maxTurns: 24 } });
    await g.run();
    assert.ok(g.planechase?.cur, `seed ${seed}: Planechase started`);
    walks += g.planechase.walks;
    rolls += g.logLines.filter((l) => /rolls the planar die/.test(l.msg)).length;
    assert.equal(g.planechase.deck.length + 1, PLANES.length, 'no plane lost or doubled');
    assert.equal(planeById(g.planechase.cur).kind, 'plane', 'never left on a phenomenon');
  }
  assert.ok(rolls > 20, `rolled ${rolls} times`); assert.ok(walks > 0, 'someone planeswalked');
});

await test('the plane strip, its sheet and the recap line', async () => {
  const { g, pl } = table('krosa');
  assert.match(planeHtml(g), /Krosa.*Dominaria.*\+2\/\+2/s);
  await rollPlanarDie(g, pl, { face: 'blank' });
  assert.match(planeHtml(g), /blank/i);
  const sh = planeSheetHtml(g, pl);
  assert.match(sh, /All creatures get \+2\/\+2\./); assert.match(sh, /Whenever chaos ensues/);
  assert.match(sh, /23 cards left/);
  onTop(g, 'gavony'); await planeswalk(g, pl);
  const rc = buildRecap(g, pl, null);
  assert.deepEqual(rc.planes, ['Krosa', 'Gavony']);
  assert.match(rc.text, /Planes visited: Krosa → Gavony/);
  for (const html of [planeHtml(g), planeSheetHtml(g, pl)]) assert.ok(!/undefined|NaN|null/.test(html));
});

await test('the new files are in the offline list', async () => {
  const sw = (await import('node:fs')).readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const f of ['js/planechase.js', 'js/data/planes.js', 'js/ui/planeui.js']) assert.ok(sw.includes(`'${f}'`), f);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
