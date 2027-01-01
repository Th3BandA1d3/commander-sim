// Oathbreaker mode (Trevor's variant: any planeswalker leads a 100-card Commander deck, with an optional Signature Spell). Run with: node tests/oathbreaker.mjs
import assert from 'node:assert/strict';
import { makeDef } from '../js/cards.js';
import { trim } from '../js/scryfall.js';
import { Game, validateDeck } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { snapshot, gameFromSnapshot } from '../js/save.js';
import { isWalker, oathLeader, isOathDeck, sigProblem, sigReady } from '../js/oathbreaker.js';
import { buildRecap } from '../js/recap.js';
import { monoDeck, byName } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const def = (n) => makeDef(trim(byName[n]));
// A black deck led by Liliana of the Veil, with Sign in Blood as its Signature Spell (taken out of the 100 when sig is true).
const lili = (sig = true) => {
  const d = monoDeck('Liliana of the Veil', 'B', ['Sign in Blood', "Night's Whisper", 'Murder', 'Vampire Nighthawk', 'Gravedigger', 'Doom Blade']);
  const cards = d.cards.map((c) => makeDef(trim(c)));
  const out = { commanders: d.commanders.map((c) => makeDef(trim(c))), cards };
  if (sig) { const i = cards.findIndex((c) => c.name === 'Sign in Blood'); out.signature = cards.splice(i, 1)[0]; }
  return out;
};
const gobo = () => { const d = monoDeck('Krenko, Mob Boss', 'R', ['Raging Goblin', 'Goblin Instigator', 'Lightning Bolt', 'Shivan Dragon']); return { commanders: d.commanders.map((c) => makeDef(trim(c))), cards: d.cards.map((c) => makeDef(trim(c))) }; };
const ai = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck });
const clean = (g) => !g.logLines.some((l) => /\berror\b|undefined|\bNaN\b/.test(l.msg));
function bench() {
  const g = new Game({ players: [ai('A', lili()), ai('B', gobo())], seed: 4, io: {}, settings: { oathbreaker: true, signature: true } });
  g.turn = 3; g.phase = 'main1'; g.active = 0;
  const [a, b] = g.players;
  const put = (pl, n, zone = 'battlefield') => { const c = g.makeCard(def(n), pl); g.put(c, pl, zone); if (zone === 'battlefield') c.sick = false; return c; };
  return { g, a, b, put, walker: a.command.find((c) => c.isCommander), sig: a.command.find((c) => c.isSignature) };
}
const swamps = (put, pl, k) => { for (let i = 0; i < k; i++) put(pl, 'Swamp'); };
const castAct = (g, pl, card) => g.legalActions(pl).find((x) => x.type === 'cast' && x.card === card);

await test('who can lead: any planeswalker, one at a time', async () => {
  assert.ok(isWalker(def('Liliana of the Veil'))); assert.ok(oathLeader(def('Liliana of the Veil')));
  assert.ok(!isWalker(def('Krenko, Mob Boss'))); assert.ok(!oathLeader(def('Krenko, Mob Boss')));
  assert.ok(isOathDeck([def('Liliana of the Veil')])); assert.ok(!isOathDeck([def('Liliana of the Veil'), def('Krenko, Mob Boss')]));
  const d = lili(false);
  assert.ok(validateDeck(d.commanders, d.cards).some((w) => /may not be a legal commander/.test(w)), 'without the mode it still warns');
  assert.ok(!validateDeck(d.commanders, d.cards, { oath: true }).some((w) => /legal commander/.test(w)), 'with the mode it is fine');
  assert.ok(!validateDeck(d.commanders, d.cards, { oath: true }).some((w) => /exactly 100/.test(w)), 'the Signature Spell still counts in the 100');
});

await test('Signature Spell: an instant or sorcery in the walker colours', async () => {
  const L = [def('Liliana of the Veil')];
  assert.equal(sigProblem(def('Sign in Blood'), L), '');
  assert.equal(sigProblem(def('Murder'), L), '');
  assert.match(sigProblem(def('Vampire Nighthawk'), L), /instant or sorcery/);
  assert.match(sigProblem(def('Lightning Bolt'), L), /colours/);
  const d = lili(false);
  assert.ok(validateDeck(d.commanders, d.cards, { oath: true, signature: def('Lightning Bolt') }).some((w) => /Signature Spell/.test(w)));
});

await test('the game starts with the walker and the Signature Spell in the command zone', async () => {
  const { a, walker, sig } = bench();
  assert.equal(a.command.length, 2); assert.ok(walker && sig);
  assert.equal(walker.def.name, 'Liliana of the Veil'); assert.equal(sig.def.name, 'Sign in Blood');
  assert.ok(!sig.isCommander); assert.ok(!walker.isSignature);
  const n = (list) => list.filter((c) => c.name === 'Sign in Blood').length;
  assert.equal(a.library.filter((c) => c.def.name === 'Sign in Blood').length, n(lili(false).cards) - 1, 'one copy left the library');
  assert.equal(a.library.length + a.command.length, 100);
});

await test('it can be cast only while the planeswalker commander is out, and comes back with +2 tax', async () => {
  const { g, a, put, walker, sig } = bench();
  swamps(put, a, 10);
  assert.ok(!sigReady(g, a)); assert.equal(castAct(g, a, sig), undefined, 'no walker: not castable');
  assert.equal(await g.castSpell(a, sig), false); assert.equal(sig.zone, 'command');
  assert.ok(castAct(g, a, walker), 'the walker can be cast from the command zone');
  await g.castSpell(a, walker);
  assert.equal(walker.zone, 'battlefield'); assert.ok(sigReady(g, a));
  assert.ok(castAct(g, a, sig), 'walker out: castable');
  const hand = a.hand.length;
  await g.castSpell(a, sig);
  assert.equal(sig.zone, 'command', 'back in the command zone after it resolves');
  assert.ok(a.hand.length >= hand + 2, 'it did its thing');
  assert.equal(g.commanderTax(sig), 2); assert.equal(g.commanderTax(walker), 2, 'each has its own tax');
  assert.ok(g.logLines.some((l) => /returns to the command zone \(Signature Spell\)/.test(l.msg)));
  assert.ok(clean(g));
});

await test('sent to the graveyard or exile, it goes home; the walker too', async () => {
  const { g, a, walker, sig } = bench();
  await g.moveCard(walker, 'battlefield', { controller: a });
  g.remove(sig); g.put(sig, a, 'library'); await g.moveCard(sig, 'hand'); assert.equal(sig.zone, 'command', 'library to hand');
  g.remove(sig); g.put(sig, a, 'hand'); await g.moveCard(sig, 'graveyard'); assert.equal(sig.zone, 'command', 'discarded');
  g.remove(sig); g.put(sig, a, 'graveyard'); await g.moveCard(sig, 'exile'); assert.equal(sig.zone, 'command', 'exiled from the graveyard');
  walker.counters.loyalty = 0; await g.checkSBA();
  assert.equal(walker.zone, 'command', 'a walker at 0 loyalty goes back to the command zone');
  assert.ok(!sigReady(g, a));
});

await test('a countered Signature Spell goes back too', async () => {
  const { g, a, b, put, walker, sig } = bench();
  swamps(put, a, 6); await g.moveCard(walker, 'battlefield', { controller: a });
  put(b, 'Island'); put(b, 'Island'); put(b, 'Counterspell', 'hand');
  b.ctrl.respond = async (g2, pl, acts) => acts.find((x) => x.type === 'cast' && x.card.def.name === 'Counterspell') || { type: 'pass' };
  await g.castSpell(a, sig); await g.resolveStack();
  assert.ok(g.logLines.some((l) => /Counterspell/.test(l.msg)), 'Counterspell was cast');
  assert.ok(b.graveyard.some((c) => c.def.name === 'Counterspell'));
  assert.equal(sig.zone, 'command');
  assert.equal(a.hand.length, 0, 'it was countered, so no cards were drawn');
});

await test('the AI chump blocks to save its planeswalker commander', async () => {
  const { g, a, b, put, walker } = bench();
  await g.moveCard(walker, 'battlefield', { controller: a }); walker.counters.loyalty = 3;
  const bear = put(a, 'Grizzly Bears');
  const drake = put(b, 'Shivan Dragon'); const gob = put(b, 'Raging Goblin');
  const blocks = await a.ctrl.declareBlockers(g, a, [{ attacker: gob, defender: a, pw: walker }, { attacker: drake, defender: a }]);
  assert.ok(blocks.some((x) => x.blocker === bear && x.attacker === gob), JSON.stringify(blocks.map((x) => [x.blocker.def.name, x.attacker.def.name])));
});

await test('save and restore keep the Signature Spell', async () => {
  const { g, a } = bench();
  const g2 = gameFromSnapshot(JSON.parse(JSON.stringify(snapshot(g))), {});
  const a2 = g2.players[0];
  assert.ok(a2.command.some((c) => c.isSignature && c.def.name === 'Sign in Blood'));
  assert.ok(a2.command.some((c) => c.isCommander && !c.isSignature));
  assert.equal(g2.settings.oathbreaker, true);
  assert.ok(a.command.length === a2.command.length);
});

await test('AI games with planeswalker commanders run without errors', async () => {
  for (const seed of [1, 2, 3]) {
    const g = new Game({ players: [ai('A', lili()), ai('B', gobo()), ai('C', lili(false))], seed, io: {}, settings: { oathbreaker: true, signature: true, maxTurns: 30 } });
    await g.run();
    assert.ok(clean(g), g.logLines.filter((l) => /\berror\b|undefined|\bNaN\b/.test(l.msg)).map((l) => l.msg).join(' | '));
    const r = buildRecap(g, g.players[0], g.winner);
    assert.ok(r.text.length > 0);
  }
});

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
