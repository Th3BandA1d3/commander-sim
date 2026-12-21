// node tests/custom.mjs — custom cards (v1.67): Aetheris, the Weaver of Fates (owner-only, commander-only).
import assert from 'node:assert/strict';
import { makeDef, unhandledOf } from '../js/cards.js';
import { Game, validateDeck } from '../js/engine.js';
import { AIController } from '../js/ai.js';
import { trim, getCached, commanderSuggest } from '../js/scryfall.js';
import { CUSTOM_CARDS, CUSTOM_DECKS, customCard, setCustomOwner, customTokenImage, seedCustomDecks, commanderOnly, myCustomDecks, restoreCustomDeck } from '../js/custom.js';
import { monoDeck } from './fixtures.mjs';

let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 3).join('\n     ')); } };
const card = (name, type_line, oracle_text, extra = {}) => makeDef({ name, type_line, oracle_text, oracle_id: 'o:' + name, cmc: 2, color_identity: [], mana_cost: '{2}', ...extra });
const mkP = (name, deck) => ({ name, isAI: true, ctrl: new AIController('normal'), deck: { commanders: deck.commanders.map((c) => makeDef(trim(c))), cards: deck.cards.map((c) => makeDef(trim(c))) } });
const game = () => new Game({ players: [mkP('A', monoDeck('Goreclaw, Terror of Qal Sisma', 'G', ['Grizzly Bears'])), mkP('B', monoDeck('Isamaru, Hound of Konda', 'W', ['Grizzly Bears']))], seed: 3, io: { assist: async () => {} } });
const onField = async (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'battlefield'); await g.enterBattlefield(c, {}); return c; };
const clear = (g) => { for (const q of g.players) for (const c of [...q.battlefield]) g.remove(c); };
const AETHERIS = () => makeDef(trim(CUSTOM_CARDS[0]));
const bear = (n = 'Bear') => card(n, 'Creature — Bear', '', { power: '2', toughness: '2' });

await test('only TheBandAide can find the card', async () => {
  setCustomOwner('Someone');
  assert.equal(customCard('Aetheris, the Weaver of Fates'), null);
  assert.equal(await getCached('Aetheris, the Weaver of Fates').catch(() => undefined), undefined);
  setCustomOwner('thebandaide '); // case and spaces don't matter
  assert.ok(customCard('Aetheris'));
  assert.equal((await getCached('aetheris, the weaver of fates')).name, 'Aetheris, the Weaver of Fates');
  const s = await commanderSuggest('aeth').catch(() => []);
  assert.equal(s[0]?.name, 'Aetheris, the Weaver of Fates');
});

await test('every ability is automated; it is a 5-colour legendary 4/4 with its own art', () => {
  const d = AETHERIS();
  assert.deepEqual(unhandledOf(d), []);
  assert.ok(d.isLegendary && d.isCreature); assert.equal(d.power, '4'); assert.deepEqual([...d.ci || d.color_identity || []].sort(), ['B', 'G', 'R', 'U', 'W']);
  assert.match(d.image?.normal || d.sf?.image?.normal || '', /img\/custom\/aetheris\.png/);
});

await test('commander only: fine as commander, flagged in the 99', () => {
  const ok = validateDeck([AETHERIS()], []); assert.ok(!ok.some((w) => /only be your commander/.test(w)), ok.join(' | '));
  const bad = validateDeck([card('Other Legend', 'Legendary Creature — Elf', '', { power: '1', toughness: '1' })], [AETHERIS()]);
  assert.ok(bad.some((w) => /can only be your commander/.test(w)));
  assert.ok(commanderOnly('Aetheris, the Weaver of Fates'));
});

await test('indestructible and changeling', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const ae = await onField(g, a, AETHERIS());
  assert.ok(g.hasKw(ae, 'indestructible'));
  assert.ok(g.hasSubtype(ae, 'dragon') && g.hasSubtype(ae, 'elf'), 'changeling: every creature type');
  ae.damage = 10; await g.checkSBA(); assert.equal(ae.zone, 'battlefield');
});

await test('landfall: a land entering puts a +1/+1 counter on a creature you control', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const ae = await onField(g, a, AETHERIS()); const b = await onField(g, a, bear());
  await onField(g, a, card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'));
  await g.flushEvents?.();
  assert.equal((ae.counters.p1p1 || 0) + (b.counters.p1p1 || 0), 1);
});

await test('a creature you control dies → 1/1 colorless Shapeshifter token', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await onField(g, a, AETHERIS()); const b = await onField(g, a, bear());
  await g.moveCard(b, 'graveyard'); await g.flushEvents?.();
  const tok = a.battlefield.find((c) => c.isToken && /shapeshifter/i.test(c.def.typeLine || c.def.type_line || c.def.subtypes.join(' ')));
  assert.ok(tok, a.battlefield.map((c) => c.def.name).join(', '));
  assert.equal(g.power(tok), 1); assert.equal(g.colorsOf(tok).length, 0);
});

await test('{2},{T} modes: double strike + trample, proliferate, loot', async () => {
  const d = AETHERIS();
  const modal = d.activated[0].effects.find((e) => e.type === 'modal');
  assert.equal(modal.modes.length, 3);
  const g = game(); clear(g); const a = g.players[0];
  const ae = await onField(g, a, d); const b = await onField(g, a, bear()); b.counters.p1p1 = 1;
  await g.runEffects(modal.modes[0].effects, { source: ae, controller: a, targets: [[{ kind: 'perm', perm: b }]] });
  assert.ok(g.hasKw(b, 'double strike') && g.hasKw(b, 'trample'));
  await g.runEffects(modal.modes[1].effects, { source: ae, controller: a, targets: [] });
  assert.equal(b.counters.p1p1, 2, 'proliferate added a counter');
  const h0 = a.hand.length; const gy0 = a.graveyard.length;
  await g.runEffects(modal.modes[2].effects, { source: ae, controller: a, targets: [] });
  assert.equal(a.hand.length, h0); assert.equal(a.graveyard.length, gy0 + 1);
});

await test('its deck: 99 cards + Aetheris; added once to My decks, only for TheBandAide', () => {
  const d = CUSTOM_DECKS[0];
  assert.equal(d.cards.reduce((s, c) => s + c.qty, 0), 99);
  assert.ok(!d.cards.some((c) => commanderOnly(c.name)));
  const store = []; const list = () => store; const save = (x) => { store.push(x); return x; };
  globalThis.localStorage = { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); } };
  setCustomOwner('Someone'); assert.equal(seedCustomDecks(list, save).length, 0);
  setCustomOwner('TheBandAide'); assert.equal(seedCustomDecks(list, save).length, CUSTOM_DECKS.length);
  store.length = 0; // deleted by the player…
  assert.equal(seedCustomDecks(list, save).length, 0, '…stays deleted');
});

await test('v1.68: landfall can put the counter on Aetheris itself (its only creature)', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const ae = await onField(g, a, AETHERIS());
  const land = g.makeCard(card('Forest', 'Basic Land — Forest', '({T}: Add {G}.)'), a); g.put(land, a, 'hand');
  await g.playLand(a, land);
  assert.equal(ae.counters.p1p1 || 0, 1);
});

await test('v1.68: Dev menu can add the starter deck back (owner only)', () => {
  const store = []; const list = () => store; const save = (x) => { const i = store.findIndex((y) => y.id === x.id); if (i >= 0) store[i] = x; else store.push(x); return x; };
  setCustomOwner('Someone'); assert.deepEqual(myCustomDecks(list), []); assert.equal(restoreCustomDeck('custom-aetheris-deck', save), null);
  setCustomOwner('TheBandAide');
  assert.equal(myCustomDecks(list).find((d) => d.id === 'custom-aetheris-deck').present, false);
  restoreCustomDeck('custom-aetheris-deck', save);
  assert.equal(myCustomDecks(list).find((d) => d.id === 'custom-aetheris-deck').present, true);
  store[0].cards = store[0].cards.slice(0, 10); // edited…
  restoreCustomDeck('custom-aetheris-deck', save); // …reset
  assert.equal(store.length, 1); assert.equal(store[0].cards.reduce((n, c) => n + c.qty, 0), 99);
});

// v1.136: Zordon Power Rangers custom cards (owner TheBandAide, no art yet).
const Z = (n) => makeDef(trim(CUSTOM_CARDS.find((c) => c.name === n)));
await test('v1.136: Zordon cards are owner-only; Rangers are found by either face name', () => {
  setCustomOwner('Someone'); assert.equal(customCard('Zordon'), null); assert.equal(customCard('Red Ranger'), null);
  setCustomOwner('TheBandAide');
  for (const n of ['Zordon', 'Jason Lee Scott', 'Red Ranger', 'Jason Lee Scott // Red Ranger', 'Dragonzord', 'Command Center']) assert.ok(customCard(n), n);
  assert.ok(commanderOnly('Zordon, Mentor of Eltar'));
});
await test('v1.136: Zordon deck is 99 cards with no commander-only card in it', () => {
  const d = CUSTOM_DECKS.find((x) => x.id === 'custom-zordon-deck');
  assert.equal(d.cards.reduce((s, c) => s + c.qty, 0), 99);
  assert.ok(!d.cards.some((c) => commanderOnly(c.name)));
});
await test('v1.136: Zord lords stack (Tyrannosaurus +1/+1, Pterodactyl flying, Sabertooth first strike)', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await onField(g, a, Z('Tyrannosaurus Zord')); const p = await onField(g, a, Z('Pterodactyl Zord')); await onField(g, a, Z('Sabertooth Tiger Zord'));
  assert.equal(g.power(p), 4); assert.ok(g.hasKw(p, 'flying') && g.hasKw(p, 'first strike'));
});

// v1.136: the combine abilities are automated.
const five = ['Tyrannosaurus Zord', 'Mastodon Zord', 'Triceratops Zord', 'Sabertooth Tiger Zord', 'Pterodactyl Zord'];
const endStep = (d) => d.triggers.find((t) => t.on.some((o) => o.event === 'endstep'));
await test('v1.136: Time for the Megazord — all five Zords at end step → exiled, Megazord 10/10 token', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const tm = await onField(g, a, Z('Time for the Megazord')); for (const n of five) await onField(g, a, Z(n));
  await g.runEffects(endStep(tm.def).effects, { source: tm, controller: a, targets: [] });
  assert.ok(!a.battlefield.some((c) => five.includes(c.def.name)), 'the five Zords are exiled');
  assert.equal(a.exile.filter((c) => five.includes(c.def.name)).length, 5);
  const mz = a.battlefield.find((c) => c.isToken && c.def.name === 'Megazord'); assert.ok(mz, 'Megazord created');
  assert.ok(mz.def.isLegendary); assert.deepEqual(unhandledOf(mz.def), []);
  assert.equal(g.power(mz), 11, '10/10, +1/+1 from its own Zord bonus');
  for (const k of ['flying', 'first strike', 'trample']) assert.ok(g.hasKw(mz, k), k);
});
await test('v1.136: Time for the Megazord — missing a Zord → nothing exiled, no free Megazord', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const tm = await onField(g, a, Z('Time for the Megazord')); for (const n of five.slice(0, 4)) await onField(g, a, Z(n));
  await g.runEffects(endStep(tm.def).effects, { source: tm, controller: a, targets: [] });
  assert.equal(a.battlefield.filter((c) => five.includes(c.def.name)).length, 4, 'Zords stay');
  assert.ok(!a.battlefield.some((c) => c.def.name === 'Megazord'), 'no Megazord');
});
await test('v1.136: Titanus — needs Megazord and Dragonzord; exiles all three → Ultrazord 12/12 that destroys on attack', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const ti = await onField(g, a, Z('Titanus')); const ab = ti.def.activated[0];
  assert.ok(ab.sorcery); assert.ok(!g.condMet(a, ab.cond, ti), 'not without Megazord and Dragonzord');
  await onField(g, a, Z('Dragonzord'));
  await g.runEffects([{ type: 'token', n: 1, p: '10', t: '10', colors: [], name: 'Megazord', subtypes: ['zord'], keywords: [], text: '', artifact: true, legendary: true }], { source: ti, controller: a, targets: [] });
  assert.ok(g.condMet(a, ab.cond, ti), 'now it can be activated');
  await g.runEffects(ab.effects, { source: ti, controller: a, targets: [] });
  assert.ok(!a.battlefield.some((c) => ['Titanus', 'Megazord', 'Dragonzord'].includes(c.def.name)), 'all three exiled');
  const uz = a.battlefield.find((c) => c.def.name === 'Ultrazord'); assert.ok(uz, 'Ultrazord created');
  assert.deepEqual(unhandledOf(uz.def), []);
  assert.equal(g.power(uz), 13); for (const k of ['flying', 'first strike', 'trample', 'vigilance', 'menace']) assert.ok(g.hasKw(uz, k), k);
  assert.ok(uz.def.triggers.some((t) => t.on.some((o) => o.event === 'attacks') && t.effects.some((e) => e.type === 'destroy')), 'attack trigger destroys');
});
await test('v1.136: Titanus — if only two get exiled, no Ultrazord', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const ti = await onField(g, a, Z('Titanus')); await onField(g, a, Z('Dragonzord'));
  await g.runEffects(ti.def.activated[0].effects, { source: ti, controller: a, targets: [] });
  assert.ok(!a.battlefield.some((c) => c.def.name === 'Ultrazord'));
});

// v1.138: Zordon art on every card face and on the Megazord / Ultrazord tokens (owner only).
await test('v1.138: every Zordon card face has art, and the files exist', async () => {
  const { existsSync } = await import('fs');
  setCustomOwner('TheBandAide');
  for (const c of CUSTOM_CARDS.filter((x) => x.id.startsWith('custom-zordon'))) {
    for (const f of c.card_faces || [c]) { assert.ok(f.image_uris?.normal, f.name); for (const u of [f.image_uris.normal, f.image_uris.art_crop]) assert.ok(existsSync(new URL('../' + u, import.meta.url)), u); }
  }
  const d = makeDef(trim(CUSTOM_CARDS.find((c) => c.name.startsWith('Jason'))));
  assert.ok(JSON.stringify(d).includes('img/custom/zordon/red-ranger.jpg'), 'back face keeps its own picture');
});
await test('v1.138: Megazord token gets its art for the owner only', async () => {
  setCustomOwner('TheBandAide');
  const g = game(); clear(g); const a = g.players[0];
  const tk = await g.createToken(a, { type: 'token', p: '10', t: '10', colors: [], name: 'Megazord', subtypes: ['zord'], keywords: [], text: '', artifact: true, legendary: true }, 0, null);
  assert.ok(JSON.stringify(tk.def).includes('img/custom/zordon/megazord.jpg'));
  setCustomOwner('Someone'); assert.equal(customTokenImage('Megazord'), null); setCustomOwner('TheBandAide');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
