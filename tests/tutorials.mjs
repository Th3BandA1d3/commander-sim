// Guided Learn tutorials. Run with: node tests/tutorials.mjs
// Follows every hint and checks the planned win; deviates and checks the game still ends cleanly; checks the
// Practice partner never threatens lethal.
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { Game } from '../js/engine.js';
import { AIController, GoldfishController } from '../js/ai.js';
import { TUTORIALS, tutorialCardNames, nameIs } from '../js/tutorials.js';
import { Tutorial, TutorialPartner, partnerDeck, stackedSettings } from '../js/tutorial.js';
import { TUTORIAL_CARDS } from '../js/data/tutorial-cards.js';
import { STARTERS } from '../js/starters.js';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 5).join('\n     ')); } };

const BY = new Map(TUTORIAL_CARDS.map((c) => [c.name, c]));
const defOf = (n) => { const c = BY.get(n); if (!c) throw new Error('no card data: ' + n); return makeDef(c); };
const BASIC = { white: 'Plains', blue: 'Island', black: 'Swamp', red: 'Mountain', green: 'Forest' };
const GOLDEN = { blue: { 1: 40, 2: 40, 3: 38, 4: 35, 5: 21, 6: 5 }, white: { 1: 40, 2: 39, 3: 36, 4: 31, 5: 19 }, black: { 4: 40, 5: 38, 6: 6 }, red: { 3: 40, 4: 17 }, green: { 3: 40, 4: 35, 5: 19 } };

function myDeck(key) {
  const t = TUTORIALS[key]; const st = STARTERS.find((s) => s.key === key);
  const names = [...t.player.hand, ...t.player.top];
  while (names.length < 99) names.push(BASIC[key]);
  return { commanders: [defOf(st.commander)], cards: names.map(defOf) };
}

// Plays exactly what the guide suggests.
class Autopilot extends AIController {
  constructor(tut) { super('normal'); this.tut = tut; this.targets = []; this.sac = null; this.misses = []; this.partnerLife = {}; }
  async keepHand() { return true; }
  async yesNo() { return true; }
  async commanderToCommandZone() { return true; }
  async mainAction(g, pl, acts) {
    const opp = g.players.find((p) => p !== pl);
    this.partnerLife[(pl.turnsTaken || 1) - 1] ??= opp.life;
    const cur = this.tut.current(g, pl, 'main', { acts });
    if (cur?.off) this.misses.push(`round ${pl.turnsTaken} ${g.phase}: ${cur.hint}`);
    if (!cur?.step) return { type: 'pass' };
    const a = this.tut.legalFor(cur.step, acts);
    this.targets = [...(cur.step.act.targets || [])]; this.sac = cur.step.act.sac || null; this.tapPick = cur.step.act.tap || null;
    return a;
  }
  async instantAction() { return { type: 'pass' }; }
  async respond(g, pl, acts, top) {
    const cur = this.tut.current(g, pl, 'instant', { top, acts });
    if (!cur?.step) return { type: 'pass' };
    this.sac = cur.step.act.respond.sac || null; this.targets = [];
    return this.tut.legalFor(cur.step, acts) || { type: 'pass' };
  }
  async declareAttackers(g, pl) {
    const cur = this.tut.current(g, pl, 'attack');
    const opp = g.players.find((p) => p !== pl);
    const a = cur?.step?.act?.attack;
    if (!a) return [];
    const can = pl.battlefield.filter((c) => g.canAttack(c));
    const pick = a === 'all' ? can.filter((c) => !(cur.step.act.not || []).some((nm) => nameIs(c, nm))) : can.filter((c) => a.some((nm) => nameIs(c, nm)));
    return pick.map((c) => ({ attacker: c, defender: opp }));
  }
  async declareBlockers(g, pl, attackers) {
    const cur = this.tut.current(g, pl, 'block');
    const out = [];
    for (const [b, a] of cur?.step?.act?.block || []) {
      const bl = pl.battlefield.find((c) => nameIs(c, b) && !c.tapped); const at = attackers.find((x) => nameIs(x.attacker, a));
      if (bl && at) out.push({ blocker: bl, attacker: at.attacker });
    }
    if (cur?.step) this.blocked = (this.blocked || 0) + out.length;
    return out;
  }
  async chooseTargets(g, pl, spec, cands, effect, source) {
    const want = this.targets.shift();
    const opp = g.players.find((p) => p !== pl);
    if (want === 'partner') { const c = cands.find((x) => x.kind === 'player' && x.player === opp); if (c) return [c]; }
    if (want) { const c = cands.find((x) => x.kind === 'perm' && nameIs(x.perm, want)); if (c) return [c]; }
    if (effect?.type === 'damage') { const c = cands.find((x) => x.kind === 'player' && x.player === opp); if (c) return [c]; }
    return super.chooseTargets(g, pl, spec, cands, effect, source);
  }
  async chooseCards(g, pl, opts) {
    if (opts.purpose === 'tapCost' && this.tapPick) { const pick = this.tapPick.map((nm) => opts.cards.find((x) => nameIs(x, nm))).filter(Boolean); this.tapPick = null; if (pick.length === opts.min) return pick; }
    if (opts.purpose === 'sacrifice' && this.sac) { const c = opts.cards.find((x) => x.def.name === this.sac); this.sac = null; if (c) return [c]; }
    return super.chooseCards(g, pl, opts);
  }
}

function tutorialGame(key, me, seed = 7) {
  const t = TUTORIALS[key]; const tut = new Tutorial(key);
  const ctrl = typeof me === 'function' ? me(tut) : me;
  const partner = new TutorialPartner(tut);
  const g = new Game({
    seed,
    players: [{ name: 'You', isAI: true, ctrl, deck: myDeck(key) }, { name: 'Practice partner', isAI: true, ctrl: partner, deck: partnerDeck(t, defOf) }],
    io: { assist: async () => {} },
    settings: { mulligan: 'none', stacked: stackedSettings(t), maxTurns: 25 },
  });
  return { g, tut, ctrl, partner };
}

// Wrap the partner so every action it takes is checked: legal, never at the player's commander.
function watchPartner(partner, g, bad) {
  const ma = partner.mainAction.bind(partner); const ia = partner.instantAction.bind(partner); const ct = partner.chooseTargets.bind(partner);
  partner.mainAction = async (gg, pl, acts) => { const a = await ma(gg, pl, acts); if (a && a.type !== 'pass' && !acts.includes(a)) bad.push('illegal main action'); return a; };
  partner.instantAction = async (gg, pl, acts, w) => { const a = await ia(gg, pl, acts, w); if (a && a.type !== 'pass' && !acts.includes(a)) bad.push('illegal instant'); return a; };
  partner.chooseTargets = async (...args) => { const r = await ct(...args); for (const x of r || []) if ((x.kind === 'perm' && x.perm.isCommander && x.perm.controller !== args[1]) || (x.kind === 'player' && x.player !== args[1])) bad.push('targeted your commander or you'); return r; };
}

console.log('Learn tutorials');
for (const key of Object.keys(TUTORIALS)) {
  const t = TUTORIALS[key];
  await test(`${key}: every card the tutorial needs has bundled card data`, async () => {
    for (const n of tutorialCardNames(t)) assert.ok(BY.has(n), n);
  });
  await test(`${key}: stacked start — the opening hand is the script and you go first`, async () => {
    const { g } = tutorialGame(key, new GoldfishController());
    await g.start();
    assert.equal(g.active, 0);
    assert.deepEqual(g.players[0].hand.map((c) => c.def.name).sort(), [...t.player.hand].sort());
    assert.deepEqual(g.players[1].hand.map((c) => c.def.name).sort(), [...t.partner.hand].sort());
    const top = t.player.top.slice(0, 3);
    assert.deepEqual(g.players[0].library.slice(-3).reverse().map((c) => c.def.name), top);
  });
  await test(`${key}: following every hint wins on your turn ${t.winRound}`, async () => {
    const { g, ctrl, partner } = tutorialGame(key, (tut) => new Autopilot(tut));
    const bad = []; watchPartner(partner, g, bad);
    const w = await g.run();
    assert.equal(w?.name, 'You', `winner ${w?.name}; log: ${g.logLines.slice(-12).map((l) => l.msg).join(' | ')}`);
    assert.equal(g.players[0].turnsTaken, t.winRound, 'won on the planned turn');
    assert.deepEqual(ctrl.misses, [], 'every step was met');
    assert.deepEqual(bad, []);
    // Partner life after each of your turns (docs/learn-tutorials.md life tables).
    for (const [r, life] of Object.entries(GOLDEN[key])) assert.equal(ctrl.partnerLife[r], life, `partner life after your turn ${r}`);
  });
  for (const [label, mk] of [
    ['an easy AI with randomness', () => new AIController('easy')],
    ['a player who never attacks', () => { const a = new AIController('normal'); a.declareAttackers = async () => []; return a; }],
    ['a player who passes after turn 2', () => { const a = new AIController('normal'); const m = a.mainAction.bind(a); a.mainAction = async (g, pl, acts) => ((pl.turnsTaken || 0) > 2 ? { type: 'pass' } : m(g, pl, acts)); return a; }],
  ]) {
    await test(`${key}: off script (${label}) the game still ends cleanly and the guide always has something to say`, async () => {
      for (const seed of [1, 2, 3]) {
        const { g, tut, partner } = tutorialGame(key, mk(), seed);
        const bad = []; watchPartner(partner, g, bad);
        const me = g.players[0];
        const ma = me.ctrl.mainAction.bind(me.ctrl);
        me.ctrl.mainAction = async (gg, pl, acts) => { const cur = tut.current(gg, pl, 'main', { acts }); assert.ok(cur && cur.hint, 'guide has a hint'); return ma(gg, pl, acts); };
        const w = await g.run();
        assert.ok(g.over, 'game over');
        assert.equal(w?.name, 'You', `seed ${seed}: ${w?.name} won (${g.players[1].lostReason})`);
        assert.ok(me.turnsTaken <= t.winRound + 4, `ended by round ${t.winRound + 4} (fail-safe); took ${me.turnsTaken}`);
        assert.ok(me.life >= 25, 'the partner never got close to lethal');
        assert.deepEqual(bad, []);
      }
    });
  }
  await test(`${key}: the partner never deals damage to a player who does nothing`, async () => {
    const { g } = tutorialGame(key, new GoldfishController());
    const w = await g.run();
    assert.equal(g.players[0].life, 40);
    assert.equal(w?.name, 'You', 'the partner concedes at the fail-safe');
    assert.equal(g.players[1].lostReason, 'conceded');
  });
}

await test('green: the partner chump-blocks Ghalta (trample) and Ghalta deals 21+ commander damage', async () => {
  const { g, ctrl } = tutorialGame('green', (tut) => new Autopilot(tut));
  await g.run();
  const opp = g.players[1];
  assert.ok(opp.graveyard.some((c) => c.def.name === 'Walking Corpse'), 'Walking Corpse died chump-blocking');
  assert.ok(g.logLines.some((l) => /Typhoid Rats/.test(l.msg) && /block/i.test(l.msg)), 'Typhoid Rats blocked on the last turn');
  assert.ok(Math.max(0, ...Object.values(opp.commanderDamage)) >= 21, 'Ghalta dealt 21+ commander damage');
  assert.equal(ctrl.partnerLife[5], 19);
});

await test('blue: Sai makes Thopters, you let Volcanic Hammer through, Counterspell stops Flametongue Kavu, and Islands stay open', async () => {
  const { g, ctrl } = tutorialGame('blue', (tut) => new Autopilot(tut));
  const islandsOpen = {};
  const pa = g.players[1].ctrl.mainAction.bind(g.players[1].ctrl);
  g.players[1].ctrl.mainAction = async (gg, pl, acts) => { const me = gg.players[0]; islandsOpen[pl.turnsTaken] ??= me.battlefield.filter((c) => c.def.name === 'Island' && !c.tapped).length; return pa(gg, pl, acts); };
  await g.run();
  const opp = g.players[1]; const me = g.players[0];
  assert.ok(opp.graveyard.some((c) => c.def.name === 'Volcanic Hammer'), 'Volcanic Hammer resolved');
  assert.ok(opp.graveyard.some((c) => c.def.name === 'Flametongue Kavu'), 'Flametongue Kavu was countered (in the graveyard, never entered)');
  assert.ok(me.graveyard.some((c) => c.def.name === 'Counterspell'), 'Counterspell was cast');
  assert.ok(islandsOpen[4] >= 2, `Islands open on the partner's turn 4: ${islandsOpen[4]}`);
  assert.ok(islandsOpen[3] >= 2, `Islands open on the partner's turn 3: ${islandsOpen[3]}`);
  assert.equal(ctrl.partnerLife[5], 21);
});

// v1.109: online, the game uses Scryfall's official token, named "Thopter" (offline it's "Thopter Token"). The guide
// must still glow the Thopter that can attack, pick it, and let the partner's Volcanic Hammer find it.
await test('blue online: official "Thopter" tokens still glow on every attack step and the tutorial wins on plan', async () => {
  const { g, ctrl } = tutorialGame('blue', (tut) => new Autopilot(tut));
  const real = g.officialToken.bind(g);
  g.officialToken = async (e, source, x) => (/^thopter( token)?$/i.test(e.name || '') ? { name: 'Thopter', type_line: 'Token Artifact Creature — Thopter', oracle_text: 'Flying', power: '1', toughness: '1', colors: [], keywords: ['Flying'], oracle_id: 'sf-thopter' } : real(e, source, x));
  const glowMiss = []; let attackSteps = 0;
  const da = ctrl.declareAttackers.bind(ctrl);
  ctrl.declareAttackers = async (gg, pl) => {
    const cur = ctrl.tut.current(gg, pl, 'attack');
    for (const x of cur?.hl || []) {
      if (!x.startsWith('bf:')) continue;
      attackSteps++;
      const nm = x.slice(3);
      if (!pl.battlefield.some((c) => nameIs(c, nm) && gg.canAttack(c))) glowMiss.push(`round ${pl.turnsTaken}: nothing to glow for ${nm}`);
    }
    return da(gg, pl);
  };
  const w = await g.run();
  assert.ok(g.players[0].battlefield.some((c) => c.def.name === 'Thopter'), 'the official token name was used');
  assert.equal(w?.name, 'You');
  assert.equal(g.players[0].turnsTaken, TUTORIALS.blue.winRound, 'won on the planned turn');
  assert.deepEqual(ctrl.misses, [], 'every step was met');
  assert.ok(attackSteps >= 4, `attack steps checked: ${attackSteps}`);
  assert.deepEqual(glowMiss, []);
  assert.ok(g.players[1].graveyard.some((c) => c.def.name === 'Volcanic Hammer'), 'Volcanic Hammer still found a Thopter');
});

await test('blue: "Other artifact creatures you control get +1/+1" pumps artifact creatures only (Sai stays 1/4)', async () => {
  const { g } = tutorialGame('blue', (tut) => new Autopilot(tut));
  const me = g.players[0]; let seen = null;
  const ma = me.ctrl.mainAction.bind(me.ctrl);
  me.ctrl.mainAction = async (gg, pl, acts) => { if (pl.turnsTaken === 5 && !seen) { const sai = pl.battlefield.find((c) => c.def.name === 'Sai, Master Thopterist'); const th = pl.battlefield.find((c) => c.def.name === 'Thopter Token'); const m = pl.battlefield.find((c) => c.def.name === 'Master of Etherium'); seen = { sai: [gg.power(sai), gg.toughness(sai)], th: [gg.power(th), gg.toughness(th)], m: gg.power(m) }; } return ma(gg, pl, acts); };
  await g.run();
  assert.deepEqual(seen.sai, [1, 4], 'Sai is not an artifact, so no bonus');
  assert.deepEqual(seen.th, [3, 3], 'Thopters get +1/+1 from Master and from Chief');
  assert.equal(seen.m, 8, 'Master: 7 artifacts + Chief');
});

await test('white: the partner attacks with Grizzly Bears, you block with Youthful Valkyrie, and Giada grows each Angel', async () => {
  const { g, ctrl } = tutorialGame('white', (tut) => new Autopilot(tut));
  await g.run();
  const opp = g.players[1]; const me = g.players[0];
  assert.equal(ctrl.blocked, 1, 'one guided block');
  assert.ok(opp.graveyard.some((c) => c.def.name === 'Grizzly Bears'), 'the Bears died blocked');
  assert.ok(opp.exile.some((c) => c.def.name === 'Giant Spider'), 'Swords exiled the Spider');
  const lyra = me.battlefield.find((c) => c.def.name === 'Lyra Dawnbringer');
  assert.equal(lyra?.counters?.p1p1, 4, 'Lyra entered with four counters');
  assert.ok(me.life > 40, 'lifelink');
});

// v1.211 guided steps: "what just happened" notes, partner lines that wait for Got it, one tap at a time, lesson line.
for (const key of Object.keys(TUTORIALS)) {
  await test(`${key}: with Got it pressed on every note, the tutorial still wins on plan and every note and pause line shows`, async () => {
    const t = TUTORIALS[key];
    const { g, ctrl, tut } = tutorialGame(key, (tu) => new Autopilot(tu));
    const notes = []; const paused = [];
    // The game screen's role: re-render, then the player presses Got it (here: right away, once per waiting line).
    tut.onHold = () => setTimeout(() => { while (tut.holds.length) { paused.push(tut.holds[0]); tut.ack({ partner: true, text: tut.holds[0] }); } }, 0);
    const ma = ctrl.mainAction.bind(ctrl);
    ctrl.mainAction = async (gg, pl, acts) => {
      for (let cur = tut.current(gg, pl, 'main', { acts }); cur?.note; cur = tut.current(gg, pl, 'main', { acts })) { (cur.note.partner ? paused : notes).push(cur.note.text); tut.ack(cur.note); }
      return ma(gg, pl, acts);
    };
    const w = await g.run();
    assert.equal(w?.name, 'You'); assert.equal(g.players[0].turnsTaken, t.winRound);
    assert.deepEqual(ctrl.misses, []);
    assert.equal(notes.length, t.steps.filter((x) => x.after).length, `after-notes shown: ${notes.join(' | ')}`);
    const lines = [...Object.values(t.partner.script).flat(), ...(t.partner.blocks || []), ...(t.partner.attacks || [])].filter((x) => x.pause).map((x) => x.say);
    assert.deepEqual([...new Set(paused)].sort(), [...lines].sort(), 'every pause line showed and waited for Got it');
    assert.equal(tut.waiters.length, 0, 'nothing left waiting');
  });
  await test(`${key}: lesson tags count up 1, 2, 3 … and match the intro's list`, async () => {
    const t = TUTORIALS[key]; const tags = t.steps.map((x) => x.lesson).filter(Boolean);
    assert.deepEqual(tags.filter((v, i) => i === 0 || v !== tags[i - 1]), t.intro.learn.map((_, i) => i + 1));
  });
}

await test('white: without the game screen nothing waits, and pause lines are dropped', async () => {
  const { g, tut } = tutorialGame('white', (tu) => new Autopilot(tu));
  const w = await g.run();
  assert.equal(w?.name, 'You'); assert.equal(tut.holds.length, 0);
});

await test('white: the block is guided one tap at a time (Valkyrie, then Grizzly Bears, then Done blocking)', async () => {
  const { g, ctrl, tut } = tutorialGame('white', (tu) => new Autopilot(tu));
  const seen = [];
  const db = ctrl.declareBlockers.bind(ctrl);
  ctrl.declareBlockers = async (gg, pl, attackers) => {
    const v = pl.battlefield.find((c) => nameIs(c, 'Youthful Valkyrie')); const b = attackers.find((x) => nameIs(x.attacker, 'Grizzly Bears'))?.attacker;
    if (v && b) {
      seen.push(tut.current(gg, pl, 'block', { sub: { picked: null, assign: new Map() } }).hl);
      seen.push(tut.current(gg, pl, 'block', { sub: { picked: v, assign: new Map() } }).hl);
      seen.push(tut.current(gg, pl, 'block', { sub: { picked: null, assign: new Map([[v, b]]) } }).hl);
    }
    return db(gg, pl, attackers);
  };
  await g.run();
  assert.deepEqual(seen, [['bf:Youthful Valkyrie'], ['opp:Grizzly Bears'], ['btn:block']]);
});

await test('white: once every planned attacker is picked, the guide points at the Attack button', async () => {
  const { g, ctrl, tut } = tutorialGame('white', (tu) => new Autopilot(tu));
  const seen = [];
  const da = ctrl.declareAttackers.bind(ctrl);
  ctrl.declareAttackers = async (gg, pl) => {
    const picks = await da(gg, pl);
    if (picks.length) { const before = tut.current(gg, pl, 'attack', { sub: { selected: [] } }); const after = tut.current(gg, pl, 'attack', { sub: { selected: picks.map((x) => x.attacker) } }); seen.push([before.hl.includes('btn:attack') && before.hl.length > 1, after.hl.join()]); }
    return picks;
  };
  await g.run();
  assert.ok(seen.length >= 4);
  for (const [b, a] of seen) { assert.ok(b, 'before: the creatures glow'); assert.equal(a, 'btn:attack', 'after: only Attack glows'); }
});

await test('white: the lesson line starts at lesson 1 and reaches lesson 5', async () => {
  const { g, tut } = tutorialGame('white', (tu) => new Autopilot(tu));
  const lines = new Set(); const cur = tut.current.bind(tut);
  tut.current = (...a) => { const r = cur(...a); lines.add(tut.lessonLine()); return r; };
  await g.run();
  assert.ok(lines.has('Lesson 1 of 5 · Lands, mana and casting spells'));
  assert.ok(lines.has('Lesson 5 of 5 · Triggered abilities and removal'));
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
