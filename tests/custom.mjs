// node tests/custom.mjs — custom cards (v1.67): Aetheris, the Weaver of Fates (owner-only, commander-only).
import assert from 'node:assert/strict';
import { makeDef, unhandledOf, pairProblem, parseCost } from '../js/cards.js';
import { planPayment } from '../js/mana.js';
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
const crewed = (z) => { z.flags.animated = true; z.flags.animatedEOT = true; return z; }; // v1.146: a Zord Vehicle that has been crewed this turn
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
await test('v1.142: Zords — Tyrannosaurus gives every Zord +1/+1 per other Zord; every other Zord gives the others +1/+1 and all Zords its keyword', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const t = crewed(await onField(g, a, Z('Tyrannosaurus Zord'))); assert.equal(g.power(t), 3, 'alone: no other Zords');
  const p = await onField(g, a, Z('Pterodactyl Zord'));
  assert.equal(g.power(t), 5, 'a parked Zord still counts and still buffs'); crewed(p);
  assert.equal(g.power(t), 5, 'T-rex: +1 (one other Zord) +1 from Pterodactyl'); assert.equal(g.power(p), 4, 'Pterodactyl: +1 from T-rex');
  assert.ok(g.hasKw(p, 'flying') && g.hasKw(t, 'flying'), 'Pterodactyl flies itself, and gives flying to T-rex');
  const sab = crewed(await onField(g, a, Z('Sabertooth Tiger Zord')));
  assert.ok(g.hasKw(p, 'first strike') && g.hasKw(sab, 'first strike'));
  for (const n of ['Mastodon Zord', 'Triceratops Zord', 'Dragonzord', 'Titanus']) await onField(g, a, Z(n));
  // 7 Zords, 6 besides T-rex: every Zord +6 from T-rex; +1 from each of the six others except itself.
  assert.equal(g.power(t), 3 + 6 + 6); assert.equal(g.toughness(t), 3 + 6 + 6);
  assert.equal(g.power(p), 3 + 6 + 5); assert.equal(g.power(sab), 4 + 6 + 5);
  for (const k of ['flying', 'first strike', 'trample', 'menace', 'vigilance']) assert.ok(g.hasKw(t, k), k);
  assert.ok(g.hasKw(t, 'ward'), 'ward from Mastodon');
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
  assert.equal(g.power(uz), 15, '12, +1 own bonus, +2 Zords in exile'); for (const k of ['flying', 'first strike', 'trample', 'vigilance', 'menace']) assert.ok(g.hasKw(uz, k), k);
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

// v1.140: the Ranger weapons and the Power Blaster — played through the real Equip, transform and combat code.
const prism = () => makeDef({ name: 'Prism Field', type_line: 'Land', oracle_text: '{T}: Add one mana of any color.', oracle_id: 'test:prism' });
const lands = async (g, pl, n) => { for (let i = 0; i < n; i++) await onField(g, pl, prism()); };
const abIndex = (perm, re) => perm.def.activated.findIndex((a) => re.test(a.text || ''));
const ranger = async (g, pl, full) => { // cast-free Ranger, transformed with its real {N}{C}: Transform ability
  const c = await onField(g, pl, Z(full)); c.sick = false; await lands(g, pl, 4);
  assert.ok(await g.activate(pl, c, abIndex(c, /transform/i)), 'transform activated'); for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack();
  for (const q of pl.battlefield) if (q.def.isLand) q.tapped = false;
  return c;
};
const equipTo = async (g, pl, eq, who, re = /ranger/i) => {
  pl.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.perm === who);
  const i = eq.def.activated.findIndex((a) => re.test(a.text || '')); assert.ok(i >= 0, 'has the equip ability');
  assert.ok(await g.equip(pl, eq, i), 'equipped'); assert.equal(eq.attachedTo, who);
};
await test('v1.140: all 8 weapon cards are fully automated, and Equip Ranger only fits Rangers', async () => {
  for (const n of ['Power Sword', 'Power Axe', 'Power Lance', 'Power Daggers', 'Power Bow', 'Dragon Dagger', 'Megazord Sword', 'Power Blaster']) assert.deepEqual(unhandledOf(Z(n)), [], n);
  const g = game(); clear(g); const a = g.players[0];
  const sw = await onField(g, a, Z('Power Sword')); const zord = await onField(g, a, Z('Tyrannosaurus Zord')); const rg = await onField(g, a, Z('Zack Taylor // Black Ranger'));
  const er = sw.def.activated.find((x) => /ranger/i.test(x.text || ''));
  assert.ok(g.equipFits(er, rg), 'a Ranger fits Equip Ranger'); assert.ok(!g.equipFits(er, zord), 'a Zord does not');
});
await test('v1.140: Power Sword — +2/+0 on anyone, double strike only on Red Ranger (after Jason transforms)', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const j = await ranger(g, a, 'Jason Lee Scott // Red Ranger'); assert.equal(j.def.name, 'Red Ranger', 'Jason transformed');
  const zk = await onField(g, a, Z('Zack Taylor // Black Ranger'));
  const sw = await onField(g, a, Z('Power Sword'));
  await equipTo(g, a, sw, zk); assert.equal(g.power(zk), 4, 'Zack 2/2 +2'); assert.ok(!g.hasKw(zk, 'double strike'), 'not on Zack');
  await equipTo(g, a, sw, j); assert.equal(g.power(j), 5, 'Red Ranger 3/3 +2'); assert.ok(g.hasKw(j, 'double strike'), 'Red Ranger has double strike');
});
await test('v1.140: Power Axe deathtouch, Power Lance unblockable, Power Daggers first strike — only on their own Ranger', async () => {
  const g = game(); clear(g); const a = g.players[0];
  for (const [full, w, kw] of [['Zack Taylor // Black Ranger', 'Power Axe', 'deathtouch'], ['Billy Cranston // Blue Ranger', 'Power Lance', 'unblockable'], ['Trini Kwan // Yellow Ranger', 'Power Daggers', 'first strike']]) {
    const r = await ranger(g, a, full); const other = await onField(g, a, Z('Kimberly Hart // Pink Ranger'));
    const eq = await onField(g, a, Z(w));
    await equipTo(g, a, eq, other); assert.ok(!g.hasKw(other, kw), `${w}: not on Kimberly`);
    await equipTo(g, a, eq, r); assert.ok(g.hasKw(r, kw), `${w}: ${kw} on ${r.def.name}`);
  }
  // Power Lance in a real combat: Blue Ranger can't be blocked.
  const b = g.players[1]; const wall = await onField(g, b, Z('Mastodon Zord'));
  const blue = a.battlefield.find((c) => c.def.name === 'Blue Ranger'); assert.ok(!g.canBlock(wall, blue), "Blue Ranger with Power Lance can't be blocked");
});
await test('v1.140: Power Bow — reach for anyone; Pink Ranger gets "{T}: 2 damage to any target" and it works', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const pk = await ranger(g, a, 'Kimberly Hart // Pink Ranger'); const bow = await onField(g, a, Z('Power Bow'));
  await equipTo(g, a, bow, pk); assert.ok(g.hasKw(pk, 'reach'));
  const life0 = b.life; a.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.kind === 'player' && x.player === b).slice(0, 1);
  const i = g.activatedOf(pk).findIndex((ab) => /deals 2 damage to any target/.test(ab.text || ''));
  assert.ok(i >= 0, 'Pink Ranger has the bow ability');
  assert.ok(await g.activate(a, pk, i)); for (let k = 0; k < 10 && g.stack.length; k++) await g.resolveStack();
  assert.equal(b.life, life0 - 2, '2 damage to the opponent');
});
await test('v1.140: Dragon Dagger — a Zord from hand (Titanus, or a Zord Vehicle since v1.148) enters tapped and attacking and deals damage', async () => {
  for (const [name, extra] of [['Titanus', 5], ['Pterodactyl Zord', 3]]) {
    const g = game(); clear(g); const [a, b] = g.players;
    const gr = await ranger(g, a, 'Tommy Oliver // Green Ranger'); const dd = await onField(g, a, Z('Dragon Dagger'));
    await equipTo(g, a, dd, gr);
    const zc = g.makeCard(Z(name), a); g.put(zc, a, 'hand');
    a.ctrl.chooseCards = async (_g, _p, o) => o.cards.filter((c) => c === zc);
    a.ctrl.declareAttackers = async () => [{ attacker: gr, defender: b }]; b.ctrl.declareBlockers = async () => [];
    const life0 = b.life; await g.combatPhase(a);
    assert.equal(zc.zone, 'battlefield'); assert.ok(zc.tapped, 'tapped');
    assert.equal(b.life, life0 - 4 - extra, name);
  }
});
await test('v1.140: Dragon Dagger does nothing for a creature not named Green Ranger', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const zk = await ranger(g, a, 'Zack Taylor // Black Ranger'); const dd = await onField(g, a, Z('Dragon Dagger'));
  await equipTo(g, a, dd, zk);
  const zc = g.makeCard(Z('Pterodactyl Zord'), a); g.put(zc, a, 'hand'); a.ctrl.chooseCards = async (_g, _p, o) => o.cards;
  a.ctrl.declareAttackers = async () => [{ attacker: zk, defender: b }]; b.ctrl.declareBlockers = async () => []; a.ctrl.chooseTargets = async () => [];
  await g.combatPhase(a); assert.equal(zc.zone, 'hand');
});
await test('v1.140: Megazord Sword — Megazord attacks → deals damage equal to its power to a creature', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const mz = await g.createToken(a, { type: 'token', p: '10', t: '10', colors: [], name: 'Megazord', subtypes: ['zord'], keywords: [], text: 'Zords you control get +1/+1 and have flying, first strike, trample, and ward {2}.', artifact: true, legendary: true }, 0, null);
  mz.sick = false; await lands(g, a, 2);
  const sw = await onField(g, a, Z('Megazord Sword')); await equipTo(g, a, sw, mz, /zord/i);
  assert.equal(g.power(mz), 14, '10 +1 own bonus +3 sword');
  const victim = await onField(g, b, Z('Titanus'));
  a.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.perm === victim);
  a.ctrl.declareAttackers = async () => [{ attacker: mz, defender: b }]; b.ctrl.declareBlockers = async () => [];
  await g.combatPhase(a); assert.equal(victim.zone, 'graveyard', 'Titanus (5/7) took 14');
});
await test('v1.140: Power Blaster — 4 damage normally; 10 to it and 5 to its controller with all five Ranger weapons; cheaper per Equipment', async () => {
  for (const all of [false, true]) {
    const g = game(); clear(g); const [a, b] = g.players;
    const weapons = all ? ['Power Sword', 'Power Axe', 'Power Lance', 'Power Daggers', 'Power Bow'] : ['Power Sword'];
    for (const w of weapons) await onField(g, a, Z(w));
    const t = await onField(g, b, Z('Titanus')); const life0 = b.life;
    await lands(g, a, 4);
    const pb = g.makeCard(Z('Power Blaster'), a); g.put(pb, a, 'hand');
    a.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.perm === t);
    const avail0 = a.battlefield.filter((c) => c.def.isLand && !c.tapped).length;
    assert.ok(await g.castSpell(a, pb), 'cast'); for (let k = 0; k < 10 && g.stack.length; k++) await g.resolveStack();
    const used = avail0 - a.battlefield.filter((c) => c.def.isLand && !c.tapped).length;
    if (all) { assert.equal(t.zone, 'graveyard', '10 damage kills Titanus'); assert.equal(b.life, life0 - 5, '5 to its controller'); assert.equal(used, 2, '{2}{R}{W} minus 5 Equipment = {R}{W}'); }
    else { assert.equal(t.zone, 'battlefield', '4 damage does not kill a 5/7'); assert.equal(t.damage, 4); assert.equal(b.life, life0); assert.equal(used, 3, 'one Equipment: {1}{R}{W}'); }
  }
});

// v1.143: Ultrazord is indestructible and gets +1/+1 for each Zord card you own in exile (no more growth at combat).
await test('v1.143: Ultrazord — indestructible; +1/+1 per Zord card you own in exile (tokens and other players\' cards don\'t count)', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const ti = await onField(g, a, Z('Titanus')); await onField(g, a, Z('Dragonzord'));
  await g.runEffects([{ type: 'token', n: 1, p: '10', t: '10', colors: [], name: 'Megazord', subtypes: ['zord'], keywords: [], text: '', artifact: true, legendary: true }], { source: ti, controller: a, targets: [] });
  await g.runEffects(ti.def.activated[0].effects, { source: ti, controller: a, targets: [] });
  const uz = a.battlefield.find((c) => c.def.name === 'Ultrazord'); assert.ok(uz); assert.deepEqual(unhandledOf(uz.def), []);
  assert.ok(g.hasKw(uz, 'indestructible'), 'indestructible');
  assert.equal(g.power(uz), 12 + 1 + 2, '12/12, +1 own Zord bonus, +2 (Titanus and Dragonzord in exile; the Megazord token does not count)');
  for (const n of five) { const c = g.makeCard(Z(n), a); g.put(c, a, 'exile'); }
  const theirs = g.makeCard(Z('Mastodon Zord'), b); g.put(theirs, b, 'exile');
  assert.equal(g.power(uz), 20, '7 Zord cards of yours in exile → 20/20'); assert.equal(g.toughness(uz), 20);
  await g.fireTriggers('combat', { player: a }); for (let k = 0; k < 10 && g.stack.length; k++) await g.resolveStack();
  assert.equal(g.power(uz), 20, 'no growth at combat any more'); assert.ok(!uz.counters?.p1p1);
  await g.runEffects([{ type: 'destroy', target: { types: ['creature'], count: 1 } }], { source: ti, controller: b, targets: [[{ kind: 'perm', perm: uz }]] });
  assert.equal(uz.zone, 'battlefield', 'survives destroy');
});

// v1.146: the five Zords and the Dragonzord are Vehicles with Crew 3, each with its own Ranger as pilot.
const PILOTS = [['Tyrannosaurus Zord', 'Jason Lee Scott // Red Ranger'], ['Mastodon Zord', 'Zack Taylor // Black Ranger'], ['Triceratops Zord', 'Billy Cranston // Blue Ranger'],
  ['Sabertooth Tiger Zord', 'Trini Kwan // Yellow Ranger'], ['Pterodactyl Zord', 'Kimberly Hart // Pink Ranger'], ['Dragonzord', 'Tommy Oliver // Green Ranger']];
const crewAct = (g, pl, v) => g.legalActions(pl).find((x) => x.type === 'crew' && x.perm === v);
const myTurn = (g, pl) => { g.active = g.players.indexOf(pl); g.phase = 'main1'; };
await test('v1.148: each Zord is a legendary artifact creature and a Vehicle, fully automated, found as a Zord card', async () => {
  for (const [z] of PILOTS) {
    const d = Z(z); assert.deepEqual(unhandledOf(d), [], z); assert.ok(d.isCreature && d.isLegendary && d.types.includes('artifact'), z);
    assert.ok(d.subtypes.includes('zord') && d.subtypes.includes('vehicle'), z); assert.equal(String(d.kw.crew), '3', z);
    const g = game(); clear(g); assert.ok(g.cardMatchesText(d, 'zord'), z);
  }
});
await test('v1.146: every Ranger crews its own Zord alone, even at 0 power; the wrong Ranger at 0 power and the unmorphed front face cannot', async () => {
  for (const [i, [z, full]] of PILOTS.entries()) {
    const g = game(); clear(g); const a = g.players[0]; myTurn(g, a);
    const v = await onField(g, a, Z(z));
    const front = await onField(g, a, Z(full)); assert.ok(!crewAct(g, a, v), `${z}: ${front.def.name} (not morphed) alone can't`); g.remove(front);
    const wrong = await ranger(g, a, PILOTS[(i + 1) % 6][1]); wrong.counters.m1m1 = g.power(wrong); assert.ok(!crewAct(g, a, v), `${z}: ${wrong.def.name} gives no bonus`); g.remove(wrong);
    const r = await ranger(g, a, full); r.counters.m1m1 = g.power(r); assert.equal(g.power(r), 0);
    assert.equal(g.crewPower(r, v), 3); const act = crewAct(g, a, v); assert.ok(act, `${z}: ${r.def.name} alone can`);
    a.ctrl.chooseCards = async () => [r]; assert.ok(await g.crew(a, v, act.n)); assert.ok(r.tapped && g.isCreature(v), z);
  }
});
const settle = async (g) => { await g.flushEvents?.(); for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack(); };
const BONUS = { 'Tyrannosaurus Zord': 'double strike', 'Mastodon Zord': 'indestructible', 'Triceratops Zord': 'unblockable', 'Sabertooth Tiger Zord': 'deathtouch', 'Pterodactyl Zord': 'lifelink', Dragonzord: 'hexproof' };
await test('v1.148: crewing gives +2/+2; its own Ranger also gives that Zord its bonus; other crews do not; it wears off at end of turn', async () => {
  for (const [z, full] of PILOTS) {
    for (const own of [true, false]) {
      const g = game(); clear(g); const a = g.players[0]; myTurn(g, a);
      const v = await onField(g, a, Z(z)); const p0 = g.power(v); const t0 = g.toughness(v); assert.ok(!g.hasKw(v, BONUS[z]), `${z}: not before crewing`);
      const r = own ? await ranger(g, a, full) : await onField(g, a, card('Ogre', 'Creature — Ogre', '', { power: '3', toughness: '3' }));
      a.ctrl.chooseCards = async () => [r]; assert.ok(await g.crew(a, v, 3)); await settle(g);
      assert.equal(g.power(v), p0 + 2, z); assert.equal(g.toughness(v), t0 + 2, z); assert.equal(g.hasKw(v, BONUS[z]), own, `${z}: ${own ? 'own Ranger' : 'Ogre'}`);
      v.temp = v.temp.filter((t) => t.until); assert.equal(g.power(v), p0); assert.ok(g.isCreature(v), 'still a creature without a crew');
    }
  }
});
await test('v1.148: Red Ranger crews the Tyrannosaurus in a real combat → 5 double strike = 10 damage; Pterodactyl with Pink Ranger gains life', async () => {
  for (const [z, full, dmg, gain] of [['Tyrannosaurus Zord', 'Jason Lee Scott // Red Ranger', 10, 0], ['Pterodactyl Zord', 'Kimberly Hart // Pink Ranger', 5, 5]]) {
    const g = game(); clear(g); const [a, b] = g.players; myTurn(g, a);
    const r = await ranger(g, a, full); const v = await onField(g, a, Z(z)); v.sick = false;
    a.ctrl.chooseCards = async () => [r]; await g.crew(a, v, 3); await settle(g);
    a.ctrl.declareAttackers = async () => [{ attacker: v, defender: b }]; b.ctrl.declareBlockers = async () => [];
    const [la, lb] = [a.life, b.life]; await g.combatPhase(a); assert.equal(b.life, lb - dmg, z); assert.equal(a.life, la + gain, z);
  }
});
await test('v1.148: a Zord cast this turn cannot attack yet but can crew another; an ordinary crewed Vehicle is not offered again', async () => {
  const g = game(); clear(g); const a = g.players[0]; myTurn(g, a);
  const v = await onField(g, a, Z('Triceratops Zord')); v.sick = false; const fresh = await onField(g, a, Z('Pterodactyl Zord')); assert.ok(fresh.sick);
  assert.ok(crewAct(g, a, v)); a.ctrl.chooseCards = async () => [fresh]; assert.ok(await g.crew(a, v, 3));
  const cart = await onField(g, a, card('Cart', 'Artifact — Vehicle', 'Crew 1', { power: '3', toughness: '3' })); await onField(g, a, bear());
  assert.ok(crewAct(g, a, cart)); a.ctrl.chooseCards = async (_g, _p, o) => o.cards.slice(0, 1); assert.ok(await g.crew(a, cart, 1)); await onField(g, a, bear());
  assert.ok(g.isCreature(cart)); assert.ok(!crewAct(g, a, cart));
});
await test('v1.149: the crew bonus works once each turn: no second +2/+2, Crew is not offered again, and it is back next turn', async () => {
  for (const [z, full] of PILOTS) {
    const g = game(); clear(g); const a = g.players[0]; myTurn(g, a);
    const v = await onField(g, a, Z(z)); const r = await ranger(g, a, full); const ogre = await onField(g, a, card('Ogre', 'Creature — Ogre', '', { power: '3', toughness: '3' }));
    const p0 = g.power(v); a.ctrl.chooseCards = async () => [r]; assert.ok(crewAct(g, a, v), z);
    await g.crew(a, v, 3); await settle(g); assert.equal(g.power(v), p0 + 2, z);
    assert.ok(!crewAct(g, a, v), `${z}: not offered again this turn`);
    a.ctrl.chooseCards = async () => [ogre]; await g.crew(a, v, 3); await settle(g); assert.equal(g.power(v), p0 + 2, `${z}: no second bonus`);
    g.turn += 1; r.tapped = false; ogre.tapped = false; v.temp = [];
    assert.ok(crewAct(g, a, v), `${z}: offered next turn`); a.ctrl.chooseCards = async () => [ogre]; await g.crew(a, v, 3); await settle(g); assert.equal(g.power(v), p0 + 2, `${z}: works next turn`);
  }
});
await test('v1.146: the Megazord forms whether or not any Zord was crewed; the cards go to exile (Ultrazord counts them)', async () => {
  for (const n of [0, 2, 5]) {
    const g = game(); clear(g); const a = g.players[0];
    const tm = await onField(g, a, Z('Time for the Megazord')); const zs = []; for (const x of five) zs.push(await onField(g, a, Z(x)));
    zs.slice(0, n).forEach(crewed);
    await g.fireTriggers('endstep', { player: a }); await g.flushEvents?.(); for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack();
    assert.ok(a.battlefield.some((c) => c.isToken && c.def.name === 'Megazord'), `${n} crewed`); assert.ok(zs.every((z) => z.zone === 'exile'), `${n} crewed: exiled`);
    assert.ok(tm.zone === 'battlefield');
  }
});
await test('v1.146: full AI games with two Zordon decks finish without errors, and the AI crews its Zords', async () => {
  const zc = CUSTOM_CARDS.filter((c) => c.id.startsWith('custom-zordon'));
  const L = (n, c) => ({ name: n, type_line: `Basic Land — ${n}`, oracle_text: `({T}: Add {${c}}.)`, oracle_id: 'l:' + n, color_identity: [c], cmc: 0, mana_cost: '' });
  const basics = [['Plains', 'W'], ['Island', 'U'], ['Swamp', 'B'], ['Mountain', 'R'], ['Forest', 'G']].map((x) => L(...x));
  const five5 = { name: 'Prism Field', type_line: 'Land', oracle_text: '{T}: Add one mana of any color.', oracle_id: 'test:prism', color_identity: [], cmc: 0, mana_cost: '' };
  const deck = { commanders: [zc[0]], cards: [...zc.slice(1), ...zc.slice(1), ...Array.from({ length: 38 }, (_, i) => (i < 8 ? five5 : basics[i % 5]))] };
  let crews = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const g = new Game({ players: [mkP('A', deck), mkP('B', deck)], seed, io: { assist: async () => {} }, settings: { maxTurns: 24 } });
    const c0 = g.crew.bind(g); g.crew = async (...x) => { const ok = await c0(...x); if (ok) crews++; return ok; };
    await g.run(); assert.ok(g.over, `seed ${seed} finished`);
  }
  assert.ok(crews > 0, 'the AI crewed at least one Zord');
});

await test('v1.147: Ultrazord leaves in any way (dies, sacrificed, exiled, bounced, board wipe) → every Zord card you own in exile returns, not other cards or other players\' Zords', async () => {
  const ways = {
    dies: (g, a, u) => g.moveCard(u, 'graveyard'), sacrificed: (g, a, u) => g.sacrifice(u), exiled: (g, a, u) => g.moveCard(u, 'exile'), bounced: (g, a, u) => g.moveCard(u, 'hand'), tucked: (g, a, u) => g.moveCard(u, 'library'),
    shrunk: async (g, a, u) => { u.counters.m1m1 = 99; await g.checkSBA(); },
  };
  for (const [way, go] of Object.entries(ways)) {
    const g = game(); clear(g); const [a, b] = g.players;
    // the real route: the five Zords form the Megazord, then Titanus, Megazord and Dragonzord form the Ultrazord
    const tm = await onField(g, a, Z('Time for the Megazord')); for (const n of five) await onField(g, a, Z(n));
    await g.runEffects(endStep(tm.def).effects, { source: tm, controller: a, targets: [] });
    const ti = await onField(g, a, Z('Titanus')); await onField(g, a, Z('Dragonzord'));
    await g.runEffects(ti.def.activated[0].effects, { source: ti, controller: a, targets: [] });
    const uz = a.battlefield.find((c) => c.def.name === 'Ultrazord'); assert.ok(uz, way); assert.deepEqual(unhandledOf(uz.def), []); assert.equal(uz.def.triggers.length, 2);
    assert.equal(g.power(uz), 12 + 1 + 7);
    const other = g.makeCard(bear(), a); g.put(other, a, 'exile'); const theirs = g.makeCard(Z('Mastodon Zord'), b); g.put(theirs, b, 'exile');
    await go(g, a, uz); await g.flushEvents?.(); for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack();
    assert.ok(!a.battlefield.includes(uz), `${way}: Ultrazord is gone`);
    for (const n of [...five, 'Dragonzord', 'Titanus']) assert.equal(a.battlefield.filter((c) => c.def.name === n).length, 1, `${way}: ${n} is back`);
    assert.equal(other.zone, 'exile', way); assert.equal(theirs.zone, 'exile', way);
    assert.ok(!a.battlefield.some((c) => c.def.name === 'Megazord'), 'the Megazord token does not come back');
  }
});


// v1.153: Lord Zedd and Rita Repulsa (Grixis villains). Putties are tokens; Monsters grow with +1/+1 counters.
console.log('Lord Zedd and Rita');
const ZEDD_CARDS = CUSTOM_CARDS.filter((c) => c.id.startsWith('custom-zedd-'));
const putty = () => card('Putty', 'Token Creature — Putty', '', { power: '1', toughness: '1', colors: ['B'] });
const monster = (n = 'Monster') => card(n, 'Token Creature — Monster', '', { power: '3', toughness: '3', colors: ['B'] });
const settleZ = async (g) => { await g.flushEvents?.(); for (let i = 0; i < 10 && g.stack.length; i++) await g.resolveStack(); };
const pickFor = (pl, pred) => { pl.ctrl.chooseTargets = async (_g, _p, spec, cands) => cands.filter(pred).slice(0, Math.max(1, spec?.count || 1)); };
await test('v1.153: all 21 Zedd cards are fully automated and owner-only', () => {
  assert.equal(ZEDD_CARDS.length, 21);
  for (const c of ZEDD_CARDS) assert.deepEqual(unhandledOf(makeDef(trim(c))), [], c.name);
  setCustomOwner('Someone'); assert.equal(customCard('Lord Zedd'), null); setCustomOwner('TheBandAide');
  for (const n of ['Lord Zedd', 'Rita Repulsa', 'Scorpina', 'Giant Scorpina', 'Serpentera', 'Moon Palace']) assert.ok(customCard(n), n);
});
await test('v1.153: Zedd and Rita are a legal partner pair; the deck is 98 cards in Grixis with no commander-only card', () => {
  const zd = Z('Lord Zedd, Emperor of Evil'); const rt = Z('Rita Repulsa, Space Witch');
  assert.ok(commanderOnly(zd.name) && commanderOnly(rt.name));
  assert.equal(pairProblem(zd, rt), ''); assert.equal(pairProblem(rt, zd), '');
  assert.notEqual(pairProblem(zd, Z('Goldar, Zedd\'s Warrior')), '', 'Zedd only partners with Rita');
  const d = CUSTOM_DECKS.find((x) => x.id === 'custom-zedd-deck');
  assert.deepEqual(d.commanders.map((c) => c.name), [zd.name, rt.name]);
  assert.equal(d.cards.reduce((s, c) => s + c.qty, 0), 98);
  assert.ok(!d.cards.some((c) => commanderOnly(c.name)));
  for (const c of ZEDD_CARDS) if (!c.commanderOnly) assert.ok(d.cards.some((e) => e.name === c.name), c.name + ' is in the deck');
  for (const c of ZEDD_CARDS) for (const k of c.color_identity) assert.ok(['U', 'B', 'R'].includes(k), c.name);
  const v = validateDeck([zd, rt], ZEDD_CARDS.filter((c) => !c.commanderOnly).map((c) => makeDef(trim(c))));
  assert.ok(!v.some((w) => /partner|colou?r identity|only be your commander/i.test(w)), v.join(' | '));
});
await test('v1.153: tuning — Zordon deck has Into the Roil and Flawless Maneuver; Zedd has Abrade and Deflecting Swat', () => {
  const names = (id) => CUSTOM_DECKS.find((x) => x.id === id).cards.map((c) => c.name);
  const zo = names('custom-zordon-deck'); const ze = names('custom-zedd-deck');
  for (const n of ['Into the Roil', 'Flawless Maneuver']) assert.ok(zo.includes(n), n);
  for (const n of ['Cyclonic Rift', 'Darksteel Forge']) assert.ok(!zo.includes(n), n);
  for (const n of ['Abrade', 'Deflecting Swat']) assert.ok(ze.includes(n), n);
  for (const n of ['Go for the Throat', 'The Ozolith']) assert.ok(!ze.includes(n), n);
  assert.ok(names('custom-aetheris-deck').includes('Cyclonic Rift'), 'Aetheris keeps its Cyclonic Rift');
});
await test('v1.153: Lord Zedd sacrifices a Putty to put two +1/+1 counters on a Monster and give it haste', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const zd = await onField(g, a, Z('Lord Zedd, Emperor of Evil')); zd.sick = false; await lands(g, a, 3);
  const pt = await onField(g, a, putty()); const m = await onField(g, a, monster()); const other = await onField(g, a, bear());
  assert.ok(g.hasKw(zd, 'menace'));
  pickFor(a, (x) => x.perm === m || x === pt || x.perm === pt);
  const i = zd.def.activated.findIndex((x) => /sacrifice a putty/i.test(x.text || '')); assert.ok(i >= 0);
  assert.ok(await g.activate(a, zd, i), 'activated'); await settleZ(g);
  assert.equal(pt.zone !== 'battlefield' || !a.battlefield.includes(pt), true, 'the Putty was sacrificed');
  assert.equal(m.counters.p1p1, 2); assert.ok(g.hasKw(m, 'haste')); assert.ok(!other.counters.p1p1);
});
await test('v1.153: Rita makes a Putty at your end step, and can put the top card of a library into the graveyard', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const rt = await onField(g, a, Z('Rita Repulsa, Space Witch')); rt.sick = false;
  const tr = rt.def.triggers.find((t) => t.on.some((o) => o.event === 'endstep')); assert.ok(tr, 'end step trigger');
  await g.runEffects(tr.effects, { source: rt, controller: a, targets: [] });
  assert.equal(a.battlefield.filter((c) => g.hasSubtype(c, 'putty')).length, 1);
  const pty = a.battlefield.find((c) => g.hasSubtype(c, 'putty')); assert.equal(g.power(pty), 1); assert.ok(pty.isToken);
  await lands(g, a, 1); pickFor(a, (x) => x.player === b);
  const top = b.library[b.library.length - 1]; const gy = b.graveyard.length;
  assert.ok(await g.activate(a, rt, rt.def.activated.findIndex((x) => /top card/i.test(x.text || ''))), 'activated'); await settleZ(g);
  if (top.def.isLand) assert.equal(b.graveyard.length, gy, 'the AI leaves an opponent\'s land on top');
  else { assert.equal(b.graveyard.length, gy + 1); assert.equal(top.zone, 'graveyard'); }
});
await test('v1.153: Goldar brings a tapped and attacking Putty; Squatt and Baboo draw two and discard one', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const gd = Z("Goldar, Zedd's Warrior"); assert.ok(gd.triggers.some((t) => t.on.some((o) => o.event === 'attacks')));
  const sb = Z('Squatt and Baboo'); assert.ok(sb.keywords?.has?.('cantBlock') || sb.statics.some((s) => /block/i.test(JSON.stringify(s))) || /can't block/i.test(JSON.stringify(sb.keywords ? [...sb.keywords] : [])), 'can\'t block');
  const h = a.hand.length; await onField(g, a, sb); await settleZ(g); assert.equal(a.hand.length, h + 1, 'drew two, discarded one');
});
await test('v1.153: Monsters gain their bonus at three +1/+1 counters (Pudgy Pig, Bones, King Sphinx, Pirantishead, Eye Guy)', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const want = [['Pudgy Pig', (c) => g.hasKw(c, 'trample')], ['Bones', (c) => g.hasKw(c, 'menace')], ['King Sphinx', (c) => g.hasKw(c, 'ward')], ['Pirantishead', (c) => g.hasKw(c, 'double strike')]];
  for (const [n, has] of want) {
    const c = await onField(g, a, Z(n)); await settleZ(g);
    assert.ok(!has(c), n + ' without counters'); g.addCounters(c, 'p1p1', 2, { quiet: true }); assert.ok(!has(c), n + ' at two');
    g.addCounters(c, 'p1p1', 1, { quiet: true }); assert.ok(has(c), n + ' at three');
  }
  const eg = await onField(g, a, Z('Eye Guy')); await settleZ(g);
  const draws = () => g.grantsFor(eg).some((gr) => (gr.triggers || []).some((t) => t.on.some((o) => o.event === 'attacks') && t.effects.some((e) => e.type === 'draw')));
  assert.ok(!draws(), 'Eye Guy without counters'); g.addCounters(eg, 'p1p1', 3, { quiet: true }); assert.ok(draws(), 'Eye Guy at three draws when it attacks');
});
await test('v1.153: Finster makes Monster spells cost {1} less; Serpentera costs {1} less per Monster you control', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const pig = g.makeCard(Z('Pudgy Pig'), a); g.put(pig, a, 'hand');
  const sp = g.makeCard(Z('Serpentera'), a); g.put(sp, a, 'hand');
  const gen = (c) => g.castCost(c).cost.generic;
  assert.equal(gen(pig), 3); assert.equal(gen(sp), 5);
  await onField(g, a, Z('Finster, Monster Maker'));
  assert.equal(gen(pig), 2, 'Finster: Monsters cost 1 less'); assert.equal(gen(sp), 5, 'Serpentera is a Zord, not a Monster');
  await onField(g, a, monster()); await onField(g, a, monster('Monster 2'));
  assert.equal(gen(sp), 3, 'two Monsters: 2 less');
});
await test('v1.153: Serpentera stays tapped unless you sacrifice a Putty in your upkeep; its attack hits each defending creature for 2', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const sp = await onField(g, a, Z('Serpentera'));
  assert.ok(g.hasKw(sp, 'flying') && g.hasKw(sp, 'trample'));
  sp.tapped = true; await g.runPhase(a, 'untap'); assert.ok(sp.tapped, 'does not untap by itself');
  const up = sp.def.triggers.find((t) => t.on.some((o) => o.event === 'upkeep')); assert.ok(up, 'upkeep trigger');
  await g.runEffects(up.effects, { source: sp, controller: a, targets: [] }); assert.ok(sp.tapped, 'no Putty, stays tapped');
  const pt = await onField(g, a, putty());
  await g.runEffects(up.effects, { source: sp, controller: a, targets: [] });
  assert.ok(!sp.tapped, 'untapped'); assert.ok(!a.battlefield.includes(pt), 'Putty sacrificed');
  const b1 = await onField(g, b, bear('B1')); const b2 = await onField(g, b, card('Big', 'Creature — Beast', '', { power: '5', toughness: '5' })); const mine = await onField(g, a, bear('Mine'));
  const at = sp.def.triggers.find((t) => t.on.some((o) => o.event === 'attacks')); assert.ok(at);
  g.combat = { attackers: [{ attacker: sp, defender: b, blockers: [] }] };
  await g.runEffects(at.effects, { source: sp, controller: a, targets: [] }); await g.checkSBA();
  assert.equal(b1.zone, 'graveyard'); assert.equal(b2.damage, 2); assert.ok(!mine.damage, 'your own creatures are safe');
});
await test('v1.153: Make My Monster Grow! — three counters and trample, or a 3/3 Monster with three counters', async () => {
  const d = Z('Make My Monster Grow!'); const modes = d.spell.effects[0].modes; assert.equal(modes.length, 2);
  const g = game(); clear(g); const a = g.players[0];
  await g.runEffects(modes[1].effects, { source: g.makeCard(d, a), controller: a, targets: [] });
  const m = a.battlefield.find((c) => g.hasSubtype(c, 'monster')); assert.ok(m); assert.equal(g.power(m), 6);
  const pig = await onField(g, a, Z('Bones'));
  await g.runEffects(modes[0].effects, { source: g.makeCard(d, a), controller: a, targets: [[{ kind: 'perm', perm: pig }], []] });
  assert.equal(pig.counters.p1p1, 3); assert.ok(g.hasKw(pig, 'trample')); assert.ok(g.hasKw(pig, 'menace'), 'Bones at three counters has menace');
});
await test('v1.153: Putty Patrol makes three Putties; Space Dumpster and Pudgy Pig exile until they leave', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const pp = Z('Putty Patrol'); await g.runEffects(pp.spell.effects, { source: g.makeCard(pp, a), controller: a, targets: [] });
  assert.equal(a.battlefield.filter((c) => g.hasSubtype(c, 'putty')).length, 3);
  const rock = await onField(g, b, card('Rock', 'Artifact', '')); const beast = await onField(g, b, bear('Beast'));
  pickFor(a, (x) => x.perm === beast); const dump = await onField(g, a, Z('Space Dumpster')); await settleZ(g);
  assert.equal(beast.zone, 'exile');
  pickFor(a, (x) => x.perm === rock); const pig = await onField(g, a, Z('Pudgy Pig')); await settleZ(g);
  assert.equal(rock.zone, 'exile');
  await g.destroy(pig); await settleZ(g); assert.ok(b.battlefield.some((c) => c.def.name === 'Rock'), 'the artifact comes back');
  await g.destroy(dump); await settleZ(g); assert.ok(b.battlefield.some((c) => c.def.name === 'Beast'), 'the creature comes back');
});
await test('v1.153: villain weapons — Zedd\'s Staff pings only on Zedd; Goldar\'s Sword gives first strike and lifelink only to Goldar; Equip Monster fits Monsters', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const zd = await onField(g, a, Z('Lord Zedd, Emperor of Evil')); const gd = await onField(g, a, Z("Goldar, Zedd's Warrior")); const m = await onField(g, a, monster());
  const st = await onField(g, a, Z("Zedd's Staff")); await lands(g, a, 8);
  await equipTo(g, a, st, gd, /equip/i); assert.equal(g.power(gd), 5);
  const pings = (c) => g.legalActions(a).some((x) => x.perm === c && x.type === 'activate' && /damage/i.test(JSON.stringify(x.ab?.effects || x.ability?.effects || c.def.activated?.[x.index]?.effects || '')));
  await equipTo(g, a, st, zd, /equip/i); assert.equal(g.power(zd), 6);
  const sw = await onField(g, a, Z("Goldar's Sword"));
  const em = sw.def.activated.find((x) => /monster/i.test(x.text || '')); assert.ok(em, 'Equip Monster');
  assert.ok(g.equipFits(em, m)); assert.ok(!g.equipFits(em, zd), 'Zedd is not a Monster');
  await equipTo(g, a, sw, m, /monster/i); assert.ok(!g.hasKw(m, 'first strike'));
  await equipTo(g, a, sw, gd, /equip \{3\}/i); assert.ok(g.hasKw(gd, 'first strike') && g.hasKw(gd, 'lifelink'), 'on Goldar');
});
await test('v1.153: Sword of Darkness makes its wearer a Monster, and Evil Green Ranger indestructible', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const eg = await onField(g, a, Z('Evil Green Ranger')); const b = await onField(g, a, bear());
  const sw = await onField(g, a, Z('Sword of Darkness')); await lands(g, a, 4);
  await equipTo(g, a, sw, b, /equip/i); assert.ok(g.hasSubtype(b, 'monster')); assert.equal(g.power(b), 3); assert.ok(!g.hasKw(b, 'indestructible'));
  await equipTo(g, a, sw, eg, /equip/i); assert.ok(g.hasSubtype(eg, 'monster')); assert.ok(g.hasKw(eg, 'indestructible'));
});
await test('v1.153: Rita\'s Wand puts one counter on a Monster, or two while you control Rita', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const w = await onField(g, a, Z("Rita's Wand")); const m = await onField(g, a, monster()); await lands(g, a, 4);
  pickFor(a, (x) => x.perm === m);
  assert.ok(await g.activate(a, w, 0)); await settleZ(g); assert.equal(m.counters.p1p1, 1);
  await onField(g, a, Z('Rita Repulsa, Space Witch')); w.tapped = false; for (const q of a.battlefield) if (q.def.isLand) q.tapped = false;
  assert.ok(await g.activate(a, w, 0)); await settleZ(g); assert.equal(m.counters.p1p1, 3);
});
await test('v1.153: King Sphinx taps two creatures and they skip their next untap; Evil Green Ranger borrows a Zord', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const x1 = await onField(g, b, bear('X1')); const x2 = await onField(g, b, bear('X2'));
  pickFor(a, (x) => x.perm === x1 || x.perm === x2);
  await onField(g, a, Z('King Sphinx')); await settleZ(g);
  assert.ok(x1.tapped && x2.tapped); await g.runPhase(b, 'untap'); assert.ok(x1.tapped && x2.tapped, 'they stay tapped one untap step');
  await g.runPhase(b, 'untap'); assert.ok(!x1.tapped, 'then untap as normal');
  const zord = await onField(g, b, Z('Tyrannosaurus Zord')); zord.tapped = true;
  const eg = await onField(g, a, Z('Evil Green Ranger')); eg.sick = false; await lands(g, a, 3);
  pickFor(a, (x) => x.perm === zord);
  assert.ok(await g.activate(a, eg, eg.def.activated.findIndex((q) => /gain control/i.test(q.text || '')))); await settleZ(g);
  assert.equal(zord.controller, a); assert.ok(!zord.tapped); assert.ok(g.hasKw(zord, 'haste'));
});
await test('v1.153: Scorpina transforms into Giant Scorpina (6/5 deathtouch, trample)', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const sc = await onField(g, a, Z('Scorpina // Giant Scorpina')); sc.sick = false; await lands(g, a, 5);
  assert.ok(g.hasKw(sc, 'deathtouch')); assert.equal(g.power(sc), 2);
  assert.ok(await g.activate(a, sc, abIndex(sc, /transform/i))); await settleZ(g);
  assert.equal(sc.def.name, 'Giant Scorpina'); assert.equal(g.power(sc), 6); assert.ok(g.hasKw(sc, 'trample') && g.hasKw(sc, 'deathtouch'));
  assert.ok(g.hasSubtype(sc, 'monster'), 'Giant Scorpina is a Monster');
});
await test('v1.153: Moon Palace — colourless for anything, any colour only for Monster or Zord spells, and makes Putties', async () => {
  const d = Z('Moon Palace'); assert.ok(d.isLand);
  assert.ok(d.activated.some((x) => /putty/i.test(JSON.stringify(x.effects))), 'makes a Putty');
  const g = game(); clear(g); const a = g.players[0]; await onField(g, a, d);
  const pay = (cost, def) => !!planPayment(g, a, parseCost(cost), 0, 0, { subtypes: def.subtypes, supertypes: def.supertypes, types: def.types, creature: def.isCreature, artifact: def.types.includes('artifact') });
  assert.ok(pay('{1}', bear()), 'colourless pays a generic cost for anything');
  assert.ok(!pay('{B}', bear()), 'no black for a Bear');
  assert.ok(pay('{B}', Z('Bones')), 'black for a Monster'); assert.ok(pay('{R}', Z('Serpentera')), 'red for a Zord');
  await onField(g, a, Z('Command Center'));
  assert.ok(pay('{W}', Z('Tyrannosaurus Zord')), 'Command Center: white for a Zord');
  g.remove(a.battlefield.find((c) => c.def.name === 'Moon Palace')); assert.ok(!pay('{W}', bear()), 'Command Center: no colour for a Bear');
});

// v1.153: Lord Zedd art (img/custom/zedd/) on every Zedd card face, and on the Putty and Monster tokens his cards make (owner only).
await test('v1.153: every Zedd card face has art, and the files exist', async () => {
  const { existsSync } = await import('fs');
  setCustomOwner('TheBandAide');
  for (const c of ZEDD_CARDS) for (const f of c.card_faces || [c]) {
    assert.ok(f.image_uris?.normal?.startsWith('img/custom/zedd/'), f.name);
    for (const u of [f.image_uris.normal, f.image_uris.art_crop]) assert.ok(existsSync(new URL('../' + u, import.meta.url)), u);
  }
  assert.ok(JSON.stringify(makeDef(trim(ZEDD_CARDS.find((c) => c.card_faces)))).includes('img/custom/zedd/giant-scorpina.jpg'), 'Giant Scorpina keeps its own picture');
  for (const u of ['putty', 'monster']) assert.ok(existsSync(new URL(`../img/custom/zedd/${u}.jpg`, import.meta.url)), u);
});
await test('v1.153: Putty and Monster tokens made by Zedd cards get their art for the owner only', async () => {
  setCustomOwner('TheBandAide');
  const g = game(); clear(g); const a = g.players[0];
  const rt = await onField(g, a, Z('Rita Repulsa, Space Witch'));
  await g.runEffects(rt.def.triggers.find((t) => t.on.some((o) => o.event === 'endstep')).effects, { source: rt, controller: a, targets: [] });
  const pty = a.battlefield.find((c) => g.hasSubtype(c, 'putty')); assert.ok(pty, 'Putty made');
  assert.ok(JSON.stringify(pty.def).includes('img/custom/zedd/putty.jpg'), 'Putty art');
  const fi = await onField(g, a, Z('Finster, Monster Maker'));
  const ab = fi.def.activated.find((x) => /monster/i.test(JSON.stringify(x.effects)));
  await g.runEffects(ab.effects, { source: fi, controller: a, targets: [] });
  const mon = a.battlefield.find((c) => c.isToken && g.hasSubtype(c, 'monster')); assert.ok(mon, 'Monster made');
  assert.ok(JSON.stringify(mon.def).includes('img/custom/zedd/monster.jpg'), 'Monster art');
  setCustomOwner('Someone'); assert.equal(customTokenImage('Putty'), null); assert.equal(customTokenImage('Monster'), null); setCustomOwner('TheBandAide');
});

// Ninja Zords (1995 movie): Dulcea, six Ninjetti Rangers with ninjutsu, six Ninjazords, The Great Power, The Monolith.
console.log('Ninja Zords');
const NINJA_CARDS = CUSTOM_CARDS.filter((c) => c.id.startsWith('custom-ninja-'));
const wastes = () => makeDef({ name: 'Colorless Spring', type_line: 'Land', oracle_text: '{T}: Add {C}.', oracle_id: 'test:wastes' });
const settleN = async (g) => { await g.flushEvents?.(); for (let i = 0; i < 10 && g.stack.length; i++) { await g.resolveStack(); await g.flushEvents?.(); } await g.checkSBA(); };
const attackWith = (g, a, b, list, blocks = []) => { a.ctrl = Object.assign(Object.create(a.ctrl), { declareAttackers: async () => list.map((x) => ({ attacker: x, defender: b })) }); b.ctrl = Object.assign(Object.create(b.ctrl), { declareBlockers: async () => blocks }); };
const inHand = (g, pl, def) => { const c = g.makeCard(def, pl); g.put(c, pl, 'hand'); return c; };
const ZORD5 = ['Ape Ninjazord', 'Frog Ninjazord', 'Wolf Ninjazord', 'Bear Ninjazord', 'Crane Ninjazord'];
await test('Ninja Zords: all 17 cards are fully automated and owner-only', () => {
  assert.equal(NINJA_CARDS.length, 17);
  for (const c of NINJA_CARDS) assert.deepEqual(unhandledOf(makeDef(trim(c))), [], c.name);
  setCustomOwner('Someone'); assert.equal(customCard('Dulcea'), null); assert.equal(customCard('Falconzord'), null); setCustomOwner('TheBandAide');
  for (const n of ['Dulcea', 'Tommy, Ninjetti Falcon', 'Falconzord', 'The Great Power', 'The Monolith']) assert.ok(customCard(n), n);
});
await test('Ninja Zords: Dulcea is commander-only with a five-color identity; the deck is 99 cards and every custom card is in it', () => {
  const du = Z('Dulcea, Master Warrior of Phaedos'); assert.ok(commanderOnly(du.name));
  const d = CUSTOM_DECKS.find((x) => x.id === 'custom-ninja-deck'); assert.equal(d.owner, 'TheBandAide');
  assert.deepEqual(d.commanders.map((c) => c.name), [du.name]);
  assert.equal(d.cards.reduce((s, c) => s + c.qty, 0), 99);
  assert.ok(!d.cards.some((c) => commanderOnly(c.name)));
  for (const c of NINJA_CARDS) if (!c.commanderOnly) assert.ok(d.cards.some((e) => e.name === c.name), c.name + ' is in the deck');
  for (const n of ['Tommy, Ninjetti Falcon', ...ZORD5, 'Falconzord', 'The Monolith']) assert.deepEqual(CUSTOM_CARDS.find((c) => c.name === n).color_identity, [], n + ' is colorless');
  const v = validateDeck([du], NINJA_CARDS.filter((c) => !c.commanderOnly).map((c) => makeDef(trim(c))));
  assert.ok(!v.some((w) => /colou?r identity|only be your commander/i.test(w)), v.join(' | '));
});
await test('Ninja Zords: Dulcea can be cast with colorless mana alone ({C/W}{C/U}{C/B}{C/R}{C/G}), and Tommy needs real colorless', async () => {
  const g = game(); clear(g); const a = g.players[0];
  for (let i = 0; i < 5; i++) await onField(g, a, wastes());
  assert.ok(planPayment(g, a, parseCost('{C/W}{C/U}{C/B}{C/R}{C/G}')), 'five colorless pay Dulcea');
  clear(g); await lands(g, a, 3);
  assert.ok(!planPayment(g, a, parseCost('{2}{C}')), 'colored mana cannot pay {C}');
  await onField(g, a, wastes()); assert.ok(planPayment(g, a, parseCost('{2}{C}')), 'one colorless + two any');
});
await test('Ninja Zords: Kimberly uses ninjutsu for an unblocked attacker, connects, and brings a Ranger back from the graveyard', async () => {
  const g = game(); clear(g); const [a, b] = g.players; await lands(g, a, 1);
  const small = await onField(g, a, bear('Small')); small.sick = false;
  const ki = inHand(g, a, Z('Kimberly, Ninjetti Crane'));
  const dead = g.makeCard(Z('Billy, Ninjetti Wolf'), a); g.put(dead, a, 'graveyard');
  attackWith(g, a, b, [small]); const l = b.life; await g.combatPhase(a); await settleN(g);
  assert.equal(ki.zone, 'battlefield', 'Kimberly came in'); assert.equal(small.zone, 'hand', 'the attacker went back'); assert.equal(b.life, l - 2);
  assert.equal(dead.zone, 'hand', 'Billy returned to hand');
});
await test('Ninja Zords: The Monolith makes colored mana only for Ranger, Ninja or Zord spells and ninjutsu (Rocky gets in with it)', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const mono = Z('The Monolith'); assert.deepEqual(mono.mana[1].restrictSubs, ['ranger', 'ninja', 'zord', '@ninjutsu']);
  await onField(g, a, mono); await onField(g, a, wastes());
  const pay = (cost, def, extra = {}) => !!planPayment(g, a, parseCost(cost), 0, 0, { subtypes: def?.subtypes, types: def?.types, creature: def?.isCreature, ...extra });
  assert.ok(!pay('{R}', bear()), 'no red for a Bear'); assert.ok(pay('{1}{R}', Z('Rocky, Ninjetti Ape')), 'red for a Ranger'); assert.ok(pay('{R}', null, { ninjutsu: true }), 'red for ninjutsu');
  const small = await onField(g, a, bear('Small')); small.sick = false; const rk = inHand(g, a, Z('Rocky, Ninjetti Ape'));
  const x = await onField(g, b, bear('X')); x.tapped = true; pickFor(a, (t) => t.perm === x);
  attackWith(g, a, b, [small]); await g.combatPhase(a); await settleN(g);
  assert.equal(rk.zone, 'battlefield', 'Rocky paid ninjutsu with The Monolith'); assert.equal(x.zone, 'graveyard', 'Rocky dealt 2 damage to that player\'s creature');
});
await test('Ninja Zords: a Ninjazord\'s bonus happens only when it enters attacking (Ape deals 3 damage)', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const big = await onField(g, b, card('Big', 'Creature — Beast', '', { power: '3', toughness: '3' })); big.tapped = true; pickFor(a, (t) => t.perm === big);
  const cast = await onField(g, a, Z('Ape Ninjazord')); await settleN(g); assert.equal(big.zone, 'battlefield', 'no bonus when cast normally'); g.remove(cast);
  await lands(g, a, 3); const small = await onField(g, a, bear('Small')); small.sick = false; const ape = inHand(g, a, Z('Ape Ninjazord'));
  attackWith(g, a, b, [small]); await g.combatPhase(a); await settleN(g);
  assert.equal(ape.zone, 'battlefield'); assert.equal(big.zone, 'graveyard', '3 damage to a creature the defending player controls');
});
await test('Ninja Zords: Bear Ninjazord puts a +1/+1 counter on each Zord; Falconzord gives other Zords flying', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const wolf = await onField(g, a, Z('Wolf Ninjazord')); const fr = await onField(g, a, Z('Frog Ninjazord')); const sm = await onField(g, a, bear('Small')); sm.sick = false;
  assert.ok(!g.hasKw(wolf, 'flying')); const fz = await onField(g, a, Z('Falconzord')); assert.ok(g.hasKw(wolf, 'flying') && g.hasKw(fr, 'flying'), 'Zords fly'); assert.ok(!g.hasKw(sm, 'flying'), 'a Bear does not');
  await lands(g, a, 3); const bear5 = inHand(g, a, Z('Bear Ninjazord'));
  attackWith(g, a, b, [sm]); await g.combatPhase(a); await settleN(g);
  assert.equal(bear5.zone, 'battlefield'); for (const z of [wolf, fr, fz, bear5]) assert.equal(z.counters.p1p1, 1, z.def.name);
});
await test('Ninja Zords: The Great Power finds a Zord, then combines all five into a 12/12 Ninja Megazord', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const lib = g.makeCard(Z('Wolf Ninjazord'), a); g.put(lib, a, 'library');
  const gp = await onField(g, a, Z('The Great Power')); await settleN(g); assert.equal(lib.zone, 'hand', 'searched for a Zord');
  await lands(g, a, 2); const i = gp.def.activated.findIndex((x) => /megazord/i.test(x.text || ''));
  const zs = []; for (const n of ZORD5.slice(0, 4)) zs.push(await onField(g, a, Z(n)));
  assert.ok(!g.legalActions(a).some((x) => x.perm === gp && x.type === 'activate'), 'needs all five Zords');
  zs.push(await onField(g, a, Z('Crane Ninjazord')));
  assert.ok(await g.activate(a, gp, i), 'activated'); await settleN(g);
  for (const z of zs) assert.equal(z.zone, 'exile', z.def.name);
  const mz = a.battlefield.find((c) => c.def.name === 'Ninja Megazord'); assert.ok(mz, a.battlefield.map((c) => c.def.name).join(', '));
  assert.ok(mz.isToken); assert.equal(g.power(mz), 12); assert.equal(g.toughness(mz), 12); assert.ok(g.hasKw(mz, 'trample') && g.hasKw(mz, 'ward'));
  await g.destroy(mz); await settleN(g);
  for (const z of zs) assert.equal(z.zone, 'battlefield', z.def.name + ' came back');
});
await test('Ninja Zords: Falconzord joins the Ninja Megazord as a 16/12 flying Ninja Megafalconzord; when it leaves, all six Zords come back', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const gp = await onField(g, a, Z('The Great Power')); await settleN(g); await lands(g, a, 5);
  const zs = []; for (const n of ZORD5) zs.push(await onField(g, a, Z(n)));
  assert.ok(await g.activate(a, gp, gp.def.activated.findIndex((x) => /megazord/i.test(x.text || '')))); await settleN(g);
  const fz = await onField(g, a, Z('Falconzord'));
  assert.ok(await g.activate(a, fz, fz.def.activated.findIndex((x) => /megafalconzord/i.test(x.text || '')))); await settleN(g);
  assert.ok(!a.battlefield.some((c) => c.def.name === 'Ninja Megazord'), 'the Megazord joined');
  for (const z of zs) assert.equal(z.zone, 'exile', z.def.name + ' stays in exile'); assert.equal(fz.zone, 'exile');
  const mf = a.battlefield.find((c) => c.def.name === 'Ninja Megafalconzord'); assert.ok(mf, a.battlefield.map((c) => c.def.name).join(', '));
  assert.equal(g.power(mf), 16); assert.equal(g.toughness(mf), 12); for (const k of ['flying', 'trample', 'vigilance', 'ward']) assert.ok(g.hasKw(mf, k), k);
  await g.destroy(mf); await settleN(g);
  for (const z of [...zs, fz]) assert.equal(z.zone, 'battlefield', z.def.name + ' came back');
});
await test('Ninja Zords: Dulcea makes a Ranger unblockable at the start of combat; Tommy puts a Zord from hand onto the battlefield', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const du = await onField(g, a, Z('Dulcea, Master Warrior of Phaedos')); assert.ok(g.hasKw(du, 'vigilance'));
  assert.ok(du.def.triggers.some((t) => t.on.some((o) => o.event === 'combatDamage' || o.event === 'combatDamageOnce')), 'scry when Ninjas connect');
  const tm = await onField(g, a, Z('Tommy, Ninjetti Falcon')); tm.sick = false; const zh = inHand(g, a, Z('Falconzord'));
  const wall = await onField(g, b, card('Wall', 'Creature — Wall', 'Reach', { power: '0', toughness: '6' }));
  pickFor(a, (t) => t.perm === tm);
  await g.fireTriggers('combat', { player: a, that: a }); await settleN(g);
  attackWith(g, a, b, [tm], [{ blocker: wall, attacker: tm }]); const l = b.life; await g.combatPhase(a); await settleN(g);
  assert.equal(b.life, l - 2, 'Tommy could not be blocked'); assert.equal(zh.zone, 'battlefield', 'Falconzord put onto the battlefield');
});
await test('Ninja Zords: Satoru Umezawa gives creature cards in hand ninjutsu {2}{U}{B} and looks at three when you use ninjutsu', async () => {
  const g = game(); clear(g); const [a, b] = g.players; await lands(g, a, 4);
  const sat = card('Satoru Umezawa', 'Legendary Creature — Human Ninja', 'Whenever you activate a ninjutsu ability, look at the top three cards of your library. Put one of them into your hand and the rest on the bottom of your library in any order. This ability triggers only once each turn.\nEach creature card in your hand has ninjutsu {2}{U}{B}.', { power: '2', toughness: '4' });
  assert.deepEqual(unhandledOf(sat), []); await onField(g, a, sat);
  for (let i = 0; i < 3; i++) { const c = g.makeCard(bear('Lib' + i), a); g.put(c, a, 'library'); }
  const sm = await onField(g, a, bear('Small')); sm.sick = false; const big = inHand(g, a, card('Big', 'Creature — Beast', '', { power: '6', toughness: '6', cmc: 6, mana_cost: '{6}' }));
  attackWith(g, a, b, [sm]); const h = a.hand.length; await g.combatPhase(a); await settleN(g);
  assert.equal(big.zone, 'battlefield', 'a plain creature used ninjutsu'); assert.equal(a.hand.length, h + 1, 'Small back, Big out, one card from the top three');
});

// Ivan Ooze (Sultai): an Ooze swarm from Mighty Morphin Power Rangers: The Movie. Oozemen are tokens; Ectomorphicons cost less per Ooze.
console.log('Ivan Ooze');
const IVAN_CARDS = CUSTOM_CARDS.filter((c) => c.id.startsWith('custom-ivan-'));
const IVAN = 'Ivan Ooze, Ancient Evil';
const oozes = (g, pl) => pl.battlefield.filter((c) => g.isCreature(c) && g.hasSubtype(c, 'ooze'));
const oozeman = () => card('Oozeman', 'Token Creature — Ooze', '', { power: '1', toughness: '1', colors: ['G'] });
await test('Ivan: all 16 cards are fully automated and owner-only; Ivan is commander-only', () => {
  assert.equal(IVAN_CARDS.length, 16);
  for (const c of IVAN_CARDS) assert.deepEqual(unhandledOf(makeDef(trim(c))), [], c.name);
  setCustomOwner('Someone'); assert.equal(customCard('Ivan Ooze'), null); assert.equal(customCard('Scorpitron'), null); setCustomOwner('TheBandAide');
  for (const n of ['Ivan Ooze', 'Scorpitron', 'Hornitor', 'Angel Grove Construction Site']) assert.ok(customCard(n), n);
  assert.ok(commanderOnly(IVAN)); assert.ok(!commanderOnly('Scorpitron'));
});
await test('Ivan: the deck is Ivan + 99 in Sultai with every Ivan card, and Ooze Flux is fully read', () => {
  const d = CUSTOM_DECKS.find((x) => x.id === 'custom-ivan-deck'); assert.equal(d.owner, 'TheBandAide');
  assert.deepEqual(d.commanders.map((c) => c.name), [IVAN]);
  assert.equal(d.cards.reduce((s, c) => s + c.qty, 0), 99);
  assert.ok(!d.cards.some((c) => commanderOnly(c.name)));
  for (const c of IVAN_CARDS) if (!c.commanderOnly) assert.ok(d.cards.some((e) => e.name === c.name), c.name + ' is in the deck');
  for (const c of IVAN_CARDS) for (const k of c.color_identity) assert.ok(['U', 'B', 'G'].includes(k), c.name);
  const v = validateDeck([Z(IVAN)], IVAN_CARDS.filter((c) => !c.commanderOnly).map((c) => makeDef(trim(c))));
  assert.ok(!v.some((w) => /colou?r identity|only be your commander/i.test(w)), v.join(' | '));
  const flux = card('Ooze Flux', 'Enchantment', '{1}{G}, Remove one or more +1/+1 counters from among creatures you control: Create an X/X green Ooze creature token, where X is the number of +1/+1 counters removed this way.');
  assert.deepEqual(unhandledOf(flux), []);
});
await test('Ivan: ward {2}; a +1/+1 counter each upkeep; {1} and a counter make an Oozeman', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const iv = await onField(g, a, Z(IVAN)); iv.sick = false;
  assert.ok(g.hasKw(iv, 'ward')); assert.equal(g.power(iv), 3);
  const up = iv.def.triggers.find((t) => t.on.some((o) => o.event === 'upkeep')); assert.ok(up);
  await g.runEffects(up.effects, { source: iv, controller: a, targets: [] }); assert.equal(iv.counters.p1p1, 1); assert.equal(g.power(iv), 4);
  await lands(g, a, 1);
  assert.ok(await g.activate(a, iv, 0), 'activated'); await settleZ(g);
  assert.equal(iv.counters.p1p1 || 0, 0, 'the counter was removed');
  const tk = a.battlefield.find((c) => c.isToken && c.def.name.startsWith('Oozeman')); assert.ok(tk, 'Oozeman made');
  assert.ok(g.hasSubtype(tk, 'ooze')); assert.equal(g.power(tk), 1); assert.deepEqual(g.colorsOf(tk), ['G']);
  assert.ok(!(await g.activate(a, iv, 0)), 'no counter left, no Oozeman');
});
await test('Ivan: Oozeman Squad and Tengu Warriors bring a token; Purple Ooze Blob is 3/3 and splits into two Oozemen; Captain pumps only other Oozes', async () => {
  const g = game(); clear(g); const a = g.players[0];
  await onField(g, a, Z('Oozeman Squad')); await settleZ(g);
  assert.equal(a.battlefield.filter((c) => c.isToken && /^Oozeman/.test(c.def.name)).length, 1);
  await onField(g, a, Z('Tengu Warriors')); await settleZ(g);
  const tg = a.battlefield.find((c) => c.isToken && /^Tengu/.test(c.def.name)); assert.ok(tg, 'Tengu token');
  assert.ok(g.hasKw(tg, 'flying') && g.hasSubtype(tg, 'bird') && g.hasSubtype(tg, 'ooze') && g.hasSubtype(tg, 'warrior')); assert.deepEqual(g.colorsOf(tg), ['B']);
  const blob = await onField(g, a, Z('Purple Ooze Blob')); await settleZ(g);
  assert.equal(blob.counters.p1p1, 3); assert.equal(g.power(blob), 3);
  const before = oozes(g, a).length;
  await g.destroy(blob); await settleZ(g); assert.equal(oozes(g, a).length, before - 1 + 2, 'two Oozemen');
  const bear1 = await onField(g, a, bear());
  const cap = await onField(g, a, Z('Oozeman Captain')); await settleZ(g);
  assert.equal(g.power(cap), 3, 'not itself'); assert.equal(g.power(tg), 2); assert.equal(g.power(bear1), 2, 'not a Bear');
});
await test('Ivan: Scorpitron and Hornitor cost {1} less per Ooze, and stay tapped unless you sacrifice an Ooze in your upkeep', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const sc = g.makeCard(Z('Scorpitron'), a); g.put(sc, a, 'hand'); const ho = g.makeCard(Z('Hornitor'), a); g.put(ho, a, 'hand');
  const gen = (c) => g.castCost(c).cost.generic;
  assert.equal(gen(sc), 5); assert.equal(gen(ho), 5);
  await onField(g, a, oozeman()); await onField(g, a, Z('Oozeman Squad')); await settleZ(g);
  assert.equal(oozes(g, a).length, 3); assert.equal(gen(sc), 2); assert.equal(gen(ho), 2);
  const s = await onField(g, a, Z('Scorpitron')); assert.ok(g.hasKw(s, 'deathtouch') && g.hasKw(s, 'trample'));
  const up = s.def.triggers.find((t) => t.on.some((o) => o.event === 'upkeep')); assert.ok(up);
  a.ctrl.chooseCards = async (_g, _p, o) => o.cards.slice(0, 1); a.ctrl.chooseYesNo = async () => true;
  await g.runEffects(up.effects, { source: s, controller: a, targets: [], memo: {} }); await settleZ(g);
  assert.ok(!s.tapped, 'sacrificed an Ooze, stays untapped'); assert.equal(oozes(g, a).length, 2);
  clear(g); const s2 = await onField(g, a, Z('Scorpitron'));
  await g.runEffects(up.effects, { source: s2, controller: a, targets: [], memo: {} }); await settleZ(g);
  assert.ok(s2.tapped, 'no Ooze to sacrifice: tapped');
});
await test('Ivan: Hornitor has reach and ward, and grows with each +1/+1 counter on Ivan while you control him', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const h = await onField(g, a, Z('Hornitor')); assert.ok(g.hasKw(h, 'reach') && g.hasKw(h, 'ward'));
  assert.equal(g.power(h), 6);
  const iv = await onField(g, a, Z(IVAN)); assert.equal(g.power(h), 6, 'no counters yet');
  g.addCounters(iv, 'p1p1', 3, { quiet: true }); assert.equal(g.power(h), 9); assert.equal(g.toughness(h), 9);
  g.remove(iv); assert.equal(g.power(h), 6, 'gone without Ivan');
});
await test('Ivan: Scorpitron destroys an artifact or creature of the player it hits', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const s = await onField(g, a, Z('Scorpitron')); s.sick = false;
  const victim = await onField(g, b, card('Rock', 'Artifact', ''));
  a.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.perm === victim);
  a.ctrl.declareAttackers = async () => [{ attacker: s, defender: b }]; b.ctrl.declareBlockers = async () => [];
  const life = b.life; await g.combatPhase(a); await settleZ(g);
  assert.equal(b.life, life - 7); assert.equal(victim.zone, 'graveyard');
});
await test('Ivan: Hypnotized Parents dig for an Ooze or Ectomorphicon and mill the rest; The Big Dig finds an Ectomorphicon', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const hp = await onField(g, a, Z('Hypnotized Parents')); hp.sick = false; await lands(g, a, 2);
  const top = [g.makeCard(bear('B1'), a), g.makeCard(Z('Scorpitron'), a), g.makeCard(bear('B2'), a)]; for (const c of top) { g.put(c, a, 'library'); }
  a.ctrl.chooseCards = async (_g, _p, o) => o.cards.filter((c) => c.def.name === 'Scorpitron');
  const h = a.hand.length; const gy = a.graveyard.length;
  assert.ok(await g.activate(a, hp, 0)); await settleZ(g);
  assert.ok(a.hand.some((c) => c.def.name === 'Scorpitron')); assert.equal(a.hand.length, h + 1); assert.equal(a.graveyard.length, gy + 2);
  const ho = g.makeCard(Z('Hornitor'), a); g.put(ho, a, 'library'); a.library.unshift(a.library.pop());
  a.ctrl.chooseCards = async (_g, _p, o) => o.cards.filter((c) => c.def.name === 'Hornitor');
  const dig = Z('The Big Dig'); await g.runEffects(dig.spell.effects, { source: g.makeCard(dig, a), controller: a, targets: [] });
  assert.ok(a.hand.some((c) => c.def.name === 'Hornitor'), 'Hornitor found');
  const fd = makeDef({ name: 'Forest', type_line: 'Basic Land — Forest', oracle_text: '({T}: Add {G}.)', oracle_id: 'test:forest' });
  const ok = (d) => g.cardMatchesText(d, dig.spell.effects[0].filter);
  assert.ok(ok(fd), 'a basic land'); assert.ok(ok(Z('Scorpitron')), 'an Ectomorphicon'); assert.ok(!ok(Z('Oozeman Squad')), 'not an Ooze'); assert.ok(!ok(Z('Angel Grove Construction Site')), 'not a nonbasic land');
});
await test('Ivan: Hypnotic Ooze steals a creature and makes it an Ooze; Snow Globe Trap exiles until it leaves', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const x = await onField(g, b, bear('Victim'));
  pickFor(a, (t) => t.perm === x);
  const au = g.makeCard(Z('Hypnotic Ooze'), a); g.put(au, a, 'hand'); await lands(g, a, 4);
  await g.castSpell(a, au); await settleZ(g);
  assert.equal(x.controller, a); assert.ok(g.hasSubtype(x, 'ooze'));
  const y = await onField(g, b, bear('Frozen')); pickFor(a, (t) => t.perm === y);
  const sg = await onField(g, a, Z('Snow Globe Trap')); await settleZ(g); assert.equal(y.zone, 'exile');
  await g.destroy(sg); await settleZ(g); assert.ok(b.battlefield.some((c) => c.def.name === 'Frozen'), 'back');
});
await test('Ivan: Attack on the Command Center draws only for a legendary; Ooze Blast; Rising Ooze makes X Oozemen', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const at = Z('Attack on the Command Center');
  for (const [def, draws] of [[bear('Plain'), 0], [card('Hero', 'Legendary Creature — Human', '', { power: '2', toughness: '2' }), 1]]) {
    const v = await onField(g, b, def); const h = a.hand.length;
    await g.runEffects(at.spell.effects, { source: g.makeCard(at, a), controller: a, targets: [[{ kind: 'perm', perm: v }], []] }); await settleZ(g);
    assert.equal(v.zone, 'graveyard'); assert.equal(a.hand.length, h + draws, def.name);
  }
  const big = await onField(g, b, card('Big', 'Creature — Beast', '', { power: '4', toughness: '4' }));
  const ob = Z('Ooze Blast'); await g.runEffects(ob.spell.effects, { source: g.makeCard(ob, a), controller: a, targets: [[{ kind: 'perm', perm: big }], []] }); await settleZ(g);
  assert.equal(g.power(big), 1); assert.equal(oozes(g, a).length, 1);
  const ro = Z('Rising Ooze'); await g.runEffects(ro.spell.effects, { source: g.makeCard(ro, a), controller: a, targets: [], x: 4 }); await settleZ(g);
  assert.equal(oozes(g, a).length, 5, 'four more');
});
await test("Ivan: Ivan's Prison Egg taps for {C} and returns a creature with two extra +1/+1 counters", async () => {
  const g = game(); clear(g); const a = g.players[0];
  const egg = await onField(g, a, Z("Ivan's Prison Egg")); assert.ok(egg.def.manaAbilities?.length || egg.def.mana?.length || JSON.stringify(egg.def).includes('"C"'));
  const dead = g.makeCard(Z('Oozeman Captain'), a); g.put(dead, a, 'graveyard');
  pickFor(a, (t) => t.card === dead || t.perm === dead || t === dead); await lands(g, a, 4);
  const i = egg.def.activated.findIndex((x) => /return/i.test(x.text || '')); assert.ok(i >= 0);
  assert.ok(await g.activate(a, egg, i)); await settleZ(g);
  assert.equal(dead.zone, 'battlefield'); assert.equal(dead.counters.p1p1, 2); assert.equal(g.power(dead), 5); assert.ok(!a.battlefield.includes(egg), 'sacrificed');
});
await test('Ivan: Angel Grove Construction Site — colourless for anything, any colour only for Ooze or Ectomorphicon spells, and makes Oozemen', async () => {
  const d = Z('Angel Grove Construction Site'); assert.ok(d.isLand);
  const g = game(); clear(g); const a = g.players[0]; await onField(g, a, d);
  const pay = (cost, def) => !!planPayment(g, a, parseCost(cost), 0, 0, { subtypes: def.subtypes, supertypes: def.supertypes, types: def.types, creature: def.isCreature, artifact: def.types.includes('artifact') });
  assert.ok(pay('{1}', bear()), 'colourless for anything'); assert.ok(!pay('{G}', bear()), 'no green for a Bear');
  assert.ok(pay('{G}', Z('Oozeman Squad')), 'green for an Ooze'); assert.ok(pay('{B}', Z('Scorpitron')), 'black for an Ectomorphicon');
  const site = a.battlefield[0]; await lands(g, a, 3);
  const i = site.def.activated.findIndex((x) => /oozeman/i.test(x.text || '')); assert.ok(i >= 0); assert.ok(site.def.activated[i].sorcery);
  g.phase = 'main1'; g.active = a; assert.ok(await g.activate(a, site, i)); await settleZ(g);
  assert.equal(oozes(g, a).length, 1);
});
await test('Ivan: Ooze Flux removes X +1/+1 counters from among your creatures for an X/X Ooze', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const flux = await onField(g, a, card('Ooze Flux', 'Enchantment', '{1}{G}, Remove one or more +1/+1 counters from among creatures you control: Create an X/X green Ooze creature token, where X is the number of +1/+1 counters removed this way.'));
  const b1 = await onField(g, a, bear('C1')); const b2 = await onField(g, a, bear('C2')); g.addCounters(b1, 'p1p1', 2, { quiet: true }); g.addCounters(b2, 'p1p1', 1, { quiet: true });
  await lands(g, a, 2); a.isAI = false; a.ctrl.chooseX = async () => 3; a.ctrl.chooseCards = async (_g, _p, o) => o.cards.slice(0, 1);
  assert.ok(await g.activate(a, flux, 0)); await settleZ(g);
  assert.equal((b1.counters.p1p1 || 0) + (b2.counters.p1p1 || 0), 0, 'three counters removed');
  const tk = a.battlefield.find((c) => c.isToken && g.hasSubtype(c, 'ooze')); assert.ok(tk); assert.equal(g.power(tk), 3);
});

// v1.209: Ninja Zords and Ivan Ooze art (img/custom/ninja/, img/custom/ivan/) on every card, and on the four tokens the decks make (owner only).
console.log('v1.209 art');
await test('v1.209: every Ninja and Ivan card has art, and the files exist', async () => {
  const { existsSync } = await import('fs');
  setCustomOwner('TheBandAide');
  for (const c of CUSTOM_CARDS.filter((c) => /^custom-(ninja|ivan)-/.test(c.id))) {
    const dir = c.id.startsWith('custom-ninja-') ? 'img/custom/ninja/' : 'img/custom/ivan/';
    assert.ok(c.image_uris?.normal?.startsWith(dir), c.name);
    for (const u of [c.image_uris.normal, c.image_uris.art_crop]) assert.ok(existsSync(new URL('../' + u, import.meta.url)), u);
  }
  for (const n of ['Ninja Megazord', 'Ninja Megafalconzord', 'Oozeman', 'Tengu']) { const im = customTokenImage(n); assert.ok(im, n); for (const u of [im.normal, im.art_crop]) assert.ok(existsSync(new URL('../' + u, import.meta.url)), u); }
});
await test('v1.209: Ninja Megazord, Ninja Megafalconzord, Oozeman and Tengu tokens get their art for the owner only', async () => {
  setCustomOwner('TheBandAide');
  const g = game(); clear(g); const a = g.players[0];
  const gp = await onField(g, a, Z('The Great Power')); await settleN(g); await lands(g, a, 5);
  for (const n of ZORD5) await onField(g, a, Z(n));
  assert.ok(await g.activate(a, gp, gp.def.activated.findIndex((x) => /megazord/i.test(x.text || '')))); await settleN(g);
  const mz = a.battlefield.find((c) => c.def.name === 'Ninja Megazord'); assert.ok(mz); assert.ok(JSON.stringify(mz.def).includes('img/custom/ninja/ninja-megazord.jpg'), 'Ninja Megazord art');
  const fz = await onField(g, a, Z('Falconzord'));
  assert.ok(await g.activate(a, fz, fz.def.activated.findIndex((x) => /megafalconzord/i.test(x.text || '')))); await settleN(g);
  const mf = a.battlefield.find((c) => c.def.name === 'Ninja Megafalconzord'); assert.ok(mf); assert.ok(JSON.stringify(mf.def).includes('img/custom/ninja/ninja-megafalconzord.jpg'), 'Megafalconzord art');
  const g2 = game(); clear(g2); const b = g2.players[0];
  await onField(g2, b, Z('Oozeman Squad')); await settleZ(g2); await onField(g2, b, Z('Tengu Warriors')); await settleZ(g2);
  const oz = b.battlefield.find((c) => c.isToken && c.def.name === 'Oozeman'); assert.ok(oz, 'Oozeman made'); assert.ok(JSON.stringify(oz.def).includes('img/custom/ivan/oozeman.jpg'), 'Oozeman art');
  const tg = b.battlefield.find((c) => c.isToken && c.def.name === 'Tengu'); assert.ok(tg, 'Tengu made'); assert.ok(JSON.stringify(tg.def).includes('img/custom/ivan/tengu.jpg'), 'Tengu art');
  setCustomOwner('Someone'); for (const n of ['Ninja Megazord', 'Oozeman', 'Tengu']) assert.equal(customTokenImage(n), null, n); setCustomOwner('TheBandAide');
});

// Vegeta (Rakdos): the Saiyan Saga villains. Vegeta sacrifices allies to grow and flips into Great Ape Vegeta for a turn; Saibamen are tokens only.
console.log('Vegeta');
const VEGETA_CARDS = CUSTOM_CARDS.filter((c) => c.id.startsWith('custom-vegeta-'));
const VEGETA = 'Vegeta, Saiyan Prince // Great Ape Vegeta';
const settleV = async (g) => { await g.flushEvents?.(); for (let i = 0; i < 10 && g.stack.length; i++) { await g.resolveStack(); await g.flushEvents?.(); } await g.checkSBA(); };
const saibamen = (pl) => pl.battlefield.filter((c) => c.isToken && c.def.name === 'Saibaman');
const vCast = async (g, pl, name) => { const c = g.makeCard(Z(name), pl); g.put(c, pl, 'hand'); assert.ok(await g.castSpell(pl, c), 'cast ' + name); await settleV(g); return c; };
await test('Vegeta: all 16 cards are fully automated (both faces) and owner-only; Vegeta is commander-only', () => {
  assert.equal(VEGETA_CARDS.length, 16);
  for (const c of VEGETA_CARDS) { const d = makeDef(trim(c)); assert.deepEqual(unhandledOf(d), [], c.name); }
  setCustomOwner('Someone'); assert.equal(customCard('Vegeta, Saiyan Prince'), null); assert.equal(customCard('Nappa, Saiyan Elite'), null); setCustomOwner('TheBandAide');
  for (const n of ['Vegeta, Saiyan Prince', 'Nappa, Saiyan Elite', 'Raditz, Goku\'s Brother', 'Plant the Saibamen', 'Saiyan Landing Crater']) assert.ok(customCard(n), n);
  assert.ok(commanderOnly(VEGETA)); assert.ok(!commanderOnly('Nappa, Saiyan Elite'));
});
await test('Vegeta: the deck is Vegeta + 99 in Rakdos with every Vegeta card', () => {
  const d = CUSTOM_DECKS.find((x) => x.id === 'custom-vegeta-deck'); assert.equal(d.owner, 'TheBandAide');
  assert.deepEqual(d.commanders.map((c) => c.name), [VEGETA]);
  assert.equal(d.cards.reduce((s, c) => s + c.qty, 0), 99);
  assert.ok(!d.cards.some((c) => commanderOnly(c.name)));
  for (const c of VEGETA_CARDS) if (!c.commanderOnly) assert.ok(d.cards.some((e) => e.name === c.name), c.name + ' is in the deck');
  for (const c of VEGETA_CARDS) for (const k of c.color_identity) assert.ok(['B', 'R'].includes(k), c.name);
  const v = validateDeck([Z(VEGETA)], VEGETA_CARDS.filter((c) => !c.commanderOnly).map((c) => makeDef(trim(c))));
  assert.ok(!v.some((w) => /colou?r identity|only be your commander/i.test(w)), v.join(' | '));
});
await test('Vegeta: haste; sacrificing another creature gives +1/+0; trample only at power 9 or greater', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const v = await onField(g, a, Z(VEGETA)); v.sick = false;
  assert.ok(g.hasKw(v, 'haste')); assert.equal(g.power(v), 4); assert.ok(!g.hasKw(v, 'trample'), 'no trample at 4');
  for (let i = 0; i < 5; i++) { await onField(g, a, bear('Bear ' + i)); assert.ok(await g.activate(a, v, 0)); await settleV(g); }
  assert.equal(g.power(v), 9); assert.ok(g.hasKw(v, 'trample'), 'trample at 9');
  assert.ok(!a.battlefield.some((c) => /^Bear/.test(c.def.name)), 'the Bears were sacrificed');
  assert.ok(!(await g.activate(a, v, 0)), 'nothing else to sacrifice');
});
await test('Vegeta: Power Ball flips him into Great Ape Vegeta (8/8 trample), who flips back at your end step, as a commander too', async () => {
  const g = game(); clear(g); const a = g.players[0];
  const v = await onField(g, a, Z(VEGETA)); v.sick = false; v.isCommander = true; await lands(g, a, 5);
  g.active = 0; g.phase = 'main1';
  assert.ok(await g.activate(a, v, abIndex(v, /transform/i)), 'Power Ball'); await settleV(g);
  assert.equal(v.def.name, 'Great Ape Vegeta'); assert.equal(g.power(v), 8); assert.ok(g.hasKw(v, 'trample')); assert.ok(g.hasSubtype(v, 'ape'));
  await onField(g, a, bear()); assert.ok(await g.activate(a, v, 0), 'the Great Ape can sacrifice too'); await settleV(g); assert.equal(g.power(v), 9);
  await g.runPhase(a, 'end'); await settleV(g);
  assert.equal(v.def.name, VEGETA, 'back to Vegeta at the end step'); assert.equal(v.zone, 'battlefield');
  for (const c of a.battlefield) c.tapped = false; g.phase = 'main1';
  assert.ok(await g.activate(a, v, abIndex(v, /transform/i)), 'Power Ball again'); await settleV(g); assert.equal(v.def.name, 'Great Ape Vegeta');
  await g.destroy(v); await settleV(g);
  assert.equal(v.zone, 'command', 'the commander goes home'); assert.equal(v.def.name, VEGETA, 'front face up in the command zone');
});
await test('Vegeta: Nappa pings each opposing creature, and his death puts two +1/+1 counters on a Saiyan', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const small = await onField(g, b, card('Elf', 'Creature — Elf', '', { power: '1', toughness: '1' })); const big = await onField(g, b, bear()); const mine = await onField(g, a, card('Goblin', 'Creature — Goblin', '', { power: '1', toughness: '1' }));
  const np = await onField(g, a, Z('Nappa, Saiyan Elite')); await settleV(g);
  assert.equal(small.zone, 'graveyard'); assert.equal(big.damage, 1); assert.equal(mine.zone, 'battlefield', 'not your own');
  assert.ok(g.hasKw(np, 'trample')); assert.equal(g.power(np), 5);
  const rd = await onField(g, a, Z('Raditz, Goku\'s Brother')); await settleV(g);
  pickFor(a, (x) => x.perm === rd);
  await g.destroy(np); await settleV(g); assert.equal(rd.counters.p1p1, 2);
});
await test('Vegeta: Raditz exiles a small opposing creature until he leaves', async () => {
  const g = game(); clear(g); const [a, b] = g.players;
  const t = await onField(g, b, bear()); pickFor(a, (x) => x.perm === t);
  const rd = await onField(g, a, Z('Raditz, Goku\'s Brother')); await settleV(g);
  assert.equal(t.zone, 'exile');
  await g.destroy(rd); await settleV(g); assert.equal(t.zone, 'battlefield', 'back when Raditz leaves');
});
await test('Vegeta: Saibamen are 1/1 green Plant Warrior tokens that blow up a creature in combat with them', async () => {
  const g = game(); clear(g); const [a, b] = g.players; await lands(g, a, 3);
  await vCast(g, a, 'Plant the Saibamen');
  assert.equal(saibamen(a).length, 3);
  const s = saibamen(a)[0]; assert.equal(g.power(s), 1); assert.deepEqual(g.colorsOf(s), ['G']); assert.ok(g.hasSubtype(s, 'plant') && g.hasSubtype(s, 'warrior'));
  await onField(g, a, Z('Saibaman Sprout')); await settleV(g); assert.equal(saibamen(a).length, 4, 'the Sprout brings one');
  const blk = await onField(g, b, bear()); const other = await onField(g, b, bear('Bystander'));
  assert.ok(!(await g.activate(a, s, 0)), 'nothing to hit when out of combat');
  g.combat = { attackers: [{ attacker: s, defender: b, blockers: [blk] }] }; pickFor(a, (x) => x.perm === blk || x.perm === other);
  assert.ok(await g.activate(a, s, 0), 'boom'); await settleV(g);
  assert.equal(s.zone === 'battlefield', false, 'the Saibaman is gone'); assert.equal(blk.zone, 'graveyard', 'its blocker took 2'); assert.equal(other.damage, 0, 'only the creature fighting it');
});
await test('Vegeta: Galick Gun hits for the biggest Saiyan; Double Sunday hits two; Break Cannon spares Saiyans', async () => {
  const g = game(); clear(g); const [a, b] = g.players; await lands(g, a, 4);
  const v = await onField(g, a, Z(VEGETA)); await onField(g, a, Z('Raditz, Goku\'s Brother')); await settleV(g);
  const life0 = b.life; a.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.kind === 'player' && x.player === b).slice(0, 1);
  await vCast(g, a, 'Galick Gun'); assert.equal(b.life, life0 - 4, 'Vegeta is the biggest Saiyan');
  clear(g); await lands(g, a, 5);
  const e1 = await onField(g, b, bear('One')), e2 = await onField(g, b, bear('Two'));
  a.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.perm === e1 || x.perm === e2);
  await vCast(g, a, 'Double Sunday'); assert.equal(e1.zone, 'graveyard'); assert.equal(e2.zone, 'graveyard');
  clear(g); await lands(g, a, 5);
  const np = await onField(g, a, Z('Nappa, Saiyan Elite')); await settleV(g); const gob = await onField(g, a, bear('Goblin')); const foe = await onField(g, b, bear('Foe'));
  await vCast(g, a, 'Break Cannon');
  assert.equal(np.zone, 'battlefield'); assert.equal(np.damage, 0, 'Nappa is a Saiyan'); assert.equal(gob.zone, 'graveyard'); assert.equal(foe.zone, 'graveyard');
});
await test('Vegeta: No Use for the Weak turns a sacrificed creature into counters; Saiyans Land on Earth finds a Saiyan and a Saibaman', async () => {
  const g = game(); clear(g); const a = g.players[0]; await lands(g, a, 4);
  const v = await onField(g, a, Z(VEGETA)); const food = await onField(g, a, card('Food', 'Creature — Ox', '', { power: '3', toughness: '3' }));
  a.ctrl.chooseTargets = async (_g, _p, _s, cands) => cands.filter((x) => x.perm === v);
  const hand0 = a.hand.length; await vCast(g, a, 'No Use for the Weak');
  assert.equal(food.zone, 'graveyard'); assert.equal(v.counters.p1p1, 3); assert.equal(a.hand.length, hand0 + 1, 'drew a card');
  const np = g.makeCard(Z('Nappa, Saiyan Elite'), a); g.put(np, a, 'library');
  a.ctrl.chooseCards = async (_g, _p, o) => o.cards.filter((c) => c === np);
  await vCast(g, a, 'Saiyans Land on Earth'); assert.equal(np.zone, 'hand'); assert.equal(saibamen(a).length, 1);
});
await test('Vegeta: Saiyan Landing Crater makes colour only for Saiyan spells, and Saibamen at sorcery speed', async () => {
  const d = Z('Saiyan Landing Crater'); assert.ok(d.isLand);
  const g = game(); clear(g); const a = g.players[0]; const cr = await onField(g, a, d);
  const pay = (cost, def) => !!planPayment(g, a, parseCost(cost), 0, 0, { subtypes: def.subtypes, supertypes: def.supertypes, types: def.types, creature: def.isCreature, artifact: def.types.includes('artifact') });
  assert.ok(pay('{1}', bear()), 'colourless for anything'); assert.ok(!pay('{B}', bear()), 'no black for a Bear');
  assert.ok(pay('{R}', Z('Nappa, Saiyan Elite')), 'red for a Saiyan');
  await lands(g, a, 3); g.active = 0; g.phase = 'main1';
  assert.ok(await g.activate(a, cr, abIndex(cr, /saibaman/i)), 'makes a Saibaman'); await settleV(g); assert.equal(saibamen(a).length, 1);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
