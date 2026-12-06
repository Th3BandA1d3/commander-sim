// node tests/gisa.mjs — the Ghoulcaller Gisa deck check (#36, v1.88): the last four cards.
import assert from 'node:assert/strict';
import { makeDef, unhandledOf } from '../js/cards.js';
import { Game } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { trim } from '../js/scryfall.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const card = (name, type_line, oracle_text, extra = {}) => makeDef({ name, type_line, oracle_text, oracle_id: 'o:' + name, cmc: 3, color_identity: [], mana_cost: '{3}', colors: [], ...extra });
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const game = () => new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 5, io: { assist: async () => {} } });
const onField = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'battlefield'); await g.enterBattlefield(c, {}); return c; };
const clear = (g) => { for (const q of g.players) for (const c of [...q.battlefield, ...q.hand, ...q.graveyard]) g.remove(c); };
const zombie = (n = 'Zombie') => card(n, 'Creature — Zombie', '', { power: '2', toughness: '2' });
const bear = (n = 'Bear') => card(n, 'Creature — Bear', '', { power: '2', toughness: '2' });

const T = {
  soulless: ['Soulless One', 'Creature — Zombie Avatar', "Soulless One's power and toughness are each equal to the number of Zombies on the battlefield plus the number of Zombie cards in all graveyards.", { power: '*', toughness: '*' }],
  horde: ['Unbreathing Horde', 'Creature — Zombie', 'Unbreathing Horde enters with a +1/+1 counter on it for each other Zombie you control and each Zombie card in your graveyard.\nIf Unbreathing Horde would be dealt damage, prevent that damage and remove a +1/+1 counter from it.', { power: '0', toughness: '0' }],
  lili: ['Liliana, Dreadhorde General', 'Legendary Planeswalker — Liliana', 'Whenever a creature you control dies, draw a card.\n+1: Create a 2/2 black Zombie creature token.\n−4: Each player sacrifices two creatures.\n−9: Each opponent chooses a permanent they control of each permanent type and sacrifices the rest.', { loyalty: '6' }],
  staff: ['Thornbite Staff', 'Kindred Artifact — Shaman Equipment', 'Equipped creature has "{2}, {T}: This creature deals 1 damage to any target" and "Whenever a creature dies, untap this creature."\nWhenever a Shaman creature enters, you may attach Thornbite Staff to it.\nEquip {4}'],
};
const D = (k) => card(...T[k]);

await test('all four cards (Scryfall wording) read as fully automated', () => {
  const bad = Object.keys(T).map((k) => [k, unhandledOf(D(k))]).filter(([, u]) => u.length);
  assert.deepEqual(bad, []);
});

await test('Soulless One counts Zombies on every battlefield plus Zombie cards in every graveyard', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const one = await onField(g, a, D('soulless'));
  await onField(g, a, zombie()); await onField(g, b, zombie()); await onField(g, b, bear());
  const dead = g.makeCard(zombie('Dead Zombie'), b); g.put(dead, b, 'graveyard');
  // itself + 2 Zombies on the battlefield + 1 Zombie card in a graveyard
  assert.equal(g.power(one), 4); assert.equal(g.toughness(one), 4);
});

await test('Unbreathing Horde enters with a counter per other Zombie and Zombie card in your graveyard', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  await onField(g, a, zombie()); await onField(g, a, zombie()); await onField(g, b, zombie());
  const gy = g.makeCard(zombie('Dead Zombie'), a); g.put(gy, a, 'graveyard');
  const horde = await onField(g, a, D('horde'));
  assert.equal(horde.counters.p1p1, 3, "2 other Zombies you control + 1 in your graveyard (not the opponent's)");
});

await test('Unbreathing Horde: damage is prevented and one +1/+1 counter comes off', async () => {
  const g = game(); clear(g); const [a] = g.players;
  const horde = await onField(g, a, D('horde')); horde.counters.p1p1 = 3;
  const dealt = g.dealDamage(null, { kind: 'perm', perm: horde }, 5);
  assert.equal(dealt, 0); assert.equal(horde.damage, 0); assert.equal(horde.counters.p1p1, 2);
});

await test('Liliana −9: each opponent keeps one permanent of each type and sacrifices the rest', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const swamp = () => makeDef({ name: 'Swamp', type_line: 'Basic Land — Swamp', oracle_text: '({T}: Add {B}.)', oracle_id: 'o:Swamp', cmc: 0, color_identity: ['B'], colors: [], mana_cost: '' });
  for (let i = 0; i < 3; i++) await onField(g, b, swamp());
  await onField(g, b, bear('B1')); await onField(g, b, bear('B2'));
  await onField(g, b, card('Rock', 'Artifact', '')); await onField(g, b, card('Rock 2', 'Artifact', ''));
  const mine = await onField(g, a, bear('Mine'));
  const lili = D('lili');
  await g.runEffects(lili.loyaltyAbilities[2].effects, { source: null, controller: a, targets: [] });
  const kinds = (t) => b.battlefield.filter((c) => c.def.types.includes(t)).length;
  assert.equal(kinds('land'), 1); assert.equal(kinds('creature'), 1); assert.equal(kinds('artifact'), 1);
  assert.equal(b.battlefield.length, 3);
  assert.ok(mine.zone === 'battlefield', "Liliana's controller keeps everything");
});

await test('Thornbite Staff: the equipped creature pings, and untaps when a creature dies', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const guy = await onField(g, a, bear('Holder'));
  const staff = await onField(g, a, D('staff')); staff.attachedTo = guy;
  const acts = g.activatedOf(guy);
  const ping = acts.find((x) => x.effects?.some((e) => e.type === 'damage'));
  assert.ok(ping, 'the creature has the {2}, {T} ping');
  guy.tapped = true;
  const victim = await onField(g, b, bear('Victim'));
  await g.destroy(victim); for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack();
  assert.equal(guy.tapped, false, 'a creature died, so the equipped creature untapped');
  staff.attachedTo = null;
  assert.ok(!g.activatedOf(guy).some((x) => x.effects?.some((e) => e.type === 'damage')), 'unequipped: no ping');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
