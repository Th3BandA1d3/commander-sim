// Archenemy mode (casual Magic variant, Comprehensive Rules 904). Run with: node tests/archenemy.mjs
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { snapshot, gameFromSnapshot } from '../js/save.js';
import { SCHEMES, ARCHENEMY_RULES, schemeById } from '../js/data/schemes.js';
import { schemeRead, archenemyTurnStart, setSchemeInMotion, archenemyOf, currentScheme, aiSchemeX } from '../js/archenemy.js';
import { schemeHtml, schemeSheetHtml, schemeRevealHtml } from '../js/ui/schemeui.js';
import { buildRecap } from '../js/recap.js';
import { monoDeck, byName } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const deck = (cmd = 'Goreclaw, Terror of Qal Sisma', color = 'G', spells = ['Grizzly Bears', 'Llanowar Elves', 'Craw Wurm']) => { const d = monoDeck(cmd, color, spells); return { commanders: d.commanders.map((c) => makeDef(trim(c))), cards: d.cards.map((c) => makeDef(trim(c))) }; };
const ai = (name, d = deck()) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: d });
const def = (n) => makeDef(trim(byName[n]));
const card = (g, pl, n, zone) => { const c = g.makeCard(def(n), pl); g.put(c, pl, zone); return c; };
const onField = (g, pl, n) => { const c = card(g, pl, n, 'battlefield'); c.sick = false; return c; };
const lands = (g, pl, k, n = 'Forest') => { for (let i = 0; i < k; i++) onField(g, pl, n); };
const named = (pl, re) => pl.battlefield.filter((p) => re.test(p.def.name)).length;
const clean = (g) => !g.logLines.some((l) => /\berror\b|undefined|NaN/i.test(l.msg));

// A 1-vs-1 game set up by hand (no game loop): A is the archenemy, in their first main phase, and B is the hero.
// The scheme `id` is on top of the scheme deck, so the next scheme set in motion is that one.
function table(id) {
  const g = new Game({ players: [ai('A'), ai('B')], seed: 7, io: {}, settings: { archenemy: 0 } });
  g.turn = 5; g.active = 0; g.phase = 'main1'; g.stats.firstPlayer = 0;
  for (const p of g.players) { p.library.length = 0; p.hand.length = 0; }
  archenemyTurnStart(g);
  if (id) { const ae = g.archenemy; ae.deck = ae.deck.filter((x) => x !== id); ae.deck.push(id); }
  return { g, A: g.players[0], B: g.players[1] };
}
const go = async (t) => { await setSchemeInMotion(t.g, t.A); await t.g.flushEvents?.(); await t.g.checkSBA(); return t; };

await test('the starter scheme deck: 21 schemes, every line read by the card reader, none ongoing', async () => {
  assert.equal(SCHEMES.length, 21);
  assert.equal(new Set(SCHEMES.map((s) => s.id)).size, 21);
  assert.equal(new Set(SCHEMES.map((s) => s.name)).size, 21);
  for (const s of SCHEMES) {
    const r = schemeRead(s);
    assert.deepEqual(r.unread, [], `${s.name}: unread lines`);
    assert.equal(r.def.triggers.length, s.text.split('\n').filter((x) => x.trim()).length, `${s.name}: one ability per line`);
    assert.ok(r.def.triggers.every((t) => t.on[0].event === 'setInMotion'), `${s.name}: goes off when set in motion`);
    assert.ok(!/ongoing|abandon/i.test(s.text), `${s.name}: not an ongoing scheme`);
    assert.ok(s.short && s.short.length < 80, `${s.name}: short text`);
  }
  assert.ok(ARCHENEMY_RULES.length >= 4);
});

await test('with Archenemy off nothing happens', async () => {
  const g = new Game({ players: [ai('A'), ai('B')], seed: 3, io: {}, settings: { maxTurns: 6 } });
  await g.run();
  assert.equal(g.archenemy, undefined); assert.equal(archenemyOf(g), null);
  assert.ok(!g.logLines.some((l) => /scheme|archenemy/i.test(l.msg)));
  assert.equal(schemeHtml(g), '');
  assert.equal(buildRecap(g, g.players[0], null).schemes, null);
});

await test('the archenemy goes first, whoever would have won the roll', async () => {
  for (const boss of [0, 1]) for (let seed = 1; seed <= 6; seed++) {
    const g = new Game({ players: [ai('A'), ai('B')], seed, io: {}, settings: { archenemy: boss, maxTurns: 1 } });
    await g.run();
    assert.equal(g.stats.firstPlayer, boss, `seed ${seed}`);
    assert.ok(g.logLines.some((l) => l.msg === `${g.players[boss].name} is the archenemy and goes first.`));
  }
});

await test("a scheme is set in motion on each of the archenemy's turns, and only theirs", async () => {
  const g = new Game({ players: [ai('A'), ai('B')], seed: 5, io: {}, settings: { archenemy: 1, maxTurns: 8 } });
  await g.run();
  const turnsOfB = g.logLines.filter((l) => /^B's turn|Turn \d+ — B/.test(l.msg)).length;
  const sets = g.logLines.filter((l) => /sets a scheme in motion/.test(l.msg));
  assert.ok(sets.length >= 3, `set ${sets.length} schemes`);
  assert.ok(sets.every((l) => l.msg.startsWith('B ')), 'only the archenemy');
  assert.equal(sets.length, g.archenemy.seen.length);
  if (turnsOfB) assert.equal(sets.length, turnsOfB);
  assert.equal(new Set(sets.map((l) => l.t)).size, sets.length, 'one a turn');
});

await test('the scheme deck is shuffled once and a used scheme goes to the bottom, so the deck goes round in order', async () => {
  const { g, A } = table();
  const order = [...g.archenemy.deck].reverse();
  for (let i = 0; i < SCHEMES.length + 3; i++) { g.turn = 5 + i * 2; await setSchemeInMotion(g, A); }
  assert.deepEqual(g.archenemy.seen, [...order, ...order.slice(0, 3)]);
  assert.equal(g.archenemy.deck.length, SCHEMES.length, 'no scheme lost or doubled');
  const shuffles = new Set(); for (let seed = 1; seed <= 6; seed++) { const g2 = new Game({ players: [ai('A'), ai('B')], seed, io: {}, settings: { archenemy: 0 } }); archenemyTurnStart(g2); shuffles.add(g2.archenemy.deck.join()); archenemyTurnStart(g2); assert.equal(g2.archenemy.seen.length, 0); }
  assert.ok(shuffles.size > 1, 'shuffled');
});

await test("the hero can't set a scheme in motion", async () => {
  const { g, B } = table('look-skyward-and-despair');
  assert.equal(await setSchemeInMotion(g, B), false);
  assert.equal(g.archenemy.seen.length, 0);
});

// ---------- every scheme does what its card says ----------
await test('A Reckoning Approaches puts a creature from the top six onto the battlefield', async () => {
  const t = table('a-reckoning-approaches');
  for (const n of ['Forest', 'Forest', 'Craw Wurm', 'Forest', 'Forest', 'Forest', 'Island']) card(t.g, t.A, n, 'library');
  await go(t);
  assert.equal(named(t.A, /Craw Wurm/), 1); assert.equal(t.A.library.length, 6);
});
await test('All Shall Smolder in My Wake destroys an artifact, an enchantment and a nonbasic land of the hero\'s', async () => {
  const t = table('all-shall-smolder-in-my-wake');
  onField(t.g, t.B, 'Sol Ring'); onField(t.g, t.B, 'Glorious Anthem'); onField(t.g, t.B, 'Azorius Chancery'); lands(t.g, t.B, 3);
  onField(t.g, t.A, 'Arcane Signet'); lands(t.g, t.A, 2);
  await go(t);
  assert.equal(named(t.B, /Sol Ring|Glorious Anthem|Azorius Chancery/), 0, t.B.battlefield.map((c) => c.def.name).join(', '));
  assert.equal(named(t.B, /Forest/), 3, 'basic lands stay'); assert.equal(named(t.A, /Arcane Signet/), 1, 'its own artifact stays');
});
await test('Behold My Grandeur adds {U}{B}{R}, and with six lands finds a big card', async () => {
  let t = table('behold-my-grandeur'); lands(t.g, t.A, 6); card(t.g, t.A, 'Craw Wurm', 'library'); card(t.g, t.A, 'Forest', 'library');
  await go(t);
  assert.deepEqual([...t.A.pool].sort(), ['B', 'R', 'U']);
  assert.ok(t.A.hand.some((c) => c.def.name === 'Craw Wurm'));
  t = table('behold-my-grandeur'); lands(t.g, t.A, 5); card(t.g, t.A, 'Craw Wurm', 'library');
  await go(t); assert.ok(!t.A.hand.some((c) => c.def.name === 'Craw Wurm'), 'not with five lands');
});
await test('Delight in the Hunt makes a 3/3 Horror and shields the archenemy\'s creatures this turn', async () => {
  const t = table('delight-in-the-hunt'); const bear = onField(t.g, t.A, 'Grizzly Bears'); const foe = onField(t.g, t.B, 'Grizzly Bears');
  await go(t);
  assert.equal(named(t.A, /Horror/), 1);
  t.g.dealDamage(foe, { kind: 'perm', perm: bear }, 3); await t.g.checkSBA?.();
  assert.equal(bear.zone, 'battlefield'); assert.equal(bear.damage || 0, 0);
  t.g.dealDamage(bear, { kind: 'perm', perm: foe }, 3); await t.g.checkSBA?.();
  assert.notEqual(foe.zone, 'battlefield', 'the hero\'s creatures aren\'t shielded');
});
await test('Drench the Soil in Their Blood gives an extra combat and main phase, and vigilance', async () => {
  const t = table('drench-the-soil-in-their-blood'); const bear = onField(t.g, t.A, 'Grizzly Bears');
  await go(t);
  assert.equal(t.g.extraCombats, 1); assert.ok(t.g.extraMain); assert.ok(t.g.hasKw(bear, 'vigilance'));
});
await test('Evil Comes to Fruition makes seven Plants, or seven 3/3 Elementals with ten lands', async () => {
  let t = table('evil-comes-to-fruition'); lands(t.g, t.A, 4); await go(t);
  assert.equal(named(t.A, /Plant/), 7); assert.equal(named(t.A, /Elemental/), 0);
  t = table('evil-comes-to-fruition'); lands(t.g, t.A, 10); await go(t);
  assert.equal(named(t.A, /Elemental/), 7); assert.equal(named(t.A, /Plant/), 0);
});
await test('I Delight in Your Convulsions drains 3', async () => {
  const t = table('i-delight-in-your-convulsions'); await go(t);
  assert.deepEqual([t.A.life, t.B.life], [43, 37]);
});
await test('Ignite the Cloneforge! copies the hero\'s best permanent', async () => {
  const t = table('ignite-the-cloneforge'); onField(t.g, t.B, 'Craw Wurm'); onField(t.g, t.B, 'Forest'); await go(t);
  assert.equal(named(t.A, /Craw Wurm/), 1); assert.equal(named(t.B, /Craw Wurm/), 1);
});
await test('Know Naught but Fire deals damage equal to the hero\'s hand size', async () => {
  const t = table('know-naught-but-fire'); for (let i = 0; i < 4; i++) card(t.g, t.B, 'Forest', 'hand'); card(t.g, t.A, 'Forest', 'hand');
  await go(t); assert.deepEqual([t.A.life, t.B.life], [40, 36]);
});
await test('Look Skyward and Despair makes a 5/5 flying Dragon', async () => {
  const t = table('look-skyward-and-despair'); await go(t);
  const d = t.A.battlefield.find((c) => /Dragon/.test(c.def.name)); assert.ok(d);
  assert.deepEqual([t.g.power(d), t.g.toughness(d), t.g.hasKw(d, 'flying')], [5, 5, true]);
});
await test('Make Yourself Useful destroys the hero\'s creature and gains life equal to its toughness', async () => {
  const t = table('make-yourself-useful'); onField(t.g, t.B, 'Craw Wurm'); await go(t);
  assert.equal(named(t.B, /Craw Wurm/), 0); assert.equal(t.A.life, 44);
});
await test('My Genius Knows No Bounds: the AI pays only spare mana, and at least 1', async () => {
  let t = table('my-genius-knows-no-bounds'); lands(t.g, t.A, 5); card(t.g, t.A, 'Grizzly Bears', 'hand'); for (let i = 0; i < 8; i++) card(t.g, t.A, 'Forest', 'library');
  await go(t);
  assert.equal(t.A.life, 43, 'X = 3: it keeps 2 for Grizzly Bears'); assert.equal(t.A.hand.length, 4);
  t = table('my-genius-knows-no-bounds'); lands(t.g, t.A, 6); card(t.g, t.A, 'Craw Wurm', 'hand'); for (let i = 0; i < 8; i++) card(t.g, t.A, 'Forest', 'library');
  await go(t); assert.equal(t.A.life, 41, 'at least 1, even when its best spell needs everything');
  t = table('my-genius-knows-no-bounds'); await go(t); assert.equal(t.A.life, 40, 'no mana, nothing happens');
  assert.equal(aiSchemeX(t.g, t.A, 4), 4, 'an empty hand spends it all');
});
await test('Realms Befitting My Majesty puts two basic lands onto the battlefield tapped', async () => {
  const t = table('realms-befitting-my-majesty'); for (let i = 0; i < 4; i++) card(t.g, t.A, i % 2 ? 'Forest' : 'Grizzly Bears', 'library');
  await go(t);
  assert.equal(named(t.A, /Forest/), 2); assert.ok(t.A.battlefield.every((c) => c.tapped));
});
await test('Roots of All Evil makes five Saprolings', async () => {
  const t = table('roots-of-all-evil'); await go(t); assert.equal(named(t.A, /Saproling/), 5);
});
await test('Rot Like the Scum You Are makes an Ooze with a counter for each land the hero controls', async () => {
  const t = table('rot-like-the-scum-you-are'); lands(t.g, t.B, 4); lands(t.g, t.A, 3); await go(t);
  const o = t.A.battlefield.find((c) => /Ooze/.test(c.def.name)); assert.ok(o);
  assert.deepEqual([t.g.power(o), t.g.toughness(o)], [6, 6]);
});
await test('The Iron Guardian Stirs makes a 4/6 Golem artifact creature', async () => {
  const t = table('the-iron-guardian-stirs'); await go(t);
  const c = t.A.battlefield.find((q) => /Golem/.test(q.def.name)); assert.ok(c);
  assert.deepEqual([t.g.power(c), t.g.toughness(c), c.def.types.includes('artifact')], [4, 6, true]);
});
await test('The Pieces Are Coming Together draws two and makes artifact spells {2} cheaper this turn', async () => {
  const t = table('the-pieces-are-coming-together'); for (let i = 0; i < 3; i++) card(t.g, t.A, 'Forest', 'library'); await go(t);
  assert.equal(t.A.hand.length, 2); assert.deepEqual(t.A.turnLess.at(-1), { turn: t.g.turn, n: 2, filter: 'artifact' });
});
await test('There Is No Refuge deals 3 to the hero\'s creature and makes a Horror', async () => {
  const t = table('there-is-no-refuge'); onField(t.g, t.B, 'Grizzly Bears'); onField(t.g, t.A, 'Llanowar Elves'); await go(t);
  assert.equal(named(t.B, /Grizzly Bears/), 0); assert.equal(named(t.A, /Llanowar Elves/), 1); assert.equal(named(t.A, /Horror/), 1);
});
await test('This World Belongs to Me draws two and gives an extra land drop', async () => {
  const t = table('this-world-belongs-to-me'); for (let i = 0; i < 3; i++) card(t.g, t.A, 'Forest', 'library'); const was = t.A.landLimit; await go(t);
  assert.equal(t.A.hand.length, 2); assert.equal(t.A.landLimit, was + 1);
});
await test('What\'s Yours Is Now Mine takes the hero\'s creature for good, untapped', async () => {
  const t = table('whats-yours-is-now-mine'); const w = onField(t.g, t.B, 'Craw Wurm'); w.tapped = true; await go(t);
  assert.equal(w.controller, t.A); assert.ok(!w.tapped);
  await t.g.cleanupStep?.(t.A); assert.equal(w.controller, t.A);
});
await test('Your Will Is Not Your Own borrows the hero\'s creature with +3/+3, trample and haste', async () => {
  const t = table('your-will-is-not-your-own'); const w = onField(t.g, t.B, 'Grizzly Bears'); w.tapped = true; await go(t);
  assert.equal(w.controller, t.A); assert.ok(!w.tapped);
  assert.deepEqual([t.g.power(w), t.g.toughness(w), t.g.hasKw(w, 'trample'), t.g.hasKw(w, 'haste')], [5, 5, true, true]);
});

await test('every scheme runs on a busy board without errors', async () => {
  for (const s of SCHEMES) {
    const t = table(s.id);
    for (const q of t.g.players) { lands(t.g, q, 4); onField(t.g, q, 'Grizzly Bears'); onField(t.g, q, 'Sol Ring'); onField(t.g, q, 'Glorious Anthem'); for (let i = 0; i < 10; i++) card(t.g, q, i % 3 ? 'Forest' : 'Craw Wurm', 'library'); card(t.g, q, 'Llanowar Elves', 'hand'); }
    await go(t);
    assert.equal(currentScheme(t.g).id, s.id);
    assert.ok(clean(t.g), `${s.name}: ${t.g.logLines.slice(-3).map((l) => l.msg).join(' / ')}`);
  }
});

await test('Archenemy is saved and restored with the game', async () => {
  const t = await go(table('roots-of-all-evil'));
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(t.g))), { io: {}, makeCtrl: () => new AIController('normal') });
  assert.deepEqual(g2.archenemy, t.g.archenemy);
  assert.equal(g2.settings.archenemy, 0); assert.equal(archenemyOf(g2), g2.players[0]);
});

await test('whole AI games with Archenemy on run without errors, alone and with Planechase and Bounties', async () => {
  let sets = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const extra = seed % 2 ? { planechase: true } : { planechase: true, bounties: true };
    const g = new Game({ players: [ai('A'), ai('B', deck('Krenko, Mob Boss', 'R', ['Raging Goblin', 'Lightning Bolt', 'Goblin Instigator']))], seed, io: {}, settings: { archenemy: seed % 2, maxTurns: 20, ...(seed > 4 ? extra : {}) } });
    await g.run();
    assert.ok(clean(g), `seed ${seed}`);
    assert.equal(g.archenemy.deck.length, SCHEMES.length, 'no scheme lost or doubled');
    sets += g.archenemy.seen.length;
    if (seed > 4) assert.ok(g.planechase?.cur, 'Planechase ran too');
  }
  assert.ok(sets > 15, `set ${sets} schemes in motion`);
});

await test('the scheme strip, the badge, the flash, the sheet and the recap line', async () => {
  const t = table('roots-of-all-evil');
  assert.match(schemeHtml(t.g), /Archenemy: A/);
  await go(t);
  assert.match(schemeHtml(t.g), /Roots of All Evil/);
  assert.match(schemeRevealHtml('roots-of-all-evil'), /set in motion.*Roots of All Evil/s);
  const sh = schemeSheetHtml(t.g, t.A);
  assert.match(sh, /You are the archenemy/); assert.match(sh, /create five 1\/1 green Saproling/); assert.match(sh, /21 schemes in the scheme deck/);
  assert.match(schemeSheetHtml(t.g, t.B), /A is the archenemy/);
  const rc = buildRecap(t.g, t.A, null);
  assert.deepEqual(rc.schemes, ['Roots of All Evil']); assert.match(rc.text, /Schemes set in motion: Roots of All Evil/);
  for (const html of [schemeHtml(t.g), schemeSheetHtml(t.g, t.A)]) assert.ok(!/undefined|NaN|null/.test(html));
});

await test('the new files are in the offline list, and the New game row is behind the Dev menu', async () => {
  const fs = await import('node:fs');
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const f of ['js/archenemy.js', 'js/data/schemes.js', 'js/ui/schemeui.js']) assert.ok(sw.includes(`'${f}'`), f);
  const app = fs.readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /st\.n === 1 && devUnlocked\(\) \? `<div class="field">Archenemy/);
  assert.match(app, /archenemy: st\.n === 1 && devUnlocked\(\)/);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
