// The assisted Commander rules engine.
// Automates: turn structure, zones, land drops, casting with automatic mana payment, the stack with
// responses, commander tax and the command zone, combat (flying/reach, menace, trample, deathtouch,
// lifelink, first/double strike, vigilance, haste, defender, infect, indestructible), commander damage,
// state-based actions, triggered/activated/loyalty abilities and a large set of common Oracle effects.
// Text the parser does not understand is passed to io.assist() so the player can resolve it by hand.
import { uid, shuffle, makeRng, wordToNum, sum, maxBy, minBy } from './util.js';
import { makeDef, emblemDef, emblemActDef, grantedAbilities, parseCost, costTotal, BASIC_COLOR, parseAbilities, partnerInfo, pairProblem, parseEffectText, canLeadDeck, keywordTrigger, levelerText, stationDef, anchorDef } from './cards.js';
import { planPayment, executePayment, maxX, totalAvailable } from './mana.js';
import { PREDEFINED, PHYREXIAN, ROLES } from './tokens.js';
import { countRule } from './counts.js';
import { commanderOnly, customTokenImage } from './custom.js';
import { DUNGEONS, DUNGEON_NAMES } from './dungeons.js';
const RING_LOOT = parseEffectText('Draw a card, then discard a card.').effects;

// Adds two parsed mana costs (fused split cards).
function sumCost(a, b) {
  const out = { ...a, hybrid: [...(a.hybrid || []), ...(b.hybrid || [])], phyrexian: [...(a.phyrexian || []), ...(b.phyrexian || [])] };
  for (const k of ['generic', 'W', 'U', 'B', 'R', 'G', 'C', 'X']) out[k] = (a[k] || 0) + (b[k] || 0);
  return out;
}

// Life totals at or above this show as ∞ (an infinite life-gain combo).
export const INF_LIFE = 999999;
// Infinite combos: after this many repeats of a loop chosen as "∞", the result is worked out instead of played out.
export const LOOP_CAP = 150;
const GRANTED_KW_TRIGGERS = { etb: ['evolve'], cast: ['prowess'], attacks: ['melee', 'mentor', 'training', 'battle cry'] };
const COLOR_OF = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
// v1.114: does a condition (or any part of it) have this kind?
function condHas(c, k) { if (!c || typeof c !== 'object') return false; if (c.k === k) return true; return condHas(c.c, k) || (Array.isArray(c.of) && c.of.some((q) => condHas(q, k))); }
// Ability tokens a player can put on a permanent by hand (v1.116). Keys are the engine's keyword names.
export const ABILITY_TOKENS = [
  ['flying', 'Flying'], ['first strike', 'First strike'], ['double strike', 'Double strike'], ['deathtouch', 'Deathtouch'],
  ['lifelink', 'Lifelink'], ['trample', 'Trample'], ['vigilance', 'Vigilance'], ['haste', 'Haste'], ['menace', 'Menace'],
  ['reach', 'Reach'], ['indestructible', 'Indestructible'], ['hexproof', 'Hexproof'], ['shroud', 'Shroud'],
  ['infect', 'Infect'], ['defender', 'Defender'], ['cantblock', "Can't block"],
  ['prot:W', 'Protection from white'], ['prot:U', 'Protection from blue'], ['prot:B', 'Protection from black'],
  ['prot:R', 'Protection from red'], ['prot:G', 'Protection from green'],
];
const ABILITY_LABEL = Object.fromEntries(ABILITY_TOKENS);
export function kwName(k) { return ABILITY_LABEL[k] || k[0].toUpperCase() + k.slice(1); }
export function kwLabel(k) { return kwName(k).toLowerCase(); }
export const PHASES = ['untap', 'upkeep', 'draw', 'main1', 'combat', 'main2', 'end', 'cleanup'];
// v1.161: the ability Blitz gives ("When this creature dies, draw a card").
const BELLO_DRAW = [{ on: [{ event: 'combatDamage', self: true }], optional: false, oncePerTurn: false, effects: [{ type: 'draw', n: 1, who: 'you' }], unhandled: [], text: 'Whenever this creature deals combat damage to a player, draw a card. (Bello)' }]; // v1.170
const PARAGON_DIES = [{ on: [{ event: 'leaves', self: true }], optional: false, oncePerTurn: false, effects: [{ type: 'paragonDies' }], unhandled: [], text: 'When this permanent is put into a graveyard from the battlefield, exile it and you gain 2 life. (Serra Paragon)' }]; // v1.169
const BLITZ_DIES = [{ on: [{ event: 'dies', self: true }], optional: false, oncePerTurn: false, effects: [{ type: 'draw', n: 1, who: 'you' }], unhandled: [], text: 'When this creature dies, draw a card. (blitz)' }];
export const PHASE_LABEL = { untap: 'Untap', upkeep: 'Upkeep', draw: 'Draw', main1: 'Main 1', combat: 'Combat', main2: 'Main 2', end: 'End', cleanup: 'Cleanup' };
const ZONES = ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield'];
const nullIO = { log() {}, update() {}, async assist() {}, async pace() {}, gameOver() {}, announce() {}, shuffled() {} };

export class Game {
  constructor({ players, seed, io = {}, settings = {} }) {
    this.rng = makeRng(seed ?? (Date.now() >>> 0));
    this.io = { ...nullIO, ...io };
    this.settings = { startingLife: 40, maxTurns: 60, autoCommandZone: true, mulligan: 'commander', ...settings };
    // Lightweight game record used for the post-game summary, match history and batch testing.
    this.stats = { cast: [], life: [], kills: [], lands: {}, dmg: {}, cmdrCast: {}, seen: {}, handSpells: {} }; // seen/handSpells: Deck Report Card (v1.134)
    this.players = players.map((p, i) => this.makePlayer(p, i));
    this.stack = [];
    this.turn = 0; this.active = 0; this.phase = 'untap';
    this.logLines = []; this.over = false; this.winner = null;
    this.combat = null; this.triggerDepth = 0; this.ts = 0;
    this.hist = this.newHist(); this.ghist = { combatDmg: [] };
  }

  // ---------- v1.115: turn history ----------
  // One record of what happened this turn; every "this turn" condition, count and "first time / second spell each turn"
  // trigger reads it. It is plain JSON (saved with the game) and starts again whenever the turn number changes (rule 500.1:
  // "this turn" means the current turn). Cards are kept as last-known information (lookOf), so a creature that died
  // still counts as the Human Zombie it was on the battlefield.
  newHist() {
    return { turn: this.turn || 0, left: [], toGy: [], entered: [], casts: [], damage: [], attacks: [], life: (this.players || []).map(() => ({ gained: 0, lost: 0 })), draws: [], tokens: [], once: {}, firsts: {}, leftGy: [], crews: [], monarch: this.monarch?.index ?? null, gyAct: {} };
  }
  get th() { if (!this.hist || this.hist.turn !== this.turn) this.hist = this.newHist(); return this.hist; }
  lookOf(c) {
    const d = c.def || {}; const onBf = c.zone === 'battlefield';
    const types = onBf ? [...new Set([...(d.types || []), ...(this.isCreature(c) ? ['creature'] : [])])].filter((ty) => ty !== 'creature' || !(this.reconfigured(c) || this.waiting(c))) : [...(d.types || [])];
    let subtypes = [...(d.subtypes || [])];
    if (onBf && this.isCreature(c)) subtypes = [...new Set([...subtypes, ...(c.flags?.addSubtypes || [])])];
    if ((d.keywords?.has?.('changeling')) && types.includes('creature')) subtypes.push('changeling');
    return { id: c.id, name: d.name, types, subtypes, supertypes: [...(d.supertypes || [])], colors: onBf ? this.colorsOf(c) : [...(d.colors || [])], isLegendary: !!d.isLegendary || (d.supertypes || []).includes('legendary'),
      isLand: types.includes('land'), isCreature: types.includes('creature'), cmc: d.cmc || 0, token: !!c.isToken, power: onBf && types.includes('creature') ? this.power(c) : null };
  }
  // A last-known card matches a filter word list ("creature", "Human", "nontoken artifact", "green creature").
  histMatch(lk, what) {
    if (!what) return true;
    if (lk.subtypes?.includes('changeling') && lk.isCreature && /^[a-z]+$/.test(what) && !['creature', 'land', 'artifact', 'enchantment', 'permanent', 'token', 'nontoken', 'planeswalker'].includes(what) && !COLOR_OF[what]) return true;
    const w = what.replace(/^nontoken /, (z) => { if (lk.token) return 'NOPE '; return ''; }).replace(/^token /, (z) => (lk.token ? '' : 'NOPE '));
    if (/^NOPE /.test(w)) return false;
    if (w === 'token') return lk.token;
    if (w === 'nontoken') return !lk.token;
    return this.cardMatchesText(lk, w);
  }
  // How many entries of one kind this turn ("creatures that died under your control this turn" → histCount('died', {ctl: pl, what: 'creature'})).
  histList(kind, o = {}) {
    const h = this.th; const pi = (q) => (q == null ? null : typeof q === 'number' ? q : q.index);
    const ctl = pi(o.ctl); const notCtl = pi(o.notCtl); const owner = pi(o.owner);
    switch (kind) {
      case 'died': return h.left.filter((r) => r.to === 'graveyard' && r.c.isCreature && (ctl == null || r.ctl === ctl) && (notCtl == null || r.ctl !== notCtl) && this.histMatch(r.c, o.what));
      case 'left': return h.left.filter((r) => (ctl == null || r.ctl === ctl) && (o.to == null || r.to === o.to) && (!o.sac || r.sac) && this.histMatch(r.c, o.what));
      case 'toGy': return h.toGy.filter((r) => (owner == null || r.owner === owner) && (!o.from || o.from.includes(r.from)) && this.histMatch(r.c, o.what));
      case 'entered': return h.entered.filter((r) => (ctl == null || r.ctl === ctl) && (notCtl == null || r.ctl !== notCtl) && this.histMatch(r.c, o.what));
      case 'casts': return h.casts.filter((r) => (ctl == null || r.p === ctl) && (notCtl == null || r.p !== notCtl) && (!o.notFrom || r.from !== o.notFrom) && (!o.from || r.from === o.from) && this.histMatch(r.c, o.what));
      case 'damage': return h.damage.filter((r) => (o.combat == null || r.combat === o.combat) && (o.toP == null || r.toP === pi(o.toP)) && (o.toC == null || r.toC === o.toC) && (o.src == null || r.src === o.src) && (o.srcCtl == null || r.srcCtl === pi(o.srcCtl)) && (!o.srcWhat || this.histMatch(r.s, o.srcWhat)));
      case 'attacks': return h.attacks.filter((r) => ctl == null || r.p === ctl);
      default: return [];
    }
  }
  histCount(kind, o = {}) { return this.histList(kind, o).length; }
  // Distinct creatures a player attacked with this turn; the opponents they attacked.
  attackersThisTurn(pl) { return [...new Set(this.histList('attacks', { ctl: pl }).flatMap((r) => r.ids))]; }
  oppsAttackedThisTurn(pl) { return [...new Set(this.histList('attacks', { ctl: pl }).flatMap((r) => r.opps))].map((i) => this.players[i]).filter((q) => q && !q.lost); }
  dmgToPlayerThisTurn(q, o = {}) { return this.histList('damage', { ...o, toP: q }).reduce((a, r) => a + r.n, 0); }
  // "This ability triggers only once each turn" / "Activate only once each turn": a key per object (its id and the moment it
  // entered, so the same card coming back is a new object, rule 400.7).
  // An activated ability (mana abilities too) of a permanent: the turn record and "whenever you activate an ability of a creature".
  abilityActivated(pl, perm, mana) {
    if (mana && this.isLand(perm) && this.opponents(pl).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'oppLandsLock')))) perm.flags.skipUntap = true; // v1.167: Vorinclex
    if (!perm?.def) return;
    (this.th.acts ||= []).push({ p: pl.index, id: perm.id, c: this.lookOf(perm), mana: !!mana });
    if (this.alive.some((q) => q.battlefield.some((c) => c.def.triggers.some((t) => t.on?.some((o) => o.event === 'abilityActivated'))))) this.queueEvent('abilityActivated', { player: pl, subject: perm, mana: !!mana });
  }
  // One attack declaration: who attacked, with which creatures (last-known), and which players were attacked.
  recordAttack(pl, attackers) { this.th.attacks.push({ p: pl.index, ids: attackers.map((a) => a.attacker.id), cs: attackers.map((a) => this.lookOf(a.attacker)), opps: [...new Set(attackers.filter((a) => a.defender && !a.pw).map((a) => a.defender.index))] }); }
  onceUsed(key) { return !!this.th.once[key]; }
  markOnce(key) { this.th.once[key] = true; }
  // Old per-player fields now read and write the turn record (kept so older code and tests keep working).
  bindHist(pl) {
    const g = this; const L = () => (g.th.life[pl.index] ||= { gained: 0, lost: 0 });
    const def = (k, get, set) => Object.defineProperty(pl, k, { get, set: set || (() => {}), configurable: true, enumerable: false });
    def('lifeLostTurn', () => L().lost, (v) => { L().lost = v || 0; });
    def('lifeGainedTurn', () => L().gained, (v) => { L().gained = v || 0; });
    def('tokensCreatedTurn', () => g.th.tokens[pl.index] || 0, (v) => { g.th.tokens[pl.index] = v || 0; });
    def('drawsThisTurn', () => g.th.draws[pl.index] || 0, (v) => { g.th.draws[pl.index] = v || 0; });
    def('drawTurn', () => g.turn);
    def('noncreatureCastTurn', () => g.histCount('casts', { ctl: pl, what: 'noncreature' }), (v) => { const k = (v || 0) - g.histCount('casts', { ctl: pl, what: 'noncreature' }); for (let i = 0; i < k; i++) g.th.casts.push({ p: pl.index, c: { name: '?', types: ['instant'], subtypes: [], supertypes: [], colors: [] }, from: 'hand', n: 0 }); });
    def('attackedTurn', () => (g.histCount('attacks', { ctl: pl }) ? g.turn : null), (v) => { if (v === g.turn && !g.histCount('attacks', { ctl: pl })) g.th.attacks.push({ p: pl.index, ids: [], opps: [] }); });
    def('attackedOpps', () => new Set(g.oppsAttackedThisTurn(pl)), (set) => { const r = g.th.attacks.filter((a) => a.p === pl.index).pop() || (g.th.attacks.push({ p: pl.index, ids: [], opps: [] }), g.th.attacks[g.th.attacks.length - 1]); r.opps = [...(set || [])].map((q) => q.index); });
  }

  makePlayer(p, i) {
    const pl = {
      id: 'p' + i, index: i, name: p.name, isAI: !!p.isAI, ctrl: p.ctrl, deckName: p.deckName || '',
      life: this.settings.startingLife, poison: 0, lost: false, lostReason: '',
      library: [], hand: [], graveyard: [], exile: [], command: [], battlefield: [], merged: [], pool: [],
      commanderDamage: {}, commanderCasts: {}, landsPlayed: 0, landLimit: 1, drewEmpty: false,
      mulligans: 0, color: p.color, goldfish: !!p.goldfish, sparring: !!p.sparring, spar: {},
    };
    this.bindHist(pl);
    for (const d of p.deck.commanders) { const c = this.makeCard(d, pl); c.isCommander = true; this.put(c, pl, 'command'); }
    for (const d of p.deck.cards) this.put(this.makeCard(d, pl), pl, 'library');
    return pl;
  }

  makeCard(def, owner) {
    return { id: uid('c'), def, owner, controller: owner, zone: null, zoneOwner: null, tapped: false, sick: false, counters: {}, damage: 0, deathtouched: false, attachedTo: null, isToken: false, isCommander: false, temp: [], ts: 0, flags: {} };
  }

  // ---------- helpers ----------
  get alive() { return this.players.filter((p) => !p.lost); }
  opponents(p) { return this.players.filter((o) => o !== p && !o.lost); }
  activePlayer() { return this.players[this.active]; }
  log(msg, cls) {
    msg = msg.replace(/\bYou (is|wins|goes|plays|casts|attacks|blocks|loses|gains|draws|sacrifices|discards|searches|creates|activates|uses|equips|keeps|mills|scries|surveils|returns|gets|finds|can't pay|shuffles|puts|attaches|incubates|amasses|chooses|looks|explores)\b/g, (m, v) => 'You ' + ({ is: 'are', wins: 'win', goes: 'go', scries: 'scry', searches: 'search', "can't pay": "can't pay" }[v] || v.replace(/s$/, '')));
    if (this.quiet && cls !== 'big') return;
    this.logLines.push({ t: this.turn, msg, cls }); if (this.logLines.length > 600) this.logLines.shift(); this.io.log(msg, cls); }
  allPerms() { return this.players.flatMap((p) => p.battlefield); }
  // Abilities a permanent gets from others: "Sliver creatures you control have '…'" (groupGrant statics).
  // v1.157: Backup — the abilities printed below the Backup line, as a small definition of their own.
  backupDef(b) { const key = b.name + '|' + b.text; this._bk ||= new Map(); if (!this._bk.has(key)) this._bk.set(key, makeDef({ name: b.name, type_line: 'Creature', oracle_text: b.text, power: '0', toughness: '0', colors: [], color_identity: [], keywords: [], cmc: 0, mana_cost: '', oracle_id: 'backup:' + b.name }, { noOverride: true })); return this._bk.get(key); }
  grantsFor(p) {
    if (p.zone !== 'battlefield' || this._grantEval) return [];
    const out = [];
    this._grantEval = true;
    try {
      for (const t of p.temp || []) if (t.gives) { const d = grantedAbilities(t.gives); if (d) out.push({ activated: d.activated, mana: d.mana || [], triggers: d.triggers }); } // v1.167: Song of Freyalise
      for (const g of p.flags?.eotGrants || []) if (g.turn === this.turn) { const d = grantedAbilities(g.text); if (d) out.push({ activated: d.activated, mana: d.mana || [], triggers: d.triggers }); } // v1.164: Raging Ravine
      for (const t of p.temp || []) if (t.backup) { const d = this.backupDef(t.backup); if (d.triggers.length || d.activated.length || d.mana?.length) out.push({ activated: d.activated, mana: d.mana || [], triggers: d.triggers }); }
      if (this.belloRule(p)) out.push({ activated: [], mana: [], triggers: BELLO_DRAW }); // v1.170
      if (p.def.statics.some((s) => s.kind === 'allLandAbilities')) for (const c of this.allPerms()) if (c !== p && this.isLand(c)) { const activated = c.def.activated.filter((a) => a.kind !== 'equip' && !a.fromGy && !a.fromHand && !a.fromCmd && !a.cost?.fromGraveyard); if (activated.length || c.def.mana?.length) out.push({ activated, mana: c.def.mana || [], triggers: [] }); } // v1.171: Manascape Refractor
      if (p.def.statics.some((s) => s.kind === 'ownExiledAbilities')) for (const c of this.exiledWith(p)) if (c.def.isCreature) { const activated = c.def.activated.filter((a) => a.kind !== 'equip' && !a.fromGy && !a.fromHand && !a.fromCmd && !a.cost?.fromGraveyard); if (activated.length || c.def.mana?.length) out.push({ activated, mana: c.def.mana || [], triggers: [] }); } // Dark Impostor
      if (this.isType(p, 'artifact') && p.controller) for (const src of p.controller.battlefield) for (const s of src.def.statics) { // v1.170
        if (s.kind === 'artifactsFood' && this.activePlayer() === p.controller && !p.def.subtypes.includes('food')) { const d = grantedAbilities('{2}, {T}, Sacrifice ~: You gain 3 life.'); if (d) out.push({ activated: d.activated, mana: [], triggers: [] }); }
        if (s.kind === 'foodAbilities' && this.hasSubtype(p, 'food')) for (const c of this.exiledWith(src)) if (c.def.isCreature) { const activated = c.def.activated.filter((a) => a.kind !== 'equip' && !a.fromGy && !a.fromHand && !a.fromCmd && !a.cost?.fromGraveyard); if (activated.length || c.def.mana?.length) out.push({ activated, mana: c.def.mana || [], triggers: [] }); }
      }
      for (const s of p.def.statics) if (s.kind === 'topAbilities') { const c = p.controller.library[p.controller.library.length - 1]; if (c && (c.def.subtypes || []).includes(s.sub)) out.push({ activated: c.def.activated.filter((a) => !a.fromGy && !a.cost?.fromGraveyard), mana: c.def.mana || [], triggers: [] }); } // v1.168: Conspicuous Snoop
      // v1.154: Thranduil — "~ has all activated abilities of all Elf cards in your graveyard" (mana abilities too).
      for (const s of p.def.statics) if (s.kind === 'gyAbilities') for (const c of p.controller.graveyard) if (this.hasSubtype(c, s.sub)) {
        const activated = c.def.activated.filter((a) => a.kind !== 'equip' && !a.fromGy && !a.cost?.fromGraveyard); const mana = c.def.mana || [];
        if (activated.length || mana.length) out.push({ activated, mana, triggers: [] });
      }
      for (const src of this.allPerms()) for (const s of src.def.statics) {
        // Equipment / Auras that give quoted abilities (Thornbite Staff, v1.88).
        if (s.kind === 'attached' && s.abilities) { if (src.attachedTo === p) out.push(s.abilities); continue; }
        if (s.kind === 'attachedIf' && s.abilities) { if (src.attachedTo === p && (!s.cond || this.condMet(src.controller, s.cond, src))) out.push(s.abilities); continue; } // v1.114
        if (s.kind !== 'groupGrant') continue;
        if (s.selfOnly && src !== p) continue;
        if (s.cond && !this.condMet(src.controller, s.cond, src)) continue;
        if (src.temp?.some((t) => t.keywords?.includes('noabilities'))) continue;
        if (this.matchesFilter(p, s.filter, src.controller, src)) out.push(s.grant);
      }
    } finally { this._grantEval = false; }
    return out;
  }
  // Other permanents whose static abilities reach this one, from any player ("All Slivers have …" from an opponent's
  // Sliver, "Sliver creatures you control get +2/+0" from your own). Used by the card sheet to show where effects come from.
  effectSourcesFor(p) {
    if (p.zone !== 'battlefield') return [];
    const out = [];
    for (const src of this.allPerms()) {
      if (src === p) continue;
      for (const s of src.def.statics) {
        let hit = false;
        if (s.kind === 'groupGrant' && !s.selfOnly) hit = !(s.cond && !this.condMet(src.controller, s.cond, src)) && this.matchesFilter(p, s.filter, src.controller, src);
        else if (s.kind === 'anthem' && this.isCreature(p)) {
          if (s.filter) { this._staticEval = (this._staticEval || 0) + 1; try { hit = this.matchesFilter(p, s.filter, src.controller, src); } finally { this._staticEval--; } }
          else {
            const sub = s.subtype === '@chosen' ? src.flags.chosenType : s.subtype;
            hit = src.controller === p.controller && !(s.subtype === '@chosen' && !sub) && (!sub || this.hasSubtype(p, sub)) && !(s.tokenOnly && !p.isToken) && !s.attackingOnly;
          }
          if (hit && s.cond) { try { hit = this.condMet(src.controller, s.cond, src, 0); } catch { hit = false; } }
        } else if (s.kind === 'legion') hit = this.hasSubtype(p, s.subtype);
        if (hit && s.text) out.push({ src, text: s.text });
      }
    }
    return out;
  }
  // Donatello: "…those tokens plus an additional Mutagen token are created instead."
  // Chatterfang: "…those tokens plus that many 1/1 green Squirrel creature tokens are created instead."
  async extraMutagen(owner, n = 1) {
    if (this._mutagen) return;
    const srcs = owner.battlefield.flatMap((p) => p.def.statics.filter((st) => st.kind === 'plusMutagen' || st.kind === 'plusTokens'));
    if (!srcs.length) return;
    this._mutagen = true;
    try {
      for (const st of srcs) {
        const e = st.kind === 'plusMutagen' ? { type: 'token', kind: 'mutagen', name: 'Mutagen' } : st.token;
        const k = st.thatMany ? n : 1;
        for (let i = 0; i < k; i++) await this.createToken(owner, e, 0, null);
        this.log(`${owner.name} also creates ${k} ${e.name} token${k > 1 ? 's' : ''}.`);
      }
    } finally { this._mutagen = false; }
  }
  // Diffusion Sliver: targeting a protected creature costs {N} more, or the spell or ability is countered.
  async payTargetTax(pl, chosen, source, opts = {}) {
    if (!chosen) return true;
    // Kira, Great Glass-Spinner: the first time each turn one of its controller's creatures becomes a target, the spell or ability is countered.
    let kira = false;
    for (const z of (chosen.targets || []).flat()) {
      if (z?.kind !== 'perm' || z.perm.zone !== 'battlefield' || !this.isCreature(z.perm)) continue;
      if (!z.perm.controller.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'kira'))) continue;
      if (z.perm.flags.kiraTurn === this.turn) continue;
      z.perm.flags.kiraTurn = this.turn; kira = true;
    }
    if (kira && opts.deferKira) chosen.kira = true; // a spell: Kira's trigger goes on the stack above it (castSpell)
    else if (kira) { this.log(`Kira, Great Glass-Spinner's ability triggers and counters ${source?.def?.name || 'the ability'}.`, 'big'); return false; }
    let tax = 0;
    for (const z of (chosen.targets || []).flat()) {
      if (z?.kind !== 'perm' || z.perm.controller === pl || z.perm.zone !== 'battlefield') continue;
      for (const src of z.perm.controller.battlefield) for (const st of src.def.statics) if (st.kind === 'targetTax' && this.matchesFilter(z.perm, st.filter, src.controller, src)) tax += st.n;
      tax += this.wardTax(z.perm);
    }
    if (!tax) return true;
    const cost = parseCost(`{${tax}}`); const plan = planPayment(this, pl, cost, 0, 0);
    if (plan && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Pay {${tax}}? A creature you targeted is protected — if you don't pay, ${source?.def?.name || 'it'} is countered.`, source))) { await executePayment(this, pl, plan); this.log(`${pl.name} pays {${tax}} to keep targeting.`); return true; }
    this.log(`${source?.def?.name || 'The ability'} is countered — ${pl.name} didn't pay {${tax}}.`);
    return false;
  }
  // v1.112: Ward {N} — the permanent's own ("Ward {2}") plus ward given by others ("Other artifacts you control have ward {2}").
  // Each instance triggers, so they add up. Ward costs that aren't mana (pay life, discard) aren't counted here.
  wardTax(p) {
    let n = 0; const own = /^\{(\d+)\}$/.exec(String(p.def.kw?.ward || '').trim()); if (own) n += +own[1];
    for (const a of this.allPerms()) if (a.attachedTo === p) for (const st of a.def.statics) if ((st.kind === 'attached' || (st.kind === 'attachedIf' && (!st.cond || this.condMet(a.controller, st.cond, a)))) && st.ward) n += st.ward; // v1.114: Winged Boots
    for (const src of p.controller?.battlefield || []) for (const st of src.def.statics) if (st.kind === 'anthem' && st.ward && st.filter && !(st.filter.other && src === p) && !(st.cond && !this.condMet(src.controller, st.cond, src))) {
      this._staticEval = (this._staticEval || 0) + 1;
      let ok; try { ok = this.matchesFilter(p, st.filter, src.controller, src); } finally { this._staticEval--; }
      if (ok) n += st.ward;
    }
    return n;
  }
  // Subtype check for cards that aren't on the battlefield (changeling counts as every creature type).
  // Maskwood Nexus: a player's creatures (and, with `all`, their creature spells and creature cards elsewhere) are every type.
  everyCreatureType(who, onBf = true) { return !!who?.battlefield?.some((q) => q.def.statics?.some((st) => st.kind === 'everyCreatureType' && (onBf || st.all))); }
  // `who`: the card's owner (or the spell's controller), for Maskwood Nexus.
  defHasSubtype(def, sub, who) { return !!sub && (def.subtypes.includes(sub) || (!!who && !!def.isCreature && this.everyCreatureType(who, false)) || ((def.isCreature || def.types?.includes('kindred') || def.types?.includes('tribal')) && (def.keywords?.has?.('changeling') || (def.scryKeywords || []).includes('changeling')))); }
  // Quick Sliver: "Any player may cast Sliver spells as though they had flash."
  // "You have hexproof" (Captain America, Super-Soldier while he has a shield counter).
  // "If a Hero enters this way, it enters with N additional +1/+1 counters on it" (Winter Soldier, Heroic Return).
  enterBonusFor(e, c) { return e.enterBonus && c.def.isCreature && this.defHasSubtype(c.def, e.enterBonus.subtype, c.owner) ? { p1p1: e.enterBonus.n } : {}; }
  equipFits(ab, c) { return (!ab.subtype || this.hasSubtype(c, ab.subtype)) && (!ab.legendary || c.def.isLegendary) && (!ab.commander || c.isCommander) && (!ab.worthy || (c.def.isLegendary && !this.hasSubtype(c, 'villain') && this.colorsOf(c).some((k) => k === 'R' || k === 'W'))); } // worthy: legendary non-Villain, red and/or white
  playerHexproof(pl) { return pl.hexTurn === this.turn || pl.battlefield.some((src) => src.def.statics.some((st) => st.youHexproof && (!st.cond || this.condMet(pl, st.cond, src)))); }
  playerShroud(pl) { return this.protEverything(pl) || pl.battlefield.some((src) => src.def.statics.some((st) => st.youShroud)); }
  // Tezzeret, Cruel Captain's emblem (v1.122): at the beginning of combat on your turn, three +1/+1 counters on an artifact you control;
  // if it isn't a creature, it becomes a 0/0 Robot artifact creature.
  async combatEmblems(pl) {
    for (const em of (pl.emblems || []).filter((x) => x.kind === 'tezzCombat')) {
      const arts = pl.battlefield.filter((q) => q.def.types.includes('artifact')); if (!arts.length) continue;
      const [t] = pl.isAI ? [[...arts].sort((x1, x2) => (this.isCreature(x2) - this.isCreature(x1)) || this.power(x2) - this.power(x1))[0]] : await pl.ctrl.chooseCards(this, pl, { title: "Tezzeret's emblem: put three +1/+1 counters on an artifact you control", cards: arts, min: 1, max: 1, purpose: 'target' });
      if (!t) continue;
      if (!this.isCreature(t)) { t.flags.animated = true; t.flags.basePTFixed = [0, 0]; (t.flags.addSubtypes ||= []).push('robot'); }
      this.addCounters(t, 'p1p1', 3); this.log(`Emblem (${em.from}): ${t.def.name} gets three +1/+1 counters.`);
    }
  }
  // Manabarbs (v1.122): "Whenever a player taps a land for mana, ~ deals 1 damage to that player." (called by the mana payer)
  landTappedForMana(pl, land) { for (const q of this.allPerms()) for (const st of q.def.statics) if (st.kind === 'manabarbs') this.dealDamage(q, { kind: 'player', player: pl }, st.n || 1); }
  // Animate Artifact (v1.123): an Aura that makes the enchanted noncreature artifact a creature (P/T = mana value).
  animPTAura(p) { if (p.zone !== 'battlefield') return null; for (const a of this.allPerms()) if (a.attachedTo === p) { const st = a.def.statics.find((x) => x.kind === 'animateAttachedPT'); if (st) return st; } return null; }
  animArtAura(p) { return p.zone === 'battlefield' && this.allPerms().some((a) => a.attachedTo === p && a.def.statics.some((st) => st.kind === 'animateAttached')); }
  // Living Lands / Kormus Bell (v1.122): "All Forests are 1/1 creatures that are still lands."
  // v1.170: Bello — during your turn, your bigger artifacts and enchantments are 4/4 Elementals too.
  belloRule(p) { if (p.zone !== 'battlefield' || !p.controller || this.activePlayer() !== p.controller) return null; const t = p.def.types; if (!((t.includes('artifact') && !p.def.subtypes.includes('equipment')) || (t.includes('enchantment') && !p.def.subtypes.includes('aura'))) || (t.includes('artifact') && p.def.subtypes.includes('equipment'))) return null;
    for (const q of p.controller.battlefield) for (const st of q.def.statics) if (st.kind === 'bello' && (p.def.cmc || 0) >= st.minMv) return st; return null; }
  landCreatureRule(p) { if (!p.def.types.includes('land')) return null; for (const q of this.allPerms()) for (const st of q.def.statics) if (st.kind === 'landsAreCreatures' && (p.def.subtypes || []).includes(st.sub)) return st; return null; }
  // A card's flashback/escape/... cost text; Jurassic Park (v1.128) gives Dinosaur cards in your graveyard escape (mana cost + exile three others).
  // v1.162: Mutate (702.140). The spell merges with a non-Human creature you own: that permanent stays (counters, tapped, Auras), its
  // definition becomes the top card's with every card's abilities. `flags.mstack` = the card ids from top to bottom; the cards
  // that aren't the permanent itself wait in the owner's `merged` zone, and all of them leave together (moveCard).
  mutateHosts(pl, card) { return this.legalTargets({ types: ['creature'], controller: null, count: 1 }, pl, card).filter((z) => z.perm && z.perm !== card && z.perm.owner === pl && !this.hasSubtype(z.perm, 'human') && (!pl.isAI || (z.perm.controller === pl && !this.isFaceDown(z.perm)))); }
  mergedCards(p) { return (p.flags.mstack || []).filter((i) => i !== p.id).map((i) => (p.owner.merged || []).find((c) => c.id === i)).filter(Boolean); }
  mergeDefs(defs) {
    const plain = (d) => { const f = d.sf?.card_faces?.length && d.frontName !== d.name ? { ...d.sf, ...d.sf.card_faces[0] } : d.sf || {}; return { ...f, layout: 'normal', card_faces: undefined }; };
    const top = plain(defs[0]); const seen = new Set(); const lines = [];
    for (const d of defs) { const f = plain(d); let t = String(f.oracle_text || ''); if (d !== defs[0]) for (const nm of [f.name, String(f.name || '').split(',')[0]]) if (nm && nm.length > 2) t = t.split(nm).join('this creature'); for (const l of t.split('\n')) if (l.trim() && !(seen.has(l) && !/^(?:when|whenever|at) /i.test(l))) { seen.add(l); lines.push(l); } }
    const d = makeDef({ ...top, oracle_text: lines.join('\n'), keywords: [...new Set(defs.flatMap((x) => x.sf?.keywords || []))], oracle_id: `${defs.map((x) => x.sf?.oracle_id || x.name).join('+')}:mut` }, { noOverride: true });
    if (defs[0].isTokenDef) d.isTokenDef = true; return d;
  }
  async mutateOnto(item, perm) {
    const { card, controller: pl } = item; const sum = (d) => (parseInt(d.power, 10) || 0) + (parseInt(d.toughness, 10) || 0);
    const over = pl.isAI ? sum(card.def) >= sum(perm.def) : await pl.ctrl.yesNo(this, pl, `Mutate: put ${card.def.name} on top? (Yes: it becomes ${card.def.name} with both cards' abilities. No: it stays ${perm.def.name} with both.)`, card);
    const real = new Map([[perm.id, perm.permDef || perm.def], ...this.mergedCards(perm).map((c) => [c.id, c.def])]);
    const isCmd = card.isCommander; card.flags = {}; card.zone = null; this.put(card, card.owner, 'merged'); real.set(card.id, card.def);
    const old = perm.flags.mstack || [perm.id]; const st = over ? [card.id, ...old] : [...old, card.id];
    if (!perm.permDef) perm.permDef = perm.def;
    perm.flags.mstack = st; perm.flags.mutatedN = (perm.flags.mutatedN || 0) + 1; if (perm.flags.baseCmd == null) perm.flags.baseCmd = !!perm.isCommander;
    if (isCmd) { perm.isCommander = true; perm.flags.cmdId = card.id; }
    perm.def = this.mergeDefs(st.map((i) => real.get(i)).filter(Boolean)); this.syncChanged();
    this.log(`${card.def.name} mutates ${over ? 'over' : 'under'} ${real.get(old[0]).name}: ${perm.def.name} now has the abilities of ${st.length} cards.`, 'big'); this.io.update();
    await this.fireTriggers('mutated', { subject: perm, player: perm.controller }); await this.flushEvents();
  }
  altTapPool(pl, card) { return pl.battlefield.filter((q) => q !== card && this.isCreature(q) && !q.tapped && this.hasKw(q, card.def.altTap.kw)); }
  // v1.162: a permanent that is something else for a while: "Enchanted creature loses all abilities and is a green Elk 3/3" (static
  // 'transmute' on the Aura) and Goddric (his own 'becomeWhile'). The definition is swapped, so abilities, statics, mana and
  // triggers all follow; sf.was keeps what it was. Called with the state-based actions.
  syncChanged() {
    const auras = this.allPerms().filter((a) => a.attachedTo && a.def.statics.some((s) => s.kind === 'transmute')).sort((a, b) => b.ts - a.ts);
    for (const p of this.allPerms()) {
      const cur = p.def.sf?.changedBy || null; const aura = auras.find((a) => a.attachedTo === p);
      let want = null; let make = null;
      if (aura) { const st = aura.def.statics.find((s) => s.kind === 'transmute'); want = `a:${aura.id}`; make = (sf) => this.transmuted(sf, p.def, st); }
      else if (!this.isFaceDown(p)) { const st = p.def.statics.find((s) => s.kind === 'becomeWhile'); if (st && this.condMet(p.controller, st.cond, p)) { want = 'self'; make = (sf) => ({ ...sf, type_line: `${String(sf.type_line).split(' — ')[0]} — ${st.sub[0].toUpperCase()}${st.sub.slice(1)}`, power: st.pt[0], toughness: st.pt[1], oracle_text: `${sf.oracle_text}\n${st.kws.map((k) => k[0].toUpperCase() + k.slice(1)).join(', ')}\n${st.gives[0].toUpperCase()}${st.gives.slice(1)}` }); } }
      if (cur === want) continue;
      if (cur) { const sf = p.def.sf; if (sf.wasPerm && sf.was) p.def = makeDef(sf.was, { noOverride: true }); else if (p.permDef) { p.def = p.permDef; delete p.permDef; } }
      if (want) {
        const base = p.def; const f = base.sf?.card_faces?.length && base.frontName !== base.name ? { ...base.sf, ...base.sf.card_faces[0] } : base.sf || { name: base.name, type_line: base.typeLine, oracle_text: base.oracle || '', power: base.power, toughness: base.toughness, colors: base.colors, mana_cost: base.manaCostStr || '', cmc: base.cmc || 0, color_identity: base.ci || [], legalities: {} };
        const d = makeDef({ ...make({ ...f, layout: 'normal', card_faces: undefined }), changedBy: want, was: base.sf || null, wasPerm: !!p.permDef, oracle_id: `${f.oracle_id || f.name}:${want}` }, { noOverride: true }); if (base.isTokenDef) d.isTokenDef = true;
        if (!p.permDef) p.permDef = base; p.def = d;
      }
    }
  }
  transmuted(sf, def, st) {
    const cap = (w) => w.split(' ').map((z) => z[0].toUpperCase() + z.slice(1)).join(' '); const [left, right = ''] = String(sf.type_line || '').split(' — '); let tl = sf.type_line;
    if (st.land && st.land !== true) { const sup = left.split(' ').filter((w) => /^(?:Legendary|Snow|World|Token)$/.test(w)).join(' '); const nm = cap(st.land); const col = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G' }[st.land]; return { ...sf, type_line: `${sup ? sup + ' ' : ''}Land — ${nm}`, oracle_text: `{T}: Add {${col}}.`, keywords: [], colors: [], power: undefined, toughness: undefined, loyalty: undefined, produced_mana: [col] }; } // v1.170: Song of the Dryads
    if (st.land) { const sup = left.split(' ').filter((w) => /^(?:Legendary|Snow|World|Token)$/.test(w)).join(' '); return { ...sf, type_line: `${sup ? sup + ' ' : ''}Land`, oracle_text: '{T}: Add {C}.', keywords: [], colors: [], power: undefined, toughness: undefined, loyalty: undefined, produced_mana: ['C'] }; } // v1.163: Imprisoned in the Moon
    if (st.sub) { const nm = cap(st.sub === '~' ? 'Noggle' : st.sub); const sup = left.split(' ').filter((w) => /^(?:Legendary|Basic|Snow|World|Token)$/.test(w)).join(' '); tl = st.add ? `${st.artifact && !/Artifact/.test(left) ? left.replace(/Creature/, 'Artifact Creature') : left} — ${[right, nm].filter(Boolean).join(' ')}` : `${sup ? sup + ' ' : ''}${st.artifact ? 'Artifact ' : ''}Creature — ${nm}`; }
    return { ...sf, ...(st.named ? { name: cap(st.named) } : {}), type_line: tl, oracle_text: st.gives ? st.gives.toUpperCase().startsWith('{T}') ? st.gives.replace(/^\{t\}: add (.+)$/i, (z, w) => `{T}: Add ${w.toUpperCase()}.`) : st.gives : '', keywords: [], ...(st.pt ? { power: st.pt[0], toughness: st.pt[1] } : {}), ...(st.colors ? { colors: st.colors } : {}) };
  }
  // v1.161: Blitz (702.152) — its own cost, or one given by Henzie (its mana cost); the cheaper one. Emerge (702.119) likewise.
  blitzCost(pl, def) {
    const out = []; if (typeof def.kw?.blitz === 'string') out.push(def.kw.blitz);
    if (pl && def.isCreature && def.manaCostStr && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'grantBlitz' && (def.cmc || 0) >= st.minMv))) out.push(def.manaCostStr.toLowerCase());
    return out.sort((a, b) => costTotal(parseCost(this.altExtras(a).mana)) - costTotal(parseCost(this.altExtras(b).mana)))[0] || null;
  }
  emergeOf(pl, def) {
    const k = def.kw?.emerge; if (typeof k === 'string') { const m = /^(?:from (\w+) )?((?:\{[^}]+\})+)/.exec(k); if (m) return { cost: m[2], from: m[1] || 'creature' }; }
    if (def.isCreature && def.manaCostStr && pl?.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'grantEmerge'))) return { cost: def.manaCostStr.toLowerCase(), from: 'creature' };
    return null;
  }
  // What can be sacrificed for emerge: any that make the spell affordable (each cuts the cost by its mana value).
  emergePool(pl, card) {
    const em = this.emergeOf(pl, card.def); if (!em) return [];
    const d = card.def; const saved = this._emergeSac;
    try { return pl.battlefield.filter((q) => q !== card && (em.from === 'artifact' ? q.def.types.includes('artifact') : this.isCreature(q))).filter((q) => { this._emergeSac = q; const c = this.castCost(card, { flashback: 'emerge' }); return !!planPayment(this, pl, c.cost, 0, c.extra, { convoke: c.convoke, artifact: d.types.includes('artifact'), subtypes: d.subtypes, supertypes: d.supertypes, creature: d.isCreature, types: d.types }); }); }
    finally { this._emergeSac = saved; }
  }
  // The AI gives up its least useful creature, and never one worth more than the spell.
  emergeAiPick(pl, card) { const worth = (q) => (q.isToken ? 0 : q.def.cmc || 0) + (this.isCreature(q) ? this.power(q) : 0) * 0.5 + (q.isCommander ? 50 : 0); const best = this.emergePool(pl, card).sort((a, b) => worth(a) - worth(b))[0]; return best && worth(best) < (card.def.cmc || 0) * 1.1 ? best : null; }
  altCostStr(pl, def, mode) {
    if (mode === 'blitz') return this.blitzCost(pl, def);
    if (mode === 'gysac') return def.statics?.find((st) => st.kind === 'gySacCast')?.cost || null; // v1.169
    if (typeof def.kw?.[mode] === 'string') return def.kw[mode];
    if (mode === 'escape' && pl) for (const q of pl.battlefield) for (const st of q.def.statics) if (st.kind === 'grantEscape' && (def.subtypes || []).includes(st.sub)) return `${def.sf?.mana_cost || ''}, exile ${st.others} other cards from your graveyard`;
    return null;
  }
  // Karn, the Great Creator (v1.122): activated abilities of artifacts this player controls can't be activated if an opponent has Karn.
  karnLocked(pl, p) { if (p?.def?.types?.includes('artifact') && this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'nullRod') && !q.temp?.some((t) => t.keywords?.includes('noabilities')))) return true; /* v1.133: Null Rod */ return !!p?.def?.types?.includes('artifact') && this.opponents(pl).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'karnLock'))); }
  // The One Ring (v1.122): protection from everything until your next turn (no targeting, damage to you is prevented).
  // v1.151: "Your life total can't change" — Teferi's Protection (until your next turn), Platinum Emperion (static).
  lifeLocked(pl) { const lk = pl?.lifeLock; if (lk && !(this.activePlayer() === pl && this.turn > lk.turn)) return true; return !!pl?.battlefield?.some((q) => q.def.statics.some((st) => st.kind === 'lifeLocked')); }
  protEverything(pl) { const pe = pl?.protEverything; return !!pe && !(this.activePlayer() === pl && this.turn > pe.turn); } // v1.113 (Ivory Mask)
  flashGranted(pl, def) {
    if (pl.flashNext?.turn === this.turn && this.defHasSubtype(def, pl.flashNext.sub, pl)) return true; // v1.169: Progenitor's Icon
    if (pl.flashTurn?.turn === this.turn && (!pl.flashTurn.creature || def.isCreature)) return true; // Emergence Zone (v1.122)
    for (const q of this.alive) for (const src of q.battlefield) for (const st of src.def.statics) if (st.kind === 'flashFor' && (st.any || q === pl) && (!st.cond || this.condMet(q, st.cond, src)) && (st.castFilter ? this.castFilterMatches(st.castFilter, { def }) : st.all ? !st.whileTapped || src.tapped : (st.subtypes || [st.subtype]).some((sub) => this.defHasSubtype(def, sub, pl) || (def.types || []).includes(sub)))) return true;
    return false;
  }
  // Hatchery Sliver: "Each Sliver spell you cast has replicate. The replicate cost is equal to its mana cost."
  replicateGranted(pl, def) { return pl.battlefield.some((src) => src.def.statics.some((st) => st.kind === 'grantReplicate' && this.defHasSubtype(def, st.subtype, pl))); }
  // Encore cost for a graveyard card: its own Encore keyword, or {X} = mana value from Sliver Gravemother.
  encoreCost(pl, c) {
    if (!c.def.isCreature) return null;
    if (typeof c.def.kw?.encore === 'string') return (c.def.kw.encore.match(/^(\{[^}]+\})+/) || [''])[0] || null;
    if (c.def.types.includes('artifact') && pl.battlefield.some((src) => src.def.statics.some((st) => st.kind === 'artEncore'))) return c.def.manaCost || c.def.sf?.mana_cost || null; // v1.171: Wire Surgeons
    if (pl.battlefield.some((src) => src.def.statics.some((st) => st.kind === 'grantEncore' && this.defHasSubtype(c.def, st.subtype, pl)))) return `{${c.def.cmc || 0}}`;
    return null;
  }
  // Exploding Barrel: "This ability costs {1} less to activate for each pressure counter on this artifact."
  // v1.169: Wayta — the creature that fights is always yours, so only the other target decides. 'maybe' = nothing chosen yet.
  bothMine(p, chosen) { const pl = p.controller; if (!pl) return false; if (chosen === 'maybe') return !pl.isAI && pl.battlefield.filter((q) => this.isCreature(q)).length > 1; return !!chosen && (chosen.targets || []).flat().some((z) => z?.kind === 'perm' && z.perm.controller === pl); }
  abilityMana(p, ab, chosen = null) { // v1.171: Kopala — abilities that target a Merfolk of an opponent cost {2} more
    let m = this.abilityMana0(p, ab, chosen); if (m && p.def.statics.some((s) => s.kind === 'anyColorAbilities')) { m = { ...m }; for (const c of ['W', 'U', 'B', 'R', 'G']) { m.generic = (m.generic || 0) + (m[c] || 0); m[c] = 0; } if (m.hybrid?.length) { m.generic += m.hybrid.length; m.hybrid = []; } } // v1.171
    if (!m || !chosen || !p.controller) return m; let k = 0; const ts = (chosen.targets || []).flat();
    for (const o of this.opponents(p.controller)) for (const q of o.battlefield) for (const st of q.def.statics) if (st.kind === 'targetAbilityTax' && ts.some((z) => z?.perm?.controller === o && this.hasSubtype(z.perm, st.sub))) k += st.n;
    return k ? { ...m, generic: (m.generic || 0) + k } : m;
  }
  abilityMana0(p, ab, chosen = null) {
    // v1.157: Fugitive Codebreaker — "This cost is reduced by {1} for each instant and sorcery card in your graveyard."
    if (ab.effects?.[0]?.type === 'unmorph' && /this cost is reduced by \{1\} for each instant and sorcery card in your graveyard/i.test(p.permDef?.sf?.oracle_text || '')) { const k = p.controller.graveyard.filter((c) => c.def.types.includes('instant') || c.def.types.includes('sorcery')).length; return { ...ab.cost.mana, generic: Math.max(0, (ab.cost.mana.generic || 0) - k) }; }
    const m = ab.cost?.mana; if (!m) return m;
    if (ab.chosenPips && p.flags?.chosenColor) return { ...m, generic: 0, [p.flags.chosenColor]: (m[p.flags.chosenColor] || 0) + m.generic }; // v1.168: Throne of Eldraine
    if (ab.boast && p.controller) { const k = p.controller.battlefield.reduce((s, q) => s + q.def.statics.filter((st) => st.kind === 'boastLess').reduce((z, st) => z + p.controller.battlefield.filter((c) => this.hasSubtype(c, st.sub)).length, 0), 0); if (k) return { ...m, generic: Math.max(0, m.generic - k) }; } // v1.170: Dragonkin Berserker
    const less = (ab.effects || []).filter((e) => e.type === 'abilityCostLess').reduce((n, e) => n + (e.bothMine ? (this.bothMine(p, chosen) ? e.n : 0) : e.n === 'x' && e.xCount ? (p.controller ? this.countFor(p.controller, e.xCount, p) : 0) : e.startDeckMin ? ((p.controller?.startDeckSize || 0) >= e.startDeckMin ? e.n : 0) : e.ifCond ? (p.controller && this.condMet(p.controller, e.ifCond, p) ? e.n : 0) : e.forEach ? (p.controller ? this.countFor(p.controller, e.forEach, p) : 0) : p.counters?.[e.counter] || 0), 0);
    let gy = 0;
    if (p.zone === 'graveyard' && p.owner) for (const src of p.owner.battlefield) for (const st of src.def.statics) if (st.kind === 'gyAbilityDiscount' && (!st.cond || this.condMet(p.owner, st.cond, src))) gy += st.n;
    if (gy) gy = Math.min(gy, m.generic, Math.max(0, costTotal(m) - less - 1)); // can't go below one mana
    // v1.163: Loreseeker's Stone — "This ability costs {1} more to activate for each card in your hand."
    const more = (ab.effects || []).filter((e) => e.type === 'abilityCostMore').reduce((n, e) => n + (p.controller ? this.countFor(p.controller, e.forEach, p) : 0), 0);
    // Mutagen Man: "Activated abilities of artifact tokens you control cost {1} less" — Professor Hojo (v1.73).
    let grp = 0;
    if (p.zone === 'battlefield' && p.controller) for (const src of p.controller.battlefield) for (const st of src.def.statics) {
      if (st.kind === 'abilityCostLessGroup' && this.matchesFilter(p, st.filter, p.controller, src)) grp += st.n;
      if (st.kind === 'hojo' && this.hojoApplies(p.controller, ab, chosen)) grp += st.n;
    }
    // Gloom (v1.122): "Activated abilities of white enchantments cost {3} more to activate."
    let tax = more; if (p.zone === 'battlefield') for (const q of this.allPerms()) for (const st of q.def.statics) if (st.kind === 'abilityTax' && p.def.types.includes(st.type) && this.colorsOf(p).includes(st.color)) tax += st.n;
    if (tax) return { ...m, generic: Math.max(0, m.generic - less - gy - grp) + tax };
    return less || gy || grp ? { ...m, generic: Math.max(0, m.generic - less - gy - grp) } : m;
  }
  // Professor Hojo: the first activated ability you activate during your turn that targets a creature you control.
  // chosen = the targets picked (or 'maybe' to ask whether it could apply).
  hojoApplies(pl, ab, chosen) {
    if (this.activePlayer() !== pl || pl.hojoTurn === this.turn) return false;
    if (chosen === 'maybe') return (ab.effects || []).some((e) => e.target && (e.target.types || []).some((t) => t === 'creature' || t === 'permanent') && e.target.controller !== 'opponent') && pl.battlefield.some((c) => this.isCreature(c));
    return !!chosen && (chosen.targets || []).flat().some((z) => z?.kind === 'perm' && z.perm.controller === pl && this.isCreature(z.perm));
  }
  // Scalelord Reckoner: "Whenever a Dragon you control becomes the target of a spell or ability an opponent controls…"
  // v1.158: your party (700.8): the most of Cleric, Rogue, Warrior and Wizard you can fill, one creature for each.
  partySize(pl) {
    const roles = ['cleric', 'rogue', 'warrior', 'wizard']; const cs = pl.battlefield.filter((p) => this.isCreature(p)); const used = new Set();
    const go = (i) => { if (i === 4) return 0; let best = go(i + 1); for (const p of cs) if (!used.has(p) && this.hasSubtype(p, roles[i])) { used.add(p); best = Math.max(best, 1 + go(i + 1)); used.delete(p); if (best === 4 - i) break; } return best; };
    return go(0);
  }
  // v1.158: how many times an ability has resolved this turn (counting this time).
  bumpResolved(key) { const r = this.resolved?.turn === this.turn ? this.resolved : (this.resolved = { turn: this.turn, n: {} }); return (r.n[key] = (r.n[key] || 0) + 1); }
  memoSac(memo, c) { if (!memo) return; memo.sacPower = this.isCreature(c) ? this.power(c) : 0; memo.sacToughness = this.isCreature(c) ? this.toughness(c) : 0; memo.sacMv = c.def.cmc || 0; memo.sacLooks = [this.lookOf(c)]; }
  becomeMonarch(pl) { if (!pl || this.monarch === pl) return; this.monarch = pl; this.log(`${pl.name} becomes the monarch.`, 'big'); this.queueEvent('becameMonarch', { player: pl }); }
  // Committing a crime (700.13): targeting an opponent, something they control, or a card in their graveyard.
  isCrime(pl, chosen) {
    const opp = new Set(this.opponents(pl));
    return (chosen?.targets || []).flat().some((z) => z && ((z.player && opp.has(z.player)) || (z.perm && opp.has(z.perm.controller)) || (z.item && opp.has(z.item.controller)) || (z.card?.zone === 'graveyard' && opp.has(z.card.owner))));
  }
  async targetEvents(pl, chosen, isSpell = false) {
    if (this.isCrime(pl, chosen)) await this.fireTriggers('crime', { player: pl });
    for (const z of (chosen?.targets || []).flat()) if (z?.kind === 'perm' && z.perm.zone === 'battlefield' && z.perm.controller !== pl) await this.fireTriggers('becameTarget', { subject: z.perm, player: z.perm.controller, that: pl });
    // v1.125: Illusions — "When ~ becomes the target of a spell or ability, sacrifice it." (anyone's)
    for (const z of (chosen?.targets || []).flat()) if (z?.kind === 'perm' && z.perm.zone === 'battlefield') await this.fireTriggers('becameTargetAny', { subject: z.perm, player: z.perm.controller, that: pl });
    // Myriad Construct: "When ~ becomes the target of a spell" (anyone's spell).
    if (isSpell) for (const z of (chosen?.targets || []).flat()) if (z?.kind === 'perm' && z.perm.zone === 'battlefield') await this.fireTriggers('becameTargetSpell', { subject: z.perm, player: z.perm.controller, that: pl });
  }
  // v1.155: "a creature card with mana value 3 or less / with power 2 or less / with mana value equal to 1 plus the sacrificed creature's".
  limitOk(e, d, ctx) {
    const val = (v) => (v === 'x' ? ctx.x || 0 : v === '@selfPow-1' ? Math.max(0, ctx.source?.zone === 'battlefield' ? this.power(ctx.source) : 0) - 1 : String(v).startsWith('@dev:') ? this.devotion(ctx.controller, v.slice(5)) : v === '@sac' ? (ctx.memo?.sacMv ?? ctx.sacMv ?? 0) + (e.mvPlus || 0) : String(v).startsWith('@c:') ? this.countFor(ctx.controller, v.slice(3), ctx.source) : v);
    const mv = d.cmc || 0; const pw = parseInt(d.power, 10) || 0; const tg = parseInt(d.toughness, 10) || 0;
    return !((e.mvMax != null && mv > val(e.mvMax)) || (e.mvMin != null && mv < val(e.mvMin)) || (e.mvEq != null && mv !== val(e.mvEq)) || (e.powMax != null && pw > e.powMax) || (e.powMin != null && pw < e.powMin) || (e.toughMax != null && tg > e.toughMax) || (e.toughMin != null && tg < e.toughMin)
      || (e.basicType && !(d.subtypes || []).some((t) => ['plains', 'island', 'swamp', 'mountain', 'forest'].includes(t)))
      || (e.kwNeed && !(d.keywords?.has(e.kwNeed) || d.kw?.[e.kwNeed] != null)));
  }
  // ---- v1.154 helpers ----
  hasStatic(pl, kind) { return !!pl?.battlefield?.some((q) => q.def.statics.some((st) => st.kind === kind)); }
  // Platinum Angel, Herald of Eternal Dawn, Cloudsteel Kirin (while it's attached to a creature you control).
  cantLose(pl) { return this.cantLoseOwn(pl) || this.allPerms().some((q) => q.controller !== pl && q.def.statics.some((st) => st.kind === 'oppsCantLose')); } // v1.171: Abyssal Persecutor
  cantLoseOwn(pl) { return !!pl?.battlefield?.some((q) => q.def.statics.some((st) => st.kind === 'cantLose' && !st.whileAttached)) || this.allPerms().some((q) => q.attachedTo?.zone === 'battlefield' && q.attachedTo.controller === pl && q.def.statics.some((st) => st.kind === 'cantLose' && st.whileAttached)); }
  // Thousand-Year Elixir, Tyvar: abilities of your creatures ignore summoning sickness (attacking still needs haste).
  abilityHaste(p) { return p.zone === 'battlefield' && this.hasStatic(p.controller, 'abilityHaste'); }
  // What an equip ability costs now (Forge Anew: the first one each of your turns is free).
  equipMana(pl, ab) { return ab.reconfigure ? ab.cost.mana : pl.equipTurn !== this.turn && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'equipFreeFirst' && (st.anyTurn || this.activePlayer() === pl) && (!st.cond || this.condMet(pl, st.cond, q)))) ? parseCost('{0}') : ab.cost.mana; }
  // Puresteel Paladin: "Equipment you control have equip {0} as long as …" — an extra equip ability on each Equipment.
  grantedEquips(p) {
    if (p.zone !== 'battlefield' || !p.def.subtypes?.includes('equipment') || !p.controller) return [];
    const out = [];
    for (const src of p.controller.battlefield) for (const st of src.def.statics) if (st.kind === 'grantEquip' && (!st.cond || this.condMet(p.controller, st.cond, src))) out.push({ kind: 'equip', cost: { mana: parseCost(st.cost) }, text: `Equip ${st.cost}`, effects: [], unhandled: [] });
    return out;
  }
  activatedOf(p) { const eq = this.grantedEquips(p); if (eq.length) return this.activatedOf0(p).concat(eq); return this.activatedOf0(p); }
  activatedOf0(p) { const g = this.grantsFor(p); return g.length ? p.def.activated.concat(g.flatMap((x) => x.activated)) : p.def.activated; }
  // v1.160: Reconfigure — while it's attached, the Equipment isn't a creature (702.151b).
  reconfigured(p) { return !!p.def.kw?.reconfigure && p.zone === 'battlefield' && p.attachedTo?.zone === 'battlefield'; }
  waiting(p) { return !!p.flags?.impending && p.zone === 'battlefield' && p.counters.time > 0; } // v1.162: Impending — not a creature until the last time counter is gone
  isCreature(p) {
    if (this.reconfigured(p) || this.waiting(p)) return false;
    if (p.flags.animated) return true;
    if (this.belloRule(p)) return true; // v1.170
    if (p.def.types.includes('land') && this.landCreatureRule(p)) return true; // v1.122: Living Lands, Kormus Bell
    if (p.def.types.includes('artifact') && this.animArtAura(p)) return true; // v1.123: Animate Artifact
    if (this.animPTAura(p)) return true; // v1.135: Zendikons, Tezzeret's Touch
    if (!p.def.types.includes('creature')) return false;
    if (p.flags.notCreature) return false; // v1.133: the Enduring cycle — "It's an enchantment." (not a creature any more)
    // Theros gods: not a creature while devotion is too low.
    const dv = p.zone === 'battlefield' && p.def.statics.find((st) => st.kind === 'devotionNotCreature');
    if (dv && p.controller) { const n = dv.colors.length > 1 ? this.devotionAny(p.controller, dv.colors) : this.devotion(p.controller, dv.colors[0]); if (n < dv.n) return false; }
    return true;
  }
  isLand(p) { return p.def.types.includes('land'); }
  isType(p, t) { return t === 'permanent' ? true : p.def.types.includes(t) || !!p.temp?.some((x) => x.addTypes?.includes(t)) || !!p.flags?.alsoTypes?.includes(t); }
  num(n, x = 0) { return typeof n === 'number' ? n : wordToNum(n, x); }
  // v1.112: the players a "who" word stands for (each player, each opponent, target player, the player targeted by the
  // sentence before, that player, the defending player; otherwise you).
  // v1.135: "… unless they pay {N}" (Rishadan Footpad, Isolation Cell): the player may pay N generic mana to skip it. The AI pays when it can.
  async payToAvoid(p, n, source, what) {
    if (!p || p.lost) return false; const plan = planPayment(this, p, parseCost(`{${n}}`), 0, 0); if (!plan) return false;
    if (!p.isAI && !(await p.ctrl.yesNo(this, p, `Pay {${n}} for ${source?.def?.name || 'this'}? If you don't, ${what}.`, source))) return false;
    await executePayment(this, p, plan); this.log(`${p.name} pays {${n}} for ${source?.def?.name || 'it'}.`); return true;
  }
  // v1.160: "… loses N life unless they discard a card" (Ob Nixilis, the Adversary). The AI discards only a spare land or when the life matters.
  async discardToAvoid(p, n, source) {
    if (!p.hand.length) return false; const spare = p.hand.filter((c) => c.def.isLand).length > 1 || p.life <= n * 4;
    if (p.isAI ? !spare : !(await p.ctrl.yesNo(this, p, `Discard a card? If you don't, you lose ${n} life.`, source))) return false;
    const [c] = await p.ctrl.chooseCards(this, p, { title: 'Discard a card', cards: p.hand, min: 1, max: 1, purpose: 'discard' }); if (!c) return false;
    await this.moveCard(c, 'graveyard'); this.log(`${p.name} discards ${c.def.name}.`); return true;
  }
  whoList(e, ctx, pl, players, source) {
    switch (e.who) {
      case 'each': return [...this.alive];
      case 'eachOpponent': return this.opponents(pl);
      case 'target': return players;
      case 'prevPlayer': return (ctx.targets || []).flat().filter((z) => z?.kind === 'player' && !z.player.lost).map((z) => z.player);
      case 'that': return [ctx.that].filter((q) => q && !q.lost);
      case 'prevController': { if (!(ctx.memo?.prev || []).length && ctx.subject?.controller) return [ctx.subject.controller].filter((q) => !q.lost); return [...new Set((ctx.memo?.prev || []).map((z) => z.controller))].filter((q) => q && !q.lost); } // v1.113; v1.114: or the trigger's creature (Curse of the Forsaken)
      case 'eachNamed': return this.alive.filter((q) => q.battlefield.some((c) => c.def.name === source?.def?.name)); // v1.163: Bonder's Ornament
      case 'attachedCtl': return [source?.attachedTo?.controller].filter((q) => q && !q.lost); // v1.133: "its controller" of the enchanted permanent
      case 'thatPermCtl': return [ctx.that?.def ? ctx.that.controller : null].filter((q) => q && !q.lost); // v1.129: Gloom Sower (the blocker's controller)
      case 'itsCtl': { const c = ctx.memo?.counteredCtl || (ctx.targets || []).flat().find((z) => z?.kind === 'perm')?.perm?.controller || (ctx.targets || []).flat().find((z) => z?.kind === 'spell')?.item?.controller; return c && !c.lost ? [c] : []; } // v1.129: Countermand
      case 'prevOwner': return [...new Set((ctx.memo?.prev || []).map((z) => z.perm?.owner || z.controller))].filter((q) => q && !q.lost);
      case 'defending': { const d = this.combat?.attackers.find((a) => a.attacker === source)?.defender; return d && !d.lost && d.battlefield ? [d] : []; }
      default: return [pl];
    }
  }
  signed(s, x = 0) { s = String(s); const neg = s.startsWith('-'); const v = /x/i.test(s) ? x : parseInt(s.replace(/[+-]/, ''), 10) || 0; return neg ? -v : v; }

  // ---------- static abilities: power, toughness, keywords ----------
  // v1.170: "with no abilities" — no rules text, nothing granted (Ruxa, Patient Professor).
  hasNoAbilities(p) { if (p.temp?.some((t) => t.keywords?.includes('noabilities'))) return !p.temp.some((t) => (t.keywords || []).some((k) => k !== 'noabilities')); if (String(p.def.oracle || '').replace(/\([^)]*\)/g, '').trim() || (p.def.keywords?.size || 0)) return false; if (p.zone !== 'battlefield') return true;
    if (this._plainBusy) return true; this._plainBusy = true; try { return !this.keywords(p).size && !this.grantsFor(p).length; } finally { this._plainBusy = false; } }
  staticMods(p) {
    let pw = 0; let tg = 0; const kw = new Set(); let base = null; let lose = null;
    if (p.zone === 'battlefield' && p.controller && this.isCreature(p)) for (const q of p.controller.battlefield) if (q !== p && q.def.statics.some((s) => s.kind === 'alaraKnight')) { const k = this.colorsOf(p).length; if (k > 1) { pw += k; tg += k; } } // v1.170: Knight of New Alara
    if (!this._plainBusy && p.zone === 'battlefield' && p.controller) for (const q of p.controller.battlefield) for (const s of q.def.statics) if (s.kind === 'plainAnthem' && this.hasNoAbilities(p)) { pw += s.p; tg += s.t; }
    const condOk = (s, src) => { if (!s.cond) return true; if (this._condEval) return false; this._condEval = true; try { return this.condMet(src.controller, s.cond, src, 0); } catch { return false; } finally { this._condEval = false; } };
    for (const s of p.def.statics) if (s.kind === 'selfIf' && condOk(s, p)) { pw += s.p; tg += s.t; s.keywords.forEach((k) => kw.add(k)); if (s.base) base = s.base; }
    // v1.132: counting "each other creature with flying" asks every creature for its keywords, which may count again (two Radiants): one level deep only.
    for (const s of p.def.statics) if (s.kind === 'perEach' && !this._perEachBusy) { this._perEachBusy = true; let k = 0; try { k = this.countFor(p.controller, s.count, p); } finally { this._perEachBusy = false; } pw += s.p * k; tg += s.t * k; }
    // Coat of Arms and Sliver Legion count other creatures that share a type.
    if (p.zone === 'battlefield' && p.def.types.includes('creature')) for (const src of this.allPerms()) for (const s of src.def.statics) {
      if (s.kind === 'sidePump' && src.flags.sides?.[p.controller.index] === s.side) { pw += s.p; tg += s.t; } // v1.168: Archangel of Strife
      if (s.kind === 'attackedPump' && src.controller === p.controller) pw += this.th.attacks.filter((r) => r.ids?.includes(p.id)).length; // v1.167: Moraug
      if (s.kind === 'coatOfArms') { const k = this.allPerms().filter((q) => q !== p && q.def.types.includes('creature') && this.sharesCreatureType(p, q)).length; pw += k; tg += k; }
      if (s.kind === 'legion' && this.hasSubtype(p, s.subtype)) { const k = this.allPerms().filter((q) => q !== p && this.hasSubtype(q, s.subtype)).length; pw += k; tg += k; }
    }
    // v1.114: Anger, Brawn, Wonder…: "As long as ~ is in your graveyard and you control a Mountain, creatures you control have haste."
    const gySrc = this.gyStaticSources();
    for (const src of gySrc.length ? [...this.allPerms(), ...gySrc] : this.allPerms()) {
      const inGy = src.zone === 'graveyard';
      for (const s of src.def.statics) {
        if (inGy && !condHas(s.cond, 'selfInGy')) continue;
        // Graaz: other creatures you control have base power and toughness 5/3 (layer 7b; later set-base effects still win).
        if (s.kind === 'groupBase') { if (src !== p && p.zone === 'battlefield' && src.controller === p.controller && this.isCreature(p)) base = s.base; continue; }
        if (s.kind !== 'anthem' || !this.isCreature(p)) continue;
        if (s.cond && !condOk(s, src)) continue;
        if (s.filter) {
          // Group anthems ("modified creatures you control have flying"). Checked against printed stats to avoid loops.
          this._staticEval = (this._staticEval || 0) + 1;
          let ok; try { ok = this.matchesFilter(p, s.filter, src.controller, src); } finally { this._staticEval--; }
          if (ok) { const mul = s.perCounter ? src.counters?.[s.perCounter] || 0 : s.perCount ? this.countFor(src.controller, s.perCount, p) : 1; pw += s.p * mul; tg += s.t * mul; s.keywords.forEach((k) => kw.add(k)); }
          continue;
        }
        if (src.controller !== p.controller) continue;
        if (s.other && src === p) continue;
        if (s.tokenOnly && !p.isToken) continue;
        const sub = s.subtype === '@chosen' ? src.flags.chosenType : s.subtype;
        if (s.subtype === '@chosen' && !sub) continue;
        if (sub && !this.hasSubtype(p, sub)) continue;
        if (s.attackingOnly && !(this.combat && this.combat.attackers.some((a) => a.attacker === p))) continue;
        const mul = s.perCounter ? src.counters?.[s.perCounter] || 0 : 1; // Door of Destinies: per charge counter
        pw += s.p * mul; tg += s.t * mul; s.keywords.forEach((k) => kw.add(k));
      }
    }
    for (const a of this.allPerms()) {
      if (a.attachedTo !== p) continue;
      for (const s of a.def.statics) {
        if (s.kind === 'attached') {
          pw += s.p; tg += s.t; s.keywords.forEach((k) => kw.add(k));
          if (s.loseKw) (lose ||= new Set()), s.loseKw.forEach((k) => lose.add(k)); // v1.114: Colossus Hammer "loses flying"
          if (s.base) base = s.base === '@life' ? [Math.max(0, a.controller.life), Math.max(0, a.controller.life)] : s.base; // v1.154: Aettir and Priwen
          if (s.perEach && !this._perEachBusy) { this._perEachBusy = true; let k = 0; try { k = this.countFor(a.controller, s.perEach.count, a); } finally { this._perEachBusy = false; } pw += s.perEach.p * k; tg += s.perEach.t * k; }
        }
        if (s.kind === 'pacifism') kw.add('pacified');
        if (s.kind === 'attachedIf' && condOk(s, a)) { pw += s.p; tg += s.t; s.keywords.forEach((k) => kw.add(k)); }
      }
    }
    if (p.controller?.emblems?.length && p.zone === 'battlefield' && this.isCreature(p)) for (const em of p.controller.emblems) if (em.kind === 'anthem') { pw += em.p; tg += em.t; em.keywords.forEach((k) => kw.add(k)); } // v1.154: Elspeth, Sun's Champion
    if (this.isCreature(p)) for (const q of this.allPerms()) for (const s of q.def.statics) if (s.kind === 'allBase' && !this.hasSubtype(p, s.not)) base = [...s.base]; // v1.170: Harmonious Archon
    if (this.belloRule(p)) { kw.add('indestructible'); kw.add('haste'); } // v1.170
    for (const s of p.def.statics) if (s.kind === 'selfKeyword') s.keywords.forEach((k) => kw.add(k)); else if (s.kind === 'cantBlock') kw.add('cantblock');
    for (const t of p.temp) { pw += t.p || 0; tg += t.t || 0; (t.keywords || []).forEach((k) => kw.add(k)); if (t.base) base = t.base; }
    for (const k of Object.keys(p.counters || {})) if (k.startsWith('kw:') && p.counters[k] > 0) kw.add(k.slice(3)); // flying counters etc.
    return { pw, tg, kw, base, lose };
  }
  gyStaticSources() { const out = []; for (const q of this.alive) for (const c of q.graveyard) if (c.def.statics.some((s) => condHas(s.cond, 'selfInGy'))) out.push(c); return out; }
  creatureTypes(p) { const t = new Set(p.def.isCreature || p.def.types.includes('creature') ? p.def.subtypes : []); for (const x of this.animPTAura(p)?.subtypes || []) t.add(x); for (const x of p.flags?.addSubtypes || []) t.add(x); if (p.flags?.imprinted && p.def.statics.some((st) => st.kind === 'duplicant')) for (const x of p.flags.imprinted.subtypes || []) t.add(x); return t; }
  // v1.170: the greatest number of creatures you control that share a creature type (a changeling counts for every type).
  mostShared(pl) { const cs = pl.battlefield.filter((c) => this.isCreature(c)); const subs = new Set(cs.flatMap((c) => [...(c.def.subtypes || []), ...(c.flags.addSubtypes || [])])); if (!subs.size) return cs.some((c) => this.hasKw(c, 'changeling')) ? cs.length : 0; return Math.max(0, ...[...subs].map((s) => cs.filter((c) => this.hasSubtype(c, s)).length)); }
  sharesCreatureType(a, b) {
    const ca = a.def.keywords?.has('changeling'); const cb = b.def.keywords?.has('changeling');
    const ta = this.creatureTypes(a); const tb = this.creatureTypes(b);
    if (ca) return cb || tb.size > 0; if (cb) return ta.size > 0;
    for (const x of ta) if (tb.has(x)) return true; return false;
  }
  // Printed (or characteristic-defining) power and toughness, before counters and modifiers.
  basePT(p, mods) {
    let b = [parseInt(p.def.power, 10) || 0, parseInt(p.def.toughness, 10) || 0];
    // Duplicant: the power and toughness of the last creature card exiled with it.
    if (p.flags?.imprinted && p.def.statics.some((st) => st.kind === 'duplicant')) b = [parseInt(p.flags.imprinted.power, 10) || 0, parseInt(p.flags.imprinted.toughness, 10) || 0];
    const cda = p.def.statics.find((s) => s.kind === 'cdaPT');
    // v1.126: a count can be a devotion (Daxos)
    if (cda) { const k = (/^@devotion:/.test(cda.count) ? this.devotion(p.controller, cda.count.slice(10)) : this.countFor(p.controller, cda.count, p)) * (cda.twice ? 2 : 1); b = cda.which === 'toughness' ? [b[0], k] : [k, cda.which === 'both' ? k + (cda.plusT || 0) : b[1]]; }
    if (p.flags?.madeBy) { const mk = this.allPerms().find((q) => q.id === p.flags.madeBy); b = mk ? [mk.counters.fade || 0, mk.counters.fade || 0] : [0, 0]; } // v1.160: Saproling Burst
    if (p.flags?.basePTFixed) b = p.flags.basePTFixed; // Karn / Tezzeret's emblem (v1.122)
    { const be = this.belloRule(p); if (be) b = [...be.pt]; } // v1.170
    if (p.def.types?.includes('land') && !p.def.types.includes('creature') && this.landCreatureRule(p)) b = [1, 1]; // Living Lands (v1.122)
    if (!p.def.types?.includes('creature') && p.def.types?.includes('artifact') && this.animArtAura(p)) b = [p.def.cmc || 0, p.def.cmc || 0]; // Animate Artifact (v1.123)
    { const an = this.animPTAura(p); if (an) b = [...an.pt]; } // v1.135: Zendikons
    { const pr = p.def.statics?.find((st) => st.kind === 'cdaNamed'); if (pr) { const k = this.allPerms().filter((q) => q.def.name === p.def.name && this.isCreature(q)).length; b = [k, k]; } } // Plague Rats (v1.122)
    if (mods.base) b = mods.base;
    return b;
  }
  // v1.127: "Switch target creature's power and toughness until end of turn" (613.4d) — an odd number of switches swaps them.
  ptSwapped(p) { let s = false; for (const t of p.temp || []) if (t.swap) s = !s; return s; }
  power(p) { return this.ptSwapped(p) ? this.rawToughness(p) : this.rawPower(p); }
  toughness(p) { return this.ptSwapped(p) ? this.rawPower(p) : this.rawToughness(p); }
  rawPower(p) { const m = this.staticMods(p); const c = (p.counters.p1p1 || 0) - (p.counters.m1m1 || 0) + (p.counters.p1p0 || 0) + 2 * (p.counters.p2p2 || 0); return this.basePT(p, m)[0] + c + m.pw; }
  rawToughness(p) { const m = this.staticMods(p); const c = (p.counters.p1p1 || 0) - (p.counters.m1m1 || 0) + (p.counters.p0p1 || 0) + 2 * (p.counters.p2p2 || 0); return this.basePT(p, m)[1] + c + m.tg; }
  // "the number of artifacts you control", "cards in your hand", "creature cards in your graveyard"…
  // The Ring tempts you (rule 701.54, v1.66): the Ring gains its next ability (up to four), you choose a creature
  // you control as your Ring-bearer (it can stay the same one), then "whenever the Ring tempts you" triggers.
  //   1 — legendary, and can't be blocked by creatures with greater power
  //   2 — whenever it attacks, draw a card, then discard a card
  //   3 — whenever it becomes blocked by a creature, that creature's controller sacrifices it at end of combat
  //   4 — whenever it deals combat damage to a player, each opponent loses 3 life
  async ringTempt(pl, source) {
    pl.ringLevel = Math.min(4, (pl.ringLevel || 0) + 1);
    pl.ringTempts = (pl.ringTempts || 0) + 1;
    const mine = pl.battlefield.filter((c) => this.isCreature(c));
    const cur = mine.find((c) => c.flags.ringBearer);
    let pick = null;
    if (mine.length === 1) pick = mine[0];
    else if (mine.length) {
      if (pl.isAI || !pl.ctrl.chooseCards) {
        // Keep the current bearer unless something clearly bigger is around; prefer evasive, then bigger creatures.
        const score = (c) => this.power(c) * 2 + this.toughness(c) + (this.hasKw(c, 'flying') || this.hasKw(c, 'menace') ? 3 : 0) + (c === cur ? 2 : 0);
        pick = [...mine].sort((a, b) => score(b) - score(a))[0];
      } else {
        const got = await pl.ctrl.chooseCards(this, pl, { title: `The Ring tempts you (level ${pl.ringLevel}) — choose your Ring-bearer`, cards: mine, min: 1, max: 1, purpose: 'ringbearer' });
        pick = got?.[0] || cur || mine[0];
      }
    }
    for (const c of this.allPerms()) if (c.flags.ringBearer && c.controller === pl && c !== pick) delete c.flags.ringBearer;
    if (pick) pick.flags.ringBearer = true;
    this.log(`The Ring tempts ${pl.name}${source?.def?.name ? ` (${source.def.name})` : ''} — the Ring has ${pl.ringLevel} abilit${pl.ringLevel === 1 ? 'y' : 'ies'}${pick ? `; Ring-bearer: ${pick.def.name}` : '; no creature to carry it'}.`, 'big');
    await this.fireTriggers('ringTempts', { player: pl, subject: pick || undefined });
  }
  // Venture into the dungeon (v1.71): enter a dungeon (first room) or move to the next room, then do the room's effect.
  // The last room's effect completes the dungeon; the next venture starts a new one.
  async venture(pl, source) {
    let d = pl.dungeon && DUNGEONS[pl.dungeon.name] ? pl.dungeon : null;
    let roomName;
    if (!d) {
      const opts = DUNGEON_NAMES.map((n) => ({ text: `${n} — ${DUNGEONS[n].blurb}`, effects: [], name: n }));
      // The AI takes Lost Mine of Phandelver: four rooms of steady value and no life cost.
      const pick = pl.isAI ? opts[0] : (await pl.ctrl.chooseModes(this, pl, opts, 1, source || { def: { name: 'Venture into the dungeon' } }))?.[0] || opts[0];
      d = pl.dungeon = { name: pick.name, room: DUNGEONS[pick.name].first };
      roomName = d.room;
      this.log(`${pl.name} ventures into ${d.name}.`, 'big');
    } else {
      const next = DUNGEONS[d.name].rooms[d.room]?.next || [];
      if (!next.length) { this.completeDungeon(pl); return this.venture(pl, source); }
      const opts = next.map((n) => { const r = DUNGEONS[d.name].rooms[n]; return { text: `${n}: ${r.text}`, effects: this.roomEffects(r), name: n }; });
      const pick = opts.length === 1 ? opts[0] : (await pl.ctrl.chooseModes(this, pl, opts, 1, source || { def: { name: d.name } }))?.[0] || opts[0];
      roomName = d.room = pick.name;
    }
    const room = DUNGEONS[d.name].rooms[roomName];
    this.log(`${pl.name} enters ${roomName} (${d.name}): ${room.text}`, 'trigger');
    const src = this.makeCard(makeDef({ name: `${roomName} (${d.name})`, type_line: 'Dungeon', oracle_text: room.text, oracle_id: 'dungeon:' + roomName, cmc: 0, color_identity: [] }), pl);
    src.zone = 'dungeon'; src.controller = pl;
    const chosen = await this.chooseForEffects(pl, this.roomEffects(room), src, 0);
    if (chosen) await this.runEffects(chosen.effects, { source: src, controller: pl, targets: chosen.targets });
    if (!room.next.length && pl.dungeon === d) this.completeDungeon(pl);
    this.io.update?.();
  }
  // Players in turn order starting with pl (for "each player …" choices).
  apnap(pl) { const a = this.alive; const i = Math.max(0, a.indexOf(pl)); return [...a.slice(i), ...a.slice(0, i)]; }
  // Cards in exile that this permanent exiled (The Darkness Crystal, Semblance Anvil).
  exiledWith(src) { return src ? this.players.flatMap((q) => q.exile).filter((c) => c.flags?.exiledWith === src.id) : []; }
  roomEffects(room) { return room.effects || (room._fx ||= parseEffectText(room.text).effects); }
  completeDungeon(pl) {
    if (!pl.dungeon) return;
    (pl.dungeonsDone ||= []).push(pl.dungeon.name);
    this.log(`${pl.name} completes ${pl.dungeon.name}.`, 'big');
    pl.dungeon = null; this.queueEvent('dungeonDone', { player: pl });
  }
  // Is this permanent its controller's Ring-bearer, and does the Ring have at least n abilities?
  ringAt(p, n = 1) { return !!p?.flags?.ringBearer && p.zone === 'battlefield' && (p.controller?.ringLevel || 0) >= n; }
  isLegend(p) { return !!p?.def?.isLegendary || this.ringAt(p, 1); }

  // How many of something there are now. The rules are in js/counts.js (shared with the card reader, v1.65).
  // A phrase no rule covers counts 0 — and says so in the log once, instead of failing silently.
  spellTargetCount(card) { const it = this.stack.find((q) => q.card === card); if (!it) return 0; return new Set([...(it.chosen?.targets || []).flat().filter(Boolean).map((z) => z.perm || z.player || z.item || z), ...(it.attachTo ? [it.attachTo.perm || it.attachTo] : [])]).size; } // v1.170
  oppsBelowHalf(pl) { return this.opponents(pl).filter((o) => o.life < (o.startLife ?? 40) / 2).length; } // v1.170: Anya
  countFor(pl, text, self) {
    if (text === '@oppGyTypes1') return 1 + new Set(this.opponents(pl).flatMap((q) => q.graveyard.flatMap((c) => c.def.types))).size; // v1.170: Nighthawk Scavenger
    if (text === '@oppsBelowHalf') return this.oppsBelowHalf(pl);
    if (text === '@chosenGy') return this.players.find((q) => q.id === self?.flags?.chosenPlayer)?.graveyard.length || 0; // v1.168
    if (text === '@exiledCardMv') return this.exiledWith(self)[0]?.def.cmc || 0;
    if (text === '@greatestExiledMv') return Math.max(0, ...this.players.flatMap((q) => q.exile.map((c) => c.def.cmc || 0))); // v1.154: Ulamog, the Defiler
    const hit = countRule(text) || countRule(`${text} you control`); // v1.160: "where X is the number of modified creatures you control" keeps only the first part
    if (hit) return hit.rule.count(this, pl, hit.m, self, hit.t);
    const key = `${self?.def?.name || ''}|${text}`;
    if (!(this.unknownCounts ||= new Set()).has(key)) { this.unknownCounts.add(key); this.log(`Manual step: the game can't count "${text}"${self?.def?.name ? ` for ${self.def.name}` : ''} — it used 0. Adjust by hand (Tools), or fix it in Dev → Counts.`, 'warn'); }
    return 0;
  }
  // The creature type a deck cares about most (used for "choose a creature type").
  favouriteType(pl) {
    const n = new Map();
    for (const c of [...pl.battlefield, ...pl.hand, ...pl.library, ...pl.command, ...pl.graveyard]) if (c.def.isCreature) for (const s of c.def.subtypes) n.set(s, (n.get(s) || 0) + (c.isCommander ? 3 : 1));
    let best = null; for (const [k, v] of n) if (!best || v > n.get(best)) best = k;
    return best;
  }
  // Creature types ranked by how much a player's cards care about them (for the "choose a creature type" list).
  typeSuggestions(pl) {
    const n = new Map();
    for (const c of [...pl.battlefield, ...pl.hand, ...pl.library, ...pl.command, ...pl.graveyard]) if (c.def.isCreature) for (const s of c.def.subtypes) n.set(s, (n.get(s) || 0) + (c.isCommander ? 3 : 1));
    return [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }
  // "Choose a creature type": the AI takes its deck's favourite; a person picks from a list (v1.52).
  async pickCreatureType(pl, source, title) {
    const fav = this.favouriteType(pl);
    if (pl.isAI || typeof pl.ctrl?.chooseCreatureType !== 'function') return fav;
    const t = await pl.ctrl.chooseCreatureType(this, pl, { title: title || `${source?.def?.name || 'Choose'}: choose a creature type`, suggestions: this.typeSuggestions(pl), source });
    return typeof t === 'string' && t.trim() ? t.trim().toLowerCase() : fav;
  }
  // The definition of a Class at a given level (cached on the level-1 definition).
  // v1.125: day and night (rule 726). It becomes day when a daybound permanent appears; each turn, day becomes night if the
  // previous turn's active player cast no spells, and night becomes day if they cast two or more.
  dayNightCheck() {
    if (!this.dayNight || !this.lastHist || this.lastHist.activeIndex == null) return;
    const k = this.lastHist.casts.filter((r) => r.p === this.lastHist.activeIndex).length;
    if (this.dayNight === 'day' && k === 0) { this.dayNight = 'night'; this.log('It becomes night.', 'big'); }
    else if (this.dayNight === 'night' && k >= 2) { this.dayNight = 'day'; this.log('It becomes day.', 'big'); }
    this.dayNightSync();
  }
  dayNightSync() {
    for (const c of this.allPerms()) {
      if (this.dayNight === 'night' && c.def.flags?.daybound && !c.frontDef) { const back = this.backFaceDef(c); if (back) { const front = c.def; c.def = back; c.frontDef = front; this.log(`${front.name} transforms into ${back.name}.`); } }
      else if (this.dayNight === 'day' && c.def.flags?.nightbound && c.frontDef) { const back = c.def; c.def = c.frontDef; delete c.frontDef; this.log(`${back.name} transforms into ${c.def.name}.`); }
    }
  }
  applyLevel(card) {
    const base = card.origDef || card.def; if (!base.isLeveler) return;
    const lv = card.counters.level || 0; const band = levelerText(base.oracle, lv);
    const key = band.text + '|' + (band.pt || []).join('/');
    base.levelDefs ||= {};
    if (!base.levelDefs[key]) {
      const d = makeDef({ ...base.sf, oracle_id: (base.sf?.oracle_id || base.name) + ':LV' + lv }, { noLevelScan: true }); d.level = lv;
      if (band.pt) { d.power = band.pt[0]; d.toughness = band.pt[1]; }
      parseAbilities(d); base.levelDefs[key] = d;
    }
    const d = base.levelDefs[key];
    if (d.oracle === base.oracle && !band.pt) { if (card.origDef) { card.def = card.origDef; card.origDef = null; } return; }
    if (!card.origDef) card.origDef = base;
    card.def = d;
  }
  caseDef(def) { // v1.161: the solved Case (its "Solved" part now counts)
    if (!def.solvedDef) { const d = makeDef({ ...def.sf, oracle_id: `${def.sf?.oracle_id || def.name}:solved` }); d.caseBase = def; def.solvedDef = d; }
    return def.solvedDef;
  }
  classDef(def, level) {
    const base = def.classBase || def;
    base.classLevels ||= { 1: base };
    if (!base.classLevels[level]) {
      const sf = { ...base.sf, oracle_id: (base.sf?.oracle_id || base.name) + ':L' + level };
      const d = makeDef(sf); d.classLevel = level; d.isClass = true; d.classBase = base;
      parseAbilities(d);
      base.classLevels[level] = d;
    }
    return base.classLevels[level];
  }
  ciCount(pl) { const ci = new Set(); for (const c of [...pl.command, ...pl.battlefield, ...pl.graveyard, ...pl.exile]) if (c.isCommander) c.def.ci.forEach((k) => ci.add(k)); return ci.size; }
  condMet(pl, c, source, x = 0, ctx = null) {
    switch (c.k) {
      case 'not': return !this.condMet(pl, c.c, source, x, ctx);
      case 'vote': { const v = ctx?.memo?.votes; if (!v) return false; const mine = v[c.opt] || 0; const best = Math.max(0, ...Object.entries(v).filter(([k]) => k !== c.opt).map(([, n]) => n)); return mine > best || (c.orTie && mine === best); } // v1.165: "If death gets more votes (or the vote is tied)"
      // v1.113: "no creatures are on the battlefield", "your opponents control no creatures"; "an opponent has more life than you"; "that player has no cards in hand".
      case 'countPhrase': { const k = this.countFor(pl, c.phrase, source); return (c.min == null || k >= c.min) && (c.max == null || k <= c.max); }
      case 'subjectPT': { const sj = ctx?.subject; return !!sj && sj.zone === 'battlefield' && this.power(sj) === c.p && this.toughness(sj) === c.t; }
      case 'oppMoreLife': return this.opponents(pl).some((o) => o.life > pl.life);
      case 'thatHand': { const who = ctx?.that || ctx?.memo?.that; return !!who && who.hand.length <= (c.max ?? 999) && who.hand.length >= (c.min ?? 0); }
      case 'totalTough': return pl.battlefield.filter((q) => this.isCreature(q)).reduce((n2, q) => n2 + Math.max(0, this.toughness(q)), 0) >= c.min;
      case 'wasCast': return !!source?.flags?.wasCast;
      // ---- v1.158 (js/parts.js) ----
      case 'subjectType': return !!ctx?.subject?.def && this.cardMatchesText(ctx.subject.def, c.what);
      case 'powLeRevealed': { const q = (ctx?.memo?.prev || [])[0]?.perm; return !!q && q.zone === 'battlefield' && this.power(q) <= (ctx?.item?.revealedPow ?? -99); } // Titan's Presence
      case 'tributePaid': return !!source?.flags?.tributePaid;
      case 'resolvedNth': return ctx?.resN === c.n;
      case 'void': return this.th.left.some((r) => !(r.c.types || []).includes('land')) || this.th.casts.some((r) => r.warp);
      case 'spentTotal': return (ctx?.spentN ?? (ctx?.item?.spent || source?.flags?.spent || []).length) >= c.min; // "it" = the spell a cast trigger is about
      case 'spellSpent': return (ctx?.spentN || 0) >= c.min;
      case 'subjectHad': { const sj = (ctx?.memo?.prev || [])[0]?.perm || ctx?.subject; return !!sj && (((sj.zone === 'battlefield' ? sj.counters : sj.lastCounters) || {})[c.kind] || 0) >= c.min; }
      case 'castFromHandTurn': return this.histList('casts', { ctl: pl }).some((r) => r.from === 'hand');
      case 'exiledWas': return (ctx?.memo?.exiled || []).some((q) => q.def && (c.what === 'instant or sorcery' ? q.def.types.includes('instant') || q.def.types.includes('sorcery') : c.what === 'nonland' ? !q.def.isLand : c.what === 'noncreature' ? !q.def.isCreature : q.def.types.includes(c.what)));
      case 'handVs': return c.most ? this.opponents(pl).every((o) => pl.hand.length > o.hand.length) : this.opponents(pl).some((o) => o.hand.length > pl.hand.length);
      case 'itsMv': { const q = (ctx?.memo?.prev || [])[0]?.perm || ctx?.subject; if (!q) return false; const v = q.def.cmc || 0; return v >= (c.min ?? 0) && v <= (c.max ?? 999); }
      case 'sacWas': return (ctx?.memo?.sacLooks || ctx?.sacLooks || []).some((lk) => this.histMatch(lk, c.what));
      case 'attachedPower': { const q = source?.attachedTo; if (q?.zone !== 'battlefield') return false; const v = this.power(q); return v >= (c.min ?? -99) && v <= (c.max ?? 999); }
      case 'discardedTurn': return this.th.toGy.some((r) => r.from === 'hand' && r.owner === pl.index && (!c.what || this.histMatch(r.c, c.what)));
      case 'noMonarch': return !this.monarch;
      case 'allLife': return this.alive.every((q) => q.life <= c.max);
      case 'selfDmgOpp': return !!source && this.histList('damage', { src: source.id }).some((r) => r.toP != null && r.toP !== pl.index);
      case 'putCounterTurn': return pl.putCounterTurn === this.turn;
      case 'notFirst': return this.stats.firstPlayer != null && this.stats.firstPlayer !== pl.index;
      case 'subjectStrictlyBiggest': { const sj = ctx?.subject; if (!sj || sj.zone !== 'battlefield') return false; const pw = this.power(sj); return this.allPerms().every((q) => q === sj || !this.isCreature(q) || this.power(q) < pw); }
      case 'spentAtLeast': return (ctx?.item?.spent || source?.flags?.spent || []).filter((k) => k === c.color).length >= c.n;
      case 'attackPower': return (this.combat?.attackers || []).filter((a) => a.attacker.controller === pl).reduce((n2, a) => n2 + Math.max(0, this.power(a.attacker)), 0) >= c.min;
      // Evolve: the entering creature is bigger in power or toughness.
      case 'increment': { const sp = ctx?.spentN ?? 0; return !!source && source.zone === 'battlefield' && (sp > this.power(source) || sp > this.toughness(source)); } // v1.150
      case 'evolve': { const sj = ctx?.subject; if (!sj || !source || source.zone !== 'battlefield' || sj.zone !== 'battlefield' || !this.isCreature(sj)) return false; return this.power(sj) > this.power(source) || this.toughness(sj) > this.toughness(source); }
      // Training: attacks with another creature with greater power.
      case 'training': return !!source && (this.combat?.attackers || []).some((a) => a.attacker !== source && a.attacker.controller === source.controller && this.power(a.attacker) > this.power(source));
      // Dethrone: the defending player has the most life or is tied for it.
      case 'dethrone': { const d = (this.combat?.attackers || []).find((a) => a.attacker === source); if (!d || d.pw || !d.defender) return false; return d.defender.life >= Math.max(...this.alive.map((q) => q.life)); }
      case 'all': return c.of.every((q) => this.condMet(pl, q, source, x, ctx));
      case 'anyOf': return c.of.some((q) => this.condMet(pl, q, source, x, ctx));
      case 'attackedWithSub': return this.histList('attacks', { ctl: pl }).some((r) => (r.cs || []).some((lk) => this.histMatch(lk, c.sub)));
      case 'enteredSub': return (c.opp ? this.opponents(pl).flatMap((q) => this.histList('entered', { ctl: q, what: c.sub })) : this.histList('entered', { ctl: pl, what: c.sub })).filter((r) => !c.other || r.id !== source?.id).length >= (c.min || 1);
      // ---- v1.115: turn-record conditions ----
      case 'dmgTaken': return (c.opp ? this.opponents(pl) : this.alive).some((q) => this.dmgToPlayerThisTurn(q) >= c.min);
      case 'combatDmgBy': return this.histList('damage', { combat: true, srcWhat: c.what }).some((r) => r.toP != null);
      case 'leftBf': return this.histCount('left', { ctl: pl, what: c.what === 'permanent' ? null : c.what }) > 0;
      case 'oppCast': return this.opponents(pl).some((q) => this.histCount('casts', { ctl: q }) > 0);
      case 'descended': return this.histList('toGy', { owner: pl, what: 'permanent' }).some((r) => !r.c.token);
      case 'sacrificed': return this.histCount('left', { ctl: pl, sac: true, what: c.what === 'permanent' ? null : c.what }) > 0;
      case 'ringBearer': return !!source && source.zone === 'battlefield' && !!source.flags.ringBearer && source.controller === pl;
      case 'ringTempted': return (pl.ringTempts || 0) >= c.min;
      case 'oppExcess': return this.th.damage.some((r) => r.toC != null && r.excess > 0 && r.toCtl != null && r.toCtl !== pl.index);
      case 'selfCombatDmgPlayer': return !!source && this.histList('damage', { src: source.id, combat: true }).some((r) => r.toP != null);
      case 'selfDealt': return !!source && this.histList('damage', { src: source.id }).reduce((a, r) => a + r.n, 0) >= c.min;
      case 'noneAttackedYou': return !(this.combat?.attackers || []).some((a) => a.defender === pl && !a.pw); // v1.162
      case 'spellMutate': return typeof (ctx?.subject || source)?.def?.kw?.mutate === 'string';
      case 'story': this.checkStory(pl); return !!pl.story; // v1.161
      case 'notFighting': return !source || !(this.combat?.attackers || []).some((a) => a.attacker === source || (a.blockers || []).includes(source)); // v1.170
      case 'lostToOpp': return !!this.th.lostToOpp?.[pl.index];
      case 'colorAttacking': return (this.combat?.attackers || []).some((a) => a.attacker.zone === 'battlefield' && this.colorsOf(a.attacker).includes(c.color));
      case 'oppBelowHalf': return this.oppsBelowHalf(pl) > 0; // v1.170
      case 'spellAllColors': return (ctx?.subject?.def?.colors || []).length === 5; // v1.170
      case 'thatNoCommander': return !!ctx?.that?.battlefield && !ctx.that.battlefield.some((p) => p.isCommander); // v1.170
      case 'firstCombat': return (this.combatNo?.turn === this.turn ? this.combatNo.n : 1) <= 1;
      case 'fewerCounters': return (source?.counters?.[c.kind] || 0) < c.n; // v1.170
      case 'devotion2': return this.devotionAny(pl, c.cols) >= c.min;
      case 'prevSub': { const p = (ctx?.memo?.prev || [])[0]?.perm; return !!p && this.hasSubtype(p, c.sub); } // v1.170
      case 'milledWas': return (ctx?.memo?.milled || []).some((q) => q.def.subtypes?.includes(c.what) || q.def.types?.includes(c.what)); // v1.170
      case 'gyUsedTurn': return !!this.th.gyAct?.[pl.index] || this.histList('casts', { ctl: pl }).some((r) => r.from === 'graveyard');
      case 'anyHand': return this.alive.some((q) => q.hand.length <= c.max); // v1.169
      case 'myCombat': return this.activePlayer() === pl && !!this.combat; // v1.168
      case 'thatOpp': return !!ctx?.that && ctx.that !== pl && !ctx.that.lost;
      case 'subjStronger': return !!ctx?.subject && source?.zone === 'battlefield' && this.power(ctx.subject) > this.power(source);
      case 'discardedNonland': return (ctx?.memo?.discardedCards || []).some((q) => !q.def.isLand);
      case 'myMain': return this.activePlayer() === pl && /^main/.test(this.phase); // v1.167
      case 'subjectReal': return !(ctx?.subject || source)?.isToken; // v1.167: "if it isn't a token"
      case 'enteredSelf': return source?.zone === 'battlefield' && source.flags.enteredTurn === this.turn;
      case 'attackedN': return new Set(this.histList('attacks').flatMap((r) => r.ids || [])).size >= c.min;
      case 'creatureCardsToGy': return this.th.toGy.filter((r) => r.c.isCreature && !r.c.token).length >= c.min;
      case 'sourcesDealt': return new Set(this.th.damage.filter((r) => r.srcCtl === pl.index).map((r) => r.src)).size >= c.min;
      case 'cityBlessing': this.checkAscend(pl, source); return !!pl.cityBlessing;
      case 'gift': return !!(ctx?.item?.gift || source?.flags?.gift);
      case 'oppCount': return this.opponents(pl).some((o) => o.battlefield.filter((q) => (/^nonbasic land$/.test(c.what) ? this.isLand(q) && !q.def.supertypes?.includes('basic') : this.cardMatchesText(q.def, c.what))).length >= c.min);
      case 'lifeAboveStart': return pl.life >= (pl.startLife ?? 40) + c.n;
      case 'uniqueName': { const s = ctx?.subject; if (!s) return false; const ctl = s.controller || pl; return !ctl.battlefield.some((q) => q !== s && this.isCreature(q) && q.def.name === s.def.name) && !ctl.graveyard.some((q) => q.def.isCreature && q.def.name === s.def.name); }
      case 'diedThisTurn': return this.histList('died', { ctl: c.any ? null : pl, what: c.what === 'creature' ? null : c.what }).filter((r) => !c.other || r.c.id !== source?.id).length >= (c.min || 1);
      case 'leftGy': return this.th.leftGy.some((r) => r.owner === pl.index && (!c.what || this.histMatch(r.c, c.what)));
      case 'crewedByName': return this.th.crews.some((r) => r.v === source?.id && r.names?.includes(c.name)); // v1.148: Zords
      case 'controlNames': return c.names.every((n) => pl.battlefield.some((q) => q.def.name.toLowerCase() === n)); // v1.136: Titanus
      case 'exiledThisWay': return (ctx?.memo?.exiledN || 0) >= c.min; // v1.136: "If three permanents were exiled this way"
      case 'namedSelf': return !!source && pl.battlefield.filter((q) => q.def.name === source.def.name && (c.what !== 'creature' || this.isCreature(q))).length >= c.min;
      case 'selfAttacking': return !!source && (this.combat?.attackers || []).some((a) => a.attacker === source);
      case 'selfCounters': return !!source && source.zone === 'battlefield' && (source.counters?.[c.kind] || 0) >= c.min;
      case 'castFromHandCrowd': return !!source?.flags?.castFromHand && this.allPerms().filter((q) => q !== source && this.isCreature(q)).length >= c.min;
      case 'thatAttackedYou': { const t = ctx?.that; return !!t && !!t.lastAttack && t.lastAttack.tt === t.turnsTaken && t.lastAttack.opps.includes(pl.id); }
      case 'kindredAtCast': return pl.battlefield.some((q) => q !== source && this.hasSubtype(q, c.subtype)) || pl.hand.some((h) => this.defHasSubtype(h.def, c.subtype, pl));
      case 'notDid': return !this.lastDid;
      case 'selfAttacked': return source?.flags?.attackedTurn === this.turn;
      case 'kicked': return (source?.flags?.kicks || 0) > 0;
      case 'oppDamagedTurn': { const os = new Set(this.opponents(pl).map((q) => q.index)); return this.th.damage.some((r) => r.toP != null && os.has(r.toP)); } // v1.155: Bloodthirst
      case 'kickedWith': return !!source?.flags?.kickedWith?.includes(c.cost); // v1.154
      case 'kickedTwice': return (source?.flags?.kickedWith?.length || source?.flags?.kicks || 0) >= 2;
      case 'castFromGy': return !!ctx?.item?.fromGy; // v1.154: Sevinne's Reclamation
      case 'greatestPowerYours': { const cs = this.allPerms().filter((q) => this.isCreature(q)); if (!cs.length) return false; const top = Math.max(...cs.map((q) => this.power(q))); return cs.some((q) => q.controller === pl && this.power(q) === top); }
      case 'altPaid': return (source?.flags?.altPaid || source?.card?.flags?.altPaid) === c.mode; // v1.131: "if its surge/prowl/spectacle cost was paid"
      case 'escaped': return !!source?.flags?.escaped; // v1.129: "~ escapes with a +1/+1 counter on it"
      case 'notKicked': return !(source?.flags?.kicks > 0);
      case 'level': return (source?.flags?.level || 1) === c.is;
      case 'x': return (c.xc === '@spellSpent' ? ctx?.spentN || 0 : c.xc ? this.countFor(pl, c.xc, source) : x) >= c.min;
      case 'commander': return pl.battlefield.some((p) => p.isCommander);
      case 'myTurn': return this.activePlayer() === pl;
      case 'notMyTurn': return this.activePlayer() !== pl;
      case 'life': return (c.min == null || pl.life >= c.min) && (c.max == null || pl.life <= c.max);
      case 'oppLife': return this.opponents(pl).some((o) => o.life <= c.max); // v1.112 (Bloodghast)
      case 'highestArtifact': { const arts = this.allPerms().filter((q) => this.isType(q, 'artifact')); if (!arts.length) return false; const top = Math.max(...arts.map((q) => q.def.cmc || 0)); return arts.some((q) => q.controller === pl && (q.def.cmc || 0) === top); }
      case 'anyLostLife': return (c.opp ? this.opponents(pl) : this.players).some((q) => (q.lifeLostTurn || 0) >= c.min);
      case 'lostLife': return (pl.lifeLostTurn || 0) >= c.min;
      case 'subjectHadCounters': { const sj = ctx?.subject; return !!sj && Object.values((sj.zone === 'battlefield' ? sj.counters : sj.lastCounters) || {}).some((v) => v > 0); }
      case 'selfHasCounters': return !!source && Object.values(source.counters || {}).some((v) => v > 0);
      case 'completedDungeon': return (pl.dungeonsDone || []).some((n) => !c.name || n.toLowerCase() === c.name.toLowerCase());
      case 'totalPower': return pl.battlefield.filter((q) => this.isCreature(q)).reduce((n, q) => n + Math.max(0, this.power(q)), 0) >= c.min;
      case 'countersAmong': return pl.battlefield.filter((q) => this.isCreature(q) || this.isType(q, 'artifact')).reduce((n, q) => n + Object.values(q.counters || {}).reduce((a, v) => a + (v > 0 ? v : 0), 0), 0) >= c.min;
      case 'topIs': { const top = pl.library[pl.library.length - 1]; return !!top && this.topWhatOk(top.def, c.what.split(/ or /).map((w) => w.trim()).join(' or ') + ' spells'); }
      case 'hand': return c.min != null ? pl.hand.length >= c.min : pl.hand.length <= c.max;
      case 'count': { const ot = `other ${c.what} you control`; if (c.other && source?.zone === 'battlefield' && countRule(ot)) { const k = this.countFor(pl, ot, source); return (c.min == null || k >= 1) && (c.max == null || k <= c.max); } // v1.162: "another creature with power 4 or greater"
        let n = this.countFor(pl, `${c.what} you control`, c.other ? source : null);
        // v1.126: "another Elf" doesn't count this card itself (Thranduil's Company is an Elf).
        if (c.other && source?.zone === 'battlefield' && source.controller === pl && (c.what === 'creature' ? this.isCreature(source) : c.what === 'permanent' || this.cardMatchesText(source.def, c.what))) n--;
        return (c.min == null || n >= (c.other ? 1 : c.min)) && (c.max == null || n <= c.max); }
      case 'gainedLife': return (pl.lifeGainedTurn || 0) >= c.min;
      case 'createdToken': return (pl.tokensCreatedTurn || 0) > 0;
      case 'castNoncreature': return (pl.noncreatureCastTurn || 0) > 0;
      case 'castCount': return this.histCount('casts', { ctl: pl, what: (c.filter || '').replace(/ and /g, ' or ') || null }) >= c.min; // v1.112; v1.115: the turn record (and its spell types)
      case 'attacked': return this.attackersThisTurn(pl).length >= (c.min || 1) || (!c.min && this.histCount('attacks', { ctl: pl }) > 0);
      case 'declareAttackersStep': return this.combat?.step === 'attackers';
      case 'monarch': return this.monarch === pl;
      case 'oppPoison': return this.opponents(pl).some((o) => (o.poison || 0) >= c.min); // v1.133: Corrupted
      case 'castFromHand': return !!source?.flags?.castFromHand; // v1.133: Myojins
      case 'notMonarch': return this.monarch !== pl;
      case 'didIt': return !!this.lastDid;
      case 'wonClash': return !!this.lastClashWon; // v1.132
      case 'controlledPrev': return this.lastBounced?.ctl === pl; // v1.132: "If you controlled that permanent, draw a card." (Boomerang Basics)
      case 'selfPower': return !!source && source.zone === 'battlefield' && this.power(source) >= c.min;
      case 'greatestPower': { const all = this.allPerms().filter((q) => this.isCreature(q)); if (!all.length) return false; const top = Math.max(...all.map((q) => this.power(q))); return pl.battlefield.some((q) => this.isCreature(q) && this.power(q) === top); }
      case 'selfUntapped': return !!source && source.zone === 'battlefield' && !source.tapped;
      case 'noSpellsLastTurn': return !!this.lastHist && this.lastHist.casts.length === 0 && this.turn > 1;
      case 'twoSpellsLastTurn': { const h = this.lastHist; if (!h) return false; const by = {}; for (const r of h.casts) by[r.p] = (by[r.p] || 0) + 1; return Object.values(by).some((v) => v >= 2); }
      case 'selfTapped': return !!source && source.zone === 'battlefield' && !!source.tapped;
      // v1.114: the last coin flip / die roll of this ability; the state of this permanent or the one it's attached to.
      case 'flip': { const f = ctx?.memo?.flip || this.lastFlip; return !!f && (c.won ? f.won > 0 : f.lost > 0); }
      case 'flipsWon': return ((ctx?.memo?.flip || this.lastFlip)?.won || 0) >= c.min;
      case 'dieRange': { const r = ctx?.memo?.dieRoll ?? this.lastRoll?.result; return r != null && r >= c.min && r <= c.max; }
      case 'state': return this.permIs(c.of === 'attached' ? source?.attachedTo : c.of === 'it' && ctx ? (ctx.memo?.prev?.[0]?.perm || ctx.subject || source) : source, c);
      case 'selfCountersAny': return !!source && source.zone === 'battlefield' && Object.values(source.counters || {}).reduce((a, v) => a + (v > 0 ? v : 0), 0) >= c.min;
      case 'selfInGy': return source?.zone === 'graveyard';
      case 'fullParty': return this.partySize(pl) === 4;
      case 'castMain': return this.active === pl && /main/.test(this.phase || '');
      case 'lastExiledType': { const o = this.lastAffected; return !!o && this.cardMatchesText(o.def, c.what); }
      case 'gy': return this.countFor(pl, `${c.what} in your graveyard`) >= c.min;
      case 'behind': return this.opponents(pl).some((o) => o.battlefield.filter((p) => (c.what === 'lands' ? this.isLand(p) : this.isCreature(p))).length > pl.battlefield.filter((p) => (c.what === 'lands' ? this.isLand(p) : this.isCreature(p))).length);
      default: return true;
    }
  }
  // v1.114: "as long as ~ is equipped / tapped / monstrous …", "equipped creature is legendary / a Vampire".
  permIs(p, c) {
    if (!p || p.zone !== 'battlefield') return false;
    const att = (sub) => this.allPerms().filter((a) => a.attachedTo === p && a.def.subtypes.includes(sub));
    const atk = () => (this.combat?.attackers || []).some((a) => a.attacker === p);
    const blk = () => (this.combat?.attackers || []).some((a) => a.blockers?.includes(p));
    switch (c.is) {
      case 'equipped': return att('equipment').length > 0;
      case 'named': return [p.def.name, p.def.frontName].some((n) => String(n || '').toLowerCase() === c.what); // v1.140: Power Sword … Megazord Sword
      case 'enchanted': return att('aura').length > 0;
      case 'modified': return this.isModified(p);
      case 'tapped': return !!p.tapped;
      case 'untapped': return !p.tapped;
      case 'attacking': return atk();
      case 'blocking': return blk();
      case 'attackingOrBlocking': return atk() || blk();
      case 'monstrous': return !!p.flags.monstrous;
      case 'faceDown': return this.isFaceDown(p);
      case 'goaded': return !!this.goader(p);
      case 'renowned': return !!p.flags.renowned;
      case 'counter': return Object.values(p.counters || {}).some((v) => v > 0);
      case 'attachedToCreature': return !!p.attachedTo && p.attachedTo.zone === 'battlefield' && this.isCreature(p.attachedTo);
      case 'auraCount': { const k = att('aura').length; return k >= c.min && k <= c.max; }
      case 'equipCount': return att('equipment').length >= c.min;
      case 'all': return c.list.every((w) => this.permIs(p, { is: w }));
      case 'text': {
        const cols = this.colorsOf(p);
        return c.what.split(' ').every((w) => (w === 'legendary' ? this.isLegend(p) : w === 'creature' ? this.isCreature(p) : COLOR_OF[w] ? cols.includes(COLOR_OF[w]) : w === 'colorless' ? !cols.length : w === 'multicolored' ? cols.length > 1
          : ['artifact', 'enchantment', 'land', 'planeswalker'].includes(w) ? this.isType(p, w) : this.hasSubtype(p, w)));
      }
      default: return false;
    }
  }
  // ---------- v1.114: randomness (coin flips 705, dice 706, "at random"); always the game's seeded rng ----------
  // Flip coins for a player. Krark's Thumb: flip two and ignore one (each Thumb doubles the coins; a win is kept).
  flipCoins(pl, n, source, opts = {}) {
    const thumbs = pl.battlefield.filter((q) => q.def.statics.some((s) => s.kind === 'krarkThumb')).length;
    const res = [];
    for (let i = 0; i < (opts.until ? 50 : n); i++) {
      let w = false; for (let k = 0; k < 2 ** Math.min(thumbs, 4); k++) w = this.rng() < 0.5 || w;
      res.push(w);
      this.queueEvent(w ? 'coinWon' : 'coinLost', { player: pl, subject: source });
      if (opts.until === 'lose' && !w) break;
    }
    const won = res.filter(Boolean).length; const out = { won, lost: res.length - won, results: res };
    this.lastFlip = out;
    pl.flipsTurn = { turn: this.turn, n: (pl.flipsTurn?.turn === this.turn ? pl.flipsTurn.n : 0) + res.length };
    this.log(`${pl.name} flips ${res.length === 1 ? 'a coin' : res.length + ' coins'}${thumbs ? " (Krark's Thumb)" : ''} for ${source?.def?.name || 'an effect'}: ${res.map((w) => (w ? 'win' : 'lose')).join(', ')}.`);
    return out;
  }
  // Roll dice: n dice with this many sides. keep 'high' (ignore the lower roll), otherwise the result is the total.
  // "If you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll" (extraDie).
  rollDice(pl, sides, n, source, opts = {}) {
    const extra = pl.battlefield.reduce((k, q) => k + q.def.statics.filter((s) => s.kind === 'extraDie').length, 0);
    const rolls = []; for (let i = 0; i < n + extra; i++) rolls.push(1 + Math.floor(this.rng() * sides));
    const kept = [...rolls].sort((a, b) => b - a).slice(0, opts.keep === 'high' ? 1 : n);
    const result = kept.reduce((a, v) => a + v, 0) + (opts.add || 0);
    this.lastRoll = { result, rolls: kept, sides };
    this.log(`${pl.name} rolls ${n === 1 ? 'a' : n} d${sides}${extra ? ` (+${extra}, lowest ignored)` : ''} for ${source?.def?.name || 'an effect'}: ${rolls.join(', ')}${kept.length !== rolls.length ? ` → ${kept.join(', ')}` : ''}${opts.add ? ` + ${opts.add}` : ''}${kept.length > 1 || opts.add ? ` = ${result}` : ''}.`);
    kept.forEach((r, i) => this.queueEvent('dieRolled', { player: pl, subject: source, n: r, sides, amount: r, firstOfRoll: i === 0 }));
    return this.lastRoll;
  }
  // Pick k cards at random (discard at random, return a card at random…).
  randomPick(list, k) { const a = [...list]; shuffle(a, this.rng); return a.slice(0, Math.max(0, Math.min(k, a.length))); }
  addCounters(p, kind, n, opts = {}) {
    if (!p || n <= 0) return 0;
    // Replacement effects that change how many counters are put (Hardened Scales, Doubling Season, Primal Vigor…).
    // The permanent's controller orders them, so the "+1"s come first and then the doublings (v1.73).
    const reps = [];
    for (const q of this.alive) for (const src of q.battlefield) for (const s of src.def.statics) {
      if (s.kind !== 'counterMult' || (q !== p.controller && !s.global)) continue;
      if (s.other && src === p) continue; // "another creature you control" (Benevolent Hydra)
      const cre = this.isCreature(p);
      if (s.any) { if (s.creatureOnly && !cre) continue; }
      else if (kind !== 'p1p1' || !(cre || (s.artifacts && p.def.types.includes('artifact')))) continue;
      reps.push(s);
    }
    for (const s of reps) n += s.plus || 0;
    for (const s of reps) n *= s.mult || 1;
    const before = p.counters[kind] || 0;
    p.counters[kind] = before + n;
    if (!opts.quiet && p.zone === 'battlefield') {
      // Shang-Chi: "When the tenth +1/+1 counter is put on ~" (any Nth counter).
      if (kind === 'p1p1') for (const k of [2, 3, 5, 10]) if (before < k && before + n >= k) this.queueEvent('nthCounter', { subject: p, player: p.controller, n: k });
      if (kind !== 'p1p1') for (const t of p.def.triggers) for (const o of t.on || []) if (o.event === 'nthCounter' && o.kind === kind && before < o.n && before + n >= o.n) this.queueEvent('nthCounter', { subject: p, player: p.controller, n: o.n, kind }); // v1.154
      // Captain Marvel: "Whenever you put one or more counters on another creature" (you = the controller of the effect).
      if (this.isCreature(p)) { const by = opts.by || this.effCtl || p.controller; if (by) by.putCounterTurn = this.turn; }
      if (this.isCreature(p)) this.queueEvent('counterAny', { subject: p, player: opts.by || this.effCtl || p.controller, kind, amount: n });
    }
    if (kind === 'p1p1' && !opts.quiet && p.zone === 'battlefield' && this.isCreature(p)) this.queueEvent('countersPut', { subject: p, player: p.controller, amount: n });
    return n;
  }
  // Events raised in the middle of something synchronous (damage, counters, tapping) fire once it finishes.
  queueEvent(ev, ctx) {
    // How many times a permanent became tapped this turn (Captain America, Living Legend: "the first time").
    if (ev === 'tapped' && ctx?.subject) { const f = ctx.subject.flags; if (f.tapTurn !== this.turn) { f.tapTurn = this.turn; f.tapN = 0; } ctx.tapN = ++f.tapN; }
    if (ctx && ctx.batch === undefined) ctx.batch = this.curBatch ||= (this.batchSeq = (this.batchSeq || 0) + 1); // v1.158: events that happen together
    if (ctx && ctx.cause === undefined) ctx.cause = this.curCause || null; (this.pendingEv ||= []).push([ev, ctx]); }
  async flushEvents() { for (const z of this.lostCurses?.splice(0) || []) if (!z.src.controller?.lost && !this.over) for (const tr of z.src.def.triggers) if (tr.on.some((o) => o.event === 'enchantedLost')) { z.src.counters.spite = z.x; this.log(`${z.src.def.name} triggers.`); await this.runEffects(tr.effects, { source: z.src, controller: z.src.controller, targets: [] }); }
    await this.flushEvents0(); if (this.madnessQ?.length && !this._flushing) await this.madnessStep(); if (this.miracleQ?.length && !this._flushing) await this.miracleStep(); }
  // v1.159: Dredge (702.52) — instead of drawing, mill N and return the card with dredge N from your graveyard to your hand.
  // It isn't a draw, so draw triggers don't happen. Only with at least N cards in the library (702.52b).
  dredgeOf(pl, c) {
    let n = c.def.kw?.dredge || 0;
    for (const q of pl.battlefield) for (const st of q.def.statics) if (st.kind === 'grantDredge' && this.wordFilter(c.def, st.filter)) n = n ? Math.min(n, st.n) : st.n;
    return n;
  }
  async dredgeInstead(pl) {
    const cands = pl.graveyard.filter((c) => { const n = this.dredgeOf(pl, c); return n > 0 && pl.library.length >= n; }); if (!cands.length) return false;
    let pick;
    if (pl.isAI) { // the AI dredges a spell it can use soon, or a land when it's short of them, while its library is still big
      const lands = pl.battlefield.filter((c) => this.isLand(c)).length;
      pick = this.dredgeTurn === `${this.turn}:${pl.index}` ? null : cands.filter((c) => pl.library.length >= 25 + this.dredgeOf(pl, c) && (c.def.isLand ? lands < 5 : (c.def.cmc || 0) <= lands + 1)).sort((a, b) => (b.def.cmc || 0) - (a.def.cmc || 0))[0];
      if (pick) this.dredgeTurn = `${this.turn}:${pl.index}`;
    } else [pick] = await pl.ctrl.chooseCards(this, pl, { title: 'Dredge instead of drawing? Pick a card to return to your hand (none = draw normally)', cards: cands, min: 0, max: 1, purpose: 'dredge' }) || [];
    if (!pick) return false;
    const n = this.dredgeOf(pl, pick); this.log(`${pl.name} dredges ${pick.def.name}: mills ${n} instead of drawing.`);
    for (let i = 0; i < n && pl.library.length; i++) { const c = pl.library.pop(); this.put(c, pl, 'graveyard'); }
    if (pick.zone === 'graveyard') await this.moveCard(pick, 'hand');
    return true;
  }
  // "nonland", "land", "instant and sorcery" cards — either type counts.
  wordFilter(def, f) { return f === 'nonland' ? !def.isLand : String(f).split(/ and | or /).some((w) => this.cardMatchesText(def, w)); }
  // v1.159: Miracle (702.94) — the first card you draw in a turn may be cast right away for its miracle cost.
  miracleCost(pl, c) {
    if (typeof c.def.kw?.miracle === 'string') return c.def.kw.miracle.toUpperCase();
    for (const q of pl.battlefield) for (const st of q.def.statics) if (st.kind === 'grantMiracle' && !c.def.isLand && this.wordFilter(c.def, st.filter)) {
      if (st.cost) return st.cost.toUpperCase();
      const mc = c.def.sf?.mana_cost || c.def.manaCostStr || ''; const g = /\{(\d+)\}/.exec(mc); const left = g ? Math.max(0, +g[1] - st.reduce) : 0;
      return g ? mc.replace(g[0], left ? `{${left}}` : '') || '{0}' : mc;
    }
    return null;
  }
  async miracleStep() {
    while (this.miracleQ?.length && !this.over) {
      const [pl, c] = this.miracleQ.shift(); const mc = this.miracleCost(pl, c); if (!mc || c.zone !== 'hand' || pl.lost || !pl.hand.includes(c)) continue;
      const cost = this.castCost(c, { flashback: 'miracle' }); if (!this.canAfford(pl, cost.cost, cost.extra, cost.cost.X && pl.isAI ? 1 : 0) || !this.castHasTargets(pl, c, 'miracle')) continue;
      if (pl.isAI) { const s = pl.ctrl.scoreAction?.(this, pl, { type: 'cast', card: c, flashback: 'miracle' }); if (s != null && s <= 0) continue; }
      else if (!(await pl.ctrl.yesNo(this, pl, `Miracle: you drew ${c.def.name}. Reveal it and cast it for ${mc}?`, c))) continue;
      this.log(`${pl.name} reveals ${c.def.name} (miracle).`); await this.castSpell(pl, c, { flashback: 'miracle' });
    }
  }
  madnessOf(c) { // v1.171: Falkenrath Gorger gives it to your Vampire creature cards
    if (typeof c.def.kw?.madness === 'string') return c.def.kw.madness;
    return c.def.isCreature && c.owner && this.defHasSubtype(c.def, 'vampire', c.owner) && c.owner.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'vampMadness')) ? c.def.manaCost || c.def.sf?.mana_cost || null : null;
  }
  async madnessStep() {
    while (this.madnessQ?.length && !this.over) {
      const c = this.madnessQ.shift(); const pl = c.owner; if (c.zone !== 'exile' || pl.lost) continue;
      const mc = this.madnessOf(c) || c.def.kw?.madness || c.def.manaCost || c.def.sf?.mana_cost; const ex = this.altExtras(mc); let done = false;
      if (this.canAfford(pl, parseCost(ex.mana)) && pl.life > ex.life && this.castHasTargets(pl, c, 'madness') && (pl.isAI ? !ex.life || pl.life > ex.life + 10 : await pl.ctrl.yesNo(this, pl, `Madness: cast ${c.def.name} for ${c.def.kw.madness.toUpperCase()}?`, c))) {
        done = await this.castSpell(pl, c, { flashback: 'madness' }); if (done && ex.life) this.loseLife(pl, ex.life, c, true);
      }
      if (!done && c.zone === 'exile') { await this.moveCard(c, 'graveyard'); this.log(`${c.def.name} goes to the graveyard (madness not used).`); }
    }
  }
  async flushEvents0() {
    if (this._flushing) return; this._flushing = true;
    try { for (let i = 0; this.pendingEv?.length && (i < 200 || (this.loop && !this.loop.stopped)) && !this.over; i++) { const [ev, ctx] = this.pendingEv.shift(); this.curBatch = null; await this.fireTriggers(ev, ctx); } } finally { this._flushing = false; if (!this.triggerDepth) this.endLoop(); }
  }
  // Token doublers (Parallel Lives, Doubling Season, Mondrak, Ojer Taq, Primal Vigor…).
  tokenCount(owner, e, n) {
    let k = n; const creature = !e.kind || e.kind === 'walker';
    for (const q of this.alive) for (const src of q.battlefield) for (const s of src.def.statics) {
      if (s.kind === 'tokenMult' && (s.anyone || q === owner) && (!s.creatureOnly || creature)) k *= s.mult;
    }
    return Math.min(k, 120);
  }
  keywords(p) {
    if (p.temp?.some((t) => t.keywords?.includes('noabilities'))) { const s = new Set(); for (const t of p.temp) (t.keywords || []).forEach((k) => k !== 'noabilities' && s.add(k)); return s; }
    const sm = this.staticMods(p); const s = new Set(p.def.keywords); for (const k of sm.kw) s.add(k);
    if (sm.lose) for (const k of sm.lose) if (!(p.temp || []).some((t) => (t.keywords || []).includes(k))) s.delete(k); // v1.114 (a later "gains flying" still wins)
    if (s.has('prot:@chosen')) { s.delete('prot:@chosen'); if (p.flags?.chosenColor) s.add(`prot:${p.flags.chosenColor}`); } // v1.168: Voice of All
    if (p.flags?.riotHaste) s.add('haste');
    // Arcane Lighthouse: creatures this player's opponents control lose hexproof and shroud this turn.
    if ((s.has('hexproof') || s.has('shroud')) && p.controller && this.opponents(p.controller).some((o) => o.lighthouseTurn === this.turn)) { s.delete('hexproof'); s.delete('shroud'); }
    if (p.def.subtypes?.includes('equipment')) { // v1.126: Shield of Kaldra — "Equipment named …, ~, and … have indestructible"
      const nm = p.def.name.toLowerCase();
      for (const q of this.allPerms()) for (const st of q.def.statics) if (st.kind === 'namedKw' && (st.sub === 'permanent' || (st.sub === 'equipment' ? p.def.subtypes?.includes('equipment') : st.sub === 'creature' ? this.isCreature(p) : p.def.types?.includes(st.sub))) && st.names.some((n) => (n === '~' ? q.def.name.toLowerCase() : n) === nm)) st.keywords.forEach((k) => s.add(k));
    }
    if (p.flags?.loseKw?.turn === this.turn) for (const k of p.flags.loseKw.kws) s.delete(k); // v1.126: Shadowspear
    if (p.flags?.losesFlyingFrom && this.allPerms().some((a) => a.id === p.flags.losesFlyingFrom && a.attachedTo === p)) s.delete('flying'); // Earthbind (v1.123)
    if (p.flags?.wallWhile) s.add('defender'); // Welcome to . . . (v1.128)
    if (p.flags?.suspendHaste && p.controller === p.owner) s.add('haste');
    if (p.flags?.blitzed) s.add('haste'); // v1.161: Blitz
    if (p.flags?.hasteTurn === this.turn) s.add('haste'); // cast from suspend: haste while its owner controls it
    for (const st of p.def.statics) if (st.kind === 'selfKwIf') {
      const on = st.when === "it's untapped" ? !p.tapped : st.when === "it's tapped" ? p.tapped : st.when === "it's your turn" ? this.activePlayer() === p.controller : st.when === "it's not your turn" ? this.activePlayer() !== p.controller : (this.combat?.attackers || []).some((a) => a.attacker === p);
      if (on) st.keywords.forEach((k) => s.add(k));
    }
    return s;
  }
  hasKw(p, k) { return this.keywords(p).has(k); }
  // v1.126: land drops this turn, plus "As long as …, you may play an additional land" (Thranduil's Company) while its condition holds.
  landCap(pl) { if (pl.noLandsTurn === this.turn) return 0; return pl.landLimit + pl.battlefield.reduce((n, c) => n + c.def.statics.filter((st) => st.kind === 'extraLand' && st.cond && (() => { try { return this.condMet(pl, st.cond, c, 0); } catch { return false; } })()).length, 0); }

  // Ability tokens (v1.116): keywords a player adds by hand from a card's Manual adjustments. They're stored as temp
  // effects, so saves, online play, "loses all abilities" and leaving the battlefield treat them like any granted keyword.
  // "Until end of turn" ones go away in cleanup; ones that stay are kept (until: 'manual') until removed or the card leaves.
  manualKeywords(p) { return (p.temp || []).filter((t) => t.manualKw).map((t) => ({ kw: t.keywords[0], eot: !t.until })); }
  addManualKeyword(p, kw, eot = true) {
    if (!p || p.zone !== 'battlefield' || this.manualKeywords(p).some((m) => m.kw === kw)) return false;
    p.temp.push({ p: 0, t: 0, keywords: [kw], manualKw: true, ...(eot ? {} : { until: 'manual' }) });
    this.log(`(Manual) ${p.def.name} gains ${kwLabel(kw)}${eot ? ' until end of turn' : ''}.`);
    return true;
  }
  removeManualKeyword(p, kw) {
    const before = p.temp.length;
    p.temp = p.temp.filter((t) => !(t.manualKw && t.keywords[0] === kw));
    if (p.temp.length === before) return false;
    this.log(`(Manual) ${p.def.name} loses the ${kwLabel(kw)} token.`);
    return true;
  }

  // ---------- zones ----------
  put(card, pl, zone, top = true) {
    // v1.132: a transformed card (a disturbed spell) that goes anywhere but the battlefield or the stack is its front face again;
    // "If ~ would be put into a graveyard from anywhere, exile it instead."
    if (zone === 'graveyard' && card.def?.flags?.gyToExile) { zone = 'exile'; pl = card.owner || pl; this.log(`${card.def.name} is exiled instead.`); }
    if (card.frontDef && zone !== 'battlefield' && zone !== 'stack' && card.zone !== 'battlefield') { card.def = card.frontDef; delete card.frontDef; }
    // Opposition Agent (v1.122): a card found in a search (tutors move cards with remove + put) is exiled for the Agent's controller.
    if (zone !== 'library' && zone !== 'exile' && this.oaPick?.ids.has(card.id)) { const by = this.oaPick.by; this.oaPick.ids.delete(card.id); zone = 'exile'; pl = card.owner || pl; card.flags.playBy = by; card.flags.playUntil = 1e9; this.log?.(`Opposition Agent: ${card.def.name} is exiled; ${by.name} may play it.`); }
    if (zone === 'exile' && !card.isToken && (card.zone === 'library' || card.zone === 'graveyard') && this.alive?.some((q) => q.battlefield.some((c) => c.def.triggers.some((t) => t.on?.some((o) => o.event === 'exiledFromLG'))))) this.queueEvent('exiledFromLG', { player: card.owner || pl, subject: card }); // v1.169: Laelia
    if (zone === 'graveyard' && card.zone !== 'battlefield') card.diedTurn = null; // only a card put there from the battlefield counts as "put there from the battlefield this turn"
    if (zone === 'graveyard' && card.def && this.hist) this.th.toGy.push({ c: this.lookOf({ ...card, zone: null }), owner: (card.owner || pl).index, from: card.zone || null }); // v1.115
    card.wasFaceDown = this.isFaceDown(card) && card.zone === 'battlefield'; // v1.156: it had no abilities, so its own "when ~ dies" doesn't happen (603.10)
    if (card.permDef && zone !== 'battlefield') { if (card.def.sf?.faceDown) this.log(`The face-down card was ${card.permDef.name}.`); card.def = card.permDef; delete card.permDef; } // v1.155: becomePerm ends when it leaves
    const fromZone0 = card.zone; card.zone = zone; card.zoneOwner = pl;
    if (zone === 'library' && !top) pl.library.unshift(card); else pl[zone].push(card);
    // The Gitrog Monster: one "land cards put into your graveyard" event per batch (v1.43).
    // v1.112: one event per card put into a graveyard from anywhere (Skola Grovedancer, Vulturous Zombie), only when something listens.
    if (zone === 'graveyard' && card.def && this.alive?.some((q) => [...q.battlefield, ...q.graveyard].some((c) => c.def.triggers.some((t) => t.on?.some((o) => o.event === 'cardToGy'))))) this.queueEvent('cardToGy', { player: pl, subject: card, from: fromZone0 });
    if (zone === 'graveyard' && card.def?.isLand && this.alive?.some((q) => q.battlefield.some((c) => c.def.triggers.some((t) => t.on?.some((o) => o.event === 'landToGy')))) && !(this.pendingEv || []).some(([ev, c2]) => ev === 'landToGy' && c2.player === pl)) this.queueEvent('landToGy', { first: this.th.toGy.filter((r) => r.owner === pl.index && r.c.isLand).length === 1, player: pl, subject: card });
  }
  remove(card) {
    if (!card.zoneOwner) return;
    // "If a (creature) card left your graveyard this turn" (Syrix, Relic Retriever)
    if (card.zone === 'graveyard') (this.th.leftGy ||= []).push({ owner: card.zoneOwner.index, c: this.lookOf({ ...card, zone: null }) }); // v1.115: turn record
    if (card.zone === 'graveyard' && this.alive?.some((q) => q.battlefield.some((c) => c.def.triggers.some((t) => t.on?.some((o) => o.event === 'cardLeftGy'))))) { const mate = (this.pendingEv || []).find(([ev, c2]) => ev === 'cardLeftGy' && c2.player === card.zoneOwner)?.[1].subject; card.leftGroup = mate?.leftGroup || []; card.leftGroup.push(card.id); this.queueEvent('cardLeftGy', { player: card.zoneOwner, subject: card }); } // v1.154: Syr Konrad; v1.169: the cards that left together
    const arr = card.zoneOwner[card.zone];
    if (!Array.isArray(arr)) return;
    const i = arr.indexOf(card); if (i >= 0) arr.splice(i, 1);
  }

  async moveCard(card, zone, opts = {}) {
    if (card.zone === 'battlefield' && (card.flags?.mstack || card.def.sf?.changedBy || card.cloneOf || card.def.station?.at || card.def.anchor?.word)) card.lastLeftDef = card.def; // v1.162: its triggers as it left (603.10)
    if (card.zone !== 'battlefield' || !card.flags?.mstack) return this.moveCard0(card, zone, opts);
    const comps = this.mergedCards(card); card.isCommander = !!card.flags.baseCmd; delete card.flags.mstack; // Mutate: every card of the pile goes to the same place
    await this.moveCard0(card, zone, opts);
    const to = ['graveyard', 'exile', 'hand', 'library'].includes(card.zone) ? card.zone : zone === 'battlefield' ? 'graveyard' : zone;
    for (const c of comps) { this.log(`${c.def.name} (merged) goes along.`); await this.moveCard0(c, to, to === 'library' ? { top: opts.top } : {}); }
  }
  async moveCard0(card, zone, opts = {}) {
    const from = card.zone;
    const onBf = from === 'battlefield';
    const wasCreature = onBf && this.isCreature(card);
    const controller = card.controller;
    const atts = onBf ? this.allPerms().filter((a) => a.attachedTo === card) : [];
    if (onBf && zone === 'graveyard' && card.def.flags?.gyToExile) { this.log(`${card.def.name} is exiled instead.`); zone = 'exile'; } // v1.132: a disturbed back face
    if (onBf && card.flags.exileIfLeaves && zone !== 'exile') { this.log(`${card.def.name} is exiled instead.`); zone = 'exile'; }
    if (onBf && zone === 'graveyard' && this.isCreature(card) && card.flags.dmgBy?.turn === this.turn && this.allPerms().some((q) => card.flags.dmgBy.ids.includes(q.id) && q.def.statics.some((st) => st.kind === 'exileDamagedBySelf'))) { this.log(`${card.def.name} is exiled instead of dying.`); zone = 'exile'; } // v1.132: Frostwielder
    else if (onBf && zone === 'graveyard' && wasCreature && !card.isToken && (card.def.statics.some((st) => st.kind === 'exileSelfDying') || this.allPerms().some((q) => q !== card && q.controller !== controller && q.def.statics.some((st) => st.kind === 'exileOppDying')) || this.exileDyingTurn === this.turn)) { this.log(`${card.def.name} is exiled instead of dying.`); zone = 'exile'; } // v1.133: Gloomshrieker, Misery's Shadow, Flaying Tendrils
    else if (onBf && zone === 'graveyard' && card.flags.exileIfDiesTurn === this.turn && this.isCreature(card)) { this.log(`${card.def.name} is exiled instead of dying.`); zone = 'exile'; }
    // Progenitus: shuffled into its owner's library instead of going to a graveyard from anywhere.
    if (zone === 'graveyard' && card.def.statics?.some((st) => st.kind === 'shuffleInsteadOfGy')) { this.log(`${card.def.name} is revealed and shuffled into ${card.owner.name}'s library instead.`); zone = 'library'; opts = { ...opts, shuffleAfter: true }; }
    if (zone === 'battlefield' && !onBf && card.def.statics?.some((st) => st.kind === 'enterOpp')) { const ctl = opts.controller || card.controller || card.owner; const os = this.opponents(ctl); if (os.length) { const o = ctl.isAI || os.length === 1 ? [...os].sort((a2, b2) => b2.life - a2.life)[0] : (await ctl.ctrl.pickPlayer(`${card.def.name}: which opponent controls it?`, os, card)) || os[0]; opts = { ...opts, controller: o }; this.log(`${card.def.name} enters under ${o.name}'s control.`); } } // v1.170: Xantcha
    // Phantasmal Terrain (v1.123): "As ~ enters, choose a basic land type."
    if (zone === 'battlefield' && !onBf && card.def.flags?.chooseLandType && !card.flags.chosenType) { const ctl = opts.controller || card.controller || card.owner; const TYPES = ['plains', 'island', 'swamp', 'mountain', 'forest']; const COLS = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G' };
      const opp = this.opponents(ctl)[0]; const oci = new Set(opp?.command?.flatMap((c) => c.def.ci || []) || []);
      card.flags.chosenType = ctl.isAI ? (TYPES.find((t) => !oci.has(COLS[t])) || 'island') : ((await ctl.ctrl.chooseModes(this, ctl, TYPES.map((t) => ({ text: t[0].toUpperCase() + t.slice(1), effects: [], t })), 1, card))?.[0]?.t || 'island');
      this.log(`${card.def.name}: ${card.flags.chosenType} is chosen.`); }
    if (zone === 'battlefield' && !onBf && card.def.statics?.some((st) => st.kind === 'mustBePaid') && !(card.flags.wasPaid)) { this.log(`${card.def.name} is exiled instead (no mana was spent to cast it).`); zone = 'exile'; } // v1.170: Primeval Spawn
    // Clone / Copy Artifact (v1.123): "You may have ~ enter as a copy of any creature (artifact) on the battlefield."
    if (zone === 'battlefield' && !onBf && card.def.statics?.some((st) => st.kind === 'cloneEnter')) {
      const st = card.def.statics.find((x) => x.kind === 'cloneEnter'); const ctl = opts.controller || card.controller || card.owner;
      const pool = st.what === 'gyDied' ? ctl.graveyard.filter((q) => q.def.isCreature && q.def.sf && this.th.left.some((r) => r.c.id === q.id && r.to === 'graveyard')) : st.what === 'mimeoplasm' ? this.players.flatMap((q) => q.graveyard).filter((q) => q !== card && q.def.isCreature && q.def.sf) : this.allPerms().filter((q) => q !== card && q.def.sf && (st.what === 'equipment' ? q.def.subtypes.includes('equipment') : st.what === 'artifact' ? q.def.types.includes('artifact') : st.what === 'artifact or creature' ? q.def.types.includes('artifact') || this.isCreature(q) : this.isCreature(q)));
      const pick = !pool.length ? null : ctl.isAI ? [...pool].sort((x1, x2) => (x2.def.cmc || 0) - (x1.def.cmc || 0))[0] : (await ctl.ctrl.chooseCards(this, ctl, { title: `${card.def.name}: enter as a copy of…`, cards: pool, min: 0, max: 1, purpose: 'target' }))[0];
      if (st.what === 'mimeoplasm') { // v1.168: a copy of one, with counters equal to the power of the other
        const rest = pool.filter((q) => q !== pick); const other = !pick || !rest.length ? null : ctl.isAI ? [...rest].sort((x1, x2) => (parseInt(x2.def.power, 10) || 0) - (parseInt(x1.def.power, 10) || 0))[0] : (await ctl.ctrl.chooseCards(this, ctl, { title: `${card.def.name}: exile which other card? You get +1/+1 counters equal to its power.`, cards: rest, min: 0, max: 1, purpose: 'target', source: card }))[0];
        if (pick && other) { const k = Math.max(0, parseInt(other.def.power, 10) || 0); for (const q of [pick, other]) { this.remove(q); this.put(q, q.owner, 'exile'); } card.cloneOf = card.def; card.def = makeDef({ ...pick.def.sf }); opts = { ...opts, p1p1: (opts.p1p1 || 0) + k }; card.flags.mimeo = k; this.log(`${card.cloneOf.name} enters as a copy of ${pick.def.name} with ${k} more +1/+1 counters (${other.def.name}).`); }
      } else if (pick && st.except) { const nm = card.def.name; const { keepName, ...ex } = st.except; const sf = this.exceptSf(pick.def.sf, ex); if (keepName) sf.name = nm; card.cloneOf = card.def; card.def = makeDef(sf); if (st.eot) opts = { ...opts, eotCopy: this.turn }; this.log(`${nm} enters as a copy of ${pick.def.name}${st.eot ? ' until end of turn' : ''}.`);
      } else if (pick) { const sf = { ...pick.def.sf }; if (st.addType && !new RegExp(st.addType, 'i').test(sf.type_line || '')) sf.type_line = String(sf.type_line || '').replace(/^((?:Legendary )?)/, `$1${st.addType[0].toUpperCase() + st.addType.slice(1)} `); const nd = makeDef(sf); card.cloneOf = card.def; card.def = nd; this.log(`${card.def.name} enters as a copy of ${pick.def.name}.`); }
    }
    // Opposition Agent (v1.122): a card found in a search is exiled instead; the Agent's controller may play it.
    if (from === 'library' && zone !== 'library' && this.oaPick?.ids.has(card.id)) { const by = this.oaPick.by; this.oaPick.ids.delete(card.id); zone = 'exile'; opts = { ...opts, controller: undefined }; this.log(`Opposition Agent: ${card.def.name} is exiled; ${by.name} may play it.`); card.flags.playBy = by; card.flags.playUntil = 1e9; }
    // Finality counter (v1.128): if it would die, exile it instead.
    if (zone === 'graveyard' && card.zone === 'battlefield' && card.counters?.finality) { zone = 'exile'; this.log(`${card.def.name} is exiled instead (finality counter).`); }
    // v1.122: Yawgmoth's Will (this turn) and Necrodominance (always): your cards are exiled instead of going to your graveyard.
    if (zone === 'graveyard' && card.owner && (card.owner.yawgTurn === this.turn || card.owner.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'gyToExileYours')))) { zone = 'exile'; this.log(`${card.def.name} is exiled instead.`); }
    // v1.122: Dauthi Voidwalker — an opponent's cards are exiled with a void counter instead.
    if (zone === 'graveyard' && card.owner && !card.isToken && this.opponents(card.owner).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'voidExile')))) { zone = 'exile'; card.flags.voidCounter = true; this.log(`${card.def.name} is exiled with a void counter instead.`); }
    // v1.122: Mox Diamond / Lake of the Dead — discard a land / sacrifice a Swamp, or it goes to the graveyard instead.
    if (zone === 'battlefield' && !onBf && !card.isToken && card.def.statics?.some((st) => st.kind === 'etbOrElse')) {
      const st = card.def.statics.find((x) => x.kind === 'etbOrElse'); const ctl = opts.controller || card.controller || card.owner;
      const opts2 = st.act === 'discard' ? ctl.hand.filter((c) => c !== card && c.def.isLand && this.cardMatchesText(c.def, st.what)) : ctl.battlefield.filter((c) => this.hasSubtype(c, st.what) || this.cardMatchesText(c.def, st.what));
      const pick = !opts2.length ? null : ctl.isAI ? [...opts2].sort((x1, x2) => (x1.tapped ? -1 : 0) - (x2.tapped ? -1 : 0))[0] : (await ctl.ctrl.chooseCards(this, ctl, { title: `${card.def.name}: ${st.act === 'discard' ? 'discard' : 'sacrifice'} a ${st.what}, or it goes to the graveyard`, cards: opts2, min: 0, max: 1, purpose: st.act === 'discard' ? 'discard' : 'sacrifice' }))[0];
      if (pick) { if (st.act === 'discard') await this.moveCard(pick, 'graveyard'); else await this.sacrifice(pick); this.log(`${ctl.name} ${st.act === 'discard' ? 'discards' : 'sacrifices'} ${pick.def.name} for ${card.def.name}.`); }
      else { this.log(`${card.def.name} goes to the graveyard instead.`); zone = 'graveyard'; }
    }
    // Valgavoth: a card its controller didn't control going to an opponent's graveyard is exiled instead (playable later).
    if (zone === 'graveyard' && !card.isToken && card.owner) for (const o of this.alive) {
      if (o === card.owner || !this.opponents(o).includes(card.owner) || ((onBf || from === 'stack') && controller === o)) continue;
      const v = o.battlefield.find((q) => q.def.statics.some((st) => st.kind === 'valgavoth'));
      if (v) { zone = 'exile'; (this.valgaExiled ||= {})[card.id] = v.id; this.log(`${card.def.name} is exiled instead (${v.def.name}).`); break; }
    }
    // Kalitas: an opponent's nontoken creature that would die is exiled instead, and Kalitas's controller gets a token.
    let kalitas = null;
    if (zone === 'graveyard' && onBf && wasCreature && !card.isToken) for (const o of this.opponents(controller)) { const q = o.battlefield.find((q2) => q2.def.statics.some((x2) => x2.kind === 'exileInsteadDie')); const st = q?.def.statics.find((x2) => x2.kind === 'exileInsteadDie'); if (st) { kalitas = [o, st, q]; zone = 'exile'; break; } }
    // v1.156: Madness (702.35) — discarded into exile; then its owner may cast it for its madness cost, or it goes to the graveyard.
    const mad = from === 'hand' && zone === 'graveyard' && !card.isToken && !!this.madnessOf(card);
    if (mad) { zone = 'exile'; (this.madnessQ ||= []).push(card); }
    if (from === 'hand' && (zone === 'graveyard' || mad) && card.owner) { const mate = (this.pendingEv || []).find(([ev, c2]) => ev === 'discarded' && c2.player === card.owner)?.[1].subject; card.discGroup = mate?.discGroup || []; card.discGroup.push(card.id); } // v1.169
    if (from === 'hand' && (zone === 'graveyard' || mad) && card.owner) this.queueEvent('discarded', { subject: card, player: card.owner, by: this.effCtl || null }); // v1.112: a card going from hand to the graveyard is discarded
    card.lastIs = onBf ? ['enchanted', 'equipped', 'modified', 'attacking', 'blocking', 'goaded', 'tapped', 'faceDown', 'renowned'].filter((w) => this.permIs(card, { is: w })) : null; // v1.158: "whenever an equipped creature you control dies"
    const had = { p1p1: card.counters.p1p1 || 0, m1m1: card.counters.m1m1 || 0, power: onBf && wasCreature ? this.power(card) : 0, tough: onBf && wasCreature ? this.toughness(card) : 0, flags: { ...card.flags } };
    const kw = onBf ? this.keywords(card) : null;
    // v1.115: turn record — what left the battlefield (last-known types, its controller, where it went); a token going to a
    // graveyard is put there for a moment (rule 111.7), so it counts as "put into a graveyard" too.
    if (onBf) { const lk = this.lookOf(card); this.th.left.push({ c: lk, ctl: controller.index, owner: card.owner?.index ?? controller.index, to: zone, sac: !!opts.sac, dmgBy: card.flags.dmgBy?.turn === this.turn ? [...card.flags.dmgBy.ids] : [] }); if (card.isToken && zone === 'graveyard') this.th.toGy.push({ c: lk, owner: card.owner?.index ?? controller.index, from: 'battlefield' }); }
    if (onBf) this.leaveBattlefield(card);
    this.remove(card);
    if (card.isToken && zone !== 'battlefield') {
      card.zone = 'gone'; this.io.update();
      if (onBf) await this.afterLeave(card, controller, zone, { wasCreature, atts, had, kw });
      return;
    }
    let dest = zone; const pl = zone === 'battlefield' ? (opts.controller || card.owner) : card.owner;
    // Commander replacement: its owner may put it in the command zone instead.
    // A card that comes straight back (exile it, then return it transformed) stays in exile: its owner always declines.
    if (card.isCommander && !opts.returnsAtOnce && ['graveyard', 'exile', 'hand', 'library'].includes(zone) && from !== 'command') {
      // A commander returned to its owner's hand stays there by default (recasting it from hand has no commander tax —
      // Acererak relies on this, v1.71); with automatic moves off, a human player is asked.
      const toCz = zone === 'hand' ? (!card.owner.isAI && !this.settings.autoCommandZone && card.owner.ctrl?.commanderToCommandZone ? await card.owner.ctrl.commanderToCommandZone(this, card, zone) : false)
        : this.settings.autoCommandZone || !card.owner.ctrl?.commanderToCommandZone ? true : await card.owner.ctrl.commanderToCommandZone(this, card, zone);
      if (toCz) dest = 'command';
    }
    // Reset object state when it changes zones.
    if (onBf) { card.lastCounters = { ...card.counters }; card.leftTurn = this.turn; card.diedTurn = zone === 'graveyard' ? this.turn : null; }
    const keepFlags = onBf && zone === 'graveyard' && card.flags.returnOnDeath === this.turn;
    if (onBf && zone !== 'battlefield' && card.frontDef) { card.def = card.frontDef; delete card.frontDef; }
    if (onBf && zone !== 'battlefield' && card.def.caseSolved) card.def = card.def.caseBase || makeDef({ ...card.def.sf, oracle_id: String(card.def.sf.oracle_id).replace(/:solved$/, '') }); // v1.161: a Case starts over
    if (onBf && zone !== 'battlefield' && card.def.classBase) card.def = card.def.classBase; // v1.161: a Class starts over at level 1
    if (onBf && zone !== 'battlefield') { if (card.origDefTemp) { card.def = card.origDefTemp; delete card.origDefTemp; } if (card.origDef) { card.def = card.origDef; delete card.origDef; } }
    if (card.origDef) { card.def = card.origDef; card.origDef = null; } // Irma stops being a copy
    if (onBf) card.lastPermTrigs = card.flags.permTrigs || null; // v1.170
    if (onBf) card.lastParagon = !!card.flags.paragon;
    if (onBf) card.lastBlitzed = !!card.flags.blitzed; // v1.161: "When this creature dies, draw a card" (Blitz, Jaxis)
    if (onBf) card.lastAttached = card.attachedTo; // v1.160: "When ~ leaves the battlefield, destroy enchanted creature" (Parallax Dementia)
    Object.assign(card, { tapped: false, sick: false, counters: {}, damage: 0, deathtouched: false, attachedTo: null, temp: [], flags: keepFlags ? { returnOnDeath: this.turn } : {} });
    if (opts.flags) Object.assign(card.flags, opts.flags);
    card.controller = zone === 'battlefield' ? pl : card.owner;
    if (dest === 'library') { this.put(card, pl, 'library', opts.top !== false); if (opts.shuffleAfter) this.shuffleLibrary(pl); }
    else this.put(card, pl, dest);
    if (dest === 'command' && zone !== 'command') this.log(`${card.def.name} returns to the command zone.`);
    if (onBf) await this.afterLeave(card, controller, zone, { wasCreature, atts, had, kw });
    if (dest === 'battlefield') await this.enterBattlefield(card, opts);
    if (kalitas) {
      this.log(`${card.def.name} is exiled instead of dying (${kalitas[2].def.name}).`);
      // The Darkness Crystal: remember which permanent exiled it ("creature card exiled with ~").
      if (kalitas[1].track && dest === 'exile') card.flags.exiledWith = kalitas[2].id;
      if (kalitas[1].token) await this.runEffect({ ...kalitas[1].token }, { controller: kalitas[0], source: null, targets: [], memo: { prev: [], exiled: [] } });
      if (kalitas[1].gain) this.gainLife(kalitas[0], kalitas[1].gain);
    }
    this.io.update();
  }

  // Leave-the-battlefield triggers, death triggers, and undying/persist.
  async afterLeave(card, controller, zone, { wasCreature, atts, had, kw }) {
    // v1.153: cards exiled "until ~ leaves the battlefield" (Banisher Priest, Pudgy Pig, Space Dumpster) return under their owners' control.
    for (const c of this.players.flatMap((q) => q.exile).filter((x) => x.flags?.exiledUntil === card.id)) {
      delete c.flags.exiledUntil; delete c.flags.exiledWith;
      if (c.isToken) continue;
      await this.moveCard(c, 'battlefield', { controller: c.owner }); this.log(`${c.def.name} returns to the battlefield (${card.def.name} left).`);
    }
    card.lastPower = had.power; card.lastToughness = had.tough; // v1.158
    // Ugin, the Ineffable: "When that token leaves the battlefield, put the exiled card into your hand."
    if (card.linkedExile) { const ex = card.linkedExile; card.linkedExile = null; if (ex.zone === 'exile') { this.remove(ex); this.put(ex, ex.owner, 'hand'); delete ex.flags.faceDown; this.log(`${ex.owner.name} puts the card exiled with ${card.def.name} into their hand.`); } }
    if (had.flags?.animated) { const tgt = this.allPerms().find((q) => q.id === had.flags.animated); if (tgt) { this.log(`${tgt.def.name} is sacrificed (${card.def.name} left).`); await this.sacrifice(tgt); } }
    // Hofri Ghostforge: "When this creature leaves the battlefield, return the exiled card to its owner's graveyard."
    if (card.linkedExileGy) { const ex = card.linkedExileGy; card.linkedExileGy = null; if (ex.zone === 'exile') { this.remove(ex); this.put(ex, ex.owner, 'graveyard'); this.log(`${ex.def.name} returns to ${ex.owner.name}'s graveyard.`); } }
    await this.fireTriggers('leaves', { subject: card, player: controller, toZone: zone });
    // Rivaz of the Claw: "When this creature dies, exile it."
    if (zone === 'graveyard' && wasCreature && had.flags?.exileOnDies && card.zone === 'graveyard') { this.log(`${card.def.name} is exiled (Rivaz).`); await this.moveCard(card, 'exile'); }
    // v1.125: an earthbent land comes back tapped when it dies or is exiled.
    if (had.flags?.earthbent && ((zone === 'graveyard' && wasCreature) || zone === 'exile') && card.zone === zone && !card.isToken) { this.log(`${card.def.name} returns to the battlefield tapped (earthbend).`); delete card.flags.earthbent; card.flags.animated = false; delete card.flags.basePTFixed; await this.moveCard(card, 'battlefield', { controller: card.owner }); card.tapped = true; }
    if (zone === 'graveyard') {
      // (v1.115: "died this turn" is read from the turn record, this.th.left)
      if (wasCreature) await this.fireTriggers('dies', { subject: card, player: controller, attachments: atts });
      // Heroic Sacrifice: "When that creature dies this turn, put its counters on up to one target creature you control and draw a card."
      if (wasCreature && had.flags?.heroicSac === this.turn && !controller.lost) {
        const cs = Object.entries(card.lastCounters || {}).filter(([, k]) => k > 0); const mine = controller.battlefield.filter((q) => this.isCreature(q));
        if (cs.length && mine.length) { const [to] = await controller.ctrl.chooseCards(this, controller, { title: `Heroic Sacrifice: put ${card.def.name}'s counters on a creature you control`, cards: mine, min: 0, max: 1, purpose: 'target' }); if (to) { for (const [k, n] of cs) this.addCounters(to, k, n, { by: controller }); this.log(`${to.def.name} gets ${card.def.name}'s counters.`); } }
        await this.draw(controller, 1);
      }
      // Malakir Rebirth: "When this creature dies, return it to the battlefield tapped under its owner's control."
      if (wasCreature && had.flags?.rebirth === this.turn && card.zone === 'graveyard') { this.log(`${card.def.name} returns to the battlefield.`); await this.moveCard(card, 'battlefield', { controller: card.owner }); card.tapped = true; }
      // Together Forever: "When that creature dies this turn, return that card to its owner's hand."
      if (card.flags.returnOnDeath === this.turn && card.zone === 'graveyard') { delete card.flags.returnOnDeath; await this.moveCard(card, 'hand'); this.log(`${card.def.name} returns to ${card.owner.name}'s hand.`); }
      await this.fireTriggers('toGy', { subject: card, player: controller });

      if (wasCreature && card.zone === 'graveyard' && !controller.lost) {
        if (kw?.has('undying') && !had.p1p1) { this.log(`${card.def.name} returns (undying).`); await this.moveCard(card, 'battlefield', { controller: card.owner }); card.counters.p1p1 = 1; }
        else if (kw?.has('persist') && !had.m1m1) { this.log(`${card.def.name} returns (persist).`); await this.moveCard(card, 'battlefield', { controller: card.owner }); card.counters.m1m1 = 1; }
      }
    }
  }

  // v1.167: Station — a Spacecraft or Planet has the abilities of the levels its charge counters reach.
  syncStation() {
    for (const p of this.allPerms()) if (p.isToken && (p.def.sf?.bloodBase || p.def.subtypes.includes('blood'))) { // v1.171: Arterial Alchemy — Blood tokens are Equipment too
      const on = p.controller?.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'bloodEquip')); const base = p.def.sf?.bloodBase;
      if (on && !base && p.def.sf) p.def = makeDef({ ...p.def.sf, type_line: `${p.def.sf.type_line} Equipment`, oracle_text: `${p.def.sf.oracle_text}\nEquipped creature gets +2/+0\nEquip {2}`, oracle_id: `${p.def.sf.oracle_id || 'blood'}:equip`, bloodBase: p.def.sf });
      else if (!on && base) { p.def = makeDef(base); p.attachedTo = null; }
    }
    for (const p of this.allPerms()) if (p.def.anchor && p.flags.anchor && p.def.anchor.word !== p.flags.anchor) p.def = anchorDef(p.def.sf, p.flags.anchor); // v1.168: a loaded game
    for (const p of this.allPerms()) if (p.flags.eotCopy && p.flags.eotCopy !== this.turn && p.cloneOf) { delete p.flags.eotCopy; this.log(`${p.def.name} is ${p.cloneOf.name} again.`); p.def = p.cloneOf; delete p.cloneOf; } // Cursed Mirror
    for (const p of this.allPerms()) { const st = p.def.station; if (!st || !p.def.sf) continue; const c = p.counters.charge || 0; const at = st.levels.filter((n) => n <= c).length; if (at === st.at) continue;
      const was = this.isCreature(p); p.def = stationDef(p.def.sf, c); this.log(`${p.def.name} ${at > st.at ? `reaches station ${st.levels[at - 1]}+` : 'drops a station level'}${!was && this.isCreature(p) ? ' and is a creature now' : ''}.`, 'big'); }
  }
  leaveBattlefield(card, stays = false) {
    if (!stays && card.cloneOf) { card.def = card.cloneOf; delete card.cloneOf; delete card.flags.eotCopy; } // v1.168: a Clone is itself again in every other zone
    if (!stays && card.def.anchor?.word) { card.def = anchorDef(card.def.sf, null); delete card.flags.anchor; }
    if (!stays && card.def.station?.at && card.def.sf) card.def = stationDef(card.def.sf, 0);
    for (const a of this.allPerms()) if (a.attachedTo === card) a.attachedTo = null;
    if (this.combat) {
      this.combat.attackers = this.combat.attackers.filter((a) => a.attacker !== card);
      for (const a of this.combat.attackers) a.blockers = a.blockers.filter((b) => b !== card);
    }
  }

  // Sagas (v1.54): add a lore counter, trigger that chapter, and sacrifice it after its last chapter (rule 714.4).
  async addLore(p) {
    if (p.zone !== 'battlefield') return;
    this.addCounters(p, 'lore', 1, { quiet: true });
    const n = p.counters.lore;
    this.log(`${p.def.name}: chapter ${['', 'I', 'II', 'III', 'IV', 'V', 'VI'][n] || n}.`);
    await this.fireTriggers('chapter', { subject: p, player: p.controller, chapter: n });
    if (p.zone === 'battlefield' && p.def.sagaMax && (p.counters.lore || 0) >= p.def.sagaMax) { this.log(`${p.def.name} is sacrificed (last chapter).`); await this.sacrifice(p); }
  }
  // v1.168: does this land (or other permanent) enter untapped? Checked as it enters, so it doesn't count itself.
  async entersUntapped(card) {
    const r = card.def.tapRule; const pl = card.controller; const mine = pl.battlefield.filter((q) => q !== card);
    const has = (q, w) => (w === 'land' ? this.isLand(q) : this.hasSubtype(q, w) || this.cardMatchesText(q.def, w)); const own = (z) => { const n = mine.filter((q) => z.own.some((w) => has(q, w)) && (!z.basic || q.def.supertypes?.includes('basic'))).length; return n >= (z.min ?? 0) && n <= (z.max ?? Infinity); };
    const ok = (z) => (z.opps ? this.opponents(pl).length >= z.opps : z.foes ? sum(this.opponents(pl), (o) => o.battlefield.filter((q) => this.isLand(q)).length) >= z.foes : own(z));
    if (r.ifTrue) return !ok(r.ifTrue); if (r.unless && ok(r.unless)) return true;
    if (r.pay) { if (pl.life <= r.pay || !(pl.isAI ? pl.life > 8 : await pl.ctrl.yesNo(this, pl, `Pay ${r.pay} life so ${card.def.name} enters untapped?`, card))) return false; this.loseLife(pl, r.pay, card, true); this.log(`${pl.name} pays ${r.pay} life for ${card.def.name}.`); return true; }
    if (r.reveal) { const cs = pl.hand.filter((q) => q !== card && r.reveal.some((w) => (q.def.subtypes || []).includes(w) || q.def.keywords?.has('changeling'))); if (!cs.length) return false; const [c] = pl.isAI ? cs : (await pl.ctrl.chooseCards(this, pl, { title: `${card.def.name}: reveal a ${r.reveal.join(' or ')} card so it enters untapped?`, cards: cs, min: 0, max: 1, purpose: 'reveal', source: card })) || []; if (!c) return false; this.log(`${pl.name} reveals ${c.def.name}.`); return true; }
    return false;
  }
  async enterBattlefield(card, opts = {}) {
    card.ts = ++this.ts;
    card.tapped = !!opts.tapped || card.def.entersTapped; if (opts.eotCopy) card.flags.eotCopy = opts.eotCopy;
    if (card.def.tapRule && !card.tapped && !(await this.entersUntapped(card))) card.tapped = true; // v1.168
    if (card.def.anchor && !card.def.anchor.word) { // the Sieges
      const pl = card.controller; const ws = card.def.anchor.words; const say = card.def.anchor.say; const worth = (w) => { const d = anchorDef(card.def.sf, w); return pl.ctrl?.effectsValue ? Math.max(0, ...d.triggers.map((t) => pl.ctrl.effectsValue(this, pl, t.effects, card))) : 0; };
      const pick = pl.isAI ? (worth(ws[1]) > worth(ws[0]) ? ws[1] : ws[0]) : (await pl.ctrl.chooseModes(this, pl, ws.map((w) => ({ text: `${w} — ${say[w]}`, effects: [], w })), 1, card))?.[0]?.w || ws[0];
      card.flags.anchor = pick; card.def = anchorDef(card.def.sf, pick); this.log(`${pl.name} chooses ${pick} for ${card.def.name}.`);
    }
    if (card.def.flags?.sides) { const say = card.def.flags.sides; card.flags.sides = {}; for (const q of this.turnOrder(card.controller)) { const w = q.isAI ? say[0] : (await q.ctrl.chooseModes(this, q, say.map((z) => ({ text: `${z[0].toUpperCase() + z.slice(1)} — your creatures get ${z === 'war' ? '+3/+0' : '+0/+3'}`, effects: [], z })), 1, card))?.[0]?.z || say[0]; card.flags.sides[q.index] = w; this.log(`${q.name} chooses ${w}.`); } }
    if (card.def.flags?.direction) { const pl = card.controller; card.flags.direction = pl.isAI ? 'left' : (await pl.ctrl.chooseModes(this, pl, [{ text: 'Left — each player attacks the next player in turn order', effects: [], z: 'left' }, { text: 'Right — each player attacks the previous player in turn order', effects: [], z: 'right' }], 1, card))?.[0]?.z || 'left'; this.log(`${pl.name} chooses ${card.flags.direction}.`); }
    if (card.def.flags?.twoColors) { const pl = card.controller; const cnt = (k) => [...pl.library, ...pl.hand, ...pl.command].filter((c) => c.def.colors?.includes(k)).length; const all = ['W', 'U', 'B', 'R', 'G']; let two = [...all].sort((x1, x2) => cnt(x2) - cnt(x1)).slice(0, 2); if (!pl.isAI) { const c1 = (await pl.ctrl.chooseColor(this, pl, all, card)) || two[0]; const c2 = (await pl.ctrl.chooseColor(this, pl, all.filter((k) => k !== c1), card)) || all.find((k) => k !== c1); two = [c1, c2]; } card.flags.twoColors = two; this.log(`${card.def.name}: ${pl.name} chooses ${two.map((c) => `{${c}}`).join('')}.`); }
    if (card.def.flags?.exileSpellIn) { const pl = card.controller; const cs = pl.graveyard.filter((c) => c.def.types.includes('instant') || c.def.types.includes('sorcery')); if (cs.length) { const [c] = pl.isAI ? [[...cs].sort((x1, x2) => (x2.def.cmc || 0) - (x1.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${card.def.name}: exile which instant or sorcery? Its size is that card's mana value.`, cards: cs, min: 1, max: 1, purpose: 'exile', source: card }); if (c) { this.remove(c); this.put(c, c.owner, 'exile'); c.flags.exiledWith = card.id; this.log(`${c.def.name} is exiled with ${card.def.name}.`); } } }
    if (card.def.flags?.choosesPlayer) { const pl = card.controller; const os = this.opponents(pl); const all = card.def.flags.choosesPlayer === 'opp' ? os : [pl, ...os]; const foe = [...os].sort((a, b) => b.life - a.life)[0] || pl; const q = pl.isAI || !pl.ctrl.pickPlayer ? foe : (await pl.ctrl.pickPlayer(`${card.def.name}: choose ${card.def.flags.choosesPlayer === 'opp' ? 'an opponent' : 'a player'}`, all, card)) || foe; card.flags.chosenPlayer = q.id; this.log(`${card.def.name}: ${pl.name} chooses ${q.name}.`); }
    if (card.def.flags?.eatCounters) { let k = 0; for (const p of this.allPerms()) if (p !== card) for (const [kind, v] of Object.entries(p.counters || {})) if (v > 0) { k += v; p.counters[kind] = 0; } if (k) this.addCounters(card, 'p1p1', k); this.log(`${card.def.name} removes ${k} counter(s) and enters with that many +1/+1 counters.`); }
    if (card.def.flags?.rollXd6 && card.flags.xPaid > 0) { let k = 0; for (let i = 0; i < card.flags.xPaid; i++) k += 1 + Math.floor(this.rng() * 6); this.addCounters(card, 'p1p1', k, { quiet: true }); this.log(`${card.def.name}: ${card.flags.xPaid}d6 total ${k}, so it enters with ${k} +1/+1 counters.`); }
    card.sick = true;
    if (card.def.etbCounters) this.addCounters(card, 'p1p1', card.def.etbCounters, { quiet: true });
    // X counters (Hydras) and Ravenous: X +1/+1 counters; ravenous draws a card if X is 5 or more (v1.43).
    if ((card.def.etbX || card.def.keywords?.has('ravenous')) && card.flags.xPaid) this.addCounters(card, 'p1p1', card.flags.xPaid, { quiet: true });
    if (card.def.keywords?.has('ravenous') && (card.flags.xPaid || 0) >= 5) { this.log(`${card.def.name} is ravenous: ${card.controller.name} draws a card.`); await this.draw(card.controller, 1); }
    // Unleash: you may have it enter with a +1/+1 counter (it then can't block). The AI unleashes attackers.
    if (card.def.keywords?.has('unleash') && (card.controller.isAI ? this.power(card) >= 2 || !card.def.keywords.has('defender') : await card.controller.ctrl.yesNo(this, card.controller, `Unleash ${card.def.name}? (enters with a +1/+1 counter but can't block while it has one)`, card))) { this.addCounters(card, 'p1p1', 1, { quiet: true }); this.log(`${card.def.name} is unleashed.`); }
    if (card.def.kw?.echo) card.flags.echoDue = true;
    card.flags.enteredTurn = this.turn;
    if (card.controller) this.th.entered.push({ c: this.lookOf(card), ctl: card.controller.index, id: card.id }); // v1.115: turn record
    // "if a Hero entered the battlefield under your control this turn" (Avengers Assemble!).
    { const hit = (st) => (st.what ? st.what.some((w) => (w === 'creature' ? this.isCreature(card) : w === 'permanent' ? true : w === 'nonbasic land' ? card.def.isLand && !card.def.supertypes?.includes('basic') : card.def.types.includes(w))) : this.isCreature(card) || (card.def.isLand && !card.def.supertypes?.includes('basic')));
      if (this.opponents(card.controller).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'oppEnterTapped' && hit(st))))) card.tapped = true; }
    for (const q of this.allPerms()) if (q !== card) for (const st of q.def.statics) if (st.kind === 'archelos' && !!q.tapped === st.tapped) card.tapped = st.tapped; // v1.170: Archelos
    // Hideaway N (v1.73): look at the top N cards, exile one face down (remembered by this permanent), the rest on the bottom.
    for (let hi = card.def.kw?.hideaway && card.controller ? Math.max(1, (/^hideaway[^\n(]*/im.exec(card.def.oracle || '')?.[0].match(/hideaway/gi) || []).length) : 0; hi > 0; hi--) { // v1.170: "Hideaway 3, hideaway 3"
      const pl = card.controller; const k = parseInt(card.def.kw.hideaway, 10) || 4; const top = pl.library.slice(-k).reverse();
      if (top.length) {
        const pick = pl.isAI ? [...top].sort((a2, b2) => (a2.def.isLand ? 1 : 0) - (b2.def.isLand ? 1 : 0) || b2.def.cmc - a2.def.cmc)[0] : (await pl.ctrl.chooseCards(this, pl, { title: `${card.def.name} — hideaway: exile one card face down`, cards: top, min: 1, max: 1, purpose: 'hideaway' }))?.[0] || top[0];
        for (const c of top) this.remove(c);
        this.put(pick, pl, 'exile'); pick.flags.exiledWith = card.id; pick.flags.faceDown = true;
        for (const c of top) if (c !== pick) this.put(c, pl, 'library', false);
        this.log(`${card.def.name}: ${pl.name} exiles a card face down (hideaway) and puts ${top.length - 1} on the bottom.`);
      }
    }
    // Horizon Explorer (v1.73): "Lands you control enter untapped."
    if (card.def.isLand && card.controller.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'landsUntapped'))) card.tapped = false;
    if (card.def.flags?.choosesTwoPlayers && !card.flags.chosenPlayers) {
      const ctl = card.controller; const all = this.alive;
      let two;
      if (ctl.isAI || !ctl.ctrl.pickPlayer) { const opps = this.opponents(ctl).sort((a, b) => b.life - a.life); two = opps.length >= 2 ? opps.slice(0, 2) : [opps[0], ctl].filter(Boolean); }
      else { const p1 = await ctl.ctrl.pickPlayer(`${card.def.name}: choose the first player`, all); const p2 = await ctl.ctrl.pickPlayer(`${card.def.name}: choose the second player`, all.filter((q) => q !== p1)); two = [p1, p2].filter(Boolean); }
      card.flags.chosenPlayers = two.map((q) => q.id);
      this.log(`${card.def.name}: ${two.map((q) => q.name).join(' and ')} are chosen.`);
    }
    // Sunburst: a +1/+1 counter (creature) or a charge counter per colour of mana spent to cast it.
    if (card.def.flags?.sunburst || card.flags.sunburstGranted) { const k = new Set((card.flags.spent || []).filter((c) => 'WUBRG'.includes(c))).size; if (k) { if (card.def.types.includes('creature')) this.addCounters(card, 'p1p1', k, { quiet: true }); else card.counters.charge = (card.counters.charge || 0) + k; this.log(`${card.def.name} enters with ${k} sunburst counter(s).`); } }
    // Riot: a +1/+1 counter, or haste (the AI takes haste when it can still attack this turn).
    if (card.def.flags?.riot) {
      const pl = card.controller; const canSwing = this.activePlayer() === pl && ['untap', 'upkeep', 'draw', 'main1'].includes(this.phase);
      let haste = pl.isAI ? canSwing : null;
      if (haste == null) { const pick = await pl.ctrl.chooseModes(this, pl, [{ text: 'A +1/+1 counter', effects: [], k: 'c' }, { text: 'Haste', effects: [], k: 'h' }], 1, card); haste = pick?.[0]?.k === 'h'; }
      if (haste) { card.flags.riotHaste = true; this.log(`${card.def.name} enters with haste (riot).`); } else { this.addCounters(card, 'p1p1', 1, { quiet: true }); this.log(`${card.def.name} enters with a +1/+1 counter (riot).`); }
    }
    if (card.def.flags?.entersPrepared && card.def.preparedSpell) card.flags.prepared = true; // v1.125
    if (card.def.flags?.daybound || card.def.flags?.nightbound) { if (!this.dayNight) { this.dayNight = card.def.flags.nightbound ? 'night' : 'day'; this.log(`It becomes ${this.dayNight}.`); } this.dayNightSync(); }
    if (card.def.kw?.vanishing) card.counters.time = (card.counters.time || 0) + card.def.kw.vanishing;
    if (card.flags.impending && card.def.impending) card.counters.time = (card.counters.time || 0) + card.def.impending; // v1.162 (702.176)
    delete card.lastLeftDef;
    // v1.161: Amplify N (702.38) — as it enters, reveal creature cards from your hand that share a type with it: N +1/+1 counters each.
    if (card.def.kw?.amplify && card.controller) {
      const pl = card.controller; const cs = pl.hand.filter((q) => q !== card && q.def.isCreature && this.sharesCreatureType(q, card)); const k = +card.def.kw.amplify || 1;
      const shown = !cs.length ? [] : pl.isAI ? cs : await pl.ctrl.chooseCards(this, pl, { title: `Amplify ${k}: reveal any number of these (${card.def.name} gets ${k} +1/+1 counter${k > 1 ? 's' : ''} for each)`, cards: cs, min: 0, max: cs.length, purpose: 'reveal' }) || [];
      if (shown.length) { this.addCounters(card, 'p1p1', k * shown.length, { quiet: true }); this.log(`${pl.name} reveals ${shown.map((q) => q.def.name).join(', ')}: ${card.def.name} enters with ${k * shown.length} +1/+1 counters (amplify).`); }
    }
    if (card.def.kw?.fading) card.counters.fade = (card.counters.fade || 0) + card.def.kw.fading; // v1.160 (702.32)
    // v1.125: Devour N — as it enters, sacrifice any number of other creatures; N +1/+1 counters for each.
    if (card.def.kw?.devour) {
      const pl = card.controller; const food = pl.battlefield.filter((q) => q !== card && this.isCreature(q));
      const eat = !food.length ? [] : pl.isAI || !pl.ctrl.chooseCards ? food.filter((q) => q.isToken && this.power(q) <= 1)
        : await pl.ctrl.chooseCards(this, pl, { title: `Devour ${card.def.kw.devour}: sacrifice any number of creatures (${card.def.name} gets ${card.def.kw.devour} +1/+1 counter${card.def.kw.devour > 1 ? 's' : ''} for each)`, cards: food, min: 0, max: food.length, purpose: 'sacrifice' });
      for (const q of eat || []) await this.sacrifice(q);
      card.flags.devoured = (eat || []).length;
      if (eat?.length) { this.addCounters(card, 'p1p1', eat.length * card.def.kw.devour); this.log(`${card.def.name} devours ${eat.length} creature${eat.length === 1 ? '' : 's'}.`); }
    }
    if (card.flags.btGiven) { if (this.condMet(card.controller, { k: 'oppDamagedTurn' }, card)) this.addCounters(card, 'p1p1', card.flags.btGiven, { quiet: true }); delete card.flags.btGiven; } // v1.170: Bloodlord of Vaasgoth
    if (card.flags.chorus) { this.addCounters(card, 'p1p1', card.flags.chorus, { quiet: true }); delete card.flags.chorus; } // v1.170
    for (const src of card.controller.battlefield) for (const s of src.def.statics) if (s.kind === 'etbExtra' && s.addSub && src !== card && this.isCreature(card) && !(card.flags.addSubtypes ||= []).includes(s.addSub)) card.flags.addSubtypes.push(s.addSub); // v1.170: Master Biomancer
    for (const src of [...card.controller.battlefield, ...card.controller.graveyard]) for (const s of src.def.statics) if (s.kind === 'etbExtra' && src !== card && !(s.nontoken && card.isToken) && (!s.perDied || this.histCount('died', { ctl: card.controller }) > 0) && !!s.fromGy === (src.zone === 'graveyard') && (!s.notSub || !this.hasSubtype(card, s.notSub)) && (s.subtype === 'creature' ? this.isCreature(card) : s.subtype === '@chosen' ? this.isCreature(card) && !!src.flags.chosenType && this.hasSubtype(card, src.flags.chosenType) : this.hasSubtype(card, s.subtype))) this.addCounters(card, 'p1p1', s.perPower ? Math.max(0, this.power(src)) : s.perCounter ? (src.counters?.p1p1 || 0) : s.perDied ? this.histCount('died', { ctl: card.controller }) : 1, { quiet: true });
    for (const src of card.controller.battlefield) for (const s of src.def.statics) if (s.kind === 'etbBonus' && src !== card && this.hasSubtype(card, s.subtype)) { const k = card.controller.battlefield.filter((o) => o !== card && this.hasSubtype(o, s.subtype)).length; if (k) this.addCounters(card, 'p1p1', k); }
    // Cloud Key (v1.71): "As ~ enters, choose artifact, creature, enchantment, instant, or sorcery."
    if (card.def.flags?.choosesCardType?.length) {
      const pl = card.controller; const opts = card.def.flags.choosesCardType;
      const cnt = (ty) => [...pl.hand, ...pl.library].filter((c) => !c.def.isLand && c.def.types.includes(ty)).length;
      const pick = pl.isAI ? [...opts].sort((a2, b2) => cnt(b2) - cnt(a2))[0] : (await pl.ctrl.chooseModes(this, pl, opts.map((ty) => ({ text: ty[0].toUpperCase() + ty.slice(1), effects: [], ty })), 1, card))?.[0]?.ty || opts[0];
      card.flags.chosenCardType = pick; this.log(`${card.def.name}: ${pl.name} chooses ${pick}.`);
    }
    if (card.def.flags?.payLifeIn) { const q = card.controller; const cap = Math.max(0, q.life); const k = q.isAI ? Math.max(0, Math.min(8, Math.floor(q.life / 4))) : Math.max(0, Math.min(cap, (await q.ctrl.chooseX(this, q, card, cap)) || 0)); card.flags.lifePaidIn = k; if (k) this.loseLife(q, k, card, true); this.log(`${q.name} pays ${k} life for ${card.def.name}.`); } // v1.167: Phyrexian Processor
    if (card.def.flags?.choosesType) { card.flags.chosenType = await this.pickCreatureType(card.controller, card, `As ${card.def.name} enters, choose a creature type`); this.log(`${card.def.name}: ${card.controller.name} chooses ${card.flags.chosenType || 'no type'}.`); }
    if (this.isCreature(card) && !this.colorsOf(card).length && this.condMet(card.controller, { k: 'oppDamagedTurn' }, card)) for (const src of card.controller.battlefield) for (const st of src.def.statics) if (st.kind === 'grantBloodthirst' && src !== card) this.addCounters(card, 'p1p1', st.n); // v1.155: Twins of Discord
    // v1.155: "As ~ enters, choose a color[ other than green]." (Heraldic Banner, Diamond Mare, the Thriving lands)
    { const cm = /^as [^.\n]*? enters(?: the battlefield)?(?: tapped)?, choose a colou?r(?: other than (white|blue|black|red|green))?\b/im.exec(card.def.sf?.oracle_text || '') || /enters tapped\. as it enters, choose a colou?r other than (white|blue|black|red|green)/i.exec(card.def.sf?.oracle_text || '');
      const who = card.controller; if (cm && who && !card.flags.chosenColor) { const no = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[String(cm[1] || '').toLowerCase()]; const cols = ['W', 'U', 'B', 'R', 'G'].filter((k) => k !== no);
        const cnt = (k) => [...who.library, ...who.hand, ...who.battlefield, ...who.command].filter((c) => c.def.colors?.includes(k)).length;
        card.flags.chosenColor = who.isAI ? [...cols].sort((x1, x2) => cnt(x2) - cnt(x1))[0] : (await who.ctrl.chooseColor(this, who, cols, card)) || cols[0]; this.log(`${card.def.name}: ${who.name} chooses ${{ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }[card.flags.chosenColor]}.`); } }
    for (const s of card.def.statics) if (s.kind === 'etbCounters' && (!s.cond || this.condMet(card.controller, s.cond, card))) { const k = s.n === '@revealed' ? (this.revealMv?.turn === this.turn ? this.revealMv.n : 0) : s.n === '@manaSpent' ? (card.flags.spent || []).length : s.n === '@kicks' ? card.flags.kicks || 0 : s.n === '@xPaid' ? card.flags.xPaid || 0 : s.n === '@count' ? (s.count === '@greatestCreatures' ? Math.max(0, ...this.alive.map((q) => q.battlefield.filter((x) => x !== card && this.isCreature(x)).length)) : this.countFor(card.controller, s.count, card) * (s.mul || 1)) : wordToNum(s.n); if (k) { if (['p1p1', 'm1m1', 'p1p0', 'p0p1', 'p2p2'].includes(s.counter)) this.addCounters(card, s.counter, k); else card.counters[s.counter] = (card.counters[s.counter] || 0) + k; } }
    if (card.flags.artifactMana && card.def.isCreature) { const coins = card.controller.battlefield.filter((src) => src !== card && src.def.statics.some((st) => st.kind === 'coinOfMastery')).length; if (coins) { this.addCounters(card, 'p1p1', coins * card.flags.artifactMana, { quiet: true }); this.log(`${card.def.name} enters with ${coins * card.flags.artifactMana} extra +1/+1 counter(s) (Coin of Mastery).`); } }
    // v1.158: Tribute N (702.104) — an opponent of your choice may put N +1/+1 counters on it as it enters.
    { const tm = /^tribute (\d+)/im.exec(card.def.sf?.oracle_text || ''); const me = card.controller; const opps = tm && me ? this.opponents(me).filter((o) => !o.lost) : [];
      if (opps.length) {
        const opp = me.isAI ? opps[Math.floor(this.rng() * opps.length)] : (opps.length > 1 && await me.ctrl.pickPlayer?.(`${card.def.name}: which opponent decides on tribute?`, opps)) || opps[0];
        const k = +tm[1]; const pay = opp.isAI ? this.rng() < 0.5 : await opp.ctrl.yesNo(this, opp, `Pay tribute? ${me.name}'s ${card.def.name} gets ${k} +1/+1 counter${k > 1 ? 's' : ''}. If you don't: ${/if tribute wasn't paid, (.+)/i.exec(card.def.sf.oracle_text)?.[1] || 'its other ability happens'}`, card);
        if (pay) { card.flags.tributePaid = true; this.addCounters(card, 'p1p1', k); }
        this.log(`${opp.name} ${pay ? 'pays' : "doesn't pay"} tribute for ${card.def.name}.`);
      } }
    if (card.def.types.includes('planeswalker')) card.counters.loyalty = String(card.def.loyalty).toUpperCase() === 'X' ? card.flags.xPaid || 0 : parseInt(card.def.loyalty, 10) || 0; // v1.171: Nissa, Steward of Elements
    if (opts.attachTo && opts.attachTo.zone === 'battlefield') card.attachedTo = opts.attachTo;
    if (card.def.unhandledStatic?.length && !card.isToken) { this.log(`Note: ${card.def.name} has text that isn't automated — use the manual tools if it matters.`, 'warn'); this.io.noteUnhandled?.(card, card.def.unhandledStatic); }
    if (card.def.kw?.toxic || card.def.kw?.annihilator) { /* combat keywords, handled in combat */ }
    if (opts.p1p1) this.addCounters(card, 'p1p1', opts.p1p1);
    await this.fireTriggers('etb', { subject: card, player: card.controller });
    if (card.def.sagaMax && card.zone === 'battlefield') await this.addLore(card);
    // Living weapon: "create a 0/0 black Phyrexian Germ creature token, then attach this to it."
    if (card.def.keywords?.has('living weapon') && card.zone === 'battlefield' && card.def.subtypes.includes('equipment')) {
      const germ = await this.createToken(card.controller, { type: 'token', p: '0', t: '0', colors: ['B'], name: 'Phyrexian Germ', subtypes: ['phyrexian', 'germ'], keywords: [] }, 0, null);
      if (germ?.zone === 'battlefield' && card.zone === 'battlefield') { card.attachedTo = germ; this.log(`${card.def.name} is attached to a Phyrexian Germ token (living weapon).`); }
    }
    // For Mirrodin! (2/2 red Rebel) and Job select (1/1 colorless Hero): create the token, then attach this to it.
    for (const [kw, tok, label] of [['for mirrodin!', { type: 'token', p: '2', t: '2', colors: ['R'], name: 'Rebel', subtypes: ['rebel'], keywords: [] }, 'For Mirrodin!'], ['job select', { type: 'token', p: '1', t: '1', colors: [], name: 'Hero', subtypes: ['hero'], keywords: [] }, 'job select']]) {
      if (!card.def.keywords?.has(kw) || card.zone !== 'battlefield' || !card.def.subtypes.includes('equipment')) continue;
      const tk = await this.createToken(card.controller, tok, 0, null);
      if (tk?.zone === 'battlefield' && card.zone === 'battlefield') { card.attachedTo = tk; this.log(`${card.def.name} is attached to a ${tok.name} token (${label}).`); }
    }
  }

  async draw(pl, n = 1) {
    { const k = this.turn > 0 ? pl.battlefield.reduce((s, q) => s + q.def.statics.filter((st) => st.kind === 'drawDouble').length, 0) : 0; // v1.168: Alhammarret's Archive (not the first draw of your draw step)
      if (k) { const first = this.drawStepFirst === pl ? Math.min(1, n) : 0; n = first + (n - first) * 2 ** Math.min(k, 4); } }
    for (let i = 0; i < n; i++) {
      if (pl.goldfish) return;
      if (this.turn > 0 && await this.dredgeInstead(pl)) continue; // v1.159
      if (this.turn > 0 && await this.abundanceInstead(pl)) continue; // v1.164
      if (!pl.library.length) { pl.drewEmpty = true; continue; }
      const c = pl.library.pop();
      c.zone = 'hand'; pl.hand.push(c);
      if (this.turn > 0) (this.stats.seen[pl.index] ||= []).push(c.def.name); // Deck Report Card: cards drawn
      pl.drawsThisTurn++; // v1.115: the turn record (starts at 0 each turn)
      if (this.turn > 0) await this.fireTriggers('draw', { player: pl, that: pl, nth: pl.drawsThisTurn, drawStepFirst: this.drawStepFirst === pl && i === 0 });
      if (this.turn > 0 && pl.drawsThisTurn === 1 && c.zone === 'hand' && this.miracleCost(pl, c)) (this.miracleQ ||= []).push([pl, c]);
    }
    this.io.update();
  }

  // v1.164: Abundance — instead of drawing, choose land or nonland and take the next card of that kind.
  async abundanceInstead(pl) {
    const src = pl.battlefield.find((q) => q.def.statics.some((st) => st.kind === 'abundance')); if (!src || !pl.library.length) return false;
    let land;
    if (pl.isAI) land = pl.battlefield.filter((c) => this.isLand(c)).length + pl.hand.filter((c) => c.def.isLand).length < 5;
    else { if (!(await pl.ctrl.yesNo(this, pl, 'Use Abundance instead of drawing?', src))) return false; land = await pl.ctrl.yesNo(this, pl, 'Take the next land card? (No = the next nonland card)', src); }
    if (pl.isAI && !pl.library.some((c) => !!c.def.isLand === land)) return false;
    const seen = []; let hit = null; while (pl.library.length) { const c = pl.library.pop(); if (!!c.def.isLand === land) { hit = c; break; } seen.push(c); }
    if (hit) this.put(hit, pl, 'hand'); for (const c of seen) this.put(c, pl, 'library', false);
    this.log(`${pl.name} uses ${src.def.name}: ${hit ? `${hit.def.name} goes to their hand` : 'nothing of that kind is left'} (${seen.length} card${seen.length === 1 ? '' : 's'} to the bottom).`); return true;
  }
  // Every library shuffle goes through here (v1.84): the UI's io.shuffled hook plays the shuffle animation. It's a
  // fire-and-forget notice — the engine never waits for it, so headless games (tests, the AI sim) run at full speed.
  shuffleLibrary(pl) {
    shuffle(pl.library, this.rng);
    this.shuffleCount = (this.shuffleCount || 0) + 1;
    try { this.io.shuffled(pl); } catch (e) { /* an animation must never break the game */ }
  }

  // ---------- life / damage ----------
  loseLife(pl, n, source, silent) { if (n <= 0 || pl.lost) return; if (this.lifeLocked(pl)) { if (!silent) this.log(`${pl.name}'s life total can't change.`); return; } n *= this.lossMult(pl); pl.life -= n; pl.lifeLostTurn = (pl.lifeLostTurn || 0) + n; this.credit(pl, source, n); if (!silent) this.log(`${pl.name} loses ${n} life (${pl.life}).`); this.queueEvent('loseLife', { player: pl, amount: n }); }
  gainLife(pl, n) { if (n <= 0 || pl.lost) return; if (this.lifeLocked(pl)) { this.log(`${pl.name}'s life total can't change.`); return; } if (this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'noLifeGain'))) return; for (const p of pl.battlefield) for (const s of p.def.statics) if (s.kind === 'lifeDouble') n *= 2; if (this.opponents(pl).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'oppNoLifeGain')))) return; for (const p of pl.battlefield) for (const s of p.def.statics) if (s.kind === 'lifePlus') n += s.n; pl.life += n; const first = !pl.lifeGainedTurn; pl.lifeGainedTurn = (pl.lifeGainedTurn || 0) + n; this.queueEvent('gainLife', { player: pl, amount: n, first }); this.log(`${pl.name} gains ${n} life (${pl.life}).`); }

  // Bloodletter of Aclazotz: an opponent of the active player loses twice as much life during that player's turn.
  lossMult(pl) {
    const act = this.players[this.active];
    if (!act || act === pl || act.lost) return 1;
    let k = 1; for (const q of act.battlefield) for (const st of q.def.statics) if (st.kind === 'doubleOppLoss') k *= 2;
    return k;
  }
  credit(victim, source, n) {
    const by = source?.controller || source?.owner;
    if (!by || by === victim) return;
    victim.lastHitBy = by;
    this.stats.dmg[by.index] = (this.stats.dmg[by.index] || 0) + n;
    // Recap data: who hit whom, with which card, and on which turn.
    const st = this.stats;
    ((st.dmgTo ||= {})[by.index] ||= {})[victim.index] = (st.dmgTo[by.index][victim.index] || 0) + n;
    const nm = source?.def?.name;
    if (nm) ((st.bySource ||= {})[by.index] ||= {})[nm] = (st.bySource[by.index][nm] || 0) + n;
    const rd = Math.max(1, ...this.players.map((q) => q.turnsTaken || 0));
    ((st.turnDmg ||= {})[by.index] ||= {})[rd] = (st.turnDmg[by.index][rd] || 0) + n;
  }

  // v1.115: turn record of damage — source (id, name, last-known types, controller), who/what was dealt it, combat or not, and
  // excess damage beyond lethal; combat damage to a player is also kept for the whole game ("dealt combat damage this game by").
  recordDamage(src, to, n, combat, excess) {
    if (this.maxHit?.turn !== this.turn) this.maxHit = { turn: this.turn, n: 0 }; this.maxHit.n = Math.max(this.maxHit.n, n || 0); // v1.171: Impact Resonance
    if (!(n > 0)) return;
    const sc = src?.def ? src : null; const ctl = sc ? (sc.zone === 'battlefield' ? sc.controller : sc.controller || sc.owner) : null;
    this.th.damage.push({ src: sc?.id ?? null, s: sc ? this.lookOf(sc) : null, srcCtl: ctl?.index ?? null, ...to, n, combat: !!combat, excess });
    if (combat && to.toP != null && sc) { const k = `${sc.def.name}|${to.toP}`; if (!this.ghist.combatDmg.includes(k)) this.ghist.combatDmg.push(k); }
  }
  // v1.150: Doran / Belligerent Brontodon — "Each creature [you control] [with toughness greater than its power] assigns combat damage equal to its toughness rather than its power."
  combatPower(p) {
    const pw = this.power(p); const tg = this.toughness(p);
    for (const q of this.allPerms()) for (const st of q.def.statics) if (st.kind === 'toughDamage' && (st.who === 'all' || q.controller === p.controller) && (!st.greater || tg > pw)) return tg;
    return pw;
  }
  dealDamage(source, target, n, { combat = false, redirected = false } = {}) {
    if (n <= 0) return 0;
    const srcPerm = source && source.def ? source : null;
    const np = this.noPreventTurn === this.turn; // v1.132: "Damage can't be prevented this turn." (Flaring Pain)
    // v1.166: Selfless Squire — all damage to you this turn; each amount prevented is an event ("that many +1/+1 counters").
    const noted = (k) => { if (target.kind === 'player' && k > 0) this.queueEvent('dmgPrevented', { player: target.player, amount: k }); };
    if (!np && target.kind === 'player' && target.player.preventAllTurn === this.turn) { this.log(`${n} damage to ${target.player.name} is prevented.`); noted(n); return 0; }
    // v1.133: "Prevent all [combat] damage that would be dealt to / by ~ / enchanted creature" (Dawn Elemental, Champion Lancer, Muzzle, Gaseous Form).
    if (!np && this.dmgPrevented(srcPerm, target.kind === 'perm' ? target.perm : null, combat)) { this.log(`Damage ${srcPerm ? `from ${srcPerm.def.name} ` : ''}is prevented.`); noted(n); return 0; }
    if (!np && !srcPerm?.zone?.startsWith?.('battle') && source?.def && !source.def.isPermanentCard && target.kind === 'player') { const by = this.effCtl || source.controller || source.owner; // v1.170: Hostility
      if (by && this.opponents(by).includes(target.player) && by.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'spellDmgPrevent'))) { this.log(`${n} damage to ${target.player.name} is prevented.`); this.queueEvent('spellDmgPrevented', { player: by, amount: n }); return 0; } }
    // Heroic Sacrifice (v1.110): damage to that player or their creatures is dealt to the chosen creature instead.
    if (!redirected) { const own = target.kind === 'player' ? target.player : target.kind === 'perm' && this.isCreature(target.perm) ? target.perm.controller : null; const r = own?.redirectDmg;
      if (r && r.turn === this.turn) { const to = own.battlefield.find((q) => q.id === r.id); if (to && !(target.kind === 'perm' && target.perm === to)) { this.log(`Damage is dealt to ${to.def.name} instead (Heroic Sacrifice).`); return this.dealDamage(source, { kind: 'perm', perm: to }, n, { combat, redirected: true }); } } }
    // v1.144 (nightly): en-Kor shields — the next N damage to this creature this turn is dealt to another creature instead.
    if (!redirected && target.kind === 'perm' && target.perm.flags?.redirNext?.length) {
      const list = target.perm.flags.redirNext = target.perm.flags.redirNext.filter((r) => r.turn === this.turn && r.n > 0);
      for (const r of list) {
        if (n <= 0) break;
        const to = this.allPerms().find((q) => q.id === r.id); if (!to || to === target.perm || !this.isCreature(to)) continue;
        const k = Math.min(n, r.n); r.n -= k; n -= k;
        this.log(`${k} damage to ${target.perm.def.name} is dealt to ${to.def.name} instead.`); this.dealDamage(source, { kind: 'perm', perm: to }, k, { combat, redirected: true });
      }
      if (n <= 0) return 0;
    }
    // Raphael: "Double all damage that creatures you control with counters on them would deal."
    { const hit = target.kind === 'player' ? target.player : target.perm?.controller; // v1.170: Gisela, Blade of Goldnight
      if (hit) for (const q of this.allPerms()) for (const st of q.def.statics) if (st.kind === 'dmgSwing') { if (st.all) n *= 2; else if (st.feud) { const by = source?.controller || this.effCtl; const cp = q.flags.chosenPlayers || []; if (by && by !== hit && cp.includes(by.id) && cp.includes(hit.id)) n *= 2; } else if (st.mine) { if (srcPerm?.zone === 'battlefield' && this.isCreature(srcPerm) && srcPerm.controller === q.controller) n *= 2; } else if (st.double && this.opponents(q.controller).includes(hit)) n *= 2; else if (st.half && hit === q.controller && !np) { n = Math.floor(n / 2); if (n <= 0) { this.log('The damage is prevented.'); return 0; } } } }
    if (srcPerm && srcPerm.zone === 'battlefield' && this.isCreature(srcPerm) && Object.values(srcPerm.counters).some((k) => k > 0) && srcPerm.controller.battlefield.some((r) => r.def.statics.some((st) => st.kind === 'doubleDamage'))) n *= 2;
    // Vigor: damage to your other creatures becomes +1/+1 counters.
    if (target.kind === 'perm' && target.perm.zone === 'battlefield' && this.isCreature(target.perm)) {
      const vg = target.perm.controller.battlefield.find((v) => v !== target.perm && v.def.statics.some((st) => st.kind === 'vigor'));
      if (vg) { this.addCounters(target.perm, 'p1p1', n); this.log(`${vg.def.name} prevents ${n} damage to ${target.perm.def.name} and puts +1/+1 counters on it instead.`); return 0; }
    }
    // Unbreathing Horde, Phantom creatures (v1.88): prevent the damage and remove a +1/+1 counter instead.
    if (!np && target.kind === 'perm' && target.perm.zone === 'battlefield' && target.perm.def.statics.some((st) => st.kind === 'phantom') && !target.perm.temp?.some((t) => t.keywords?.includes('noabilities'))) {
      const ph = target.perm; const many = ph.def.statics.some((st) => st.kind === 'phantom' && st.many);
      const gone = Math.min(ph.counters.p1p1 || 0, many ? n : 1); ph.counters.p1p1 = (ph.counters.p1p1 || 0) - gone;
      // Protean Hydra (v1.121): each counter removed comes back as two at the beginning of the next end step.
      const regrow = ph.def.statics.find((st) => st.kind === 'regrowOnRemove'); if (regrow && gone) ph.flags.regrowOwed = (ph.flags.regrowOwed || 0) + gone * regrow.n;
      this.log(`${ph.def.name}: ${n} damage prevented — it loses ${gone === 1 ? 'a +1/+1 counter' : `${gone} +1/+1 counters`} (${ph.counters.p1p1 || 0} left).`); return 0;
    }
    // Moonmist (v1.121): combat damage from creatures other than the listed types is prevented this turn.
    if (!np && combat && this.fogExcept?.turn === this.turn && srcPerm && this.isCreature(srcPerm) && !this.fogExcept.subtypes.some((t) => this.hasSubtype(srcPerm, t))) return 0;
    // Ethereal Haze (v1.84): damage from creatures is prevented this turn.
    if (!np && this.fogCreaturesTurn === this.turn && srcPerm && srcPerm.zone === 'battlefield' && this.isCreature(srcPerm)) return 0;
    // Twinflame Tyrant (v1.84): a source you control deals double damage to opponents and their permanents.
    { const ctl = srcPerm?.controller || source?.controller; const victim = target.kind === 'player' ? target.player : target.perm?.controller;
      if (ctl && victim && victim !== ctl) for (const q of ctl.battlefield) for (const st of q.def.statics) if (st.kind === 'dmgToOppPlus' && !(st.other && q === srcPerm)) n += st.plus; // Thor (v1.110)
      if (ctl && victim && victim !== ctl) for (const q of ctl.battlefield) for (const st of q.def.statics) if (st.kind === 'dmgToOppMult') n *= st.mult;
      if (victim) for (const q of this.allPerms()) if (q.flags.chosenPlayer === victim.id && q.def.statics.some((st) => st.kind === 'dmgToChosen')) n *= 2; } // v1.168: Sawhorn Nemesis
    // v1.112: "Prevent the next 3 damage that would be dealt to any target this turn" (Alabaster Wall, Healing Salve).
    { const h = target.kind === 'player' ? target.player : target.perm; const sh = h?.preventShield;
      if (!np && sh && sh.turn === this.turn && sh.n > 0) { const k = Math.min(sh.n, n); sh.n -= k; n -= k; noted(k); this.log(`${k} damage to ${h.def ? h.def.name : h.name} is prevented.`); if (n <= 0) return 0; } }
    // v1.114: Thunderstaff "As long as ~ is untapped, if a creature would deal combat damage to you, prevent 1 of that damage."
    // Conservator (v1.122): prevent the next N damage to you this turn. Circles of Protection: the next damage from a source of that color.
    if (!np && target.kind === 'player') { const tp = target.player;
      if (tp.preventNext?.turn === this.turn && tp.preventNext.n > 0) { const k = Math.min(n, tp.preventNext.n); tp.preventNext.n -= k; n -= k; noted(k); this.log(`${k} damage to ${tp.name} is prevented.`); if (n <= 0) return 0; }
      const cols = srcPerm ? this.colorsOf(srcPerm) : (source?.def?.colors || []); const cp = (tp.copShields || []).find((z) => z.turn === this.turn && z.n > 0 && (z.color === 'any' || cols.includes(z.color)));
      if (cp) { cp.n--; noted(n); this.log(`Circle of Protection prevents ${n} damage to ${tp.name}.`); return 0; } }
    // Temple Altisaur (v1.128): damage to another creature of that type you control is reduced to 1.
    if (target.kind === 'perm' && n > 1 && this.allPerms().some((q) => q !== target.perm && q.controller === target.perm.controller && q.def.statics.some((st) => st.kind === 'preventAllBut1' && this.hasSubtype(target.perm, st.sub)))) { this.log(`${target.perm.def.name}: all but 1 of that damage is prevented.`); n = 1; }
    // Prowl (v1.128): remember the creature types that dealt combat damage to a player this turn.
    if (combat && target.kind === 'player' && srcPerm?.controller) { const ct = srcPerm.controller.combatTypes?.turn === this.turn ? srcPerm.controller.combatTypes : (srcPerm.controller.combatTypes = { turn: this.turn, subs: new Set() }); for (const t of srcPerm.def.subtypes || []) ct.subs.add(t); if (srcPerm.isCommander) ct.commander = true; }
    if (!np && combat && target.kind === 'player' && target.player.forcefield?.turn === this.turn && target.player.forcefield.n > 0 && n > 1) { target.player.forcefield.n--; this.log(`Forcefield: ${n - 1} damage to ${target.player.name} is prevented.`); n = 1; }
    if (!np && target.kind === 'player' && this.protEverything(target.player)) { noted(n); this.log(`Damage to ${target.player.name} is prevented (protection from everything).`); return 0; }
    if (!np && target.kind === 'player') for (const q of target.player.battlefield) for (const st of q.def.statics) {
      if (st.kind !== 'preventToYou' || (st.combat && !combat) || (st.creature && !(srcPerm && this.isCreature(srcPerm))) || (st.cond && !this.condMet(q.controller, st.cond, q))) continue;
      const k = Math.min(st.n, n); n -= k; noted(k); this.log(`${q.def.name} prevents ${k} damage to ${target.player.name}.`); if (n <= 0) return 0;
    }
    // Shield counters (v1.110): "If it would be dealt damage or destroyed, remove a shield counter from it instead."
    if (target.kind === 'perm' && target.perm.zone === 'battlefield' && target.perm.counters.shield > 0) { target.perm.counters.shield -= 1; this.log(`${target.perm.def.name}: a shield counter is removed instead of ${n} damage.`); return 0; }
    const infect = srcPerm && this.hasKw(srcPerm, 'infect');
    const dt = srcPerm && this.hasKw(srcPerm, 'deathtouch');
    if (target.kind === 'player') {
      const pl = target.player;
      if (pl.lost) return 0;
      this.credit(pl, srcPerm || source, n);
      if (infect) { pl.poison += n; this.log(`${pl.name} gets ${n} poison (${pl.poison}).`); }
      else { let lost = n * this.lossMult(pl); { const fl = Math.max(-Infinity, ...pl.battlefield.flatMap((q) => q.def.statics.filter((st) => st.kind === 'lifeFloor').map((st) => st.n))); if (fl > -Infinity && pl.life - lost < fl) { lost = Math.max(0, pl.life - fl); this.log(`Damage can't reduce ${pl.name}'s life below ${fl}.`); } } if (this.lifeLocked(pl)) { lost = 0; this.log(`${pl.name}'s life total can't change.`); } pl.life -= lost; pl.lifeLostTurn = (pl.lifeLostTurn || 0) + lost; this.log(`${srcPerm ? srcPerm.def.name : 'Damage'} deals ${n} to ${pl.name}${lost > n ? ` (they lose ${lost})` : ''} (${pl.life}).`); this.queueEvent('loseLife', { player: pl, amount: lost }); }
      if (combat && srcPerm?.isCommander) { const cid = srcPerm.flags?.cmdId || srcPerm.id; pl.commanderDamage[cid] = (pl.commanderDamage[cid] || 0) + n; }
      if (combat && srcPerm?.zone === 'battlefield' && this.players.some((q) => q.exile.some((c) => c.flags.encodedOn === srcPerm.id))) (this.pendingCipher ||= []).push(srcPerm); // v1.132: cipher
      this.recordDamage(srcPerm || source, { toP: pl.index }, n, combat, 0);
      this.queueEvent('playerDamaged', { player: pl, that: pl, subject: srcPerm || (source?.def ? source : null), srcCtl: srcPerm?.controller || source?.controller || source?.owner || null, amount: n, combat: !!combat }); // v1.158
      if (srcPerm?.zone === 'battlefield') this.queueEvent('dealsDamagePlayer', { subject: srcPerm, player: srcPerm.controller, that: pl, amount: n });
      // Sower of Discord: the other chosen player also loses that much life.
      for (const sw of this.allPerms()) if (sw.def.statics.some((st) => st.kind === 'sowerLink') && sw.flags.chosenPlayers?.includes(pl.id)) {
        const other = this.players.find((q) => q.id !== pl.id && sw.flags.chosenPlayers.includes(q.id));
        if (other && !other.lost) { other.life -= n; other.lifeLostTurn = (other.lifeLostTurn || 0) + n; this.log(`${other.name} also loses ${n} life (${sw.def.name}).`); }
      }
    } else {
      const p = target.perm;
      if (!np && srcPerm && this.protFrom(p, srcPerm)) { this.log(`${p.def.name} has protection — damage prevented.`); return 0; }
      if (p.zone !== 'battlefield') return 0;
      { const room = this.isCreature(p) ? Math.max(0, this.toughness(p) - (p.damage || 0)) : p.def.types.includes('planeswalker') ? (p.counters.loyalty || 0) : n; this.recordDamage(srcPerm || source, { toC: p.id, toCtl: p.controller?.index }, n, combat, Math.max(0, n - room)); }
      if (srcPerm) { const db = p.flags.dmgBy?.turn === this.turn ? p.flags.dmgBy : (p.flags.dmgBy = { turn: this.turn, ids: [] }); if (!db.ids.includes(srcPerm.id)) db.ids.push(srcPerm.id); }
      if (p.def.types.includes('planeswalker') && !this.isCreature(p)) p.counters.loyalty = Math.max(0, (p.counters.loyalty || 0) - n);
      else if (infect || (srcPerm && this.hasKw(srcPerm, 'wither'))) p.counters.m1m1 = (p.counters.m1m1 || 0) + n;
      else { p.damage += n; if (dt) p.deathtouched = true; }
      if (this.isCreature(p)) { const first = p.flags.dmgTurn !== this.turn; p.flags.dmgTurn = this.turn; this.queueEvent('dealtDamage', { subject: p, player: p.controller, amount: n, source: srcPerm, first, combat: !!combat }); }
      if (srcPerm?.zone === 'battlefield' && this.isCreature(p)) this.queueEvent('damageToCreature', { subject: srcPerm, player: srcPerm.controller, victim: p, amount: n }); // v1.154: any damage (Sword of Kaldra)
      if (combat && srcPerm?.zone === 'battlefield' && this.isCreature(p)) this.queueEvent('combatDamageCreature', { subject: srcPerm, player: srcPerm.controller, victim: p, amount: n });
    }
    // The Red Terror (v1.78): "Whenever a red source you control deals damage to one or more permanents and/or players" —
    // any source (a spell too), once per source for each batch of damage (one Blasphemous Act = one trigger).
    if (source?.def && !(this.pendingEv || []).some(([ev, c2]) => ev === 'sourceDamageOnce' && c2.subject === source)) {
      const ctl = source.zone === 'battlefield' ? source.controller : source.controller || source.owner;
      if (ctl) this.queueEvent('sourceDamageOnce', { subject: source, player: ctl, amount: n });
    }
    // Essence Sliver: "Whenever a Sliver deals damage…"
    if (srcPerm?.zone === 'battlefield' && srcPerm.def) this.queueEvent('dealsDamage', { subject: srcPerm, player: srcPerm.controller, amount: n });
    if (srcPerm && this.hasKw(srcPerm, 'lifelink')) this.gainLife(srcPerm.controller, n);
    this.dmgSeq = (this.dmgSeq || 0) + n; // v1.126: running total, so "the damage dealt this way" can be counted
    return n;
  }

  regenerate(p) {
    if (p.flags.regen !== this.turn || this._noRegen || p.flags.noRegen === this.turn) return false; // v1.130: "can't be regenerated"
    p.flags.regen = null; p.tapped = true; p.damage = 0; p.deathtouched = false;
    this.leaveBattlefield(p, true);
    this.log(`${p.def.name} regenerates.`);
    return true;
  }

  // Umbra armor (totem armor): "If enchanted creature would be destroyed, instead remove all damage from it and
  // destroy this Aura." (702.89)
  umbraSave(p) {
    const aura = this.allPerms().find((a) => a.attachedTo === p && (a.def.keywords?.has('umbra armor') || a.def.keywords?.has('totem armor')));
    if (!aura) return null;
    p.damage = 0; p.deathtouched = false;
    this.log(`${aura.def.name} is destroyed instead of ${p.def.name} (umbra armor).`);
    return aura;
  }
  async destroy(p) {
    if (p.zone !== 'battlefield') return;
    if (this.hasKw(p, 'indestructible')) { this.log(`${p.def.name} is indestructible.`); return; }
    if (p.counters?.shield > 0) { p.counters.shield -= 1; this.log(`${p.def.name}: a shield counter is removed instead.`); return; }
    { const aura = this.umbraSave(p); if (aura) { await this.moveCard(aura, 'graveyard'); return; } }
    if (this.regenerate(p)) return;
    const by = this.effCtl; const own = p.controller; const non = !this.isCreature(p);
    await this.moveCard(p, 'graveyard');
    if (non && by && this.effSeq != null && p.zone !== 'battlefield' && this.opponents(own).includes(by)) (this.th.lostToOpp ||= {})[own.index] = 1; // v1.170: Cobra Trap
    if (non && by && this.effSeq != null && p.zone !== 'battlefield' && this.opponents(own).includes(by)) this.queueEvent('destroyedByOpp', { subject: p, player: own, that: by }); // v1.169: Karmic Justice
  }
  noteUntap(p) { if (p.def.triggers.some((t) => t.on?.some((o) => o.event === 'becameUntapped'))) this.queueEvent('becameUntapped', { subject: p, player: p.controller }); } // v1.170
  cantSac(p) { return this.allPerms().some((a) => a.attachedTo === p && a.def.statics.some((st) => st.noSac)); } // v1.163: Assault Suit
  async sacrifice(p) { if (p.zone !== 'battlefield') return; if (this.cantSac(p)) { this.log(`${p.def.name} can't be sacrificed.`); return; } const ctl = p.controller; await this.moveCard(p, 'graveyard', { sac: true }); await this.fireTriggers('sacrificed', { subject: p, player: ctl }); }

  // ---------- state-based actions ----------
  // Phasing out (Unite the Coalition): treated as though it doesn't exist until its controller's next untap step.
  // Things attached to it phase out with it. It doesn't leave the battlefield, so nothing triggers.
  async phaseOut(p) {
    if (!p || p.zone !== 'battlefield') return;
    const pl = p.controller;
    const group = [p, ...this.allPerms().filter((a) => a.attachedTo === p)];
    for (const q of group) { this.remove(q); q.zone = 'phased'; (q.controller.phased ||= []).push(q); }
    if (this.combat) { this.combat.attackers = this.combat.attackers.filter((a) => a.attacker !== p); for (const a of this.combat.attackers) if (a.blockers) a.blockers = a.blockers.filter((b) => b !== p); }
    this.log(`${p.def.name} phases out until ${pl.name}'s next untap step.`);
  }
  // The back face of a transforming double-faced card (The Kami War → O-Kagachi Made Manifest).
  backFaceDef(c) {
    const sf = c.frontDef?.sf || c.def.sf; const f = sf?.card_faces?.[1];
    if (!f) return null;
    // Scryfall lists the keywords of both faces together; the back face only has the ones in its own text
    // (Nicol Bolas, the Arisen doesn't fly).
    const ft = (f.oracle_text || '').toLowerCase();
    const faceKw = (sf.keywords || []).filter((k) => ft.includes(k.toLowerCase()));
    const d = makeDef({ name: f.name, oracle_id: (sf.oracle_id || sf.name) + ':back', layout: 'normal', mana_cost: '', cmc: sf.cmc || 0, type_line: f.type_line, oracle_text: f.oracle_text || '', colors: f.colors || sf.colors || [], color_identity: sf.color_identity || [], keywords: faceKw, power: f.power, toughness: f.toughness, loyalty: f.loyalty, defense: f.defense, image: f.image || (sf.layout === 'flip' ? sf.image : undefined), artist: f.artist || sf.artist, legalities: {} });
    d.cmc = sf.cmc || 0;
    return d;
  }
  // A permanent's colors. Leyline of the Guildpact: "Each nonland permanent you control is all colors."
  colorsOf(p) {
    if (!p?.def) return [];
    if (p.flags?.colorEOT && p.flags.colorEOT.turn === this.turn) return p.flags.colorEOT.colors; // v1.132: until end of turn
    if (p.flags?.colorSet) return p.flags.colorSet; // the Laces (v1.122)
    { const an = p.zone === 'battlefield' && this.animPTAura?.(p); if (an?.colors?.length) return an.colors; } // v1.135: Zendikons
    { const lc = p.zone === 'battlefield' && this.landCreatureRule?.(p); if (lc?.color) return [lc.color]; } // Kormus Bell (v1.122)
    if (p.def.statics?.some((st) => st.kind === 'selfAllColors')) return ['W', 'U', 'B', 'R', 'G'];
    if (p.zone === 'battlefield' && !p.def.isLand && p.controller?.battlefield?.some((q) => q.def.statics?.some((st) => st.kind === 'allColors'))) return ['W', 'U', 'B', 'R', 'G'];
    const plus = p.zone === 'battlefield' ? this.allPerms().filter((a) => a.attachedTo === p).flatMap((a) => a.def.statics.map((st) => st.addColor).filter(Boolean)) : []; // v1.160: Blade of the Oni
    return plus.length ? [...new Set([...(p.def.colors || []), ...plus])] : p.def.colors || [];
  }
  async checkSBA() {
    // v1.123: Control Magic / Steal Artifact — you control the enchanted permanent while the Aura stays on it.
    this.syncChanged(); // v1.162
    this.syncStation();
    for (const p of this.allPerms()) for (const st of p.def.statics) if (st.kind === 'winAtCounters' && (p.counters[st.counter] || 0) >= st.n && !p.flags.wonBy) { p.flags.wonBy = true; await this.runEffects([{ type: 'winGame' }], { source: p, controller: p.controller, targets: [] }); if (this.over) return; } // v1.167: Darksteel Reactor
    if (this.monarch) for (const c of this.players.flatMap((q) => q.exile).filter((x) => x.flags?.monarchExile != null && x.flags.monarchExile !== this.monarch.index)) { this.log(`${c.def.name} returns (${this.monarch.name} is the monarch).`); await this.moveCard(c, 'battlefield', { controller: c.owner }); } // v1.164: Palace Jailer
    for (const a of this.allPerms()) if (a.attachedTo?.zone === 'battlefield' && a.def.statics.some((st) => st.kind === 'auraControl') && a.attachedTo.controller !== a.controller) this.changeControl(a.attachedTo, a.controller, { whileSource: a });
    // v1.128: Welcome to . . . — the 0/4 Wall lasts only while its controller still controls the Saga.
    for (const p of this.allPerms()) if (p.flags.wallWhile && !p.flags.wallWhile.ctl.battlefield.some((q) => q.id === p.flags.wallWhile.src)) { delete p.flags.wallWhile; p.flags.animated = false; delete p.flags.basePTFixed; if (p.flags.addSubtypes) p.flags.addSubtypes = p.flags.addSubtypes.filter((t) => t !== 'wall'); this.log(`${p.def.name} is no longer a Wall.`); }
    // v1.123: Pirate Ship / Sea Serpent — "When you control no Islands, sacrifice ~."
    for (const p of this.allPerms()) { const st = p.def.statics.find((x) => x.kind === 'sacIfNoLand'); if (st && !p.controller.battlefield.some((q) => this.hasSubtype(q, st.sub))) { this.log(`${p.def.name} is sacrificed (no ${st.sub}s).`); await this.sacrifice(p); } }
    for (let guard = 0; guard < 20; guard++) {
      let changed = false;
      for (const pl of this.alive) {
        let why = '';
        if (pl.life <= 0) why = 'life total reached 0';
        else if (pl.poison >= 10) why = '10 poison counters';
        else if (pl.drewEmpty) why = 'drew from an empty library';
        else { const cd = Object.entries(pl.commanderDamage).find(([, v]) => v >= 21); if (cd) why = '21 commander damage'; }
        if (why && this.cantLose(pl)) { pl.drewEmpty = false; if (pl.cantLoseNoted !== this.turn) { pl.cantLoseNoted = this.turn; this.log(`${pl.name} can't lose the game (${why}).`, 'big'); } why = ''; } // v1.154
        if (why) { await this.eliminate(pl, why); changed = true; }
        else { this.checkAscend(pl); this.checkStory(pl); }
      }
      for (const p of [...this.allPerms()]) {
        if (p.zone !== 'battlefield') continue;
        // Mazemind Tome: "When there are four or more page counters on ~, …"
        for (const st of p.def.statics) if (st.kind === 'counterThreshold' && (p.counters[st.counter] || 0) >= st.n && p.flags.thresholdDone !== p.ts) { p.flags.thresholdDone = p.ts; await this.runEffects(st.effects, { source: p, controller: p.controller, targets: [], subject: p }); changed = true; }
        if (p.zone !== 'battlefield') continue;
        // "…gains X for as long as you control ~" (Kyodai, v1.84): the effect ends once you no longer control the source.
        if (p.temp.some((t) => t.whileSrc)) p.temp = p.temp.filter((t) => !t.whileSrc || this.players.some((q) => q.id === t.whileCtl && q.battlefield.some((c) => c.id === t.whileSrc && (!t.whileTapped || c.tapped))));
        // "…for as long as you control ~" (Dragonlord Silumgar): control goes back once the source is gone.
        if (p.flags.controlWhile && !p.controller.battlefield.some((q) => q.id === p.flags.controlWhile.src && (!p.flags.controlWhile.tapped || q.tapped))) { // v1.158: or "remains tapped"
          const back = p.flags.controlWhile.back; delete p.flags.controlWhile; if (!back.lost) { this.changeControl(p, back, {}); changed = true; } continue; }
        if (this.isCreature(p)) {
          const t = this.toughness(p);
          // A creature whose size the game can't count (ptManual) isn't killed for it: set its size with counters.
          if (t <= 0 && p.def.statics.some((x) => x.kind === 'ptManual') && !p.flags.ptManualNoted) { p.flags.ptManualNoted = true; this.log(`Manual step: ${p.def.name}'s size depends on "${p.def.statics.find((x) => x.kind === 'ptManual').count}", which the game can't count yet — give it +1/+1 counters to match (☰ → Tools).`, 'warn'); }
          const manualSize = t <= 0 && p.def.statics.some((x) => x.kind === 'ptManual');
          if (t <= 0 && !manualSize) { this.log(`${p.def.name} dies (0 toughness).`); await this.moveCard(p, 'graveyard'); changed = true; continue; }
          if (!(manualSize && !p.damage) && (p.damage >= t || (p.deathtouched && p.damage > 0)) && !this.hasKw(p, 'indestructible')) { const aura = this.umbraSave(p); if (aura) { await this.moveCard(aura, 'graveyard'); changed = true; continue; } }
          if (!(manualSize && !p.damage) && (p.damage >= t || (p.deathtouched && p.damage > 0)) && !this.hasKw(p, 'indestructible') && !this.regenerate(p)) { this.log(`${p.def.name} dies.`); await this.moveCard(p, 'graveyard'); changed = true; continue; }
        }
        if (p.def.types.includes('planeswalker') && !this.isCreature(p) && (p.counters.loyalty || 0) <= 0) { this.log(`${p.def.name} runs out of loyalty.`); await this.moveCard(p, 'graveyard'); changed = true; continue; }
        // v1.156: Bestow — an unattached bestowed Aura stops being an Aura and is a creature again (702.103f).
        if (p.permDef && p.def.sf?.bestowed && (!p.attachedTo || p.attachedTo.zone !== 'battlefield')) { p.def = p.permDef; delete p.permDef; p.attachedTo = null; this.log(`${p.def.name} is a creature now.`); changed = true; continue; }
        if (p.def.subtypes.includes('aura') && !(p.flags.enchantedPlayer != null && !p.attachedTo && this.alive.some((q) => q.id === p.flags.enchantedPlayer)) /* v1.171: a Curse is on a player */ && (!p.attachedTo || p.attachedTo.zone !== 'battlefield')) { await this.moveCard(p, 'graveyard'); changed = true; continue; }
        if (p.attachedTo && p.attachedTo.zone !== 'battlefield') p.attachedTo = null;
        // v1.160: what was attached to a creature that reconfigured comes off (Equipment) or goes to the graveyard (an Aura on a creature).
        if (p.attachedTo && this.reconfigured(p.attachedTo)) {
          if (p.def.subtypes.includes('equipment')) { this.log(`${p.def.name} comes off ${p.attachedTo.def.name} (not a creature now).`); p.attachedTo = null; changed = true; }
          else if (p.def.subtypes.includes('aura') && /^creature$|^creature (?!.*\bland\b)/.test(p.def.enchant || '')) { await this.moveCard(p, 'graveyard'); changed = true; continue; }
        }
        // +1/+1 and -1/-1 counters annihilate.
        if (p.counters.p1p1 && p.counters.m1m1) { const k = Math.min(p.counters.p1p1, p.counters.m1m1); p.counters.p1p1 -= k; p.counters.m1m1 -= k; }
      }
      // Legend rule: keep the newest.
      for (const pl of this.alive) {
        const seen = new Map();
        for (const p of [...pl.battlefield].sort((a, b) => b.ts - a.ts)) {
          if (!p.def.isLegendary) continue;
          if (pl.battlefield.some((g2) => g2.def.statics.some((st) => st.kind === 'noLegendRule' && this.hasSubtype(p, st.subtype)))) continue;
          if (seen.has(p.def.name)) { this.log(`Legend rule: ${p.def.name} goes to the graveyard.`); await this.moveCard(p, 'graveyard'); changed = true; } else seen.set(p.def.name, p);
        }
      }
      if (!changed) break;
    }
    if (this.alive.length <= 1 && !this.over) this.finish(this.alive[0] || null);
  }

  async eliminate(pl, why) {
    if (why !== 'conceded' && this.cantLose(pl)) { this.log(`${pl.name} can't lose the game.`, 'big'); return; } // v1.154: Platinum Angel (a player can always concede)
    pl.lost = true; pl.lostReason = why;
    this.stats.kills.push({ p: pl.index, by: pl.lastHitBy ? pl.lastHitBy.index : null, round: Math.max(...this.players.map((q) => q.turnsTaken || 0)), why });
    for (const q of this.allPerms()) if (q.flags.enchantedPlayer === pl.id && q.controller !== pl && q.def.triggers.some((t2) => t2.on.some((o) => o.event === 'enchantedLost'))) (this.lostCurses ||= []).push({ src: q, x: q.counters.spite || 0 }); // v1.171: Curse of Vengeance
    if (this.monarch === pl) this.monarch = this.activePlayer() !== pl ? this.activePlayer() : null;
    this.log(`${pl.name} is out: ${why}.`, 'big');
    for (const p of [...this.allPerms()]) if (p.owner === pl || p.controller === pl) { this.leaveBattlefield(p); this.remove(p); p.zone = 'gone'; }
    this.stack = this.stack.filter((s) => s.controller !== pl);
    this.io.update();
  }

  // A manifested 2/2 turned face up becomes the real card (counters, tapped state and combat are kept).
  async turnFaceUp(tk, x = 0, mega = false) {
    // v1.156: Morph — the same object, so counters, damage, tapped state, Auras and combat all stay (707.8).
    if (this.isFaceDown(tk) && tk.zone === 'battlefield') {
      tk.def = tk.permDef; delete tk.permDef; if (x) tk.flags.xPaid = x;
      for (const st of tk.def.statics) if (st.kind === 'faceUpCounters') this.addCounters(tk, 'p1p1', st.n);
      if (mega) this.addCounters(tk, 'p1p1', 1); // v1.157: Megamorph
      this.log(`${tk.controller.name} turns a face-down creature face up: ${tk.def.name}.`, 'big'); this.io.update();
      this.queueEvent('turnedFaceUp', { subject: tk, player: tk.controller }); return true;
    }
    const c = tk.manifestOf; if (!c || c.zone !== 'exile' || tk.zone !== 'battlefield') return false;
    const pl = tk.controller; const keep = { counters: { ...tk.counters }, tapped: tk.tapped, damage: tk.damage };
    const atk = this.combat?.attackers.find((a) => a.attacker === tk);
    this.leaveBattlefield(tk); this.remove(tk); tk.zone = 'gone';
    this.remove(c); delete c.flags.manifested; c.controller = pl; c.zone = null; this.put(c, pl, 'battlefield'); c.ts = ++this.ts;
    Object.assign(c, { counters: keep.counters, tapped: keep.tapped, damage: keep.damage, sick: false });
    // Hooded Hydra (v1.121): "As ~ is turned face up, put five +1/+1 counters on it."
    for (const st of c.def.statics) if (st.kind === 'faceUpCounters') c.counters.p1p1 = (c.counters.p1p1 || 0) + st.n;
    if (atk) this.combat.attackers.push({ ...atk, attacker: c, blockers: [] });
    this.log(`${pl.name} turns a face-down creature face up: ${c.def.name}.`, 'big'); this.io.update();
    this.queueEvent('turnedFaceUp', { subject: c, player: pl }); // v1.133: "When ~ is turned face up, …"
    return true;
  }
  // ---- Responding to abilities (v1.38) ----
  // Activated and triggered abilities resolve straight away in this engine, so the moment before they resolve is the
  // "on the stack" window: Not of This World (counter target spell or ability that targets a permanent you control) and
  // Abstruse Archaic (copy target ability you control from a colorless source) are offered there.
  abilityTargetable(e, pl) {
    const pa = this.pendingAbility; if (!pa || pa.countered || pa.controller === pl) return false;
    if (e.targetsYours && !(pa.targets || []).flat().some((z) => z?.kind === 'perm' && z.perm.controller === pl)) return false;
    return true;
  }
  bigTargetFor(pl, power) {
    const hits = (ts) => (ts || []).flat().some((z) => z?.kind === 'perm' && z.perm.controller === pl && this.isCreature(z.perm) && this.power(z.perm) >= power);
    return hits(this.pendingAbility?.targets) || this.stack.some((it) => it.controller !== pl && hits(it.chosen?.targets));
  }
  async abilityWindow(pl, src, chosen, isTrig = false) {
    if (this._inWindow || !chosen?.effects?.length || this.over) return { countered: false };
    const pa = { source: src, controller: pl, effects: chosen.effects, targets: chosen.targets, countered: false, isTrig };
    this._inWindow = true; const prev = this.pendingAbility; this.pendingAbility = pa;
    try {
      // Opponents: counter it?
      for (const o of this.opponents(pl)) {
        if (pa.countered) break;
        const acts = this.legalActions(o, { instantOnly: true }).filter((a) => a.type === 'cast' && (a.card.def.spell?.effects || []).some((e) => e.type === 'counter' && e.orAbility && this.abilityTargetable(e, o)));
        if (!acts.length) continue;
        const harmful = chosen.effects.some((e) => ['destroy', 'exile', 'bounce', 'damage', 'gainControl', 'tap', 'pump', 'fight', 'bite', 'edict', 'counters'].includes(e.type) && (pa.targets || []).flat().some((z) => z?.kind === 'perm' && z.perm.controller === o));
        const want = o.isAI ? harmful && chosen.effects.some((e) => !['pump', 'counters'].includes(e.type) || this.signed(e.p || '0') < 0) : await o.ctrl.yesNo(this, o, `${src.def.name}'s ability targets your permanent. Cast ${acts[0].card.def.name} to counter it?`, src);
        if (want) await this.castSpell(o, acts[0].card, { flashback: acts[0].flashback });
      }
      // v1.166: Strionic Resonator — copy a triggered ability (asked only when it does something the game can copy).
      if (!pa.countered && isTrig) for (const ab of [...pl.battlefield]) {
        const idx = ab.def.activated.findIndex((x) => x.effects?.some((e) => e.type === 'copyAbility' && e.trig)); if (idx < 0 || !this.canPayAbility(pl, ab, ab.def.activated[idx])) continue;
        const want = pl.isAI ? (pl.ctrl.effectsValue ? pl.ctrl.effectsValue(this, pl, chosen.effects, src) > 2 : false) : await pl.ctrl.yesNo(this, pl, `Copy ${src.def.name}'s triggered ability with ${ab.def.name}?`, src);
        if (want) await this.activate(pl, ab, idx); break;
      }
      // You: copy it with Abstruse Archaic?
      if (!pa.countered && src?.def && (!(src.def.colors || []).length || this.isType(src, 'artifact'))) {
        for (const ab of pl.battlefield) {
          const idx = ab.def.activated.findIndex((x) => x.effects?.some((e) => e.type === 'copyAbility' && !e.trig && (e.artifact ? this.isType(src, 'artifact') : !(src.def.colors || []).length)));
          if (idx < 0 || ab === src || !this.canPayAbility(pl, ab, ab.def.activated[idx])) continue;
          const want = pl.isAI ? (pl.ctrl.effectsValue ? pl.ctrl.effectsValue(this, pl, chosen.effects, src) > 1 : true) : await pl.ctrl.yesNo(this, pl, `Copy ${src.def.name}'s ability with ${ab.def.name}?`, ab);
          if (want) await this.activate(pl, ab, idx);
          break;
        }
      }
    } finally { this.pendingAbility = prev; this._inWindow = false; }
    return { countered: pa.countered };
  }
  // Ascend: once you control ten or more permanents while an ascend source is around, you have the city's blessing for the rest of the game.
  // v1.161: Storied — with a storied permanent and three or more artifacts, legendaries and/or Sagas, you have an enduring story for the rest of the game.
  checkStory(pl) {
    if (pl.story || pl.lost || !pl.battlefield.some((q) => q.def.keywords?.has('storied'))) return;
    if (pl.battlefield.filter((q) => q.def.types.includes('artifact') || this.isLegend(q) || q.def.subtypes.includes('saga')).length >= 3) { pl.story = true; this.log(`${pl.name} has an enduring story.`, 'big'); }
  }
  checkAscend(pl, extra = null) {
    if (pl.cityBlessing || pl.lost || pl.battlefield.length < 10) return;
    if (pl.battlefield.some((q) => q.def.keywords?.has('ascend')) || extra?.def?.keywords?.has('ascend')) { pl.cityBlessing = true; this.log(`${pl.name} gets the city's blessing.`, 'big'); }
  }
  // Devotion: the coloured mana symbols among the mana costs of permanents you control (hybrid counts for each colour).
  devotionAny(pl, cols) { let n = 0; for (const p of pl.battlefield) { const c = p.def.cost; if (!c) continue; for (const k of cols) n += c[k] || 0; for (const h of [...(c.hybrid || []), ...(c.phyrexian || [])]) if (cols.some((k) => String(h).includes(k))) n++; } return n; }
  devotion(pl, col) { let n = 0; for (const p of pl.battlefield) { const c = p.def.cost; if (!c) continue; n += c[col] || 0; for (const h of c.hybrid || []) if (String(h).includes(col)) n++; for (const h of c.phyrexian || []) if (String(h).includes(col)) n++; } return n; }
  // Gain control of a permanent (until end of turn, or for as long as the source stays under the new controller).
  changeControl(p, to, { eot = false, whileSource = null, whileTapped = false } = {}) {
    if (!p || p.zone !== 'battlefield' || !to || to.lost) return;
    const from = p.controller;
    if (eot) p.flags.controlEOT = from; else delete p.flags.controlEOT;
    if (whileSource) p.flags.controlWhile = { src: whileSource.id, back: from, ...(whileTapped ? { tapped: true, by: to } : {}) };
    if (from === to) return;
    const keepAtts = this.allPerms().filter((a) => a.attachedTo === p); // v1.123: Auras and Equipment stay attached when control changes
    this.leaveBattlefield(p, true); this.remove(p);
    p.controller = to; this.put(p, to, 'battlefield'); p.sick = true; p.ts = ++this.ts;
    for (const a of keepAtts) if (a.zone === 'battlefield') a.attachedTo = p;
    this.log(`${to.name} gains control of ${p.def.name}${eot ? ' until end of turn' : ''}.`);
  }
  finish(winner) {
    this.over = true; this.winner = winner;
    this.log(winner ? `${winner.name} wins!` : 'The game is a draw.', 'big');
    this.io.gameOver(winner);
  }

  // ---------- game flow ----------
  async start() {
    // Tutorials: settings.stacked = { first, players: [{ top: [names, top card first] }, …] } puts those cards on top
    // of the library in that order (the first 7 become the opening hand with mulligan 'none') and fixes who goes first.
    const stacked = this.settings.stacked;
    for (const pl of this.players) {
      this.shuffleLibrary(pl);
      const top = stacked?.players?.[pl.index]?.top;
      if (top?.length) {
        const picked = [];
        for (const name of top) { const i = pl.library.findIndex((c) => c.def.name === name); if (i >= 0) picked.push(pl.library.splice(i, 1)[0]); }
        pl.library.push(...picked.reverse()); // the end of the array is the top
      }
      pl.startDeckSize = pl.library.length + pl.command.length; pl.startLife = pl.life;
    }
    if (stacked) { this.active = (stacked.first || 0) % this.players.length; this.log(`${this.players[this.active].name} goes first.`); }
    else this.active = (await this.rollForFirst()).index;
    this.stats.firstPlayer = this.active; // v1.158
    for (const pl of this.players) await this.mulligan(pl);
    for (const pl of this.players) this.stats.seen[pl.index] = pl.hand.map((c) => c.def.name); // the kept opening hand (Deck Report Card)
    // Opposition Agent (v1.122): library searches go through one hook, so the Agent's controller can make the choice and the found cards are exiled for them.
    for (const p of this.players) { const ctl = p.ctrl; if (!ctl || ctl.__oaGame === this) continue; const orig = ctl.__oaOrig || ctl.chooseCards.bind(ctl); ctl.__oaOrig = orig; ctl.__oaGame = this;
      ctl.chooseCards = async (g, who, o, ...rest) => {
        const searching = ['tutor', 'ramp'].includes(o?.purpose) && (o.cards || []).some((c) => c.zone === 'library' && c.owner === who);
        const agent = searching && g.opponents(who).find((q) => q.battlefield.some((b) => b.def.statics.some((st) => st.kind === 'oppAgent')));
        const res = agent && agent.ctrl?.__oaOrig ? await agent.ctrl.__oaOrig(g, agent, { ...o, title: `Opposition Agent — you search ${who.name}'s library: ${o.title || ''}` }, ...rest) : await orig(g, who, o, ...rest);
        if (agent) g.oaPick = { by: agent, ids: new Set((res || []).map((c) => c.id)) };
        return res;
      }; }
    // Leylines: begin the game with them on the battlefield.
    for (const pl of this.players) for (const c of pl.hand.filter((x) => x.def.flags?.leyline)) {
      if (pl.isAI || await pl.ctrl.yesNo(this, pl, `Begin the game with ${c.def.name} on the battlefield?`, c)) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${pl.name} begins the game with ${c.def.name} on the battlefield.`); }
    }
    // Gemstone Caverns (v1.122): not the starting player — begin with it on the battlefield with a luck counter, then exile a card from hand.
    for (const pl of this.players) if (pl !== this.players[this.active]) for (const c of pl.hand.filter((x) => x.def.flags?.gemstone).slice(0, 1)) {
      if (pl.hand.length < 2 || !(pl.isAI || await pl.ctrl.yesNo(this, pl, `Begin the game with ${c.def.name} on the battlefield (exile a card from your hand)?`, c))) continue;
      await this.moveCard(c, 'battlefield', { controller: pl }); c.counters.luck = 1;
      const rest = pl.hand.filter((x) => x !== c);
      const [ex] = pl.isAI ? [[...rest].sort((x1, x2) => (x2.def.isLand - x1.def.isLand) || x2.def.cmc - x1.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Gemstone Caverns: exile a card from your hand', cards: rest, min: 1, max: 1, purpose: 'exile' });
      if (ex) await this.moveCard(ex, 'exile');
      this.log(`${pl.name} begins the game with ${c.def.name} on the battlefield${ex ? ` and exiles ${ex.def.name}` : ''}.`);
    }
    this.io.update();
  }

  // Who goes first (v1.77, rule 103.1): every player rolls a d20, ties among the highest roll again, and the winner
  // chooses who takes the first turn. AIs always choose themselves. Goldfish don't roll. io.firstRoll shows the dice
  // and, when the winner is the person at this device, returns the player they picked.
  async rollForFirst() {
    const ps = this.players.filter((p) => !p.goldfish);
    if (ps.length < 2) { const f = ps[0] || this.players[0]; this.log(`${f.name} goes first.`); return f; }
    const rounds = []; let tied = ps;
    for (let i = 0; i < 20 && tied.length > 1; i++) {
      const rolls = tied.map((p) => ({ player: p, n: 1 + Math.floor(this.rng() * 20) }));
      rounds.push(rolls);
      this.log(`${i ? 'Tie — rolling again: ' : 'Rolling for who goes first: '}${rolls.map((r) => `${r.player.name} ${r.n}`).join(', ')}.`);
      const top = Math.max(...rolls.map((r) => r.n));
      tied = rolls.filter((r) => r.n === top).map((r) => r.player);
    }
    const winner = tied[0];
    const local = !winner.isAI && !winner.ctrl?.remote;
    let first = winner;
    const picked = await this.io.firstRoll?.({ rounds, winner, players: ps, choose: local });
    if (local && picked && ps.includes(picked)) first = picked;
    else if (!winner.isAI && winner.ctrl?.remote && winner.ctrl.yesNo) {
      const goFirst = await winner.ctrl.yesNo(this, winner, 'You won the roll! Do you want to go first?');
      if (goFirst === false) first = ps[(ps.indexOf(winner) + 1) % ps.length];
    }
    this.log(first === winner ? `${winner.name} wins the roll and goes first.` : `${winner.name} wins the roll and chooses ${first.name} to go first.`, 'big');
    return first;
  }

  async mulligan(pl) {
    if (pl.goldfish) return;
    if (this.settings.mulligan === 'none') { await this.draw(pl, 7); return; }
    // London mulligan. 'commander': the first mulligan is free. 'london': none free. 'unlimited': redraw 7 freely.
    const rule = this.settings.mulligan;
    for (let n = 0; n < 7; n++) {
      await this.draw(pl, 7);
      const keep = await pl.ctrl.keepHand(this, pl, pl.hand, rule === 'unlimited' ? 0 : n);
      if (keep) {
        const bottom = rule === 'unlimited' ? 0 : Math.max(0, n - (rule === 'london' ? 0 : 1));
        if (bottom) {
          const cards = await pl.ctrl.chooseCards(this, pl, { title: `Put ${bottom} card(s) on the bottom`, cards: pl.hand, min: bottom, max: bottom, purpose: 'bottom' });
          for (const c of cards) { this.remove(c); this.put(c, pl, 'library', false); }
        }
        if (n) this.log(`${pl.name} keeps after ${n} mulligan${n > 1 ? 's' : ''}.`);
        return;
      }
      for (const c of [...pl.hand]) { this.remove(c); this.put(c, pl, 'library'); }
      this.shuffleLibrary(pl);
    }
  }

  // resume: continue a restored game from its saved checkpoint instead of starting fresh.
  async run({ resume = false } = {}) {
    if (!resume) await this.start();
    if (!resume && this.settings.testSetup) { await this.settings.testSetup(this); this.io.update(); }
    let resumeAt = resume ? this.resumePoint : null;
    while (!this.over) {
      await this.takeTurn(this.activePlayer(), resumeAt);
      resumeAt = null;
      if (this.over) break;
      // Extra turns (Rise of the Eldrazi, Time Warp): the same player goes again.
      { const cur = this.activePlayer(); if (cur && cur.extraTurns > 0 && this.opponents(cur).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'oppsNoExtraTurns')))) { this.log(`${cur.name} skips the extra turn.`); cur.extraTurns = 0; cur.extraTurnTags = []; } } // v1.170: Stranglehold
      { const cur = this.activePlayer(); if (cur && !cur.lost && cur.extraTurns > 0) { cur.extraTurns--; if (cur.extraTurnTags?.pop() === 'lose') cur.loseThisTurnEnd = true; /* v1.135: Final Fortune (the last extra turn added is taken first) */ this.log(`${cur.name} takes an extra turn.`, 'big'); if (this.turn >= this.settings.maxTurns * this.players.length) { this.log('Turn limit reached.'); this.finish(maxBy(this.alive, (p) => p.life)); } continue; } }
      do { this.active = (this.active + 1) % this.players.length; } while (this.players[this.active].lost || (this.alive.length > 1 && this.players[this.active].skipTurns > 0 && (this.players[this.active].skipTurns--, this.log(`${this.players[this.active].name} skips their turn.`, 'big'), true))); // v1.129: Meditate
      if (this.turn >= this.settings.maxTurns * this.players.length) { this.log('Turn limit reached.'); this.finish(maxBy(this.alive, (p) => p.life)); }
    }
    return this.winner;
  }

  async setPhase(ph, keepPool = false) { this.phase = ph; if (!keepPool) this.players.forEach((p) => { const keep = p.battlefield.flatMap((q) => q.def.statics).filter((st) => st.kind === 'keepMana').map((st) => st.color); p.pool = keep.length ? (p.pool || []).filter((c) => keep.includes(c)) : []; p.poolArtifact = 0; p.poolR = (p.poolR || []).filter((m) => m.keep === this.turn && ph !== 'cleanup'); }); this.io.update(); }

  // A safe point where the whole game can be saved: the stack is empty and no prompt is half-answered.
  // started=false: at the start of a phase (nothing in it has happened yet).
  // started=true: inside a main phase, between actions.
  checkpoint(started) {
    if (this.over || this.stack.length) return;
    this.resumePoint = { phase: this.phase, started };
    this.io.checkpoint?.(this);
  }

  async takeTurn(pl, resumeAt = null) {
    const startIdx = resumeAt ? PHASES.indexOf(resumeAt.phase) : 0;
    if (!resumeAt) {
      this.turn++;
      pl.turnsTaken = (pl.turnsTaken || 0) + 1;
      this.lastHist = this.hist; this.lastHist.activeIndex = this.lastActiveIndex; this.lastActiveIndex = pl.index; // v1.125: "last turn" (werewolves, day/night)
      this.hist = this.newHist(); // v1.115: a new turn record (life gained/lost, tokens, casts, deaths … all start at zero)
      this.dayNightCheck();
      this.log(`— Round ${pl.turnsTaken}: ${pl.name} —`, 'turn');
    this.stats.life.push({ turn: this.turn, p: pl.index, round: pl.turnsTaken, lives: this.players.map((q) => (q.lost ? 0 : q.life)) });
    }
    for (let i = Math.max(0, startIdx); i < PHASES.length; i++) {
      const ph = PHASES[i];
      const began = !!(resumeAt && i === startIdx && resumeAt.started);
      await this.setPhase(ph, began);
      if (!began) this.checkpoint(false);
      await this.runPhase(pl, ph, began);
      if (this.over || pl.lost) return;
      if (this.endTurnNow) { this.endTurnNow = false; this.combat = null; i = PHASES.indexOf('cleanup') - 1; }
    }
  }

  async runPhase(pl, ph, began) {
    switch (ph) {
      case 'untap':
        pl.untappedAtStart = pl.battlefield.filter((q) => this.isLand(q) && !q.tapped).length; // Power Surge (v1.123)
        pl.landsPlayed = 0;
        pl.landLimit = 1 + pl.battlefield.reduce((n2, c) => n2 + c.def.statics.filter((st) => st.kind === 'extraLand' && !st.cond && !st.each).length, 0) + this.allPerms().reduce((n2, c) => n2 + c.def.statics.filter((st) => st.kind === 'extraLand' && st.each).length, 0); // v1.165: each player (Rites of Flourishing)
        for (const q of this.allPerms()) if (q.goadedBy === pl.id) q.goadedBy = null;
        pl.kardurOn = false; // v1.171
        for (const q of this.players) if (q.noAttackOn?.length) q.noAttackOn = q.noAttackOn.filter((i) => i !== pl.index); // v1.163: Orzhov Advokist, "until your next turn"
        for (const q of this.allPerms()) if (q.temp.some((t) => t.until === pl.id)) q.temp = q.temp.filter((t) => t.until !== pl.id);
        this.extraCombats = 0;
        for (const q of this.opponents(pl)) for (const p of q.battlefield) if (p.def.statics.some((st) => st.kind === 'untapOthers' && !st.group)) p.tapped = false;
        for (const q of this.opponents(pl)) for (const src of q.battlefield) for (const st of src.def.statics) if (st.kind === 'untapOthers' && st.group) for (const p of q.battlefield) if (this.matchesFilter(p, st.group, q, src)) p.tapped = false; // v1.165: Seedborn Muse — untap all of a group during each other player's untap step
        if (pl.skipUntapSteps > 0) { pl.skipUntapSteps--; this.log(`${pl.name} skips their untap step.`); for (const p of pl.battlefield) { p.sick = false; p.flags.loyaltyUsed = false; } return; }
        // Karn +1 (v1.122): artifacts animated "until your next turn" stop being creatures.
        for (const p of this.allPerms()) if (p.flags.animUntil === pl.id) { delete p.flags.animUntil; p.flags.animated = false; delete p.flags.basePTFixed; this.log(`${p.def.name} is no longer a creature.`); }
        // Phasing: permanents that phased out phase back in.
        for (const p of [...(pl.phased || [])]) { this.put(p, pl, 'battlefield'); this.log(`${p.def.name} phases in.`); }
        pl.phased = [];
        // v1.122: Stasis (no untap step), Smoke / Winter Orb (one creature / land), Meekstone (power 3+ creatures stay tapped).
        const allSt = this.allPerms().flatMap((q) => q.def.statics.map((st) => ({ st, q })));
        const stasis = allSt.some((z) => z.st.kind === 'stasis');
        const limC = allSt.some((z) => z.st.kind === 'untapOne' && z.st.what === 'creature'); const limL = allSt.some((z) => z.st.kind === 'untapOne' && z.st.what === 'land' && !(z.st.whileUntapped && z.q.tapped));
        const meek = allSt.filter((z) => z.st.kind === 'meekstone').map((z) => z.st.n); let usedC = 0; let usedL = 0;
        if (stasis) this.log(`${pl.name} skips their untap step (Stasis).`);
        const untapOk = (p) => { if (stasis) return false; if (meek.length && this.isCreature(p) && this.power(p) >= Math.min(...meek)) return false;
          if (limC && this.isCreature(p) && p.tapped) { if (usedC) return false; usedC++; } else if (limL && this.isLand(p) && p.tapped) { if (usedL) return false; usedL++; } return true; };
        // v1.125: "You may choose not to untap ~" — the AI keeps it tapped when something lasts "for as long as ~ remains tapped".
        for (const p of pl.battlefield) if (p.tapped && p.def.flags?.mayNotUntap && !p.flags.skipUntap) {
          const keep = pl.isAI ? /remains tapped/.test(p.def.oracle || '') && this.allPerms().some((q) => q.temp.some((t) => t.whileTapped && t.whileSrc === p.id)) : await pl.ctrl.yesNo(this, pl, `Leave ${p.def.name} tapped this untap step?`, p);
          if (keep) { p.flags.skipUntap = true; this.log(`${pl.name} leaves ${p.def.name} tapped.`); }
        }
        const order = [...pl.battlefield].sort((x1, x2) => (this.isLand(x2) && x2.def.mana?.length ? 1 : 0) - (this.isLand(x1) && x1.def.mana?.length ? 1 : 0));
        for (const p of order) { if (p.flags.skipUntap) p.flags.skipUntap = false; else if (!p.flags.noUntap && !p.temp.some((t) => t.keywords?.includes('nountap')) && !p.def.statics.some((s) => s.kind === 'noUntap') && !this.attachedNoUntap(p, pl) && untapOk(p)) { if (p.tapped) this.noteUntap(p); p.tapped = false; } p.sick = false; p.flags.loyaltyUsed = false; }
        return;
      case 'upkeep':
        await this.suspendUpkeep(pl);
        if (this.over || pl.lost) return;
        // v1.150: "Transform ~ at the beginning of the next upkeep." (Archangel Avacyn, Aang) — any player's next upkeep.
        for (const id of this.upkeepTransforms?.splice(0) || []) { const c = this.allPerms().find((q) => q.id === id); if (c) await this.runEffects([{ type: 'transformSelf' }], { source: c, controller: c.controller, targets: [] }); }
        // Cumulative upkeep (v1.122, Infernal Darkness): an age counter, then pay the cost once per age counter or sacrifice it.
        for (const p of pl.battlefield.filter((q) => q.def.statics.some((st) => st.kind === 'cumUpkeep'))) {
          const st = p.def.statics.find((x2) => x2.kind === 'cumUpkeep'); p.counters.age = (p.counters.age || 0) + 1; const k = p.counters.age;
          const cost = parseCost(st.mana.repeat(k)); const life = (st.life || 0) * k;
          const plan = planPayment(this, pl, cost); const can = !!plan && pl.life > life;
          const pay = can && (pl.isAI ? pl.life - life > 8 && k <= 4 : await pl.ctrl.yesNo(this, pl, `${p.def.name}: pay ${st.mana.repeat(k).toUpperCase()}${life ? ` and ${life} life` : ''} to keep it?`, p));
          if (pay) { await executePayment(this, pl, plan); if (life) this.loseLife(pl, life, p, true); this.log(`${pl.name} pays the cumulative upkeep for ${p.def.name} (${k}).`); }
          else { this.log(`${pl.name} doesn't pay; ${p.def.name} is sacrificed.`); await this.sacrifice(p); }
        }
        // Rebound: cast the exiled card free at the beginning of your next upkeep.
        for (const c of pl.exile.filter((x2) => x2.flags.rebound)) {
          delete c.flags.rebound;
          if (await pl.ctrl.yesNo(this, pl, `Rebound: cast ${c.def.name} without paying its mana cost?`, c)) { this.log(`${pl.name} casts ${c.def.name} from rebound.`); await this.castSpell(pl, c, { free: true }); }
          if (this.over || pl.lost) return;
        }
        for (const p of [...pl.battlefield]) {
          if (p.flags.echoDue) {
            p.flags.echoDue = false;
            const ec = parseCost(this.altExtras(p.def.kw.echo).mana);
            if (planPayment(this, pl, ec) && (await pl.ctrl.yesNo(this, pl, `Pay echo ${p.def.kw.echo} for ${p.def.name}? (No = sacrifice it)`, p))) { await executePayment(this, pl, planPayment(this, pl, ec)); this.log(`${pl.name} pays echo for ${p.def.name}.`); }
            else { this.log(`${pl.name} sacrifices ${p.def.name} (echo not paid).`); await this.sacrifice(p); continue; }
          }
          // v1.160: Fading (702.32) — remove a fade counter; if you can't, sacrifice it (so it stays one upkeep longer than Vanishing).
          if (p.def.kw?.fading && p.zone === 'battlefield') { if (p.counters.fade > 0) { p.counters.fade--; this.log(`${p.def.name}: a fade counter is removed (${p.counters.fade} left).`); } else { this.log(`${p.def.name} has no fade counter left: it's sacrificed.`); await this.sacrifice(p); continue; } }
          if (p.def.kw?.vanishing && p.counters.time) { p.counters.time--; if (!p.counters.time) { this.log(`${p.def.name} loses its last time counter and is sacrificed.`); await this.sacrifice(p); } }
        }
        await this.fireTriggers('upkeep', { player: pl });
        return this.checkSBA();
      case 'draw':
        // The first player skips their first draw only in a 2-player game.
        if (pl.battlefield.some((c) => c.def.statics.some((st) => st.kind === 'skipDraw'))) this.log(`${pl.name} skips their draw step.`);
        else if (!(this.turn === 1 && this.players.length === 2)) { this.drawStepFirst = pl; await this.draw(pl, 1); this.drawStepFirst = null; await this.miracleStep(); } // v1.122: Orcish Bowmasters ignores this draw
        await this.fireTriggers('drawstep', { player: pl });
        return this.checkSBA();
      case 'main1':
        // Sagas: a lore counter after your draw step (rule 714.3b).
        if (!began) for (const sg of pl.battlefield.filter((q) => q.def.sagaMax)) await this.addLore(sg);
        if (!began && pl.rad > 0) { // v1.168: rad counters (728.1) — mill that many; for each nonland card, lose 1 life and a rad counter
          let k = 0; const n = pl.rad; for (let i = 0; i < n && pl.library.length; i++) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'graveyard'); if (!c.def.isLand) k++; } this.log(`${pl.name} has ${n} rad counter(s): mills ${n} and loses ${k} life.`); if (k) { this.loseLife(pl, k, null); pl.rad = Math.max(0, pl.rad - k); } await this.checkSBA(); if (pl.lost || this.over) return; }
        if (!began) await this.fireTriggers('main1', { player: pl });
        if (!began && pl.sparring) await this.sparringTurn(pl);
        return this.mainPhase(pl);
      case 'combat':
        await this.fireTriggers('combat', { player: pl, that: pl });
        await this.combatEmblems(pl);
        await this.combatPhase(pl);
        // Hellkite Charger: "after this phase, there is an additional combat phase" (at most 5 a turn).
        await this.extraCombatPhases(pl);
        for (const q of pl.battlefield) delete q.flags.mustAttackOnce;
        return;
      case 'main2':
        if (!began) await this.fireTriggers('main2', { player: pl });
        if (!began && pl.isAI) for (const sp of [...pl.battlefield]) { // v1.167: the AI charges its Spacecraft after combat and keeps its best blocker untapped
          for (let k = 0; k < 6 && sp.zone === 'battlefield' && sp.def.station && sp.def.station.at < sp.def.station.levels.length; k++) {
            const free = pl.battlefield.filter((q) => q !== sp && this.isCreature(q) && !q.tapped).sort((a2, b2) => this.toughness(b2) - this.toughness(a2)); if (!free.slice(1).some((q) => this.power(q) > 0)) break;
            const i = this.activatedOf(sp).findIndex((z) => z.effects?.some((e) => e.type === 'station')); if (i < 0) break; const keep = free[0]; keep.tapped = true; let ok; try { ok = await this.activate(pl, sp, i); } finally { if (keep.zone === 'battlefield') keep.tapped = false; } if (!ok) break; } }
        { const r = await this.mainPhase(pl); // v1.167: an additional combat phase made in the second main phase comes right after it (Moraug, Aggravated Assault)
          for (let k = 0; k < 5 && this.extraCombats > 0 && !this.over && !pl.lost; k++) { const again = this.extraMain; this.extraMain = false; const was = this.phase; this.phase = 'combat'; try { await this.extraCombatPhases(pl); } finally { this.phase = was; } if (again && !this.over && !pl.lost) await this.mainPhase(pl); }
          this.extraCombats = 0; this.extraMain = false; return r; }
      case 'end':
        for (const c of pl.exile.filter((q) => q.flags.toHandAtEnd)) { delete c.flags.toHandAtEnd; delete c.flags.faceDown; this.remove(c); this.put(c, pl, 'hand'); this.log(`${pl.name} puts a card exiled face down into their hand.`); }
        for (const p of [...pl.battlefield]) if (this.waiting(p)) { p.counters.time--; this.log(p.counters.time ? `${p.def.name}: a time counter is removed (${p.counters.time} left).` : `${p.def.name} is a creature now.`, p.counters.time ? undefined : 'big'); } // v1.162: Impending
        if (pl.hawkEnd?.length) { const due = pl.hawkEnd; pl.hawkEnd = []; for (const w of due) { const left = w.ids.map((i) => this.players.flatMap((q) => q.exile).find((c) => c.id === i)).filter(Boolean); for (const c of left) { delete c.flags.playBy; delete c.flags.playUntil; } const src = this.allPerms().find((q) => q.id === w.src) || { def: { name: w.name, statics: [], types: [], colors: ['R'], keywords: new Set() }, controller: pl }; if (left.length) { this.log(`${w.name}: ${left.length} of those cards are still exiled.`); for (const o of this.opponents(pl)) this.dealDamage(src, { kind: 'player', player: o }, 2 * left.length); } } } // Dragonhawk
        await this.fireTriggers('endstep', { player: pl });
        for (const p of [...pl.battlefield]) if (p.def.isCase && !p.def.caseSolved && p.def.solveCond && this.condMet(pl, p.def.solveCond, p)) { p.def = this.caseDef(p.def); this.log(`${pl.name} solves ${p.def.name}!`, 'big'); await this.checkSBA(); } // v1.161 (702.169)
        if (pl.loseThisTurnEnd && !pl.lost) { delete pl.loseThisTurnEnd; await this.eliminate(pl, 'the extra turn ended (Final Fortune)'); await this.checkSBA(); } // v1.135
        if (pl.loseAtEnd && pl.loseAtEnd.turn !== this.turn && !pl.lost) { delete pl.loseAtEnd; await this.eliminate(pl, 'Glorious End: their next end step came'); await this.checkSBA(); } // v1.130
        // Protean Hydra (v1.121): counters it lost come back doubled.
        for (const q of this.alive) for (const p of q.battlefield) if (p.flags.regrowOwed) { const k = p.flags.regrowOwed; delete p.flags.regrowOwed; this.addCounters(p, 'p1p1', k); this.log(`${p.def.name} gets ${k} +1/+1 counters.`); }
        // Gift of Immortality: "Return ~ to the battlefield attached to that creature at the beginning of the next end step."
        for (const r of this.endReturns?.splice(0) || []) {
          const aura = this.players.flatMap((q) => q.graveyard).find((c) => c.id === r.aura); const to = this.allPerms().find((q) => q.id === r.to);
          if (aura && to && this.isCreature(to)) { this.log(`${aura.def.name} returns to the battlefield attached to ${to.def.name}.`); await this.moveCard(aura, 'battlefield', { controller: aura.owner, attachTo: to }); }
        }
        for (const r of this.glimpses?.splice(0) || []) { const left = r.cards.filter((c) => c.zone === 'exile' && c.flags.glimpse === r.id); for (const c of left) { delete c.flags.glimpse; this.remove(c); this.put(c, c.owner, 'graveyard'); } if (left.length && !r.pl.lost) { this.log(`${left.map((c) => c.def.name).join(', ')} go to the graveyard.`); await this.runEffect({ ...r.token, n: left.length }, { source: null, controller: r.pl, targets: [], memo: {} }); } } // v1.168: Glimpse the Impossible
        for (const r of this.endCts?.splice(0) || []) if (r.c.zone === 'battlefield') { this.addCounters(r.c, 'p1p1', r.n); this.log(`${r.c.def.name} gets ${r.n} +1/+1 counter(s).`); } // v1.170: Foe-Razer Regent
        for (const r of this.destinies?.splice(0) || []) { const q = this.players[r.p]; if (q.lost) continue; const seen = []; const got = []; while (q.library.length && got.length < r.n) { const c = q.library.pop(); (c.def.isCreature ? got : seen).push(c); } for (const c of seen) this.put(c, q, 'library'); for (const c of got) { this.put(c, q, 'exile'); await this.moveCard(c, 'battlefield', { controller: q }); } this.shuffleLibrary(q); this.log(`Synthetic Destiny: ${got.map((c) => c.def.name).join(', ') || 'nothing'} enter(s).`); } // v1.170
        for (const r of this.endActs?.splice(0) || []) {
          const c = r.card; if (c.zone !== r.zone) continue; // it moved since: a new object, so nothing happens
          if (r.act === 'hand') { this.log(`${c.def.name} returns to ${c.owner.name}'s hand (end of turn).`); await this.moveCard(c, 'hand'); }
          else if (r.act === 'battlefield') { this.log(`${c.def.name} returns to the battlefield (end of turn).`); await this.moveCard(c, 'battlefield', { controller: r.ctl && !r.ctl.lost ? r.ctl : c.owner }); if (r.tapped && c.zone === 'battlefield') c.tapped = true; if (c.zone === 'battlefield') for (const a of r.auras || []) if (a.zone === 'exile') await this.moveCard(a, 'battlefield', { controller: a.owner, attachTo: c }); /* v1.170: Flickerform */ }
          else if (r.act === 'sacrifice' && c.zone === 'battlefield') { this.log(`${c.def.name} is sacrificed (end of turn).`); await this.sacrifice(c); }
          else if (r.act === 'exile' && c.zone === 'battlefield') { this.log(`${c.def.name} is exiled (end of turn).`); await this.moveCard(c, 'exile'); }
        }
        for (const p of this.allPerms().filter((q) => q.flags.atEnd === 'destroy' && (q.flags.atEndOf == null || q.flags.atEndOf === pl.index))) { delete p.flags.atEnd; this.log(`${p.def.name} is destroyed at the end step.`); await this.destroy(p); } // Stone Giant (v1.122)
        for (const p of this.allPerms().filter((q) => q.flags.atEnd && (q.flags.atEndOf == null || q.flags.atEndOf === pl.index))) { const act = p.flags.atEnd; delete p.flags.atEnd; delete p.flags.atEndOf; if (p.flags.atEndPay) { const due = p.flags.atEndPay; delete p.flags.atEndPay; if (await this.payToAvoid(p.controller, due.replace(/^\{|\}$/g, ''), p, `you sacrifice ${p.def.name}`)) continue; } this.log(`${p.def.name} is ${act === 'exile' || act === 'warp' ? 'exiled' : act === 'command' ? 'returned to the command zone' : act === 'bounce' ? "returned to its owner's hand" : 'sacrificed'} (end of turn).`); if (act === 'bounce') { await this.moveCard(p, 'hand'); continue; } if (act === 'sacLife') { const who = p.controller; const tg = Math.max(0, this.toughness(p)); await this.sacrifice(p); this.gainLife(who, tg); continue; } if (act === 'warp') { await this.moveCard(p, 'exile'); if (p.zone === 'exile') p.flags.warped = this.turn; continue; } if (act === 'exile') await this.moveCard(p, 'exile'); else if (act === 'command') await this.moveCard(p, 'command'); else await this.sacrifice(p); }
        await this.checkSBA(); if (this.over || pl.lost) return;
        return this.priorityWindow(pl, 'end');
      case 'cleanup': {
        for (const p of this.allPerms().filter((q) => q.flags.sacCleanup)) { delete p.flags.sacCleanup; this.log(`${p.def.name} is sacrificed (cleanup step).`); await this.sacrifice(p); } // v1.130: Armor of Thorns
        (this.stats.lands[pl.index] ||= [])[pl.turnsTaken] = pl.battlefield.filter((c) => this.isLand(c)).length;
        (this.stats.handSpells[pl.index] ||= [])[pl.turnsTaken] = pl.hand.filter((c) => !c.def.types.includes('land')).length; // flood check (Deck Report Card)
        // Necrodominance (v1.122): "Your maximum hand size is five."
        // v1.135: "Your / Each opponent's maximum hand size is reduced / increased by N" (Thought Devourer, Gnat Miser).
        const maxHandMod = this.players.reduce((sum, q) => sum + q.battlefield.reduce((a, c) => a + c.def.statics.filter((st) => st.kind === 'maxHandMod' && (st.who === 'you' ? q === pl : q !== pl)).reduce((b, st) => b + st.n, 0), 0), 0);
        const maxHand = Math.max(0, Math.min(7, ...pl.battlefield.flatMap((c) => c.def.statics.filter((st) => st.kind === 'maxHand').map((st) => st.n))) + maxHandMod);
        if (pl.hand.length > maxHand && !pl.noMaxHand && !pl.battlefield.some((c) => c.def.flags?.noMaxHand)) {
          const n = pl.hand.length - maxHand;
          const cards = await pl.ctrl.chooseCards(this, pl, { title: `Discard ${n} card(s) (hand size)`, cards: pl.hand, min: n, max: n, purpose: 'discard' });
          for (const c of cards) await this.moveCard(c, 'graveyard');
        }
        for (const p of [...this.allPerms()]) if (p.flags.controlEOT) this.changeControl(p, p.flags.controlEOT, {});
        for (const p of [...this.allPerms()]) if (p.flags.nabbed) { const nb = p.flags.nabbed; const me = this.players[nb.by]; if (this.activePlayer() === me && (me.turnsTaken || 0) >= nb.at) { delete p.flags.nabbed; const back = this.players[nb.back]; if (back && !back.lost && p.controller === me) this.changeControl(p, back, {}); } } // v1.171: Treasure Nabber
        for (const p of this.allPerms()) { p.damage = 0; p.deathtouched = false; p.temp = p.temp.filter((t) => t.until); if (p.flags.animatedEOT) { p.flags.animated = false; } if (p.origDefTemp) { p.def = p.origDefTemp; delete p.origDefTemp; this.log(`${p.def.name} is itself again.`); } }
        this.io.update();
      }
    }
  }

  async mainPhase(pl) {
    for (let i = 0; i < 60; i++) {
      if (this.over || pl.lost) return;
      const action = await pl.ctrl.mainAction(this, pl, this.legalActions(pl));
      if (!action || action.type === 'pass') return;
      await this.perform(pl, action);
      if (this.endTurnNow) return;
      await this.checkSBA();
      this.checkpoint(true);
      await this.io.pace(pl);
    }
  }

  // Lets non-active players act (instants/flash/abilities) at a given point, e.g. the end step.
  async priorityWindow(activePl, when) {
    const order = this.turnOrderFrom(activePl).slice(1).concat([activePl]);
    for (const p of order) {
      if (p.lost || this.over) continue;
      for (let i = 0; i < 6; i++) {
        const acts = this.legalActions(p, { instantOnly: true });
        if (!acts.length) break;
        const a = await p.ctrl.instantAction(this, p, acts, when);
        if (!a || a.type === 'pass') break;
        await this.perform(p, a);
        await this.checkSBA();
        if (this.over) return;
      }
    }
  }

  // Priority in the declare attackers step, offered only for spells with a "when ~ enters during the declare attackers
  // step" trigger (Misleading Signpost), so other games don't stop here.
  async attackersWindow(activePl) {
    if (!this.combat) return;
    this.combat.step = 'attackers';
    for (const p of this.turnOrderFrom(activePl).slice(1).concat([activePl])) {
      if (p.lost || this.over || !this.combat) continue;
      const acts = this.legalActions(p, { instantOnly: true }).filter((a) => a.type === 'cast' && ((a.card?.def?.triggers || []).some((t) => t.duringAttackers) || (a.card?.def?.castOnly || []).includes('attackersStep')));
      if (!acts.length) continue;
      const a = await p.ctrl.instantAction(this, p, acts, 'attackers');
      if (!a || a.type === 'pass' || !acts.includes(a)) continue;
      await this.perform(p, a);
      await this.checkSBA();
    }
  }

  turnOrderFrom(pl) { const n = this.players.length; const out = []; for (let i = 0; i < n; i++) { const p = this.players[(pl.index + i) % n]; if (!p.lost) out.push(p); } return out; }

  // ---------- legal actions ----------
  canSorcery(pl) { return this.activePlayer() === pl && (this.phase === 'main1' || this.phase === 'main2') && this.stack.length === 0; }

  // v1.131 (nightly): "Cast this spell only during the declare attackers step and only if you've been attacked this step." and friends.
  theaterCards(pl) { return this.activePlayer() !== pl || !this.opponents(pl).some((o) => (o.lifeLostTurn || 0) > 0) ? [] : pl.battlefield.filter((q) => q.def.statics.some((st) => st.kind === 'theater')).flatMap((q) => this.exiledWith(q)); } // v1.171
  castOnlyOk(pl, list) {
    const cb = this.phase === 'combat' && this.combat; const step = cb ? this.combat.step : null;
    const attackedMe = () => !!cb && (this.combat.attackers || []).some((a) => a.defender === pl || a.defender?.controller === pl);
    return list.every((k) => ({ attackersStep: step === 'attackers', attackedMe: attackedMe(), combat: this.phase === 'combat', beforeBlocks: this.phase === 'combat' && step !== 'blockers', beforeBlocks2: ['upkeep', 'draw', 'main1'].includes(this.phase) || (this.phase === 'combat' && step !== 'blockers'),
      afterBlocks: step === 'blockers', castOther: this.histCount('casts', { ctl: pl }) > 0, oppTurn: this.activePlayer() !== pl, combatOpp: this.phase === 'combat' && this.activePlayer() !== pl, afterCombat: ['main2', 'end'].includes(this.phase), beforeDamage: !['main2', 'end', 'cleanup'].includes(this.phase) })[k]);
  }
  commanderTax(card) { return 2 * (card.owner.commanderCasts[card.id] || 0); }

  // Count things for "costs {1} less for each …" and "X is the number of …".
  countPer(pl, per) {
    per = (per || '').toLowerCase().trim();
    if (/card in your hand/.test(per)) return pl.hand.length;
    if (/card in your graveyard/.test(per)) return pl.graveyard.length;
    if (/opponents? you attacked this turn/.test(per)) return this.oppsAttackedThisTurn(pl).length;
    if (/opponent/.test(per)) return this.opponents(pl).length;
    const scope = /you control/.test(per) ? [pl] : /opponents? controls?/.test(per) ? this.opponents(pl) : this.alive;
    const what = per.replace(/ (you control|on the battlefield|your opponents control|an opponent controls)$/, '').replace(/^(other )?/, '').replace(/s$/, '');
    return scope.flatMap((p) => p.battlefield).filter((c) => this.cardMatchesText(c.def, what) || (what === 'creature' && this.isCreature(c))).length;
  }

  // Cost to cast a card right now: printed (or flashback) cost, commander tax, reductions and taxes.
  // Extra costs written after a keyword's mana cost: "Flashback—{1}{R}, Pay 3 life", "Escape—{2}{B}, Exile four other cards…".
  // v1.157: Disguise (702.168) is Morph with ward {2} while face down; Megamorph (702.37b) adds a +1/+1 counter when it's turned up.
  faceKw(d) { return ['morph', 'megamorph', 'disguise'].find((k) => typeof d.kw?.[k] === 'string') || null; }
  faceDownDef(d) { const fk = this.faceKw(d); const mc = String(d.kw?.[fk] || '').replace(/^((?:\{[^}]+\})+)\..*$/, '$1'); return makeDef({ name: 'Face-down creature', type_line: 'Creature', oracle_text: fk === 'disguise' ? 'Ward {2}' : '', mana_cost: '', cmc: 0, power: '2', toughness: '2', colors: [], color_identity: [], keywords: [], oracle_id: `facedown:${fk}:${mc}`, faceDown: true, morphCost: mc, mega: fk === 'megamorph' }, { noOverride: true }); }
  bestowDef(d) { const sf = d.sf || {}; return makeDef({ ...sf, type_line: `${String(sf.type_line || '').split(' — ')[0].replace(/ ?\bCreature\b/, '').trim()} — Aura`, oracle_text: `Enchant creature\n${String(sf.oracle_text || '').split('\n').filter((l) => !/^bestow\b/i.test(l)).join('\n')}`, power: undefined, toughness: undefined, oracle_id: `${sf.oracle_id || d.name}:bestow`, bestowCost: d.kw?.bestow, bestowed: true }); }
  isFaceDown(p) { return !!(p?.permDef && p.def.sf?.faceDown); }
  altExtras(arg) {
    const s = String(arg || '').toLowerCase(); let m;
    return { mana: (s.match(/^(\{[^}]+\})+/) || [''])[0], life: (m = /pay (\d+) life/.exec(s)) ? +m[1] : 0, exileOthers: (m = /exile (\w+) other cards?/.exec(s)) ? wordToNum(m[1], 1) : 0, discard: /discard a card/.test(s) ? 1 : 0, sacCreatures: /sacrifice two creatures/.test(s) ? 2 : 0 };
  }
  castCost(card, { flashback = false, alt = null } = {}) {
    const def = card.def; const pl = card.owner;
    const mode = alt || (flashback === true ? 'flashback' : flashback || null);
    let cost = (mode === 'flashback' || mode === 'escape' || mode === 'overload' || mode === 'mayhem' || mode === 'disturb' || mode === 'gysac') && typeof this.altCostStr(pl, def, mode) === 'string' ? parseCost(this.altExtras(this.altCostStr(pl, def, mode)).mana) : def.cost;
    if (!mode && def.trapCost && this.condMet(pl, def.trapCost.cond, card)) { const t = parseCost(def.trapCost.mana); if (costTotal(t) < costTotal(cost)) cost = t; } // v1.170
    // v1.156: Morph (face down for {3}), Bestow, Foretell, Madness.
    if (mode === 'morph') cost = parseCost('{3}');
    else if (mode === 'bestow') cost = parseCost(def.kw?.bestow || def.sf?.bestowCost);
    else if (mode === 'miracle') cost = parseCost(this.miracleCost(pl, card) || '');
    else if (mode === 'foretell' || mode === 'madness') cost = parseCost(this.altExtras(mode === 'madness' ? this.madnessOf(card) || def.manaCost || def.sf?.mana_cost : def.kw?.[mode]).mana);
    if (mode === 'blitz') cost = parseCost(this.altExtras(this.blitzCost(pl, def)).mana); // v1.161
    if (mode === 'mutate' || mode === 'impending') cost = parseCost(def.kw[mode]); // v1.162
    if (mode === 'tapAlt') cost = parseCost(def.altTap.cost);
    if (mode === 'emerge') cost = parseCost(this.emergeOf(pl, def)?.cost || '');
    if (mode === 'half2' && def.halves) cost = def.halves[1].cost;
    if (mode === 'fuse' && def.halves) cost = sumCost(def.halves[0].cost, def.halves[1].cost);
    if (mode === 'monolith' || mode === 'citadel' || mode === 'freeType' || mode === 'lifeAlt' || mode === 'pitch') cost = parseCost('');
    if (mode === 'plot') cost = parseCost(''); // v1.157: a plotted card is cast without paying its mana cost
    if (['surge', 'spectacle', 'freerunning', 'borderpost', 'evoke', 'dash', 'warp'].includes(mode) || (mode === 'prowl' && typeof def.kw?.prowl === 'string')) cost = parseCost(def.kw?.[mode] || (mode === 'evoke' && this.grantedEvoke(pl, card)) || ''); // v1.131 (nightly)
    else if (mode === 'awaken' && def.kw?.awaken) cost = parseCost(def.kw.awaken.cost);
    else if (mode === 'sacAlt') cost = parseCost('');
    else if (mode === 'prowl') { const st = pl.battlefield.flatMap((q) => q.def.statics).find((x) => x.kind === 'grantProwl' && (def.subtypes || []).includes(x.sub)); if (st) cost = parseCost(st.cost); } // Prowl (v1.128)
    if (mode === 'fist') { const st = pl.battlefield.flatMap((q) => q.def.statics).find((x2) => x2.kind === 'altCostAll'); if (def.altMana || st) cost = parseCost(def.altMana || st.cost); } // v1.129: the Bringers' own {W}{U}{B}{R}{G}
    if (card.zone === 'exile' && (card.flags.freeWhile || card.flags.playFree)) cost = parseCost('');
    if (!mode && def.freeIfCommander && pl && pl.battlefield.some((p) => p.isCommander)) cost = parseCost('');
    cost = { ...cost, hybrid: [...(cost.hybrid || [])], phyrexian: [...(cost.phyrexian || [])] };
    const extra = card.zone === 'command' ? this.commanderTax(card) : 0;
    let reduce = 0;
    if (mode === 'blitz') reduce += pl.battlefield.flatMap((q) => q.def.statics).filter((st) => st.kind === 'blitzLess').reduce((k, st) => k + st.n, 0) * Object.values(pl.commanderCasts || {}).reduce((a, b) => a + b, 0); // Henzie
    if (mode === 'emerge') reduce += this._emergeSac ? this._emergeSac.def.cmc || 0 : Math.max(0, ...pl.battlefield.filter((q) => q !== card && (this.emergeOf(pl, def)?.from === 'artifact' ? q.def.types.includes('artifact') : this.isCreature(q))).map((q) => q.def.cmc || 0));
    if (def.selfReduce) reduce += def.selfReduce.n * this.countPer(pl, def.selfReduce.per);
    if (def.selfReduceHistoricMv) reduce += pl.battlefield.filter((p) => p.def.types.includes('artifact') || this.isLegend(p) || p.def.subtypes.includes('saga')).reduce((n2, p) => n2 + (p.def.cmc || 0), 0); // v1.154: Excalibur
    if (def.selfReduceArtifactMv) reduce += pl.battlefield.filter((p) => p.def.types.includes('artifact') && !this.isCreature(p)).reduce((n2, p) => n2 + (p.def.cmc || 0), 0);
    if (def.selfReduceBigTarget && this.bigTargetFor(pl, def.selfReduceBigTarget.power)) reduce += def.selfReduceBigTarget.n;
    // Morophon: spells of the chosen type cost {W}{U}{B}{R}{G} less (coloured mana only).
    for (const src of pl.battlefield) if (src.flags.twoColors && src.def.statics.some((st) => st.kind === 'cheaperChosenColors')) cost.generic = Math.max(0, cost.generic - src.flags.twoColors.filter((k) => (def.colors || []).includes(k)).length); // v1.168: Seal of the Guildpact
    for (const src of pl.battlefield) for (const st of src.def.statics) if (st.kind === 'costReduceColored' && src.flags.chosenType && this.defHasSubtype(def, src.flags.chosenType, pl)) for (const k of ['W', 'U', 'B', 'R', 'G']) if (cost[k] > 0) cost[k]--;
    if (def.revealOrPay && !pl.hand.some((c) => c !== card && (c.def.subtypes || []).includes(def.revealOrPay.sub))) reduce -= def.revealOrPay.n; // Thunderherd Migration (v1.128)
    if (pl.nextLess?.turn === this.turn) reduce += pl.nextLess.per ? pl.battlefield.filter((q) => this.isType(q, pl.nextLess.per)).length : pl.nextLess.n; // v1.170: Mutated Cultist
    if (def.selfReduceArtCre) reduce += pl.battlefield.filter((p) => this.isCreature(p) && this.isType(p, 'artifact')).length; // v1.171
    if (def.selfReduceSub) reduce += pl.battlefield.filter((p) => this.hasSubtype(p, def.selfReduceSub)).length; // v1.170
    if (def.selfReduceGreatest) reduce += Math.max(0, ...pl.battlefield.filter((p) => this.isCreature(p)).map((p) => this.power(p))); // The Great Henge (v1.128)
    if (def.selfReducePower) reduce += pl.battlefield.filter((p) => this.isCreature(p)).reduce((s, p) => s + Math.max(0, this.power(p)), 0);
    if (def.kw?.['affinity for artifacts']) reduce += pl.battlefield.filter((c) => c.def.types.includes('artifact')).length;
    for (const src of [...pl.battlefield, ...pl.command]) for (const st of src.def.statics) if (st.kind === 'costReduce' && !st.all && (src.zone === 'battlefield' || st.eminence) && !(st.other && src === card) && this.reduceMatches(st, src, card)) reduce += st.n * (st.perCounter ? src.counters?.[st.perCounter] || 0 : 1);
    // Helm of Awakening (v1.71): "Spells cost {1} less to cast." — everyone's spells.
    for (const src of this.allPerms()) for (const st of src.def.statics) if (st.kind === 'costReduce' && st.all && this.reduceMatches(st, src, card)) reduce += st.n;
    // Defiler of Flesh (v1.71): pay 2 life instead of one coloured pip of a matching permanent spell (one per Defiler).
    let lifePips = 0;
    if (!mode) for (const src of pl.battlefield) for (const st of src.def.statics) if (st.kind === 'lifeForPip' && cost[st.color] > 0 && this.pipFilterMatches(st.filter, def) && pl.life > st.life * (lifePips + 1)) { cost[st.color]--; lifePips++; this._lifePip = st; }
    for (const o of this.opponents(pl)) for (const src of o.battlefield) for (const st of src.def.statics) if (st.kind === 'costTax' && !st.all && this.castFilterMatches(st.filter, card)) cost.generic += st.n;
    // Thorn of Amethyst / Defense Grid (v1.122): taxes on every player's spells (Defense Grid only off your own turn).
    for (const src of this.allPerms()) for (const st of src.def.statics) if (st.kind === 'costTax' && st.all && (!st.offTurn || this.activePlayer() !== pl) && this.castFilterMatches(st.filter, card)) cost.generic += st.n;
    if (def.kw?.undaunted || def.keywords.has('undaunted')) reduce += this.opponents(pl).length;
    for (const src of pl.battlefield) for (const st of src.def.statics) if (st.kind === 'costTaxYou' && this.castFilterMatches(st.filter, card)) cost[st.sym] = (cost[st.sym] || 0) + 1; // v1.150: Derelor
    if (def.flashTax && !mode && !this.canSorcery(pl)) reduce -= def.flashTax; // v1.130: Ghitu Fire — "as though it had flash if you pay {2} more"
    cost.generic = Math.max(0, cost.generic - reduce);
    // v1.164: "you may spend mana as though it were mana of any color to cast that spell" (Grenzo, Hostage Taker).
    if (card.zone === 'exile' && card.flags?.playBy && card.flags.anyMana) { for (const k of ['W', 'U', 'B', 'R', 'G', ...(card.flags.anyMana === 'type' ? ['C'] : [])]) { cost.generic += cost[k] || 0; cost[k] = 0; } cost.generic += (cost.hybrid || []).length; cost.hybrid = []; }
    let delve = 0;
    if (def.kw?.delve || def.keywords.has('delve')) { delve = Math.min(cost.generic, pl.graveyard.filter((c) => c !== card).length); cost.generic -= delve; }
    return { cost, extra, delve, lifePips, lifePipColor: lifePips ? this._lifePip.color : null, lifePipLife: lifePips ? this._lifePip.life : 0, convoke: (def.types.includes('artifact') && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'artifactConvoke'))) || ((def.colors || []).length > 1 && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'multiConvoke'))) || (card.zone === 'exile' && (card.flags?.playBy || card.owner)?.battlefield?.some((q) => q.def.statics.some((st) => st.kind === 'convokeFromExile'))) || (def.isCreature && this.creatureSpellsHave(card.controller || card.owner, 'convoke')) || def.kw?.convoke || def.keywords.has('convoke') ? true : def.keywords.has('improvise') ? 'improvise' : false };
  }

  // Does a cost-reduction static apply to this spell? (v1.71: chosen card type, imprinted card's types)
  reduceMatches(st, src, card) {
    if ((st.minMv != null && (card.def.cmc || 0) < st.minMv) || (st.maxMv != null && (card.def.cmc || 0) > st.maxMv)) return false; // v1.154
    if (st.nth && this.histList('casts', { ctl: src.controller }).filter((r) => this.castFilterMatches(st.filter, { def: r.c })).length !== st.nth - 1) return false; // v1.115
    if (/^@power\d+$/.test(st.filter)) return card.def.isCreature && (parseInt(card.def.power, 10) || 0) >= +st.filter.slice(6);
    if (/^@kw:/.test(st.filter)) return card.def.isCreature && !!card.def.keywords?.has(st.filter.slice(4)); // v1.170
    if (st.filter === '@chosen') return card.def.isCreature && src.flags.chosenType && card.def.subtypes.includes(src.flags.chosenType);
    if (st.filter === '@mutate') return card.def.isCreature && typeof card.def.kw?.mutate === 'string'; // v1.162
    if (st.filter === '@chosenCardType') return !!src.flags.chosenCardType && card.def.types.includes(src.flags.chosenCardType);
    if (st.filter === '@imprintShare') return (src.flags.imprintTypes || []).some((ty) => card.def.types.includes(ty));
    return this.castFilterMatches(st.filter, card);
  }
  // "black permanent spells", "green creature spells": colour words, then card types.
  pipFilterMatches(filter, def) {
    const cw = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
    return String(filter).split(' ').every((w) => (cw[w] ? def.colors.includes(cw[w]) : w === 'permanent' ? def.isPermanentCard : w === 'spells' || w === 'spell' ? true : def.types.includes(w)));
  }
  sacNCands(pl, what) { const w = what.replace(/s$/, ''); return pl.battlefield.filter((c) => (w === 'permanent' ? true : w === 'creature' ? this.isCreature(c) : c.def.types.includes(w))); }
  // v1.144 (nightly): "sacrifice a creature or pay {3}{B}" (Eaten Alive), "discard a card or pay {5}" (Lightning Axe).
  // v1.167: Ashling, the Limitless — "Elemental permanent spells you cast from your hand have evoke {4}."
  creatureSpellsHave(pl, kw) { return pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'creatureSpellsHave' && st.kw === kw)); }
  grantedEvoke(pl, card) { if (!card.def.isPermanentCard || card.zone !== 'hand') return null; for (const q of pl.battlefield) for (const st of q.def.statics) if (st.kind === 'grantEvoke' && this.defHasSubtype(card.def, st.sub, pl)) return st.cost; return null; }
  // v1.167: Muldrotha — which permanent types of this card can still be used from the graveyard this turn.
  gyTypesLeft(pl, def) { if (this.activePlayer() !== pl || !pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'playEachTypeGy'))) return []; const used = pl.gyTypes?.turn === this.turn ? pl.gyTypes.used : []; return ['land', 'artifact', 'battle', 'creature', 'enchantment', 'planeswalker'].filter((t) => def.types.includes(t) && !used.includes(t) && (t === 'land') === !!def.isLand); }
  async useGyType(pl, card) { const left = this.gyTypesLeft(pl, card.def); if (!left.length) return; let t = left[0]; if (left.length > 1 && !pl.isAI) t = (await pl.ctrl.chooseModes(this, pl, left.map((w) => ({ text: `Use your ${w} for this turn`, effects: [], w })), 1, card))?.[0]?.w || t; if (pl.gyTypes?.turn !== this.turn) pl.gyTypes = { turn: this.turn, used: [] }; pl.gyTypes.used.push(t); }
  // v1.167: copies of a spell as it is cast (Gravestorm, Plumb the Forbidden).
  async castCopies(pl, card, item, n) { for (let i = 0; i < Math.min(n, 30); i++) { const copyCard = { ...card, id: uid('c'), isCopy: true, flags: {} }; const ch = await this.chooseForEffects(pl, item.chosen.effects, copyCard, item.x); if (!ch) break; this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: pl, x: item.x, chosen: ch, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: copyCard }); } }
  addCostOrMana(pl, card, a) {
    const m = /^(sacrifice a creature|discard a card) or pay ((?:\{[^}]+\})+)$/.exec(a); if (!m) return null;
    const alt = m[1] === 'discard a card' ? pl.hand.filter((c) => c !== card) : pl.battlefield.filter((q) => this.isCreature(q));
    return { sac: m[1] !== 'discard a card', alt, mana: parseCost(m[2]), text: m[2].toUpperCase() };
  }
  canPayAddCost(pl, card, cost = null, x = 0, extra = 0) {
    const a = card.def.addCost; if (!a) return true;
    { const om = this.addCostOrMana(pl, card, a); if (om) return om.alt.length > 0 || !!planPayment(this, pl, cost ? sumCost(cost, om.mana) : om.mana, x, extra); }
    if (/^discard a card or pay/.test(a)) return pl.hand.some((c) => c !== card) || pl.life > +/\d+/.exec(a)[0]; // Bitter Triumph (v1.122)
    { const t = /^tap an untapped ([a-z]+) you control$/.exec(a); if (t) return pl.battlefield.some((q) => !q.tapped && this.hasSubtype(q, t[1])); } // v1.170
    if (a === 'discard x cards') return true; // v1.129: X can be 0
    if (a === 'sacrifice x creatures') return !pl.isAI || pl.battlefield.some((q) => this.isCreature(q)); // v1.167: Immoral Bargain
    if (a === 'exile x cards from your graveyard') return true; // v1.132
    { const eg = /^exile (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?:([a-z]+) )?cards? from your graveyard$/.exec(a); if (eg) return pl.graveyard.filter((c) => c !== card && (!eg[2] || this.cardMatchesText(c.def, eg[2]))).length >= wordToNum(eg[1], 1); }
    { const sp = /^sacrifice a creature with power (\d+) or greater/.exec(a); if (sp) return pl.battlefield.some((q) => this.isCreature(q) && this.power(q) >= +sp[1]); } // Savage Order (v1.128)
    if (/^discard/.test(a)) return pl.hand.filter((c) => c !== card).length >= (/two/.test(a) ? 2 : 1);
    { const sn = /^sacrifice (two|three|four|five) (creatures|artifacts|lands|permanents)$/.exec(a); if (sn) return this.sacNCands(pl, sn[2]).length >= wordToNum(sn[1], 2); } // v1.130: Bankrupt in Blood
    if (/^sacrifice/.test(a)) { const what = a.replace(/^sacrifice (a|an|another) /, ''); return pl.battlefield.some((c) => this.cardMatchesText(c.def, what) || (what === 'creature' && this.isCreature(c))); }
    if (/^pay x life/.test(a)) return pl.life > 1;
    if (/^pay (\d+) life/.test(a)) return pl.life > +/\d+/.exec(a)[0];
    if (/^reveal/.test(a)) { const what = a.replace(/^reveal (?:a|an) /, '').replace(/ card from your hand$/, ''); return pl.hand.some((c) => c !== card && this.cardMatchesText(c.def, what)); }
    return true;
  }
  // v1.167: Plumb the Forbidden — sacrifice any number of creatures as you cast it; one copy for each.
  async paySacCopies(pl, card) {
    if (!card.def.sacCopies) return 0; const cs = pl.battlefield.filter((q) => this.isCreature(q)); if (!cs.length) return 0;
    const d = pl.isAI ? cs.filter((q) => q.isToken && this.power(q) <= 1).slice(0, Math.max(0, Math.min(3, pl.life - 5))) : await pl.ctrl.chooseCards(this, pl, { title: `${card.def.name}: sacrifice creatures? You get one copy for each.`, cards: cs, min: 0, max: cs.length, purpose: 'sacrifice', source: card });
    for (const c of d || []) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } return (d || []).length;
  }
  async payAddCost(pl, card) {
    const a = card.def.addCost; if (!a) return;
    { const sp = /^sacrifice a creature with power (\d+) or greater/.exec(a); if (sp) { const opts = pl.battlefield.filter((q) => this.isCreature(q) && this.power(q) >= +sp[1]);
      const [c] = pl.isAI ? [[...opts].sort((x1, x2) => this.power(x1) - this.power(x2))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice a creature with power ${sp[1]} or greater`, cards: opts, min: 1, max: 1, purpose: 'sacrifice' });
      if (c) await this.sacrifice(c); return; } } // Savage Order (v1.128)
    { const om = this.addCostOrMana(pl, card, a);
      if (om) {
        const plan = planPayment(this, pl, om.mana);
        const useMana = plan && (!om.alt.length || (pl.isAI ? true : await pl.ctrl.yesNo(this, pl, `${card.def.name}: pay ${om.text}? (No: ${om.sac ? 'sacrifice a creature' : 'discard a card'} instead)`, card)));
        if (useMana) { await executePayment(this, pl, plan); this.log(`${pl.name} pays ${om.text} for ${card.def.name}.`); return; }
        const [c] = pl.isAI ? [[...om.alt].sort((x1, x2) => om.sac ? (x2.isToken - x1.isToken) || (x1.def.cmc || 0) - (x2.def.cmc || 0) : (x2.def.isLand - x1.def.isLand) || x1.def.cmc - x2.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${om.sac ? 'Sacrifice a creature' : 'Discard a card'} to cast ${card.def.name}`, cards: om.alt, min: 1, max: 1, purpose: om.sac ? 'sacrifice' : 'discard' });
        if (c && om.sac) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } else if (c) { this.log(`${pl.name} discards ${c.def.name}.`); await this.moveCard(c, 'graveyard'); }
        return;
      } }
    // Bitter Triumph (v1.122): "discard a card or pay 3 life".
    if (/^discard a card or pay/.test(a)) {
      const life = +/\d+/.exec(a)[0]; const hand = pl.hand.filter((c) => c !== card);
      const canLife = pl.life > life;
      const discard = !canLife || (hand.length && (pl.isAI ? pl.life <= 15 : await pl.ctrl.yesNo(this, pl, `${card.def.name}: discard a card? (No pays ${life} life)`, card)));
      if (discard && hand.length) { const d = pl.isAI ? [[...hand].sort((x1, x2) => (x2.def.isLand - x1.def.isLand) || x1.def.cmc - x2.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Discard a card to cast ${card.def.name}`, cards: hand, min: 1, max: 1, purpose: 'discard' }); for (const x of d) await this.moveCard(x, 'graveyard'); }
      else this.loseLife(pl, life, card, true);
      return;
    }
    // v1.129: "discard X cards" (Channeled Force, the Dreams cycle) and "exile a creature card from your graveyard" (Cobbled Lancer).
    { const t = /^tap an untapped ([a-z]+) you control$/.exec(a); if (t) { const cs = pl.battlefield.filter((q) => !q.tapped && this.hasSubtype(q, t[1])); const [c] = pl.isAI ? [...cs].sort((x1, x2) => this.power(x1) - this.power(x2)) : await pl.ctrl.chooseCards(this, pl, { title: `Tap a ${t[1]} to cast ${card.def.name}`, cards: cs, min: 1, max: 1, purpose: 'tapCost', source: card }); if (c) { c.tapped = true; this.queueEvent('tapped', { subject: c, player: pl }); } return; } } // v1.170
    if (a === 'discard x cards') { const n = Math.min(this.pendingX || 0, pl.hand.filter((c) => c !== card).length); if (!n) return;
      const d = pl.isAI ? [...pl.hand.filter((c) => c !== card)].sort((x1, x2) => (x2.def.isLand - x1.def.isLand) || x1.def.cmc - x2.def.cmc).slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Discard ${n} card(s) to cast ${card.def.name}`, cards: pl.hand.filter((c) => c !== card), min: n, max: n, purpose: 'discard' });
      for (const x of d) await this.moveCard(x, 'graveyard'); return; }
    if (a === 'sacrifice x creatures') { const n = this.pendingX || 0; if (!n) return; const cs = pl.battlefield.filter((q) => this.isCreature(q)); // v1.167
      const d = pl.isAI ? [...cs].sort((x1, x2) => (x2.isToken - x1.isToken) || x1.def.cmc - x2.def.cmc).slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice ${n} creature(s) to cast ${card.def.name}`, cards: cs, min: Math.min(n, cs.length), max: n, purpose: 'sacrifice', source: card });
      for (const c of d || []) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } return; }
    if (a === 'exile x cards from your graveyard') { const n = Math.min(this.pendingX || 0, pl.graveyard.filter((c) => c !== card).length); if (!n) return; // v1.132
      const d = pl.isAI ? [...pl.graveyard.filter((c) => c !== card)].sort((x1, x2) => x1.def.cmc - x2.def.cmc).slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Exile ${n} card(s) from your graveyard to cast ${card.def.name}`, cards: pl.graveyard.filter((c) => c !== card), min: n, max: n, purpose: 'exileGy' });
      for (const c of d) await this.moveCard(c, 'exile'); this.log(`${pl.name} exiles ${d.length} card(s) from their graveyard.`); return; }
    { const eg = /^exile (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?:([a-z]+) )?cards? from your graveyard$/.exec(a); if (eg) { const n = wordToNum(eg[1], 1); const cands = pl.graveyard.filter((c) => c !== card && (!eg[2] || this.cardMatchesText(c.def, eg[2])));
      const d = pl.isAI ? [...cands].sort((x1, x2) => x1.def.cmc - x2.def.cmc).slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Exile ${n} ${eg[2] || ''} card(s) from your graveyard to cast ${card.def.name}`, cards: cands, min: Math.min(n, cands.length), max: n, purpose: 'exile' });
      for (const x of d) await this.moveCard(x, 'exile'); this.log(`${pl.name} exiles ${d.map((c) => c.def.name).join(', ')} from their graveyard.`); return; } }
    if (/^discard/.test(a)) {
      const n = /two/.test(a) ? 2 : 1;
      const d = / at random$/.test(a) ? this.randomPick(pl.hand.filter((c) => c !== card), n) : await pl.ctrl.chooseCards(this, pl, { title: `Discard ${n} card(s) to cast ${card.def.name}`, cards: pl.hand.filter((c) => c !== card), min: n, max: n, purpose: 'discard' }); // v1.132: "discard a card at random" (Acceptable Losses)
      if (/ at random$/.test(a) && d.length) this.log(`At random: ${pl.name} discards ${d.map((c) => c.def.name).join(', ')}.`);
      for (const x of d) await this.moveCard(x, 'graveyard');
    } else if (/^sacrifice (two|three|four|five) /.test(a)) { // v1.130: "sacrifice two creatures" (the AI gives up its least valuable ones)
      const sn = /^sacrifice (two|three|four|five) (creatures|artifacts|lands|permanents)$/.exec(a); const k = wordToNum(sn[1], 2); const cands = this.sacNCands(pl, sn[2]);
      const d = pl.isAI ? [...cands].sort((x1, x2) => (x2.isToken - x1.isToken) || x1.def.cmc - x2.def.cmc).slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice ${k} ${sn[2]} to cast ${card.def.name}`, cards: cands, min: Math.min(k, cands.length), max: k, purpose: 'sacrifice' });
      for (const c of d || []) await this.sacrifice(c);
    } else if (/^sacrifice/.test(a)) {
      const what = a.replace(/^sacrifice (a|an|another) /, '');
      const cands = pl.battlefield.filter((c) => this.cardMatchesText(c.def, what) || (what === 'creature' && this.isCreature(c)));
      const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice a ${what} to cast ${card.def.name}`, cards: cands, min: 1, max: 1, purpose: 'sacrifice' });
      if (c) await this.sacrifice(c);
    } else if (/^pay x life/.test(a)) { if (this.pendingX) this.loseLife(pl, this.pendingX, card, true); }
    else if (/^pay (\d+) life/.test(a)) this.loseLife(pl, +/\d+/.exec(a)[0], card, true);
    else if (/^reveal/.test(a)) {
      const what = a.replace(/^reveal (?:a|an) /, '').replace(/ card from your hand$/, '');
      const cands = pl.hand.filter((c) => c !== card && this.cardMatchesText(c.def, what));
      const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Reveal a ${what} card to cast ${card.def.name}`, cards: cands, min: 1, max: 1, purpose: 'reveal' });
      if (c) { this.revealedMv = c.def.cmc; this.revealedPow = parseInt(c.def.power, 10) || 0; this.log(`${pl.name} reveals ${c.def.name} (mana value ${c.def.cmc}).`); }
    }
  }

  canAfford(pl, cost, extra = 0, x = 0) { return !!planPayment(this, pl, cost, x, extra); }

  legalActions(pl, { instantOnly = false } = {}) { this.limX = null;
    const acts = [];
    if (pl.lost || this.over) return acts;
    const sorc = this.canSorcery(pl) && !instantOnly;
    if (sorc && pl.landsPlayed < this.landCap(pl) && !pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'noHandPlay'))) {
      for (const c of pl.hand) {
        if (c.def.isLand) acts.push({ type: 'land', card: c, label: `Play ${c.def.name}` });
        else if (c.def.backLand) acts.push({ type: 'land', card: c, back: true, label: `Play ${c.def.backLand.name} (land side)` });
      }
    }
    // v1.122: cards an opponent owns can be played too (Praetor's Grasp, Dauthi Voidwalker, Opposition Agent), and "this turn only" plays.
    // v1.167: Evendo Brushrazer — the cards it exiled can be played on your turn once you've sacrificed a nontoken permanent.
    if (this.activePlayer() === pl) for (const q of pl.battlefield) if (q.def.statics.some((st) => st.kind === 'playExiledAfterSac') && this.th.left.some((r) => r.sac && r.ctl === pl.index && !r.c.token)) for (const c of this.exiledWith(q)) Object.assign(c.flags, { playBy: pl, playUntil: pl.turnsTaken || 0, playOnlyTurn: this.turn });
    for (const c of this.theaterCards(pl)) Object.assign(c.flags, { playBy: pl, playUntil: 1e9, playOnlyTurn: this.turn }); // v1.171: Theater of Horrors
    const impulse = this.players.flatMap((q) => q.exile).filter((c) => c.flags.playBy === pl && (pl.turnsTaken || 0) <= c.flags.playUntil && (!c.flags.playOnlyTurn || c.flags.playOnlyTurn === this.turn) && (!c.flags.freeWhile || this.allPerms().some((q) => q.id === c.flags.freeWhile)) && (!c.flags.playWhile || this.allPerms().some((q) => q.id === c.flags.playWhile)) && (!c.flags.playTokenTurn || this.tokenAtk?.[`${this.turn}:${pl.index}`])); // v1.170
    if (sorc && pl.landsPlayed < this.landCap(pl)) for (const c of impulse) if (c.def.isLand && !c.flags.castOnly) acts.push({ type: 'land', card: c, label: `Play ${c.def.name} (from exile)` });
    if (sorc && pl.landsPlayed < this.landCap(pl)) {
      const has = (k) => pl.battlefield.some((p) => p.def.statics.some((s) => s.kind === k));
      const top = pl.library[pl.library.length - 1];
      if (top?.def.isLand && (has('landsFromTop') || this.topPermFor(pl, top))) acts.push({ type: 'land', card: top, label: `Play from library: ${top.def.name}` });
      for (const c of pl.graveyard) if (c.def.isLand && (has('landsFromGy') || this.gyTypesLeft(pl, c.def).length || pl.yawgTurn === this.turn || c.flags.castFromGyTurn === this.turn || this.paragonLand(pl))) acts.push({ type: 'land', card: c, label: `Play ${c.def.name} (from graveyard)` });
    }
    const noHand = pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'noHandPlay'));
    const castable = [...(noHand ? [] : pl.hand), ...pl.command, ...impulse].filter((c) => !c.def.statics?.some((st) => st.kind === 'onlyFromGy')).map((c) => [c, false]);
    { const lier = pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'lierFlashback')); // v1.170: Lier — the card is cast for its mana cost and exiled after
      for (const c of pl.graveyard) if (c.def.types.includes('instant') || c.def.types.includes('sorcery')) { if (lier) { if (c.flags.castFromGyTurn !== this.turn) { c.flags.castFromGyTurn = c.flags.fbTurn = c.flags.lier = this.turn; } } else if (c.flags.lier === this.turn) { delete c.flags.castFromGyTurn; delete c.flags.fbTurn; delete c.flags.lier; } } }
    for (const c of pl.graveyard) if (!c.def.isLand) {
      if (c.def.kw?.flashback) castable.push([c, 'flashback']);
      else if (c.def.kw?.mayhem && [...this.th.toGy].reverse().find((r) => r.c.id === c.id)?.from === 'hand') castable.push([c, 'mayhem']); // v1.115: Mayhem (702.187) — discarded this turn
      else if (this.altCostStr(pl, c.def, 'escape') && pl.graveyard.length - 1 >= (this.altExtras(this.altCostStr(pl, c.def, 'escape')).exileOthers || 0)) castable.push([c, 'escape']);
      else if (c.owner === pl && this.gyMany(pl, c)) castable.push([c, false]); // v1.170
      else if (this.altCostStr(pl, c.def, 'gysac') && pl.battlefield.filter((q) => this.isCreature(q) && !this.cantSac(q) && (!pl.isAI || q.isToken || (q.def.cmc || 0) <= 2)).length >= 2) castable.push([c, 'gysac']);
      else if ((c.def.kw?.retrace || pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'gyRetrace' && st.subs.some((w) => this.defHasSubtype(c.def, w, pl))))) && pl.hand.some((h) => h.def.isLand)) castable.push([c, 'retrace']);
      else if (typeof c.def.kw?.disturb === 'string' && !c.frontDef) castable.push([c, 'disturb']); // v1.132
      else if (c.def.statics.some((st) => st.kind === 'castSelfFromGy' && (!st.cond || this.condMet(pl, st.cond, c)))) castable.push([c, false]);
      else if (c.def.kw?.['jump-start'] && pl.hand.length) castable.push([c, 'jumpstart']);
      else if (pl.yawgTurn === this.turn) castable.push([c, false]); // Yawgmoth's Will (v1.122)
      // Rivaz of the Claw: once during each of your turns, a Dragon creature spell from your graveyard.
      else if (c.def.isPermanentCard && !c.def.isLand && this.gyTypesLeft(pl, c.def).length) castable.push([c, false]); // v1.167: Muldrotha
      else if (this.activePlayer() === pl && pl.gyOnceTurn !== this.turn && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'castFromGyOnce' && (!st.cond || this.condMet(pl, st.cond, q)) && (!st.sacLand || pl.battlefield.some((z) => this.isLand(z))) && (st.maxMv == null || (c.def.cmc || 0) <= st.maxMv) && (st.filter === 'permanent' ? c.def.isPermanentCard : this.cardMatchesText(c.def, st.filter))))) castable.push([c, false]);
    }
    // Realmwalker: creature spells of the chosen type from the top of the library.
    { const top = pl.library[pl.library.length - 1];
      const tp = top && !top.def.isLand ? this.topPermFor(pl, top) : null;
      if (tp) { castable.push([top, tp.st.citadel ? 'citadel' : false]); this._topFlash = tp.st.flash ? top : null; }
      else if (top && !top.def.isLand && pl.battlefield.some((src) => src.def.statics.some((st) => st.kind === 'castFromTop' && (st.filter || st.chosen) && (st.filter ? st.filter.some((f) => (f === 'colorless' ? !top.def.colors.length : top.def.types.includes(f))) : top.def.isCreature && (!st.chosen || this.defHasSubtype(top.def, src.flags.chosenType, pl)))))) castable.push([top, false]); }
    for (const q of this.opponents(pl)) for (const c of q.graveyard) if (c.flags.castFromGyTurn === this.turn && c.flags.gyBy === pl.index && !c.def.isLand) castable.push([c, false]); // v1.170: Havengul Lich
    for (const c of pl.graveyard) if (c.flags.castFromGyTurn === this.turn && !c.def.isLand && !castable.some(([k]) => k === c)) castable.push([c, false]);
    // v1.156: a foretold card, on a later turn than the one it was foretold.
    for (const c of pl.exile) if (c.flags.foretold != null && c.flags.foretold < this.turn && c.owner === pl) castable.push([c, 'foretell']);
    // v1.157: a card exiled by Warp (for its normal cost) or plotted (free, sorcery timing), on a later turn.
    for (const c of pl.exile) if (c.owner === pl && !c.def.isLand) { if (c.flags.warped != null && c.flags.warped < this.turn) castable.push([c, false]); if (c.flags.plotted != null && c.flags.plotted < this.turn && sorc) castable.push([c, 'plot']); }
    // v1.155: Maralen, Fae Ascendant — once each turn, a small enough spell from among the cards exiled with her this turn, free.
    for (const q of pl.battlefield) for (const st of q.def.statics) if (st.kind === 'castExiledTurn' && q.flags.exCastTurn !== this.turn) { const cap = pl.battlefield.filter((c) => this.hasSubtype(c, 'elf') || this.hasSubtype(c, 'faerie')).length;
      for (const c of this.exiledWith(q)) if (c.flags.exiledTurn === this.turn && !c.def.isLand && (c.def.cmc || 0) <= cap) castable.push([c, 'freeType']); }
    // Dracogenesis: Dragon spells (from hand or the command zone) without paying their mana costs.
    { const fs = pl.battlefield.flatMap((q) => q.def.statics.filter((st) => st.kind === 'freeCastType'));
      if (fs.length) for (const c of [...(noHand ? [] : pl.hand), ...pl.command]) if (!c.def.isLand && fs.some((st) => this.defHasSubtype(c.def, st.subtype, pl)) && costTotal(c.def.cost) > 0) castable.push([c, 'freeType']); }
    // Valgavoth: during your turn, play cards exiled with it; spells cost life equal to their mana value.
    if (this.valgaExiled && this.activePlayer() === pl) { const vs = new Set(pl.battlefield.filter((q) => q.def.statics.some((st) => st.kind === 'valgaPlay')).map((q) => q.id));
      if (vs.size) for (const o of this.players) for (const c of o.exile) if (vs.has(this.valgaExiled[c.id])) {
        if (c.def.isLand) { if (sorc && pl.landsPlayed < this.landCap(pl)) acts.push({ type: 'land', card: c, label: `Play ${c.def.name} (exiled with Valgavoth)` }); }
        else castable.push([c, 'citadel']);
      } }
    // Split cards: the second half, and both halves (fuse) from hand.
    // v1.125: a prepared permanent — cast a copy of its spell (that unprepares it).
    for (const q of pl.battlefield) if (q.flags.prepared && q.def.preparedSpell) { const cp = { ...this.makeCard(q.def.preparedSpell, pl), isCopy: true, preparedFrom: q }; cp.zone = 'prepared'; castable.push([cp, false]); }
    for (const c of pl.graveyard) if (c.def.aftermath) castable.push([c, 'half2']); // v1.125: aftermath — the second half from the graveyard
    for (const c of pl.hand) if (c.def.halves && !c.def.aftermath) { castable.push([c, 'half2']); if (c.def.fuse) castable.push([c, 'fuse']); }
    // Fist of Suns: {W}{U}{B}{R}{G} instead of the mana cost (offered for spells costing 5 or more without X).
    { const fist = pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'altCostAll')); for (const c of [...pl.hand, ...pl.command]) if ((c.def.altMana || (fist && c.def.cmc >= 5)) && !c.def.isLand && !c.def.halves && !c.def.cost.X) castable.push([c, 'fist']); }
    // Snuff Out (v1.71): "If you control a Swamp, you may pay 4 life rather than pay this spell's mana cost."
    for (const c of pl.hand) if (c.def.altLife && pl.life > c.def.altLife.n && (!c.def.altLife.need || pl.battlefield.some((q) => this.hasSubtype(q, c.def.altLife.need) || this.cardMatchesText(q.def, c.def.altLife.need)))) castable.push([c, 'lifeAlt']);
    { const pw = pl.battlefield.flatMap((q) => q.def.statics.filter((st) => st.kind === 'grantProwl')); const ct = pl.combatTypes?.turn === this.turn ? pl.combatTypes.subs : null;
      if (pw.length && ct) for (const c of pl.hand) { const st = pw.find((x) => (c.def.subtypes || []).includes(x.sub)); if (st && (c.def.subtypes || []).some((t) => ct.has(t))) castable.push([c, 'prowl']); } } // Prowl (v1.128)
    // v1.131 (nightly): surge, spectacle, prowl, freerunning, awaken and Borderpost costs from hand.
    { const ct = pl.combatTypes?.turn === this.turn ? pl.combatTypes : null;
      for (const c of pl.hand) { const k = c.def.kw; if (!k || c.def.isLand) continue;
        if (k.surge && this.histCount('casts', { ctl: pl }) > 0) castable.push([c, 'surge']);
        // v1.156: Morph (face down, sorcery timing) and Bestow (needs a creature to enchant); the AI plays a card face down only when it can't cast it.
        if (this.faceKw(c.def) && sorc && (!pl.isAI || !this.canAfford(pl, c.def.cost))) castable.push([c, 'morph']);
        if (typeof k.bestow === 'string' && /^(\{[^}]+\})+$/.test(k.bestow) && this.allPerms().some((q) => this.isCreature(q) && (!pl.isAI || q.controller === pl))) castable.push([c, 'bestow']);
        // v1.155: Evoke and Dash (the AI uses them only when it can't pay the full cost)
        { const ge = !k.evoke && this.grantedEvoke(pl, c); if (ge && !pl.isAI) castable.push([c, 'evoke']); } // v1.167: Ashling (the AI casts its Elementals normally)
        for (const md of ['evoke', 'dash', 'warp']) if (typeof k[md] === 'string' && /^(\{[^}]+\})+$/.test(k[md]) && (!pl.isAI || !this.canAfford(pl, c.def.cost))) castable.push([c, md]);
        if (k.spectacle && this.opponents(pl).some((q) => (q.lifeLostTurn || 0) > 0)) castable.push([c, 'spectacle']);
        if (typeof k.prowl === 'string' && ct && (c.def.subtypes || []).some((t) => ct.subs.has(t)) && !castable.some(([q, m]) => q === c && m === 'prowl')) castable.push([c, 'prowl']);
        if (k.freerunning && ct && (ct.commander || ct.subs.has('assassin'))) castable.push([c, 'freerunning']);
        if (k.awaken) castable.push([c, 'awaken']);
        if (k.sacAlt && pl.battlefield.filter((q) => this.hasSubtype(q, k.sacAlt.sub)).length >= k.sacAlt.n) castable.push([c, 'sacAlt']);
        if (k.borderpost && pl.battlefield.some((q) => q.def.isLand && (q.def.supertypes || []).includes('basic'))) castable.push([c, 'borderpost']);
      } }
    // v1.161: Blitz and Emerge, from hand or the command zone; Tenacious Underdog and Sabin blitz from the graveyard.
    { const okEx = (c) => { const ex = this.altExtras(this.blitzCost(pl, c.def)); return (!ex.life || pl.life > ex.life) && (!ex.discard || pl.hand.some((q) => q !== c)); };
      for (const c of [...pl.hand, ...pl.command, ...pl.graveyard.filter((q) => q.def.blitzGy)]) { if (c.def.isLand) continue;
        if (this.blitzCost(pl, c.def) && okEx(c) && (!pl.isAI || c.zone === 'graveyard' || !this.canAfford(pl, c.def.cost))) castable.push([c, 'blitz']);
        if (c.zone !== 'graveyard' && this.emergeOf(pl, c.def) && (pl.isAI ? !this.canAfford(pl, c.def.cost) && this.emergeAiPick(pl, c) : this.emergePool(pl, c).length)) castable.push([c, 'emerge']);
      } }
    // v1.162: Mutate (onto a non-Human creature you own), Impending, and Sephara's "tap four fliers".
    for (const c of [...pl.hand, ...pl.command, ...pl.graveyard.filter((q) => q.def.mutateGy)]) { if (c.def.isLand) continue;
      if (typeof c.def.kw?.mutate === 'string' && c.def.isCreature && this.mutateHosts(pl, c).length) castable.push([c, 'mutate']);
      if (c.zone === 'graveyard') continue;
      if (c.def.impending && (!pl.isAI || !this.canAfford(pl, c.def.cost))) castable.push([c, 'impending']);
      if (c.def.altTap && this.altTapPool(pl, c).length >= c.def.altTap.n) castable.push([c, 'tapAlt']);
    }
    for (const c of pl.exile) if (c.owner === pl && c.flags.exiledCastable && !c.def.isLand) castable.push([c, false]); // Emrakul, the Exigent Doom
    for (const c of pl.hand) if (c.def.altPitch && (!c.def.altPitch.notYourTurn || this.activePlayer() !== pl) && pl.hand.some((q) => q !== c && q.def.colors?.includes(c.def.altPitch.color))) castable.push([c, 'pitch']); // Force of Despair (v1.122)
    const silenced = this.activePlayer() !== pl && this.activePlayer()?.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'noOppCastMyTurn' && (!st.cond || this.condMet(q.controller, st.cond, q))))
      || (this.combat && this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'noCastCombat'))) || (this.th.attacks.some((r) => r.p === pl.index) && this.opponents(pl).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'attackersCantCast')))) // v1.170
      || this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'spellCap' && this.histCount('casts', { ctl: pl }) >= st.n)); // v1.129: Rule of Law, Arcane Laboratory
    // Darksteel Monolith: once each turn, {0} instead of the mana cost for a colorless spell from your hand.
    if (pl.monolithTurn !== this.turn && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'monolithAlt'))) for (const c of pl.hand) if (!c.def.isLand && !c.def.colors.length && costTotal(c.def.cost) > 0) castable.push([c, 'monolith']);
    for (const [c, fb] of castable) {
      if (c.def.castBeforeAttack && (['combat', 'main2', 'end', 'cleanup'].includes(this.phase) || this.combat)) continue; // v1.170: Master Warcraft
      if (c.def.isLand || silenced) continue;
      if (!fb && c.def.manaCostStr === '' && !c.def.halves && !c.def.freeIfCommander && !c.def.isTokenDef && ['hand', 'library', 'graveyard'].includes(c.zone)) continue; // v1.161: no mana cost = it can't be cast (Evermind, Ancestral Vision), only spliced, suspended or cast free
      const tdef = fb === 'half2' ? c.def.halves[1] : c.def;
      const fast = fb === 'fuse' ? c.def.halves.every((h) => h.types.includes('instant')) : tdef.types.includes('instant') || tdef.keywords.has('flash') || this.flashGranted(pl, c.def) || ((c.def.flashSac || c.def.flashTax) && !fb) || (this._topFlash === c && c.zone === 'library');
      if (fb === 'citadel' && pl.life <= c.def.cmc) continue;
      if (c.def.notFirstTurns && (pl.turnsTaken || 0) <= c.def.notFirstTurns && this.activePlayer() === pl) continue; // v1.154: Serra Avenger
      if (c.def.castOnly && !this.castOnlyOk(pl, c.def.castOnly)) continue; // v1.131: "Cast this spell only during …"
      if (!(sorc || fast)) continue;
      const { cost, extra, convoke } = this.castCost(c, { flashback: fb });
      const ok = (xv) => !!planPayment(this, pl, cost, xv, extra, { convoke, artifact: c.def.types.includes('artifact'), subtypes: c.def.subtypes, supertypes: c.def.supertypes, colors: c.def.colors, creature: c.def.isCreature, types: c.def.types });
      if (!ok(cost.X ? 1 : 0) && !(cost.X && ok(0))) continue;
      if (!this.castHasTargets(pl, c, fb) || !this.canPayAddCost(pl, c, cost, cost.X ? 1 : 0, extra)) continue;
      const verb = fb === 'plot' ? `Cast ${c.def.name} free (plotted)` : fb === 'morph' ? `Cast ${c.def.name} face down for {3} (${this.faceKw(c.def)})` : ['prowl', 'surge', 'spectacle', 'freerunning', 'awaken', 'evoke', 'dash', 'bestow', 'foretell', 'warp', 'blitz', 'emerge', 'mutate', 'impending'].includes(fb) ? `Cast ${c.def.name} for its ${fb} cost` : fb === 'sacAlt' ? `Cast ${c.def.name} by sacrificing ${c.def.kw.sacAlt.n} ${c.def.kw.sacAlt.sub}${c.def.kw.sacAlt.n > 1 ? 's' : ''}` : fb === 'borderpost' ? `Cast ${c.def.name} for ${c.def.kw.borderpost.toUpperCase()} and a basic land` : fb === 'pitch' ? `Cast ${c.def.name} by exiling a card from your hand` : fb === 'lifeAlt' ? `Cast ${c.def.name} for ${c.def.altLife.n} life` : fb === 'freeType' ? `Cast ${c.def.name} for free` : fb === 'citadel' ? `Cast ${c.def.name} for ${c.def.cmc} life` : fb === 'monolith' ? `Cast ${c.def.name} for {0} (Darksteel Monolith)` : fb === 'fist' ? `Cast ${c.def.name} for ${c.def.altMana || '{W}{U}{B}{R}{G}'}` : fb === 'half2' ? `Cast ${c.def.halves[1].name}` : fb === 'fuse' ? `Fuse ${c.def.name}` : c.def.halves && !fb ? `Cast ${c.def.halves[0].name}` : `${fb ? fb[0].toUpperCase() + fb.slice(1) : 'Cast'} ${c.def.name}`;
      const verb2 = c.zone === 'library' ? `Cast from library: ${c.def.name}${fb === 'citadel' ? ` (pay ${c.def.cmc} life)` : ''}` : verb;
      acts.push({ type: 'cast', card: c, flashback: fb, label: `${verb2}${extra ? ` (+${extra} tax)` : ''}${c.zone === 'exile' ? ' (from exile)' : ''}` });
      if (!fb && c.def.kw?.overload && c.zone === 'hand' && c.def.overloadSpell && !c.def.overloadSpell.unhandled.length) { const oc = this.castCost(c, { alt: 'overload' }); if (planPayment(this, pl, oc.cost, 0, oc.extra)) acts.push({ type: 'cast', card: c, flashback: 'overload', label: `Overload ${c.def.name}` }); }
    }
    // v1.156: Foretell (702.143) — during your turn, pay {2} and exile the card face down.
    if (this.activePlayer() === pl && !this.stack.length) for (const c of pl.hand) if (typeof c.def.kw?.foretell === 'string' && this.canAfford(pl, parseCost('{2}'))) acts.push({ type: 'foretell', card: c, label: `Foretell ${c.def.name} ({2}; cast it on a later turn for ${c.def.kw.foretell.toUpperCase()})` });
    // v1.157: Plot (702.170) — sorcery timing: pay the plot cost and exile the card face up.
    if (sorc) for (const c of pl.hand) if (typeof c.def.kw?.plot === 'string' && this.canAfford(pl, parseCost(c.def.kw.plot))) acts.push({ type: 'plot', card: c, label: `Plot ${c.def.name} (${c.def.kw.plot.toUpperCase()}; cast it free on a later turn)` });
    // Suspend N—{cost}: any time you could cast the card (sorcery speed unless it has flash or is an instant).
    for (const c of pl.hand) {
      const su = c.def.kw?.suspend; if (!su || !(sorc || c.def.types.includes('instant') || c.def.keywords.has('flash'))) continue;
      if (this.canAfford(pl, parseCost(su.cost))) acts.push({ type: 'suspend', card: c, label: `Suspend ${c.def.name} (${su.n} time counters, ${su.cost.toUpperCase()})` });
    }
    for (const c of pl.hand) if (c.def.handExile && this.canAfford(pl, parseCost(c.def.handExile)) && this.allPerms().some((q) => this.isLand(q))) acts.push({ type: 'handExile', card: c, label: `Exile ${c.def.name} from your hand (${c.def.handExile.toUpperCase()}: a land taps for {C}{C} until you cast it)` }); // v1.161
    for (const c of pl.hand) { const hp = c.def.handPut; if (hp && this.canAfford(pl, parseCost(hp))) acts.push({ type: 'handPut', card: c, cost: hp, label: `Put ${c.def.name} onto the battlefield (${hp.toUpperCase()})` }); }
    // Transmute (v1.122): pay, discard this card: search for a card with the same mana value. Sorcery speed only.
    if (sorc) for (const c of pl.hand) { const tc = c.def.kw?.transmute; if (typeof tc === 'string' && this.canAfford(pl, parseCost(tc))) acts.push({ type: 'cycle', card: c, kind: 'transmute', cost: tc, label: `Transmute ${c.def.name} (${tc.toUpperCase()})` }); }
    // Cycling and landcycling (instant speed, from hand).
    for (const c of pl.hand) {
      const k = Object.keys(c.def.kw || {}).find((x) => /cycling$/.test(x));
      // Homing Sliver: "Each Sliver card in each player's hand has slivercycling {3}."
      const gr = !k && this.allPerms().flatMap((q) => q.def.statics).find((st) => st.kind === 'grantCycling' && this.defHasSubtype(c.def, st.subtype, pl));
      if (!k && !gr) continue;
      const kind = k || gr.cycling; const costStr = k ? (typeof c.def.kw[k] === 'string' ? c.def.kw[k] : '{2}') : gr.cost;
      if (this.canAfford(pl, parseCost(costStr))) acts.push({ type: 'cycle', card: c, kind, cost: costStr, label: `${kind[0].toUpperCase() + kind.slice(1)} ${c.def.name}` });
    }
    // Encore (Sliver Gravemother grants it to Sliver creature cards): sorcery speed, from the graveyard.
    if (sorc && this.opponents(pl).length) for (const c of pl.graveyard) {
      const ec = this.encoreCost(pl, c);
      if (ec && this.canAfford(pl, parseCost(ec))) acts.push({ type: 'encore', card: c, cost: ec, label: `Encore ${c.def.name} ${ec}` });
    }
    // Abilities that work from the graveyard ("Return ~ from your graveyard to your hand").
    for (const c of pl.graveyard) c.def.activated.forEach((ab, idx) => {
      if (!ab.fromGy || (ab.sorcery && !sorc) || ab.cost.tap || !this.canPayAbility(pl, c, ab)) return;
      if ((ab.yourTurn && this.activePlayer() !== pl) || (ab.phaseOnly && this.phase !== ab.phaseOnly) || (ab.cond && !this.condMet(pl, ab.cond, c))) return; // v1.112 (Eternal Dragon: during your upkeep)
      acts.push({ type: 'activate', perm: c, index: idx, label: `${c.def.name} (graveyard): ${ab.text.slice(0, 50)}` });
    });
    for (const c of pl.hand) (c.def.activated || []).forEach((ab, idx) => { // v1.170: Channel, Bloodrush, Forecast
      if (!ab.fromHand || ab.cost.tap || (ab.sorcery && !sorc) || (ab.yourTurn && this.activePlayer() !== pl) || (ab.phaseOnly && this.phase !== ab.phaseOnly) || (ab.cond && !this.condMet(pl, ab.cond, c)) || (ab.oncePerTurn && c.flags.usedTurn?.[idx] === this.turn) || !this.canPayAbility(pl, c, ab)) return;
      acts.push({ type: 'activate', perm: c, index: idx, label: `${c.def.name} (from hand): ${ab.text.slice(0, 50)}` });
    });
    for (const c of pl.command) (c.def.activated || []).forEach((ab, idx) => { // v1.170: Derevi
      if (ab.fromCmd && !ab.cost.tap && this.canPayAbility(pl, c, ab)) acts.push({ type: 'activate', perm: c, index: idx, label: `${c.def.name} (command zone): ${ab.text.slice(0, 50)}` });
    });
    for (const c of this.actEmblems(pl)) c.def.activated.forEach((ab, idx) => { if ((!ab.sorcery || sorc) && this.canPayAbility(pl, c, ab)) acts.push({ type: 'activate', perm: c, index: idx, label: `${c.def.name}: ${ab.text.slice(0, 50)}` }); }); // v1.171
    for (const o of this.alive) if (o !== pl) for (const p of o.battlefield) (p.def.activated || []).forEach((ab, idx) => { // v1.170: "Any player may activate this ability."
      if (ab.onlyAttacked && !(this.combat?.step === 'attackers' && this.combat.attackers.some((a) => a.attacker === p && a.defender === pl && !a.pw))) return; // v1.171: Capricopian
      if (ab.effects.some((e) => e.type === 'anyPlayerMay') && !ab.cost.tap && this.canPayAbility(pl, p, ab)) acts.push({ type: 'activate', perm: p, index: idx, label: `${p.def.name}: ${ab.text.slice(0, 50)}` });
    });
    for (const p of pl.battlefield) {
      this.activatedOf(p).forEach((ab, idx) => {
        if (ab.kind === 'equip') {
          if (!sorc && (ab.reconfigure || !(this.activePlayer() === pl && this.hasStatic(pl, 'equipInstant')))) return; // v1.154: Forge Anew
          if (ab.reconfigure) { // v1.160: attach to another creature you control, or unattach
            if (this.hasKw(p, 'noactivate') || this.hasKw(p, 'nonmanalock') || !(this.canAfford(pl, ab.cost.mana) || (ab.orEnergy && (pl.energy || 0) >= ab.orEnergy))) return;
            if (this.reconfigured(p)) acts.push({ type: 'equip', perm: p, index: idx, unattach: true, label: `Unattach ${p.def.name} (reconfigure)` });
            if (this.legalTargets({ count: 1, types: ['creature'], controller: 'you' }, pl, p).some((z) => z.perm && z.perm !== p && z.perm !== p.attachedTo)) acts.push({ type: 'equip', perm: p, index: idx, label: `Reconfigure ${p.def.name} (attach it to a creature)` });
            return;
          }
          if (!pl.battlefield.some((c) => this.isCreature(c) && c !== p && c !== p.attachedTo && this.equipFits(ab, c))) return;
          if (!this.canAfford(pl, this.equipMana(pl, ab))) return;
          acts.push({ type: 'equip', perm: p, index: idx, label: `Equip ${ab.subtype ? ab.subtype[0].toUpperCase() + ab.subtype.slice(1) + ' ' : ''}${p.def.name}` });
          return;
        }
        if (ab.fromGy || ab.fromCmd || ab.fromHand || ab.onlyAttacked) return;
        if (this.karnLocked(pl, p)) return; // Karn, the Great Creator (v1.122)
        if (ab.cond && !this.condMet(pl, ab.cond, p)) return;
        if ((ab.effects || []).some((e2) => e2.type === 'levelUp' && ((p.flags.level || 1) !== e2.to - 1 || !sorc))) return;
        if (ab.sorcery && !sorc) return;
        if (ab.yourTurn && this.activePlayer() !== pl) return;
        if (ab.oncePerTurn && p.flags.usedTurn?.[idx] === this.turn) return;
        // v1.112: "during your upkeep", "during combat", "before attackers are declared", "only once", "no more than twice each turn"
        if (ab.phaseOnly && this.phase !== ab.phaseOnly) return;
        if (ab.beforeAttackers && !(['upkeep', 'draw', 'main1'].includes(this.phase) || (this.phase === 'combat' && !(this.combat?.attackers || []).length))) return;
        if (ab.oncePerGame && p.flags.usedEver?.[idx]) return;
        if (ab.perTurnMax && (p.flags.usedCount?.[idx]?.turn === this.turn ? p.flags.usedCount[idx].n : 0) >= ab.perTurnMax) return;
        if (ab.boast && !this.canBoast(pl, p)) return;
        if (!this.canPayAbility(pl, p, ab)) return;
        acts.push({ type: 'activate', perm: p, index: idx, label: ab.effects?.[0]?.type === 'unmorph' && p.permDef ? `Turn ${p.permDef.name} face up (${ab.cost.raw.toUpperCase() === ab.cost.raw || /^\{/.test(ab.cost.raw) ? ab.cost.raw.toUpperCase() : ab.cost.raw})` : `${p.def.name}: ${ab.text.slice(0, 60)}` });
      });
      // Crew N: tap creatures with total power N or more; the Vehicle becomes a creature this turn.
      // v1.148: a Vehicle that is already a creature can be crewed too when that does something ("Whenever ~ becomes crewed").
      const crewN = parseInt(p.def.kw?.crew, 10);
      if (crewN && (!this.isCreature(p) || this.crewPowersUp(p)) && pl.battlefield.filter((c) => c !== p && this.isCreature(c) && !c.tapped).reduce((s2, c) => s2 + this.crewPower(c, p), 0) >= crewN) {
        acts.push({ type: 'crew', perm: p, n: crewN, label: `Crew ${p.def.name} (${crewN})` });
      }
      if (sorc && p.def.loyaltyAbilities.length && !p.flags.loyaltyUsed) {
        p.def.loyaltyAbilities.forEach((ab, idx) => {
          if (typeof ab.cost === 'number' && ab.cost < 0 && (p.counters.loyalty || 0) < -ab.cost) return;
          acts.push({ type: 'loyalty', perm: p, index: idx, label: `${p.def.name} [${ab.cost > 0 ? '+' : ''}${ab.cost}]` });
        });
      }
    }
    // Split second: while it's on the stack, players can't cast spells or activate abilities that aren't mana abilities.
    if (this.stack.some((it) => it.kind === 'spell' && it.card?.def?.keywords?.has('split second'))) return [];
    return acts;
  }

  canPayAbility(pl, p, ab) {
    const c = ab.cost;
    if (c.unhandled) return false;
    if (c.removeCounter?.all && !(p.counters?.[c.removeCounter.kind] > 0)) return false; // nothing to remove: allowed, but it would do nothing
    if ((ab.effects || []).some((e) => e.mvX)) { const mx = maxX(this, pl, this.abilityMana(p, ab, null)); if (!this.players.some((q) => q.graveyard.some((g2) => g2.def.isCreature && (g2.def.cmc || 0) <= mx))) return false; }
    if (p?.zone === 'battlefield' && this.hasKw(p, 'nonmanalock')) return false; // v1.170: Faith's Fetters
    if (this.combat && (ab.effects || []).some((e) => e.type === 'notInCombat')) return false;
    if (p?.zone === 'battlefield' && this.hasKw(p, 'noactivate')) return false; // v1.127: Arrest
    if (c.tap && (p.tapped || (p.sick && this.isCreature(p) && !this.hasKw(p, 'haste') && !this.abilityHaste(p)))) return false;
    if (c.life && pl.life <= c.life) return false;
    if (c.lifeCI && pl.life <= this.ciCount(pl)) return false;
    if (c.discard && pl.hand.length < c.discard) return false;
    if (c.discardOf && !pl.hand.some((q) => q !== p && this.cardMatchesText(q.def, c.discardOf))) return false;
    if (c.revealColor && !pl.hand.some((q) => q.def.colors?.includes(c.revealColor))) return false;
    if (c.bounce?.n && pl.battlefield.filter((q) => this.sacMatches(q, c.bounce.filter)).length < c.bounce.n) return false;
    if (c.mana && !this.canAfford(pl, this.abilityMana(p, ab, 'maybe'))) return false;
    if (c.fromGraveyard && p.zone !== 'graveyard') return false;
    if (c.exileNamed && !c.exileNamed.every((n) => pl.battlefield.some((x) => x.def.types.includes('artifact') && x.def.name.toLowerCase() === n))) return false;
    if (ab.effects?.some((e) => e.type === 'returnExiledWith') && !this.exiledWith(p).some((x) => x.def.isCreature)) return false;
    if (c.removeCounter && !c.removeCounter.x && (p.counters?.[c.removeCounter.kind] || 0) < Math.max(1, c.removeCounter.n)) return false;
    if (c.discardMvX && !pl.hand.length) return false;
    if (ab.effects?.some((e) => e.type === 'station') && !pl.battlefield.some((q) => q !== p && this.isCreature(q) && !q.tapped)) return false; // v1.167
    if (ab.effects?.some((e) => e.type === 'copyAbility' && (!this.pendingAbility || (e.trig && !this.pendingAbility.isTrig)))) return false; // nothing to copy
    if (ab.effects?.some((e) => e.type === 'counter') && !this.stack.some((it) => it.kind === 'spell' && it.controller !== pl && ab.effects.every((e) => e.type !== 'counter' || this.counterMatches(e, it, pl)))) return false;
    if (c.sac && pl.battlefield.filter((x) => (!c.sac.another || x !== p) && this.sacMatches(x, c.sac.filter) && !this.cantSac(x)).length < (c.sac.n === 'x' ? 1 : c.sac.n)) return false;
    if (c.more && !this.canMore(pl, p, ab)) return false; // v1.170
    if (c.sac?.n === 'x' && ab.effects?.some((e) => e.type === 'reanimate') && !pl.graveyard.some((q) => q.def.isCreature)) return false; // v1.169
    if (c.sacSelf && p.zone === 'battlefield' && this.cantSac(p)) return false;
    if (c.bounce && !pl.battlefield.some((x) => this.sacMatches(x, c.bounce.filter))) return false;
    if (c.tapOthers && pl.battlefield.filter((x) => (x !== p || !(c.tap || c.tapOthers.another)) && !x.tapped && this.sacMatches(x, c.tapOthers.filter)).length < c.tapOthers.n) return false;
    if (!ab.effects.length && !ab.unhandled.length) return false;
    return true;
  }

  // Claustrophobia / Fall from Favor: an Aura or Equipment attached to p keeps it tapped (unless its controller is the monarch).
  attachedNoUntap(p, pl) {
    if (p.flags.freeze) { if (this.allPerms().some((q) => q.id === p.flags.freeze.src && q.controller?.index === p.flags.freeze.by)) return true; delete p.flags.freeze; } // v1.170: Shipbreaker Kraken
    return this.allPerms().some((a) => a.attachedTo === p && a.def.statics.some((s) => s.kind === 'attachedNoUntap' && !(s.unlessMonarch && this.monarch === pl)));
  }

  // "~ attacks each combat if able", or a group rule like Graaz's "Juggernauts you control attack each combat if able".
  // v1.166: Furygale Flocking — the one player this creature must attack this turn.
  async extraCombatPhases(pl) {
    for (let k = 0; this.extraCombats > 0 && k < 5 && !this.over && !pl.lost; k++) {
      this.extraCombats--; this.log('An additional combat phase begins.', 'big'); await this.fireTriggers('combat', { player: pl, that: pl });
      if (this.extraUntaps > 0) { this.extraUntaps--; for (const p of pl.battlefield) if (this.isCreature(p)) p.tapped = false; this.log(`${pl.name} untaps all their creatures.`); } // v1.167: Moraug
      await this.combatEmblems(pl); await this.combatPhase(pl);
    }
    this.extraCombats = 0; this.extraUntaps = 0;
  }
  mustAttackP(p) { const f = p.flags?.attackP; const q = f?.turn === this.turn ? this.players[f.player] : null; return q && !q.lost && q !== p.controller ? q : null; }
  mustAttackEach(p) {
    if (this.goader(p)) return true; // v1.171: goaded (701.38b)
    if (p.def.statics.some((st) => st.kind === 'xantchaAttack')) return true; // v1.170
    if (p.def.flags?.mustAttack || this.hasKw(p, 'mustattack')) return true; // v1.127: "Target creature attacks this turn if able"
    if (this.mustAttackP(p)) return true;
    if (p.flags.attackNext && p.controller === this.activePlayer()) return true; // v1.170: Trench Behemoth
    if (p.controller?.mustAttackTurn === this.turn) return true; // v1.163: Bident of Thassa

    if (this.allPerms().some((r) => r.flags.enchantedPlayer != null && r.flags.enchantedPlayer === p.controller?.id && r.def.statics.some((st) => st.kind === 'curseMustAttack'))) return true; // v1.170
    return this.allPerms().some((r) => r.def.statics.some((st) => st.kind === 'groupMustAttack' && this.matchesFilter(p, st.filter, r.controller, r)));
  }

  sacMatches(c, filter) {
    if (filter === 'creature') return this.isCreature(c);
    if (filter === 'permanent') return true;
    if (/ token$/.test(filter)) return !!c.isToken && this.sacMatches(c, filter.slice(0, -6)); // v1.171
    if (filter === 'nonland permanent') return !this.isLand(c);
    return this.cardMatchesText(c.def, filter) || this.hasSubtype(c, filter);
  }

  // The spell text used for a cast mode: a split card's second half, or both halves fused.
  spellFor(def, mode) {
    if (mode === 'awaken' && def.kw?.awaken && def.spell) return (def._awaken ||= { effects: [...def.spell.effects, { type: 'awaken', n: def.kw.awaken.n, target: { types: ['land'], controller: 'you', count: 1, upTo: false } }], unhandled: def.spell.unhandled }); // v1.131
    if (def.halves && mode === 'half2') return def.halves[1].spell;
    if (def.halves && mode === 'fuse') return { effects: [...def.halves[0].spell.effects, ...def.halves[1].spell.effects], unhandled: [...def.halves[0].spell.unhandled, ...def.halves[1].spell.unhandled] };
    return def.spell;
  }
  // ---- Playing from the top of the library (v1.41) ----
  // Does a spell match "artifact spells and colorless spells", "Cleric, Rogue, Warrior, and Wizard spells",
  // "creature spells with power 4 or greater", "an instant or sorcery spell", "historic spells"…?
  topWhatOk(def, what) {
    if (!what) return false;
    let w = what.toLowerCase();
    const pw = /with power (\d+) or (greater|less)/.exec(w); const mv = /with mana value (\d+) or (greater|less)/.exec(w); const ff = /with flash or flying/.test(w);
    w = w.replace(/ with .+$/, '').replace(/\bspells?\b/g, '').replace(/\b(an?|the)\b/g, ' ').trim();
    const p = parseInt(def.power, 10) || 0;
    if (pw && (pw[2] === 'greater' ? p < +pw[1] : p > +pw[1])) return false;
    if (pw && !def.isCreature) return false;
    if (mv && (mv[2] === 'greater' ? def.cmc < +mv[1] : def.cmc > +mv[1])) return false;
    if (ff && !(def.keywords.has('flash') || def.keywords.has('flying'))) return false;
    if (!w) return true;
    const terms = w.split(/\s*,\s*(?:and |or )?|\s+(?:and|or)\s+/).map((x) => x.trim()).filter(Boolean);
    return terms.some((t) => {
      if (t === 'noncreature') return !def.isCreature;
      if (t === 'nonland') return !def.isLand;
      if (['creature', 'artifact', 'enchantment', 'instant', 'sorcery', 'planeswalker', 'battle'].includes(t)) return def.types.includes(t);
      if (t === 'colorless') return !(def.colors || []).length;
      const COL = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
      const parts = t.split(/\s+/);
      if (parts.length > 1) return parts.every((x) => this.topWhatOk(def, x + ' spells'));
      if (COL[t]) return (def.colors || []).includes(COL[t]);
      if (/^non(white|blue|black|red|green)$/.test(t)) return !(def.colors || []).includes(COL[t.slice(3)]);
      if (t === 'multicolored') return (def.colors || []).length > 1;
      if (t === 'monocolored') return (def.colors || []).length === 1;
      if (t === 'permanent') return !!def.isPermanentCard || def.isLand;
      if (t === 'legendary') return !!def.isLegendary;
      if (/^non[a-z]+$/.test(t)) return !this.topWhatOk(def, t.slice(3) + ' spells');
      if (t === 'land' || t === 'lands') return !!def.isLand;
      if (t === 'card' || t === 'cards') return true;
      if (t === 'historic') return def.types.includes('artifact') || def.isLegendary || def.subtypes.includes('saga');
      if (t === 'snow') return def.supertypes.includes('snow');
      return this.defHasSubtype(def, t.replace(/s$/, ''));
    });
  }
  // Extra costs some permissions add (Into the Pit, Falco Spara, "pay N life"): can they be paid, and paying them.
  topExtraOk(pl, x) {
    if (!x) return true;
    if (x.cost === 'sacNonland') return pl.battlefield.some((c) => !this.isLand(c));
    if (x.cost === 'removeCounter') return pl.battlefield.some((c) => this.isCreature(c) && Object.values(c.counters || {}).some((v) => v > 0));
    if (x.cost === 'life') return pl.life >= x.n;
    return true;
  }
  async payTopExtra(pl, x, card) {
    if (x.cost === 'life') { this.loseLife(pl, x.n, card, true); this.log(`${pl.name} pays ${x.n} life.`); return; }
    const pool = x.cost === 'sacNonland' ? pl.battlefield.filter((c) => !this.isLand(c)) : pl.battlefield.filter((c) => this.isCreature(c) && Object.values(c.counters || {}).some((v) => v > 0));
    if (!pool.length) return;
    const pick = pl.isAI ? [...pool].sort((a, b) => (a.def.isToken ? -1 : 0) - (b.def.isToken ? -1 : 0) || a.def.cmc - b.def.cmc)[0] : (await pl.ctrl.chooseCards(this, pl, { title: x.cost === 'sacNonland' ? `Sacrifice a nonland permanent to cast ${card.def.name}` : `Remove a counter from a creature to cast ${card.def.name}`, cards: pool, min: 1, max: 1, purpose: 'cost' }))[0] || pool[0];
    if (x.cost === 'sacNonland') { this.log(`${pl.name} sacrifices ${pick.def.name} to cast ${card.def.name}.`); await this.sacrifice(pick); return; }
    const k = Object.keys(pick.counters).find((kk) => pick.counters[kk] > 0); pick.counters[k]--;
    this.log(`${pl.name} removes a ${k === 'p1p1' ? '+1/+1' : k} counter from ${pick.def.name} to cast ${card.def.name}.`);
  }
  // Who may see the top card of a library right now? Its owner with a "look at the top card any time" permission
  // (Korlessa, Vizier, Mystic Forge…, or an "until end of turn" one), and everyone while it's played revealed (Courser).
  topRevealed(owner) { return !!owner.library.length && owner.battlefield.some((c) => c.def.statics.some((st) => st.kind === 'revealTop')); }
  canSeeTop(viewer, owner) {
    if (!owner?.library?.length) return false;
    if (this.topRevealed(owner)) return true;
    if (viewer !== owner) return false;
    if (owner.tempTop?.turn === this.turn) return true;
    return owner.battlefield.some((c) => c.def.flags?.peekTop || c.def.statics.some((st) => st.kind === 'lookTop') || (this.isCreature(c) && this.allPerms().some((e) => e.attachedTo === c && e.def.statics.some((st) => st.kind === 'equippedLookTop'))));
  }
  // The permissions that apply right now: [{ st, src }].
  topPerms(pl) {
    const out = [];
    // "Until end of turn, you may … play cards from the top of your library" (The Belligerent, Gwenom).
    if (pl.tempTop?.turn === this.turn && pl.tempTop.st && !(pl.tempTop.st.once && pl.topOnce?.temp === this.turn)) out.push({ st: pl.tempTop.st, src: null });
    for (const src of pl.battlefield) for (const st of src.def.statics) {
      if (st.kind !== 'castFromTop' || st.filter || st.chosen) continue;
      if (st.once && pl.topOnce?.[src.id] === this.turn) continue;
      if (st.cond && !this.condMet(pl, st.cond, src)) continue;
      const k = st.condK;
      if (k === 'oppMoreLands' && !this.opponents(pl).some((o) => o.battlefield.filter((c) => this.isLand(c)).length > pl.battlefield.filter((c) => this.isLand(c)).length)) continue;
      if (k === 'attached' && !(src.attachedTo && src.attachedTo.zone === 'battlefield')) continue;
      if (k === 'selfAttacked' && src.flags?.attackedTurn !== this.turn) continue;
      if (k === 'diffPowers3' && new Set(pl.battlefield.filter((c) => this.isCreature(c)).map((c) => this.power(c))).size < 3) continue;
      if (k === 'delirium' && new Set(pl.graveyard.flatMap((c) => c.def.types)).size < 4) continue;
      if (k === 'castThisTurn' && !this.histCount('casts', { ctl: pl })) continue; // v1.115: the turn record
      if (st.extraCost && !this.topExtraOk(pl, st.extraCost)) continue;
      out.push({ st, src });
    }
    return out;
  }
  // Which permission lets this card (the top of the library) be played? Prefers ones that aren't once-a-turn.
  topPermFor(pl, card) {
    const ok = this.topPerms(pl).filter(({ st }) => (card.def.isLand ? (st.lands === true || (st.lands && this.topWhatOk(card.def, st.lands))) : this.topWhatOk(card.def, st.what)));
    return ok.sort((a, b) => (a.st.once ? 1 : 0) - (b.st.once ? 1 : 0) || (a.st.citadel ? 1 : 0) - (b.st.citadel ? 1 : 0))[0] || null;
  }
  // Boast: only if this creature attacked this turn, once each turn (twice during your turn with Birgi).
  canBoast(pl, p) {
    if (p.flags.attackedTurn !== this.turn) return false;
    const used = p.flags.boasted?.turn === this.turn ? p.flags.boasted.n : 0;
    const limit = this.activePlayer() === pl && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'boastTwice')) ? 2 : 1;
    return used < limit;
  }
  castHasTargets(pl, card, mode = null) { this.limX = null;
    const def = card.def;
    if (def.enchant && /in a graveyard/.test(def.enchant)) return this.alive.some((p) => p.graveyard.some((c) => c.def.isCreature));
    if (def.enchant && /creature/.test(def.enchant)) return this.allPerms().some((p) => this.isCreature(p) || (/\bor (?:land|planeswalker)|, land/.test(def.enchant) && (this.isLand(p) || p.def.types.includes('planeswalker'))));
    const sp = this.spellFor(def, mode);
    if (!sp) return true;
    const effs = sp.effects;
    if (effs.length === 1 && effs[0].type === 'modal') return true;
    for (const e of effs) {
      if (e.type === 'counter') { if (!this.stack.some((s) => s.controller !== pl && s.kind === 'spell' && this.counterMatches(e, s, pl)) && !(e.orAbility && this.abilityTargetable(e, pl))) return false; continue; }
      if (e.type === 'redirect') { if (!this.redirectable(pl, card).length) return false; continue; }
      if (e.target && !e.target.upTo && this.legalTargets(e.target, pl, card).length < 1) return false;
    }
    return true;
  }

  // ---------- targeting ----------
  legalTargets(spec, controller, source, that = null) {
    if (!spec) return [];
    const out = [];
    if (spec.orSpell) for (const it of this.stack) if (it.kind === 'spell' && it.card !== source) out.push({ kind: 'spell', item: it }); // v1.171: Commit
    if (spec.playersOnly || spec.players || spec.any) {
      for (const p of this.alive) if (!(spec.opponentOnly && p === controller) && !(p !== controller && this.playerHexproof(p)) && !this.playerShroud(p)) out.push({ kind: 'player', player: p });
      if (spec.playersOnly) return out;
    }
    for (const p of this.allPerms()) {
      // A card can target itself ("target creature you control") unless it says "another target" (v1.68).
      if (p === source && spec.other) continue;
      if (spec.notCommander && p.isCommander) continue;
      if (!spec.types.some((t) => (t === 'creature' ? this.isCreature(p) : this.isType(p, t))) && !(spec.orSub && this.hasSubtype(p, spec.orSub))) continue; // v1.132 orSub: "target creature or Vehicle you control"
      if (spec.alsoCreature && !this.isCreature(p)) continue;
      if (spec.token && !p.isToken) continue;
      if (spec.gyArtifact && !p.controller.graveyard.some((c) => c.def.types.includes('artifact'))) continue; // v1.171: Goblin Welder
      if (spec.noManaAb && p.def.mana?.length) continue; // v1.171: Midnight Arsonist
      if (spec.controller === 'opponent' && p.controller === controller) continue;
      if (spec.subtype && !this.hasSubtype(p, spec.subtype)) continue; // v1.158: "target Dragon", "target God" (any permanent was legal before)
      if (spec.hitBy && new Set(this.histList('damage', { combat: true, toP: p.controller, srcWhat: spec.hitBy.sub }).map((r) => r.src)).size < spec.hitBy.n) continue; // v1.159: Admiral Beckett Brass
      if (spec.pt && !(this.isCreature(p) && this.power(p) === spec.pt[0] && this.toughness(p) === spec.pt[1])) continue;
      if (spec.cap) { const lim = spec.cap.text === "that spell's mana value" ? this.trigSubject?.def?.cmc || 0 : spec.cap.text === "~'s power" ? (source?.zone === 'battlefield' ? this.power(source) : 0) : this.countFor(controller, spec.cap.text, source); const v = spec.cap.stat === 'mana value' ? p.def.cmc || 0 : spec.cap.stat === 'power' ? this.power(p) : this.toughness(p); if (spec.cap.strict ? v >= lim : v > lim) continue; } // v1.158
      if (spec.controller === 'you' && p.controller !== controller) continue;
      if (spec.controller === 'that' && (that ? p.controller !== that : p.controller === controller)) continue;
      if (spec.chosenType && !(source?.flags?.chosenType && this.hasSubtype(p, source.flags.chosenType))) continue;
      if (spec.nonland && this.isLand(p)) continue;
      if (spec.noncreature && this.isCreature(p)) continue;
      if (spec.nontoken && p.isToken) continue;
      if (spec.own && p.owner !== controller) continue; // v1.164
      if (spec.tapped && !p.tapped) continue;
      if (spec.legendary && !this.isLegend(p)) continue;
      if (spec.attacking && !(this.combat && this.combat.attackers.some((a) => a.attacker === p))) continue;
      if (spec.inCombat && !(this.combat && this.combat.attackers.some((a) => a.attacker === p || (a.blockers || []).includes(p)))) continue;
      if (spec.notColor && this.colorsOf(p).includes(spec.notColor)) continue;
      if (!this.matchesExtra(p, { ...spec, tapped: false, notColor: null, legendary: false, nontoken: false }, source)) continue;
      if (this.protFrom(p, source)) continue;
      if (spec.maxCmc != null && p.def.cmc > spec.maxCmc) continue;
      if (spec.minPower != null && this.power(p) < spec.minPower) continue;
      // v1.154: "target creature with flying" (Plummet); in "artifact, enchantment, or creature with flying" it's only about the creatures.
      if ((spec.kwAny || spec.kwNone) && !(spec.types || []).some((t) => t !== 'creature' && this.isType(p, t))) { if (spec.kwAny && !spec.kwAny.some((k) => this.hasKw(p, k))) continue; if (spec.kwNone && spec.kwNone.some((k) => this.hasKw(p, k))) continue; }
      if (spec.maxPower != null && this.power(p) > spec.maxPower) continue;
      if (spec.minCmc != null && (p.def.cmc || 0) < spec.minCmc) continue;
      if (spec.isArtifact && !p.def.types.includes('artifact')) continue; // v1.155: Modular
      const kw = this.keywords(p);
      if (kw.has('shroud')) continue;
      if (kw.has('hexproof') && p.controller !== controller) continue;
      out.push({ kind: 'perm', perm: p });
    }
    return out;
  }

  // Choose modes and targets for a list of effects. Returns { effects, targets } or null if impossible.
  async chooseForEffects(pl, effects, source, x = 0, that = null) {
    this.limX = x; this.limMemo = null;
    let effs = effects;
    if (effs.length === 1 && effs[0].type === 'modal') {
      const m = effs[0];
      if (m.thisTurn && source?.flags && source.flags.usedModesTurn !== this.turn) { source.flags.usedModes = []; source.flags.usedModesTurn = this.turn; } // v1.162: "hasn't been chosen this turn"
      const usedModes = m.unique && source?.flags ? (source.flags.usedModes ||= []) : null; // v1.130: Demonic Pact — "choose one that hasn't been chosen"
      const usable = m.modes.map((md, i) => ({ ...md, i })).filter((md) => !usedModes?.includes(md.i) && md.effects.every((e) => !e.target || e.target.upTo || this.legalTargets(e.target, pl, source).length));
      if (!usable.length) return null;
      // Unite the Coalition: "Choose five. You may choose the same mode more than once." One pick at a time.
      let picked;
      // v1.125: Entwine — pay the entwine cost too and choose all the modes.
      const ent = source?.def?.kw?.entwine; let entwined = false;
      if (ent && typeof ent === 'string' && usable.length > 1 && usable.length === m.modes.length && ['hand', 'command', 'graveyard', 'exile', 'library'].includes(source.zone)) {
        const can = this.canAfford(pl, parseCost((source.def.sf?.mana_cost || '') + ent));
        if (can && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Entwine ${ent}: pay it too and choose all modes of ${source.def.name}?`, source))) { entwined = true; this.spreeCost = ent; this.log(`${pl.name} entwines ${source.def.name}.`); }
      }
      if (entwined) picked = usable;
      else if (m.repeat) { picked = []; for (let i = 0; i < m.pick; i++) { const one = await pl.ctrl.chooseModes(this, pl, usable, 1, source); if (one?.[0]) picked.push(one[0]); } }
      else if (m.spree && pl.isAI) {
        // v1.122: Spree — the AI adds modes (best first) while it can still pay for all of them.
        const ranked = await pl.ctrl.chooseModes(this, pl, usable, usable.length, source); picked = []; let extra = '';
        for (const md of ranked) { const c = parseCost((source?.def?.sf?.mana_cost || '') + extra + md.cost); if (this.canAfford(pl, c)) { picked.push(md); extra += md.cost; } }
        if (!picked.length) picked = ranked.slice(0, 1);
      } else picked = await pl.ctrl.chooseModes(this, pl, usable, m.pick, source);
      effs = picked.flatMap((md) => md.effects);
      if (usedModes) usedModes.push(...picked.map((md) => md.i));
      if (m.spree) this.spreeCost = picked.map((md) => md.cost).join(''); // v1.122: Spree — added to the cost when it's paid
      const unh = picked.flatMap((md) => md.unhandled);
      if (unh.length) effs = [...effs, { type: 'manual', texts: unh }];
    }
    const targets = [];
    for (const e of effs) {
      if (e.type === 'counter') {
        const cands = this.stack.filter((s) => s.kind === 'spell' && s.controller !== pl && this.counterMatches(e, s, pl)).map((s) => ({ kind: 'spell', item: s }));
        if (e.orAbility && this.abilityTargetable(e, pl)) cands.unshift({ kind: 'ability', ab: this.pendingAbility });
        if (!cands.length) return null;
        targets.push(await pl.ctrl.chooseTargets(this, pl, { count: 1 }, cands, e, source));
        continue;
      }
      // Imp's Mischief: "change the target of target spell with a single target".
      if (e.type === 'redirect') {
        const cands = this.redirectable(pl, source).map((s) => ({ kind: 'spell', item: s }));
        if (!cands.length) return null;
        targets.push(await pl.ctrl.chooseTargets(this, pl, { count: 1 }, cands, e, source));
        continue;
      }
      if (!e.target) { targets.push(null); continue; }
      // v1.112: "X target creatures" — X is the spell's X, or the count after "where X is …" (Vile Requiem's verse counters).
      let spec = e.target;
      if (spec.count === '@maxHit') { spec = { ...spec, count: this.maxHit?.turn === this.turn ? this.maxHit.n : 0 }; if (!spec.count) { targets.push([]); continue; } }
      if (spec.count === '@madnessX') spec = { ...spec, count: this.madX(source, x, spec.base) }; // v1.171: Avacyn's Judgment
      if (spec.count === 'x') { const k = e.xCount && !String(e.xCount).startsWith('@') ? this.countFor(pl, e.xCount, source) : x; spec = { ...spec, count: Math.max(0, k) }; if (!spec.count) { targets.push([]); continue; } }
      if (spec.perKick) spec = { ...spec, count: 1 + (source?.flags?.kicks || 0) }; // v1.163: Comet Storm
      if (spec.lim && e.xCount && !String(e.xCount).startsWith('@')) this.limX = this.countFor(pl, e.xCount, source); else this.limX = x; // v1.164: "with toughness X or less, where X is the number of Shrines you control"
      let cands = this.legalTargets(spec, pl, source, that);
      if (spec.notChosen) { const had = targets.flat().filter(Boolean); cands = cands.filter((z) => !had.some((h) => (z.perm && h.perm === z.perm) || (z.player && h.player === z.player))); } // v1.162: Drakuseth
      if (!cands.length) { if ((spec.upTo && !spec.min) || spec !== e.target) { targets.push([]); continue; } return null; }
      let t = await pl.ctrl.chooseTargets(this, pl, spec, cands, e, source);
      // Kairi: "any number of target nonland permanents with total mana value 6 or less" (a token's mana value is 0).
      if (e.target.maxTotalMv != null && t?.length) {
        let tot = 0; const keep = [];
        for (const z of t) { const mv = z.perm?.isToken ? 0 : z.perm?.def?.cmc || 0; if (tot + mv <= e.target.maxTotalMv) { keep.push(z); tot += mv; } }
        if (keep.length < t.length) this.log(`Only targets with total mana value ${e.target.maxTotalMv} or less: ${keep.map((z) => z.perm.def.name).join(', ') || 'none'}.`);
        t = keep;
      }
      if ((!t || !t.length) && (!spec.upTo || spec.min)) return null; // v1.132: "one or two target creatures" needs at least one
      targets.push(t || []);
    }
    return { effects: effs, targets };
  }

  // Spells on the stack with exactly one target (and another legal target to change it to).
  redirectable(pl, source) {
    return this.stack.filter((s) => s.kind === 'spell' && s.card !== source && this.singleTargetOf(s) && this.redirectChoices(s).length);
  }
  singleTargetOf(item) {
    const ts = item.chosen?.targets || []; const all = ts.flat().filter(Boolean);
    if (all.length !== 1) return null;
    const idx = ts.findIndex((z) => (z || []).length === 1);
    const eff = item.chosen.effects?.[idx];
    return eff?.target ? { idx, eff, cur: all[0] } : null;
  }
  redirectChoices(item) {
    const st = this.singleTargetOf(item); if (!st) return [];
    const same = (a, b) => (a.perm && a.perm === b.perm) || (a.player && a.player === b.player);
    return this.legalTargets(st.eff.target, item.controller, item.card).filter((z) => !same(z, st.cur));
  }

  counterMatches(e, item, pl = null) {
    const f = (e.filter || '').toLowerCase();
    const d = item.card.def;
    // Not of This World: only spells that target a permanent you control.
    if (e.targetsYours && !(item.chosen?.targets || []).flat().some((z) => z?.kind === 'perm' && z.perm.controller === pl)) return false;
    // Kozilek: you need a card in hand with the same mana value to discard.
    if (e.mvFromHand && !(pl && pl.hand.some((c) => c.def.cmc === d.cmc))) return false;
    if (e.maxCmc != null && d.cmc > e.maxCmc) return false;
    if (e.minCmc != null && d.cmc < e.minCmc) return false; // v1.170
    if (!f) return true;
    if (f.includes('noncreature')) return !d.isCreature;
    const kinds = f.split(/ or |, /).map((s) => s.trim()).filter(Boolean);
    return kinds.some((k) => (k === 'instant' || k === 'sorcery' ? d.types.includes(k) : d.types.includes(k.replace(/s$/, ''))));
  }

  // ---------- performing actions ----------
  async perform(pl, a) {
    if (a.type === 'land') return this.playLand(pl, a.card, a.back);
    if (a.type === 'cast') return this.castSpell(pl, a.card, { flashback: a.flashback });
    if (a.type === 'cycle') return this.cycle(pl, a.card, a.kind, a.cost);
    // Talon Gates of Madara (v1.122): "{4}: Put ~ from your hand onto the battlefield."
    if (a.type === 'handPut') { const plan = planPayment(this, pl, parseCost(a.cost)); if (!plan || a.card.zone !== 'hand') return false; await executePayment(this, pl, plan); this.log(`${pl.name} pays ${a.cost.toUpperCase()} and puts ${a.card.def.name} onto the battlefield from their hand.`); await this.moveCard(a.card, 'battlefield', { controller: pl }); return true; }
    if (a.type === 'handExile') { // v1.161: Emrakul, the Exigent Doom
      const c = a.card; if (c.zone !== 'hand') return false; const cs = this.legalTargets({ types: ['land'], controller: null, count: 1 }, pl, c); if (!cs.length) return false;
      const t = pl.isAI ? [cs.find((z) => z.perm.controller === pl)].filter(Boolean) : await pl.ctrl.chooseTargets(this, pl, { types: ['land'], controller: null, count: 1 }, cs, { type: 'pump' }, c); if (!t?.[0]?.perm) return false;
      const plan = planPayment(this, pl, parseCost(c.def.handExile)); if (!plan) return false; await executePayment(this, pl, plan); await this.moveCard(c, 'exile'); if (c.zone !== 'exile') return true;
      c.flags.exiledCastable = true; (t[0].perm.flags.ccFrom ||= []).push(c.id); this.log(`${pl.name} exiles ${c.def.name} from their hand: ${t[0].perm.def.name} can tap for {C}{C} until it's cast.`); this.io.update(); return true;
    }
    if (a.type === 'crew') return this.crew(pl, a.perm, a.n);
    if (a.type === 'activate') return this.activate(pl, a.perm, a.index);
    if (a.type === 'loyalty') return this.loyalty(pl, a.perm, a.index);
    if (a.type === 'equip') return this.equip(pl, a.perm, a.index, a.unattach);
    if (a.type === 'encore') return this.encore(pl, a.card, a.cost);
    if (a.type === 'suspend') return this.suspend(pl, a.card);
    if (a.type === 'foretell') return this.foretell(pl, a.card);
    if (a.type === 'plot') return this.plot(pl, a.card);
  }

  async giveGift(to, what, from) {
    if (!to || to.lost) return;
    const tk = (k, name, extra = {}) => this.createToken(to, { type: 'token', kind: k, name, ...extra }, 0, null);
    if (/^cards?$/.test(what)) await this.draw(to, 1);
    else if (what === 'food') await tk('food', 'Food');
    else if (what === 'treasure') await tk('treasure', 'Treasure');
    else if (what === 'clue') await tk('clue', 'Clue');
    else if (what === 'tapped fish') await this.createToken(to, { type: 'token', p: '1', t: '1', colors: ['U'], name: 'Fish', subtypes: ['fish'], keywords: [], tapped: true }, 0, null);
    else if (what === 'octopus') await this.createToken(to, { type: 'token', p: '8', t: '8', colors: ['U'], name: 'Octopus', subtypes: ['octopus'], keywords: [] }, 0, null);
    else if (what === 'extra turn') to.extraTurns = (to.extraTurns || 0) + 1;
    this.log(`${to.name} gets the gift from ${from.name}: ${what}.`);
  }
  async plot(pl, card) { // v1.157 (702.170)
    if (card.zone !== 'hand' || typeof card.def.kw?.plot !== 'string') return false;
    const plan = planPayment(this, pl, parseCost(card.def.kw.plot)); if (!plan) return false;
    await executePayment(this, pl, plan); await this.moveCard(card, 'exile'); if (card.zone !== 'exile') return true;
    card.flags.plotted = this.turn; this.log(`${pl.name} plots ${card.def.name}.`); this.io.update();
    await this.fireTriggers('plotted', { subject: card, player: pl }); await this.flushEvents(); return true;
  }
  async foretell(pl, card) { // v1.156 (702.143)
    if (card.zone !== 'hand' || typeof card.def.kw?.foretell !== 'string') return false;
    const plan = planPayment(this, pl, parseCost('{2}')); if (!plan) return false;
    await executePayment(this, pl, plan); await this.moveCard(card, 'exile'); if (card.zone !== 'exile') return true;
    card.flags.foretold = this.turn; card.flags.faceDown = true;
    this.log(`${pl.name} foretells a card (exiled face down).`); this.io.update(); return true;
  }
  // v1.156: Ninjutsu (702.49) — after blocks: pay, return an unblocked attacker to hand, and this comes in tapped and attacking.
  async ninjutsuStep(pl) {
    for (let guard = 0; guard < 8 && this.combat && !this.over; guard++) {
      const costOf = (c) => (c.zone === 'command' ? c.def.kw?.['commander ninjutsu'] : c.def.kw?.ninjutsu || c.def.kw?.['commander ninjutsu']);
      const free = this.combat.attackers.filter((a) => !a.blockers.length && !a.wasBlocked && a.attacker.zone === 'battlefield' && a.attacker.controller === pl && !a.defender.lost);
      const ninjas = [...pl.hand, ...pl.command].filter((c) => typeof costOf(c) === 'string' && this.canAfford(pl, parseCost(costOf(c))));
      if (!free.length || !ninjas.length) return;
      let ninja; let back;
      if (pl.isAI) {
        const val = (d) => (parseInt(d.power, 10) || 0) + (d.triggers.some((t) => t.on?.some((o) => o.event === 'combatDamage')) ? 3 : 0);
        ninja = [...ninjas].sort((x1, x2) => val(x2.def) - val(x1.def))[0];
        back = free.filter((a) => !a.attacker.isToken && (a.attacker.def.cmc || 0) <= 4 && val(a.attacker.def) < val(ninja.def)).sort((x1, x2) => (x1.attacker.def.cmc || 0) - (x2.attacker.def.cmc || 0))[0];
        if (!back) return;
      } else {
        [ninja] = await pl.ctrl.chooseCards(this, pl, { title: 'Ninjutsu: swap one of these in for an unblocked attacker? (choose none to skip)', cards: ninjas, min: 0, max: 1, purpose: 'reanimate' });
        if (!ninja) return;
        const [att] = await pl.ctrl.chooseCards(this, pl, { title: `${ninja.def.name}: return which unblocked attacker to its owner's hand?`, cards: free.map((a) => a.attacker), min: 0, max: 1, purpose: 'bounceCost' });
        back = free.find((a) => a.attacker === att); if (!back) return;
      }
      const plan = planPayment(this, pl, parseCost(costOf(ninja))); if (!plan) return;
      await executePayment(this, pl, plan); const { defender, pw } = back; const gone = back.attacker;
      await this.moveCard(gone, 'hand'); this.combat.attackers = this.combat.attackers.filter((a) => a.attacker !== gone);
      this.log(`${pl.name} uses ninjutsu: ${gone.def.name} returns to hand and ${ninja.def.name} attacks ${defender.name}.`, 'big');
      await this.moveCard(ninja, 'battlefield', { controller: pl, tapped: true });
      if (ninja.zone === 'battlefield' && this.combat) { ninja.tapped = true; this.combat.attackers.push({ attacker: ninja, defender, pw: pw || null, blockers: [] }); }
      this.io.update(); await this.flushEvents();
    }
  }
  async suspend(pl, card) {
    const su = card.def.kw?.suspend; if (!su || card.zone !== 'hand') return false;
    const cost = parseCost(su.cost); let n = su.n;
    if (n === 'x') { n = Math.max(1, await pl.ctrl.chooseX(this, pl, card, Math.max(1, maxX(this, pl, cost) || 1))); }
    const plan = planPayment(this, pl, cost, cost.X ? n : 0, 0); if (!plan) return false;
    await executePayment(this, pl, plan);
    this.remove(card); this.put(card, pl, 'exile');
    card.counters = { time: n }; card.flags.suspended = true;
    this.log(`${pl.name} suspends ${card.def.name} with ${n} time counter${n === 1 ? '' : 's'}.`);
    this.io.update();
    return true;
  }
  // Beginning of its owner's upkeep: remove a time counter; when the last is removed, cast it without paying its mana cost.
  async suspendUpkeep(pl) {
    for (const c of pl.exile.filter((x2) => x2.flags.suspended && (x2.counters.time || 0) > 0)) {
      c.counters.time--;
      this.log(`${c.def.name}: a time counter is removed (${c.counters.time} left).`);
      if (c.counters.time > 0) continue;
      delete c.flags.suspended;
      if (this.over || pl.lost) return;
      this.log(`${pl.name} casts ${c.def.name} from suspend.`);
      const ok = await this.castSpell(pl, c, { free: true, suspended: true });
      if (!ok && c.zone === 'exile') this.log(`${c.def.name} stays in exile (it couldn't be cast).`);
    }
  }

  async encore(pl, card, costStr) {
    if (card.zone !== 'graveyard') return false;
    const plan = planPayment(this, pl, parseCost(costStr)); if (!plan) return false;
    await executePayment(this, pl, plan);
    await this.runEffects([{ type: 'encore' }], { source: card, controller: pl, targets: [] });
    return true;
  }

  // v1.169: Serra Paragon — the land or the spell, once during each of your turns.
  // v1.170: any number of matching spells from your graveyard — Haakon (while on the battlefield), Liliana, Untouched by Death (this turn).
  gyMany(pl, card) { const ok = (f) => this.defHasSubtype(card.def, f, pl); return (pl.gyMany?.turn === this.turn && ok(pl.gyMany.filter)) || pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'castGyMany' && ok(st.filter))); }
  paragonLand(pl) { return this.activePlayer() === pl && pl.gyOnceTurn !== this.turn && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'castFromGyOnce' && st.land)); }
  async playLand(pl, card, back = false) {
    if (card.zone === 'library') { const tp = this.topPermFor(pl, card); if (tp?.st.once) (pl.topOnce ||= {})[tp.src?.id || 'temp'] = this.turn; }
    if (back && card.def.backLand) { card.def = card.def.backLand; }
    if (card.zone === 'graveyard' && card.flags.castFromGyTurn !== this.turn && pl.yawgTurn !== this.turn && !pl.battlefield.some((p) => p.def.statics.some((s) => s.kind === 'landsFromGy'))) { if (this.paragonLand(pl) && !this.gyTypesLeft(pl, card.def).length) { pl.gyOnceTurn = this.turn; card.flags.paragon = true; } else await this.useGyType(pl, card); }
    pl.landsPlayed++;
    this.log(`${pl.name} plays ${card.def.name}.`);
    await this.moveCard(card, 'battlefield', { controller: pl, ...(card.flags.paragon ? { flags: { paragon: true } } : {}) });
    await this.fireTriggers('landPlayed', { subject: card, player: pl });
  }

  async castSpell(pl, card, opts = {}) {
    // v1.132: Disturb (702.146) — cast the card transformed (its back face) from the graveyard for its disturb cost.
    if (opts.flashback === 'disturb' && !opts.disturbed && card.zone === 'graveyard' && card.def.kw?.disturb && !card.frontDef) {
      const back = this.backFaceDef(card); if (!back) return false;
      back.kw = { ...(back.kw || {}), disturb: card.def.kw.disturb }; const front = card.def; card.frontDef = front; card.def = back;
      const r = await this.castSpell(pl, card, { ...opts, disturbed: true });
      if (!r && card.zone === 'graveyard' && card.frontDef === front) { card.def = front; delete card.frontDef; }
      return r;
    }
    // v1.156: Morph and Bestow — the card is cast with another definition (a face-down 2/2, or an Aura). card.permDef keeps the
    // real one; put() gives it back when the card leaves the battlefield, and turnFaceUp / the Aura rule give it back in play.
    if ((opts.flashback === 'morph' || opts.flashback === 'bestow') && !opts.swapped) {
      const real = card.def; card.permDef = real; card.def = opts.flashback === 'morph' ? this.faceDownDef(real) : this.bestowDef(real);
      const r = await this.castSpell(pl, card, { ...opts, swapped: true });
      if (!r && card.permDef === real) { card.def = real; delete card.permDef; }
      return r;
    }
    // v1.161: Emerge — choose the creature first (it sets the price); it's sacrificed while paying.
    if (opts.flashback === 'emerge' && !opts.emergeSac) {
      const pool = this.emergePool(pl, card); if (!pool.length) return false;
      const sc = pl.isAI ? this.emergeAiPick(pl, card) : (await pl.ctrl.chooseCards(this, pl, { title: `Emerge: sacrifice which ${this.emergeOf(pl, card.def).from}? ${card.def.name} costs less by its mana value.`, cards: pool, min: 0, max: 1, purpose: 'sacrifice' }))?.[0];
      if (!sc) return false; const was = this._emergeSac; this._emergeSac = sc;
      try { return await this.castSpell(pl, card, { ...opts, emergeSac: sc }); } finally { this._emergeSac = was; }
    }
    let gySacLand = false; let hasteMana = false;
    const def = card.def; const offSpeed = !this.canSorcery(pl); // v1.130: Armor of Thorns
    const fromCommand = card.zone === 'command'; const fromHand = card.zone === 'hand'; const fromGyCast = card.zone === 'graveyard'; const castFrom = card.zone;
    if (fromGyCast && this.gyMany(pl, card)) { /* v1.170: no limit to use up */ }
    else if (fromGyCast && !opts.flashback && this.activePlayer() === pl && !def.kw?.flashback && !def.statics.some((st) => st.kind === 'castSelfFromGy') && card.flags.castFromGyTurn !== this.turn
      && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'castFromGyOnce' && (!st.cond || this.condMet(pl, st.cond, q)) && (!st.sacLand || pl.battlefield.some((z) => this.isLand(z))) && (st.maxMv == null || (def.cmc || 0) <= st.maxMv) && (st.filter === 'permanent' ? def.isPermanentCard : this.cardMatchesText(def, st.filter))))) { pl.gyOnceTurn = this.turn; const need = pl.battlefield.flatMap((q) => q.def.statics.filter((st) => st.kind === 'castFromGyOnce' && (st.maxMv == null || (def.cmc || 0) <= st.maxMv) && (!st.cond || this.condMet(pl, st.cond, q)))); gySacLand = need.length > 0 && need.every((st) => st.sacLand); if (need.length && need.every((st) => st.paragon)) card.flags.paragon = true; } // v1.167: Exploration Broodship
    else if (fromGyCast && !opts.flashback && !opts.free && !def.kw?.flashback && !def.statics.some((st) => st.kind === 'castSelfFromGy') && card.flags.castFromGyTurn !== this.turn && pl.yawgTurn !== this.turn) await this.useGyType(pl, card); // Muldrotha
    let enchantPlayer = null;
    const { cost, extra, convoke, lifePips, lifePipColor, lifePipLife } = opts.free ? { cost: parseCost(''), extra: opts.keepTax && card.zone === 'command' ? this.commanderTax(card) : 0 } : this.castCost(card, { flashback: opts.flashback });
    // Defiler of Flesh: pay life instead of a coloured pip? Asked only when the full cost could be paid too.
    let lifePaid = 0;
    if (lifePips) {
      const full = { ...cost, [lifePipColor]: cost[lifePipColor] + lifePips };
      const fullOk = !!planPayment(this, pl, full, 0, extra, { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types });
      const want = !fullOk || (pl.isAI ? pl.life > 12 + lifePipLife * lifePips : await pl.ctrl.yesNo(this, pl, `Pay ${lifePipLife * lifePips} life so ${def.name} costs {${lifePipColor}}${lifePips > 1 ? ` ×${lifePips}` : ''} less?`, card));
      if (want) lifePaid = lifePipLife * lifePips; else cost[lifePipColor] += lifePips;
    }
    const altMode = opts.flashback === true ? 'flashback' : opts.flashback || null; card.flags.castMode = altMode; // v1.171
    // Kicker / multikicker: decide how many times to kick before paying.
    let kicks = 0;
    const repl = !opts.free && (def.kw?.replicate || (this.replicateGranted(pl, def) && def.manaCostStr) || null);
    const kc = !opts.free && (def.kw?.kicker || def.kw?.multikicker || repl);
    delete card.flags.kickedWith;
    if (kc && typeof kc === 'string' && / and\/or /.test(kc)) { // v1.154: "Kicker {G} and/or {1}{U}" (the Battlemages, Archangel of Wrath): each one is its own choice
      const add = (a2, b2) => ({ ...a2, generic: a2.generic + b2.generic, W: a2.W + b2.W, U: a2.U + b2.U, B: a2.B + b2.B, R: a2.R + b2.R, G: a2.G + b2.G, C: a2.C + b2.C, hybrid: [...(a2.hybrid || []), ...(b2.hybrid || [])], phyrexian: [...(a2.phyrexian || []), ...(b2.phyrexian || [])] });
      const paid = [];
      for (const one of kc.split(' and/or ').map((z) => (z.trim().match(/^(\{[^}]+\})+/) || [''])[0]).filter(Boolean)) {
        const tot = add(cost, parseCost(one));
        if (!planPayment(this, pl, tot, 0, extra, { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types })) continue;
        if (!pl.isAI && !(await pl.ctrl.yesNo(this, pl, `Kicker ${one.toUpperCase()}: kick ${def.name}?`, card))) continue;
        Object.assign(cost, tot); paid.push(one.toLowerCase());
      }
      if (paid.length) { kicks = paid.length; card.flags.kicks = kicks; card.flags.kickedWith = paid; this.log(`${pl.name} kicks ${def.name} (${paid.map((z) => z.toUpperCase()).join(' and ')}).`); }
    } else if (kc && typeof kc === 'string') {
      const kcost = parseCost((kc.match(/^(\{[^}]+\})+/) || [''])[0]);
      const add = (a2, b2, k) => ({ ...a2, generic: a2.generic + b2.generic * k, W: a2.W + b2.W * k, U: a2.U + b2.U * k, B: a2.B + b2.B * k, R: a2.R + b2.R * k, G: a2.G + b2.G * k, C: a2.C + b2.C * k, hybrid: [...(a2.hybrid || [])], phyrexian: [...(a2.phyrexian || [])] });
      const maxK = def.kw?.multikicker || repl ? (repl ? 4 : 6) : 1;
      for (let k = maxK; k >= 1; k--) if (planPayment(this, pl, add(cost, kcost, k), pl.isAI && cost.X && maxK > 1 ? k + 1 : 0, extra, { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types })) { kicks = k; break; } // v1.163: the AI keeps mana for X (Comet Storm)
      if (kicks && !pl.isAI) {
        let want = 0;
        for (let k = 1; k <= kicks; k++) { if (await pl.ctrl.yesNo(this, pl, `${repl ? 'Replicate' : def.multikicker || def.kw?.multikicker ? 'Multikicker' : 'Kicker'} ${kc}: kick ${def.name}${k > 1 ? ` a ${k}${k === 2 ? 'nd' : k === 3 ? 'rd' : 'th'} time` : ''}?`, card)) want = k; else break; }
        kicks = want;
      }
      if (kicks) { Object.assign(cost, add(cost, kcost, kicks)); card.flags.kicks = kicks; this.log(repl ? `${pl.name} pays the replicate cost of ${def.name} ${kicks} time${kicks > 1 ? 's' : ''}.` : `${pl.name} kicks ${def.name}${kicks > 1 ? ` ${kicks} times` : ''}.`); }
    }
    // Buyback: pay the extra cost and the spell returns to its owner's hand as it resolves.
    let buyback = false;
    if (!opts.free && def.kw?.buyback && typeof def.kw.buyback === 'string' && !def.isPermanentCard) {
      const bc = parseCost(def.kw.buyback);
      const tot = { ...cost, generic: cost.generic + bc.generic, W: cost.W + bc.W, U: cost.U + bc.U, B: cost.B + bc.B, R: cost.R + bc.R, G: cost.G + bc.G, C: cost.C + bc.C, hybrid: [...(cost.hybrid || []), ...(bc.hybrid || [])], phyrexian: [...(cost.phyrexian || []), ...(bc.phyrexian || [])] };
      if (planPayment(this, pl, tot, 0, extra, { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types }) && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Buyback ${def.kw.buyback.toUpperCase()}: pay it so ${def.name} returns to your hand?`, card))) { Object.assign(cost, tot); buyback = true; this.log(`${pl.name} pays buyback for ${def.name}.`); }
    }
    // Gift: choose whether to promise an opponent the gift (the AI does when the card has a bonus for it).
    let giftTo = null;
    if (def.kw?.gift && this.opponents(pl).length) {
      const bonus = JSON.stringify([def.spell?.effects || [], def.triggers.map((t) => t.effects)]).includes('"k":"gift"');
      const want = pl.isAI ? bonus && def.kw.gift !== 'extra turn' : await pl.ctrl.yesNo(this, pl, `Promise an opponent the gift (${def.kw.gift}) for ${def.name}?`, card);
      if (want) {
        const os = this.opponents(pl); giftTo = pl.isAI ? [...os].sort((a2, b2) => a2.life - b2.life)[0] : (os.length === 1 ? os[0] : (await pl.ctrl.chooseTargets(this, pl, { playersOnly: true, opponentOnly: true, count: 1, types: [] }, os.map((o) => ({ kind: 'player', player: o })), { type: 'gift' }, card))?.[0]?.player || os[0]);
        this.log(`${pl.name} promises ${giftTo.name} a gift (${def.kw.gift}).`);
      }
    }
    // v1.159: Squad — how many times to pay its extra cost.
    let squad = 0;
    if (def.squad && !opts.free) {
      const sq = def.squad; const sc = parseCost(sq.mana); const opt = { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types };
      const withK = (k) => ({ ...cost, generic: cost.generic + sc.generic * k, W: cost.W + sc.W * k, U: cost.U + sc.U * k, B: cost.B + sc.B * k, R: cost.R + sc.R * k, G: cost.G + sc.G * k, C: cost.C + sc.C * k });
      const res = Math.min(sq.discard ? Math.floor((pl.hand.length - (card.zone === 'hand' ? 1 : 0)) / sq.discard) : 10, sq.exileGy ? Math.floor(pl.graveyard.length / sq.exileGy) : 10); let mx = 0;
      while (mx < res && planPayment(this, pl, withK(mx + 1), 0, extra, opt)) mx++;
      if (pl.isAI) squad = sq.discard ? Math.min(mx, 1) : mx;
      else for (let k = 1; k <= mx; k++) { if (await pl.ctrl.yesNo(this, pl, `Squad ${def.kw.squad.toUpperCase()}: pay it${k > 1 ? ` a ${k}${k === 2 ? 'nd' : k === 3 ? 'rd' : 'th'} time` : ''} for ${k} token cop${k > 1 ? 'ies' : 'y'} of ${def.name}?`, card)) squad = k; else break; }
      if (squad) { Object.assign(cost, withK(squad)); this.log(`${pl.name} pays ${def.name}'s squad cost ${squad} time${squad > 1 ? 's' : ''}.`); }
    }
    // Offspring {cost}: pay it as you cast the creature and a 1/1 token copy of it is created when it enters.
    let offspring = false;
    if (!opts.free && def.kw?.offspring && typeof def.kw.offspring === 'string' && def.isCreature) {
      const oc = parseCost(def.kw.offspring);
      const tot = { ...cost, generic: cost.generic + oc.generic, W: cost.W + oc.W, U: cost.U + oc.U, B: cost.B + oc.B, R: cost.R + oc.R, G: cost.G + oc.G, C: cost.C + oc.C, hybrid: [...(cost.hybrid || []), ...(oc.hybrid || [])], phyrexian: [...(cost.phyrexian || []), ...(oc.phyrexian || [])] };
      if (planPayment(this, pl, tot, 0, extra, { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types }) && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Offspring ${def.kw.offspring.toUpperCase()}: pay it for a 1/1 token copy of ${def.name}?`, card))) { Object.assign(cost, tot); offspring = true; this.log(`${pl.name} pays the offspring cost of ${def.name}.`); }
    }
    // v1.161: Splice (702.47) — reveal cards from hand and pay their splice costs; their effects are added to this spell.
    const spliced = [];
    if (!opts.free && def.spell && !def.isPermanentCard) for (const c of pl.hand.filter((q) => q !== card && q.def.splice && q.def.spell && (q.def.splice.onto !== 'arcane' || def.subtypes.includes('arcane')))) {
      const tot = sumCost(cost, parseCost(c.def.splice.cost)); const effs = c.def.spell.effects;
      if (!planPayment(this, pl, tot, 0, extra, { convoke, artifact: false, subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: false, types: def.types })) continue;
      if (!effs.every((e) => !e.target || e.target.upTo || this.legalTargets(e.target, pl, card).length)) continue;
      if (pl.isAI ? (pl.ctrl.effectsValue ? pl.ctrl.effectsValue(this, pl, effs, card) : 1) <= 0.5 : !(await pl.ctrl.yesNo(this, pl, `Splice ${c.def.name} onto ${def.name} for ${c.def.splice.cost.toUpperCase()}? (its effect is added; the card stays in your hand)`, c))) continue;
      Object.assign(cost, tot); spliced.push(c); this.log(`${pl.name} reveals ${c.def.name} and splices it onto ${def.name}.`);
    }
    let x = 0; let sacN = 0;
    if (def.addCost === 'pay x life') {
      // Toxic Deluge: X is paid in life. The AI pays just enough to clear the creatures that matter.
      const cap = Math.max(0, pl.life - 1);
      if (pl.isAI) { const opp = this.allPerms().filter((p) => this.isCreature(p) && p.controller !== pl).map((p) => this.toughness(p)).sort((a2, b2) => b2 - a2); x = Math.min(cap, opp[0] || 0, Math.max(1, Math.floor(pl.life / 3))); }
      else x = await pl.ctrl.chooseX(this, pl, card, cap);
      this.pendingX = x;
    } else if (def.addCost === 'discard x cards') { // v1.129: X is the number of cards discarded (no more than you can discard)
      const cap = pl.hand.filter((c) => c !== card).length;
      x = pl.isAI ? Math.max(cap ? 1 : 0, cap - 1) : await pl.ctrl.chooseX(this, pl, card, cap);
      this.pendingX = x = Math.max(0, Math.min(cap, x || 0));
    } else if (def.addCost === 'sacrifice x creatures') { // v1.167
      const mine = pl.battlefield.filter((q) => this.isCreature(q)); const foe = this.opponents(pl).flatMap((o) => o.battlefield).filter((q) => !this.isLand(q)).length; const cheap = mine.filter((q) => q.isToken || q.def.cmc <= 2).length;
      x = pl.isAI ? Math.max(1, Math.min(foe, cheap, 3)) : await pl.ctrl.chooseX(this, pl, card, mine.length); this.pendingX = x = Math.max(0, Math.min(mine.length, x || 0));
    } else if (def.addCost === 'exile x cards from your graveyard') { // v1.132: Harvest Pyre, Skeletal Scrying — X is the number of cards exiled
      const cap = pl.graveyard.filter((c) => c !== card).length;
      x = pl.isAI ? cap : await pl.ctrl.chooseX(this, pl, card, cap);
      this.pendingX = x = Math.max(0, Math.min(cap, x || 0));
    }
    if (cost.X && !opts.free) {
      const mx = maxX(this, pl, { ...cost, generic: cost.generic + extra });
      x = await pl.ctrl.chooseX(this, pl, card, mx);
    }
    // Targets are chosen before paying.
    let chosen = { effects: [], targets: [] };
    let artifactMana = 0;
    let attachTo = null;
    if (altMode === 'mutate') { // v1.162
      const hosts = this.mutateHosts(pl, card); const t = hosts.length ? pl.isAI ? [[...hosts].sort((a2, b2) => (a2.perm.sick - b2.perm.sick) || this.power(b2.perm) - this.power(a2.perm))[0]] : await pl.ctrl.chooseTargets(this, pl, { types: ['creature'], controller: 'you', count: 1 }, hosts, { type: 'pump' }, card) : null;
      attachTo = t?.[0]?.perm || null; if (!attachTo) { this.log(`${def.name}: no creature to mutate onto.`); return false; }
    } else if (def.spell) {
      this.spreeCost = null;
      // v1.122: Bargain — you may sacrifice an artifact, enchantment or token as you cast it.
      if (def.kw?.bargain && !opts.free) {
        const bc = pl.battlefield.filter((q) => q.isToken || q.def.types.includes('artifact') || q.def.types.includes('enchantment'));
        const pickB = !bc.length ? null : pl.isAI ? [...bc].sort((x1, x2) => (x2.isToken - x1.isToken) || (x1.def.cmc || 0) - (x2.def.cmc || 0)).find((q) => q.isToken || (q.def.cmc || 0) <= 2) : (await pl.ctrl.yesNo(this, pl, `Bargain ${def.name}? (sacrifice an artifact, enchantment or token)`, card)) ? (await pl.ctrl.chooseCards(this, pl, { title: 'Sacrifice for bargain', cards: bc, min: 1, max: 1, purpose: 'sacrifice' }))[0] : null;
        if (pickB) { await this.sacrifice(pickB); this.bargainedNext = true; this.log(`${pl.name} bargains ${pickB.def.name}.`); }
      }
      chosen = await this.chooseForEffects(pl, altMode === 'overload' && def.overloadSpell ? def.overloadSpell.effects : this.spellFor(def, altMode).effects, card, x);
      if (this.spreeCost && !opts.free) { const sc = parseCost(this.spreeCost); for (const k of ['generic', 'W', 'U', 'B', 'R', 'G', 'C']) cost[k] += sc[k]; } this.spreeCost = null;
      if (!chosen) { this.log(this.castHasTargets(pl, card, altMode) ? `${def.name} wasn't cast (no target chosen).` : `${def.name}: no legal targets.`); return false; }
      for (const c of spliced) { const ch = await this.chooseForEffects(pl, c.def.spell.effects, card, x); if (ch) chosen = { ...chosen, effects: [...chosen.effects, ...ch.effects], targets: [...chosen.effects.map((e, i) => chosen.targets[i]), ...ch.effects.map((e, i) => ch.targets[i])] }; }
      // Strive: {cost} more for each target beyond the first; keep only as many targets as can be paid for (v1.43).
      if (def.strive && !opts.free) {
        const ti = chosen.targets.findIndex((z) => (z || []).length > 1);
        if (ti >= 0) {
          const sc = parseCost(def.strive); const opt = { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types };
          const withK = (k) => ({ ...cost, generic: cost.generic + sc.generic * k, W: cost.W + sc.W * k, U: cost.U + sc.U * k, B: cost.B + sc.B * k, R: cost.R + sc.R * k, G: cost.G + sc.G * k, C: cost.C + sc.C * k });
          let k = chosen.targets[ti].length - 1; while (k > 0 && !planPayment(this, pl, withK(k), x, extra, opt)) k--;
          if (k < chosen.targets[ti].length - 1) { chosen.targets[ti] = chosen.targets[ti].slice(0, k + 1); this.log(`${def.name}: only ${k + 1} target${k ? 's' : ''} can be paid for (strive).`); }
          if (k) { Object.assign(cost, withK(k)); this.log(`${pl.name} pays the strive cost ${k} time${k > 1 ? 's' : ''}.`); }
        }
      }
      // v1.144 (nightly): "Spells your opponents cast that target ~ cost {2} more to cast" (Boreal Elemental) — added even to a free spell.
      { let tt = 0; for (const z of (chosen.targets || []).flat()) if (z?.kind === 'perm' && z.perm.zone === 'battlefield' && z.perm.controller !== pl) for (const st of [...z.perm.def.statics, ...this.grantsFor(z.perm).flatMap((gr) => gr.statics || [])]) if (st.kind === 'targetSpellTax' && !st.all) tt += st.n; // granted too (Jubilant Skybonder)
        for (const o of this.opponents(pl)) if ((chosen.targets || []).flat().some((z) => z?.player === o || z?.perm?.controller === o)) for (const q of o.battlefield) for (const st of q.def.statics) if (st.kind === 'targetSpellTax' && st.all && (!st.sub || (chosen.targets || []).flat().some((z) => z?.perm?.controller === o && this.hasSubtype(z.perm, st.sub)))) tt += st.n; // v1.168: Monastery Siege
        if (tt && opts.free) { const tp = planPayment(this, pl, parseCost(`{${tt}}`)); if (!tp) { this.log(`${pl.name} can't pay the extra {${tt}} for ${def.name}.`); return false; } await executePayment(this, pl, tp); this.log(`${pl.name} pays {${tt}} more because of what ${def.name} targets.`); }
        else if (tt) { cost.generic += tt; this.log(`${def.name} costs {${tt}} more because of what it targets.`); } }
    } else if (def.enchant && /player/.test(def.enchant)) {
      // Curses: "Enchant player".
      const cands = this.opponents(pl).map((o) => ({ kind: 'player', player: o }));
      const t = cands.length ? await pl.ctrl.chooseTargets(this, pl, { playersOnly: true, opponentOnly: true, count: 1, types: [] }, cands, { type: 'aura', negative: true, curse: true }, card) : null;
      enchantPlayer = t?.[0]?.player || null;
      if (!enchantPlayer) { this.log(`${def.name}: no player to enchant.`); return false; }
    } else if (def.enchant && /in a graveyard/.test(def.enchant)) {
      // Animate Dead: the creature card is chosen when it enters.
    } else if (def.enchant) {
      const wide = /, | or /.test(def.enchant) ? [...new Set(def.enchant.match(/\b(?:creature|land|planeswalker|artifact|enchantment)\b/g) || [])] : []; // v1.163: "Enchant creature, land, or planeswalker"
      const spec = { types: wide.length > 1 ? wide : [/land/.test(def.enchant) ? 'land' : /artifact/.test(def.enchant) ? 'artifact' : /player/.test(def.enchant) ? 'none' : 'creature'], controller: /you control/.test(def.enchant) ? 'you' : null, count: 1 };
      const cands = this.legalTargets(spec, pl, card);
      if (cands.length) {
        const t = await pl.ctrl.chooseTargets(this, pl, spec, cands, { type: 'aura', negative: def.statics.some((s) => s.kind === 'transmute' || s.kind === 'pacifism' || s.kind === 'attachedNoUntap' || (s.kind === 'attached' && s.p < 0)) }, card);
        attachTo = t?.[0]?.perm || null;
      }
      if (!attachTo && spec.types[0] !== 'none') { this.log(`${def.name}: nothing to enchant.`); return false; }
    }
    if (!opts.free || (opts.keepTax && extra)) {
      const plan = planPayment(this, pl, cost, x, extra, { convoke, artifact: def.types.includes('artifact'), subtypes: def.subtypes, supertypes: def.supertypes, colors: def.colors, creature: def.isCreature, types: def.types });
      if (!plan) { this.log(`${pl.name} can't pay for ${def.name}.`); return false; }
      if (!this.canPayAddCost(pl, card, cost, x, extra)) return false;
      pl.lastArtifactMana = 0; const hm = (pl.poolR || []).filter((z) => z.haste).length;
      await executePayment(this, pl, plan);
      if (hm && def.isCreature && (pl.poolR || []).filter((z) => z.haste).length < hm) hasteMana = true; // v1.168: Arena of Glory
      if (pl.lastConvoked?.length) card.flags.convokedBy = [...pl.lastConvoked]; else if (card.flags) delete card.flags.convokedBy; // v1.163
      if (lifePaid) { this.loseLife(pl, lifePaid, card, true); this.log(`${pl.name} pays ${lifePaid} life to cast ${def.name} for less.`); }
      artifactMana = pl.lastArtifactMana || 0;
      await this.payAddCost(pl, card);
      sacN = await this.paySacCopies(pl, card);
      if (gySacLand) { const ls = pl.battlefield.filter((q) => this.isLand(q)); const [c] = pl.isAI ? [[...ls].sort((a2, b2) => (b2.tapped - a2.tapped) || (!!b2.def.supertypes?.includes('basic') - !!a2.def.supertypes?.includes('basic')))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice a land to cast ${card.def.name} from your graveyard`, cards: ls, min: 1, max: 1, purpose: 'sacrifice', source: card }); if (c) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } }
      if (squad && (def.squad.discard || def.squad.exileGy)) { // Thrill-Kill Disciple (discard), Ruthless Radrat (exile four cards)
        const dis = !!def.squad.discard; const k = squad * (def.squad.discard || def.squad.exileGy); const from = dis ? pl.hand.filter((c) => c !== card) : pl.graveyard.filter((c) => c !== card);
        const got = !dis && pl.isAI ? [...from].sort((a2, b2) => (a2.def.cmc || 0) - (b2.def.cmc || 0)).slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `Squad: ${dis ? 'discard' : 'exile'} ${k} card${k > 1 ? 's' : ''}`, cards: from, min: k, max: k, purpose: dis ? 'discard' : 'exile' });
        for (const c of got || []) await this.moveCard(c, dis ? 'graveyard' : 'exile');
      }
      if (altMode && typeof this.altCostStr(pl, def, altMode) === 'string') {
        const ex = this.altExtras(this.altCostStr(pl, def, altMode));
        if (ex.life) this.loseLife(pl, ex.life, card, true);
        if (ex.sacCreatures) { const xs = await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice ${ex.sacCreatures} creatures to cast ${def.name}`, cards: pl.battlefield.filter((q) => this.isCreature(q) && !this.cantSac(q)), min: ex.sacCreatures, max: ex.sacCreatures, purpose: 'sacrifice', source: card }); for (const q of xs || []) await this.sacrifice(q); } // v1.169
        if (ex.discard) { const [d] = await pl.ctrl.chooseCards(this, pl, { title: `Discard a card to cast ${def.name}`, cards: pl.hand.filter((q) => q !== card), min: 1, max: 1, purpose: 'discard' }) || []; if (d) { await this.moveCard(d, 'graveyard'); this.log(`${pl.name} discards ${d.def.name}.`); } }
        if (ex.exileOthers) { const others = pl.graveyard.filter((c) => c !== card).sort((a2, b2) => a2.def.cmc - b2.def.cmc).slice(0, ex.exileOthers); for (const c of others) { this.remove(c); this.put(c, pl, 'exile'); } }
      }
      if (altMode === 'tapAlt') { const pool = this.altTapPool(pl, card); const k = def.altTap.n; const picks = pl.isAI || pool.length === k ? [...pool].sort((a2, b2) => (b2.sick - a2.sick) || this.power(a2) - this.power(b2)).slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `Tap ${k} creatures with ${def.altTap.kw} to cast ${def.name}`, cards: pool, min: k, max: k, purpose: 'tap' });
        for (const q of picks || []) { q.tapped = true; this.queueEvent('tapped', { subject: q, player: pl }); } this.log(`${pl.name} taps ${(picks || []).map((q) => q.def.name).join(', ')} to cast ${def.name}.`); }
      if (altMode === 'emerge' && opts.emergeSac?.zone === 'battlefield') { const sc = opts.emergeSac; card.flags.emergeTough = this.isCreature(sc) ? Math.max(0, this.toughness(sc)) : 0; this.log(`${pl.name} sacrifices ${sc.def.name} (emerge).`); await this.sacrifice(sc); await this.fireTriggers('emergeSac', { subject: sc, player: pl }); }
      if (altMode === 'jumpstart' && pl.hand.length) {
        const pick = pl.isAI ? [...pl.hand].sort((a2, b2) => (b2.def.isLand ? 1 : 0) - (a2.def.isLand ? 1 : 0) || a2.def.cmc - b2.def.cmc)[0] : (await pl.ctrl.chooseCards(this, pl, { title: `Jump-start: discard a card`, cards: pl.hand, min: 1, max: 1, purpose: 'discard' }))[0];
        if (pick) { await this.moveCard(pick, 'graveyard'); this.log(`${pl.name} discards ${pick.def.name} to jump-start ${def.name}.`); }
      }
      if (altMode === 'retrace') { const land = pl.hand.find((c) => c.def.isLand); if (land) { await this.moveCard(land, 'graveyard'); this.log(`${pl.name} discards ${land.def.name} to retrace.`); } }
      const dv = this.castCost(card, { flashback: opts.flashback }).delve;
      if (dv) { const gy = pl.graveyard.filter((c) => c !== card).sort((a2, b2) => (a2.def.isLand ? -1 : 0) - (b2.def.isLand ? -1 : 0) || a2.def.cmc - b2.def.cmc).slice(0, dv); for (const c of gy) { this.remove(c); this.put(c, pl, 'exile'); } this.log(`${pl.name} delves ${dv} card${dv > 1 ? 's' : ''}.`); }
    }
    if (fromCommand) pl.commanderCasts[card.id] = (pl.commanderCasts[card.id] || 0) + 1;
    this.stats.cast.push({ p: pl.index, name: def.name, round: pl.turnsTaken || 0, cmdr: !!card.isCommander, turn: this.turn });
    // v1.115: turn record — the nth spell this player cast this turn, where from, its mana value and colours (storm, "first spell
    // each turn", "second spell each turn" and the spells-cast counts all read it).
    const castRec = { p: pl.index, c: this.lookOf({ ...card, zone: null }), from: castFrom, n: this.histCount('casts', { ctl: pl }) + 1, x: /\{X\}/.test(def.manaCost || def.sf?.mana_cost || ''), mv: def.cmc || 0, cmdr: !!card.isCommander, fromCmd: fromCommand };
    this.th.casts.push(castRec);
    if (card.isCommander && this.stats.cmdrCast[pl.index] == null) this.stats.cmdrCast[pl.index] = pl.turnsTaken || 0;
    let topBonus = null;
    if (card.zone === 'library') {
      const tp = this.topPermFor(pl, card);
      // A card cast from the top of the library is revealed as it's cast (601.2a).
      this.log(`${pl.name} reveals ${def.name} from the top of their library and casts it.`);
      if (tp?.st.once) (pl.topOnce ||= {})[tp.src?.id || 'temp'] = this.turn;
      if (tp && (tp.st.haste || tp.st.counter) && def.isCreature) topBonus = { haste: tp.st.haste, counter: tp.st.counter };
      if (tp?.st.equipAttach && def.subtypes.includes('equipment')) topBonus = { ...(topBonus || {}), equipAttach: true };
      if (tp?.st.extraCost) await this.payTopExtra(pl, tp.st.extraCost, card);
      if (tp?.st.onCast?.length) await this.runEffects(tp.st.onCast, { source: tp.src || card, controller: pl, targets: [] });
    }
    const casualty = await this.payCasualty(pl, card, x); // v1.160
    this.remove(card); card.zone = 'stack';
    if (card.preparedFrom) { card.preparedFrom.flags.prepared = false; this.log(`${pl.name} casts a copy of ${card.def.name} from ${card.preparedFrom.def.name} (no longer prepared).`); }
    // Unbound Flourishing (v1.121): X is doubled for each one you control (permanent spells with {X} in their mana cost).
    const xInCost = /\{X\}/.test(def.manaCost || def.sf?.mana_cost || '');
    const ufCount = (kind) => pl.battlefield.reduce((k, q) => k + q.def.statics.filter((st) => st.kind === kind).length, 0);
    if (xInCost && def.isPermanentCard && x > 0 && ufCount('doubleXPermanent')) { const k = ufCount('doubleXPermanent'); x *= 2 ** k; this.log(`X is doubled${k > 1 ? ` ${k} times` : ''} (X=${x}).`); }
    if (altMode === 'foretell') { delete card.flags.foretold; delete card.flags.faceDown; }
    if (castFrom === 'exile' && card.flags.exiledCastable) { delete card.flags.exiledCastable; for (const q of this.allPerms()) if (q.flags.ccFrom) { q.flags.ccFrom = q.flags.ccFrom.filter((i) => i !== card.id); if (!q.flags.ccFrom.length) delete q.flags.ccFrom; } }
    if (castFrom === 'exile') { delete card.flags.warped; delete card.flags.plotted; }
    if (pl.nextLess) pl.nextLess = null; // v1.170
    if (def.statics.some((st) => st.kind === 'mustBePaid')) card.flags.wasPaid = !opts.free && (pl.lastSpent || []).length > 0;
    if (def.isCreature && !opts.free && pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'payForCounters'))) { // v1.170: Chorus of the Conclave
      const src = pl.battlefield.find((q) => q.def.statics.some((st) => st.kind === 'payForCounters')); const mx = maxX(this, pl, parseCost('{X}')); const k = !mx ? 0 : pl.isAI ? mx : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, src, mx)) || 0));
      if (k) { await executePayment(this, pl, planPayment(this, pl, parseCost('{X}'), k), k); card.flags.chorus = k; this.log(`${pl.name} pays {${k}} more: ${def.name} enters with ${k} more +1/+1 counter(s).`); } }
    if (card.flags.oneOf) { for (const c of this.players.flatMap((q) => q.exile)) if (c !== card && c.flags.oneOf === card.flags.oneOf) for (const k of ['playBy', 'playUntil', 'playOnlyTurn', 'castOnly', 'oneOf']) delete c.flags[k]; delete card.flags.oneOf; } // v1.170: only one of them (Serpent's Soul-Jar)
    if (card.flags.lichBy) { const li = this.allPerms().find((q) => q.id === card.flags.lichBy.id); if (li && card.flags.lichBy.turn === this.turn && !opts.free) for (const a of def.activated || []) if (a.text) li.temp.push({ p: 0, t: 0, gives: a.text }); delete card.flags.lichBy; } // v1.170: Havengul Lich
    if (pl.flashNext && this.defHasSubtype(def, pl.flashNext.sub, pl)) pl.flashNext = null; // v1.169: only the next one
    const item = { id: uid('s'), kind: 'spell', card, controller: pl, fromGy: fromGyCast, kickedWith: card.flags.kickedWith || null, flashSac: !!def.flashSac && offSpeed, x, chosen, attachTo, kicks, revealedMv: card.def.addCost && /^reveal/.test(card.def.addCost) ? this.revealedMv : undefined, revealedPow: card.def.addCost && /^reveal/.test(card.def.addCost) ? this.revealedPow : undefined, flashback: altMode === 'flashback' || (altMode === 'escape' && !def.isPermanentCard), escaped: altMode === 'escape', artifactMana, spell: (def.halves && altMode) || altMode === 'awaken' ? this.spellFor(def, altMode) : undefined, fromHand, enchantPlayer };
    if (hasteMana) item.hasteMana = true;
    item.spent = opts.free ? [] : [...(pl.lastSpent || [])];
    if (card.flags.exileAfterCast) { item.toExile = true; delete card.flags.exileAfterCast; } // v1.166: Dire Fleet Daredevil
    if (card.flags.bottomAfter) { item.toBottom = true; delete card.flags.bottomAfter; } // v1.169: Quintorius
    if (opts.exileAfter || (fromGyCast && card.flags.fbTurn === this.turn)) item.toExile = true; // v1.150: Snapcaster-style flashback, "exile it instead"
    if (this.bargainedNext) { item.bargained = true; this.bargainedNext = false; }
    if (altMode === 'citadel') { this.loseLife(pl, def.cmc || 0, card, true); this.log(`${pl.name} pays ${def.cmc || 0} life for ${def.name} instead of its mana cost.`); }
    if (altMode === 'pitch' && def.altPitch) {
      const opts = pl.hand.filter((q) => q !== card && q.def.colors?.includes(def.altPitch.color));
      const [ex] = pl.isAI ? [[...opts].sort((x1, x2) => x1.def.cmc - x2.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Exile a card from your hand to cast ${def.name}`, cards: opts, min: 1, max: 1, purpose: 'discard' });
      if (ex) { await this.moveCard(ex, 'exile'); this.log(`${pl.name} exiles ${ex.def.name} to cast ${def.name}.`); }
    }
    if (altMode === 'lifeAlt' && def.altLife) { this.loseLife(pl, def.altLife.n, card, true); this.log(`${pl.name} pays ${def.altLife.n} life for ${def.name} instead of its mana cost.`); }
    card.flags.altPaid = altMode || null; // v1.131: "if its surge/prowl/spectacle cost was paid"
    if (altMode === 'warp') castRec.warp = true; // v1.158: Void
    if (altMode && ['surge', 'spectacle', 'prowl', 'freerunning', 'awaken', 'evoke', 'dash', 'bestow', 'foretell', 'madness', 'miracle', 'warp', 'blitz', 'emerge', 'mutate', 'impending'].includes(altMode)) this.log(`${pl.name} casts ${def.name} for its ${altMode} cost.`);
    if (altMode === 'sacAlt' && def.kw?.sacAlt) { const { n: k, sub } = def.kw.sacAlt; const cands = pl.battlefield.filter((q) => this.hasSubtype(q, sub)); const picks = pl.isAI || cands.length === k ? [...cands].sort((x1, x2) => x2.tapped - x1.tapped).slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice ${k} ${sub}${k > 1 ? 's' : ''} to cast ${def.name}`, cards: cands, min: k, max: k, purpose: 'sacrifice' }); for (const q of picks) await this.sacrifice(q); this.log(`${pl.name} sacrifices ${picks.map((q) => q.def.name).join(', ')} to cast ${def.name}.`); }
    if (altMode === 'borderpost') { const bl = pl.battlefield.filter((q) => q.def.isLand && (q.def.supertypes || []).includes('basic')); const pick = pl.isAI ? [...bl].sort((x1, x2) => x2.tapped - x1.tapped)[0] : (bl.length === 1 ? bl[0] : (await pl.ctrl.chooseCards(this, pl, { title: 'Return a basic land you control to your hand', cards: bl, min: 1, max: 1 }))[0]); if (pick) { await this.moveCard(pick, 'hand'); this.log(`${pl.name} returns ${pick.def.name} to hand to cast ${def.name}.`); } }
    if (altMode === 'monolith') { pl.monolithTurn = this.turn; this.log(`${pl.name} pays {0} for ${def.name} (Darksteel Monolith).`); }
    if (altMode === 'jumpstart') item.flashback = true; // exiled as it resolves or leaves the stack
    if (altMode === 'half2' && def.aftermath) item.flashback = true; // aftermath: exiled afterwards
    if (card.isCopy && (card.preparedFrom || card.cipherCopy || card.castCopy)) item.isCopy = true; // v1.150: a cast copy (Psionic Ritual) // v1.125: a prepared spell is a copy — it ceases to exist afterwards
    if (buyback) item.buyback = true;
    if (pl.uncounterNext === this.turn) { item.uncounterable = true; delete pl.uncounterNext; }
    // Terror of the Peaks: spells an opponent casts that target it cost 3 more life.
    for (const z of (chosen?.targets || []).flat()) if (z?.kind === 'perm' && z.perm.controller !== pl) for (const st of z.perm.def.statics) if (st.kind === 'targetLifeTax') { this.loseLife(pl, st.n, card, true); this.log(`${pl.name} pays ${st.n} life to target ${z.perm.def.name}.`); }
    if (altMode === 'freeType' && castFrom === 'exile' && card.flags.exiledWith) { const mq = pl.battlefield.find((q) => q.id === card.flags.exiledWith); if (mq) mq.flags.exCastTurn = this.turn; }
    if (altMode === 'freeType') this.log(`${pl.name} casts ${def.name} without paying its mana cost.`);
    if (altMode === 'mutate') item.mutate = true; if (altMode === 'impending') item.impending = true; // v1.162
    if (offspring) item.offspring = true;
    if (squad) item.squad = squad;
    if (topBonus) item.topBonus = topBonus;
    if (giftTo) item.gift = giftTo;
    if (opts.suspended) item.suspended = true;
    this.stack.push(item);
    // Diffusion Sliver: targeting a protected creature costs extra or the spell is countered.
    if (!(await this.payTargetTax(pl, chosen, card, { deferKira: true }))) {
      this.stack.splice(this.stack.indexOf(item), 1); item.countered = true;
      card.zone = null; this.put(card, card.owner, 'graveyard');
      if (card.isCommander) await this.moveCard(card, 'command');
      this.io.update();
      return true;
    }
    await this.targetEvents(pl, chosen, true);
    // Replicate: one copy of the spell for each time the replicate cost was paid (copies can have new targets).
    // A copy of a permanent spell becomes a token when it resolves (Hatchery Sliver).
    // The AI spreads the copies over different targets (Super Combo) instead of overkilling one.
    const used = new Set((chosen?.targets || []).flat().filter(Boolean).map((z) => z.perm || z.player));
    if (repl && kicks && (def.spell || def.isPermanentCard)) for (let i = 0; i < kicks; i++) {
      const copyCard = { ...card, id: uid('c'), isCopy: true, flags: {} };
      this.avoidTargets = used;
      const ch = def.spell ? await this.chooseForEffects(pl, item.chosen.effects, copyCard, item.x) : { effects: [], targets: [] };
      this.avoidTargets = null;
      for (const z of (ch?.targets || []).flat().filter(Boolean)) used.add(z.perm || z.player);
      if (ch) { this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: pl, x: item.x, chosen: ch, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: copyCard }); this.log(`A copy of ${def.name} is put on the stack.`); }
    }
    // Unbound Flourishing (v1.121): instant and sorcery spells with {X} are copied (new targets allowed).
    if (xInCost && def.spell && !def.isPermanentCard && !card.isCopy) for (let i = 0; i < ufCount('copyXSpell'); i++) {
      const copyCard = { ...card, id: uid('c'), isCopy: true, flags: {} };
      const ch = await this.chooseForEffects(pl, item.chosen.effects, copyCard, item.x);
      if (ch) { this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: pl, x: item.x, chosen: ch, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: copyCard }); this.log(`Unbound Flourishing copies ${def.name}.`); }
    }
    this.log(`${pl.name} casts ${def.name}${x ? ` (X=${x})` : ''}${this.describeTargets(chosen.targets)}.`, 'cast');
    this.io.update();
    await this.io.fx?.('cast', { card, player: pl });
    await this.fireTriggers('cast', { player: pl, subject: card, fromHand, fromGy: fromGyCast, castRec, spentN: item.spent.length });
    // Folk Hero (v1.110): each commander creature you own draws you a card, once each turn, for a spell sharing a creature type with it.
    if (pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'folkHero'))) {
      for (const cmd of pl.battlefield.filter((q) => q.isCommander && q.owner === pl && this.isCreature(q))) {
        if (cmd.flags.folkTurn === this.turn || !card.def.subtypes?.length || !this.sharesCreatureType(card, cmd)) continue;
        cmd.flags.folkTurn = this.turn; this.log(`${cmd.def.name} (Folk Hero): ${pl.name} draws a card.`); await this.draw(pl, 1);
      }
    }
    // Kira, Great Glass-Spinner: its trigger resolves before the spell and counters it (unless it can't be countered).
    if (chosen?.kira && this.stack.includes(item)) {
      if (this.uncounterable(item)) this.log(`Kira, Great Glass-Spinner's ability triggers, but ${def.name} can't be countered.`);
      else {
        this.stack.splice(this.stack.indexOf(item), 1); item.countered = true;
        this.log(`Kira, Great Glass-Spinner's ability triggers and counters ${def.name}.`, 'big');
        card.zone = null; this.put(card, card.owner, 'graveyard');
        if (card.isCommander) await this.moveCard(card, 'command');
        await this.resolveStack(); this.io.update();
        return true;
      }
    }
    if (!this.uncounterable(item) && this.sparringCounters(pl, card) && this.stack.includes(item)) {
      this.stack.splice(this.stack.indexOf(item), 1); item.countered = true;
      this.log(`Sparring partner counters ${def.name}!`, 'big');
      card.zone = null; this.put(card, card.owner, 'graveyard');
      if (card.isCommander) await this.moveCard(card, 'command');
      this.io.update();
      return true;
    }
    // v1.160: Casualty (702.153) — for each casualty cost paid, copy the spell; the copy may have new targets.
    for (const pw of casualty) {
      const cdef = /starting loyalty x/.test(String(def.kw?.casualty)) ? { ...def, isLegendary: false, supertypes: (def.supertypes || []).filter((s) => s !== 'legendary'), loyalty: String(pw) } : def; // Ob Nixilis, the Adversary
      const copyCard = { ...card, def: cdef, id: uid('c'), isCopy: true, flags: {} };
      this.avoidTargets = new Set((chosen?.targets || []).flat().filter(Boolean).map((z) => z.perm || z.player));
      const ch = def.spell && !def.isPermanentCard ? await this.chooseForEffects(pl, item.chosen.effects, copyCard, item.x) : item.chosen; this.avoidTargets = null;
      if (!ch && !def.isPermanentCard) continue;
      this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: pl, x: item.x, chosen: ch, attachTo: item.attachTo, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: copyCard }); this.log(`${pl.name} copies ${def.name} (casualty).`);
    }
    // Storm: copy it for each other spell cast before it this turn (702.40); copies can have new targets.
    if (sacN) { this.log(`${card.def.name} is copied ${sacN} time${sacN === 1 ? '' : 's'}.`); await this.castCopies(pl, card, item, sacN); }
    if (pl.copyNext?.turn === this.turn && def.spell && !item.isCopy && (def.types.includes('instant') || def.types.includes('sorcery'))) { const k = pl.copyNext.n; pl.copyNext = null; this.log(`${def.name} is copied.`); await this.castCopies(pl, card, item, k); } // v1.170
    if (def.keywords.has('gravestorm') && def.spell && !item.isCopy) { const n = this.th.left.filter((r) => r.to === 'graveyard').length; if (n) { this.log(`Gravestorm: ${n} cop${n === 1 ? 'y' : 'ies'} of ${def.name}.`); await this.castCopies(pl, card, item, n); } } // v1.167 (702.69)
    if (def.keywords.has('storm') && def.spell && !item.isCopy) {
      const n = this.th.casts.length - 1; // every spell cast before it this turn, by any player
      if (n > 0) this.log(`Storm: ${n} cop${n === 1 ? 'y' : 'ies'} of ${def.name}.`);
      const used2 = new Set((chosen?.targets || []).flat().filter(Boolean).map((z) => z.perm || z.player));
      for (let i = 0; i < Math.min(n, 30); i++) {
        const copyCard = { ...card, id: uid('c'), isCopy: true, flags: {} };
        this.avoidTargets = used2; const ch = await this.chooseForEffects(pl, item.chosen.effects, copyCard, item.x); this.avoidTargets = null;
        if (!ch) break;
        for (const z of (ch.targets || []).flat().filter(Boolean)) used2.add(z.perm || z.player);
        this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: pl, x: item.x, chosen: ch, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: copyCard });
      }
    }
    // v1.133: Doublecast, Chandra the Firebrand — "When you cast your next instant or sorcery spell this turn, copy that spell."
    if (!item.isCopy && def.spell && (def.types.includes('instant') || def.types.includes('sorcery')) && pl.nextISCopy?.turn === this.turn && pl.nextISCopy.n > 0) {
      const k = pl.nextISCopy.n; pl.nextISCopy = null;
      for (let i = 0; i < k; i++) { const copyCard = { ...card, id: uid('c'), isCopy: true, flags: {} }; const ch = await this.chooseForEffects(pl, item.chosen.effects, copyCard, item.x); if (!ch) break; this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: pl, x: item.x, chosen: ch, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: copyCard }); this.log(`${pl.name} copies ${def.name}.`); }
    }
    // v1.133: Ripple N (702.60) — reveal the top N cards; cast any with the same name without paying their mana cost; the rest go to the bottom.
    if (def.ripple && !item.isCopy) {
      const top = pl.library.slice(-def.ripple).reverse();
      if (top.length) {
        this.log(`Ripple ${def.ripple}: ${pl.name} reveals ${top.map((c) => c.def.name).join(', ')}.`);
        const same = top.filter((c) => c.def.name === def.name); const toBottom = (c) => { if (c.zone === 'library' && pl.library.includes(c)) { pl.library.splice(pl.library.indexOf(c), 1); pl.library.unshift(c); } };
        for (const c of top) if (!same.includes(c)) toBottom(c);
        for (const c of same) if (c.zone === 'library' && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Ripple: cast ${c.def.name} without paying its mana cost?`, c))) await this.castSpell(pl, c, { free: true });
        for (const c of same) toBottom(c);
      }
    }
    // Demonstrate (702.144): you may copy it; if you do, an opponent you choose also copies it.
    if (((def.keywords.has('demonstrate') && def.spell) || (def.isCreature && this.creatureSpellsHave(pl, 'demonstrate'))) && !item.isCopy && this.opponents(pl).length && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Demonstrate: copy ${def.name}? (an opponent you choose also gets a copy)`, card))) {
      const opps = this.opponents(pl);
      const opp = pl.isAI ? [...opps].sort((a, b) => a.battlefield.length - b.battlefield.length)[0] : (await pl.ctrl.pickPlayer?.(`Demonstrate: which opponent also copies ${def.name}?`, opps)) || opps[0];
      for (const who of [pl, opp]) {
        const copyCard = { ...card, id: uid('c'), isCopy: true, flags: {}, controller: who };
        const ch = def.isPermanentCard ? { effects: [], targets: [] } : await this.chooseForEffects(who, item.chosen.effects, copyCard, item.x);
        if (ch) { this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: who, x: item.x, chosen: ch, isCopy: true }); this.queueEvent('copySpell', { player: who, subject: copyCard }); this.log(`${who.name} gets a copy of ${def.name} (demonstrate).`); }
      }
    }
    // Cascade: its own, plus "Sliver spells you cast have cascade" (The First Sliver) and Zhulodok's "Cascade, cascade".
    let cascades = def.kw?.cascade || def.keywords.has('cascade') ? 1 : 0;
    if (!opts.free && pl.lastTreasure) for (const src of pl.battlefield) for (const st of src.def.statics) if (st.kind === 'treasureCascade' && src.flags.rainTurn !== this.turn) { src.flags.rainTurn = this.turn; cascades++; } // v1.170: Rain of Riches
    pl.lastTreasure = false;
    for (const src of pl.battlefield) for (const st of src.def.statics) if (st.kind === 'grantCascade' && (!st.fromHand || fromHand) && def.cmc >= (st.minMv || 0) && (st.filter === '@first' ? this.histCount('casts', { ctl: pl }) === 1 : st.filter === 'colorless' ? !def.colors.length : this.defHasSubtype(def, st.filter, pl))) cascades += st.times || 1;
    for (let i = 0; i < cascades && !this.over; i++) await this.cascade(pl, card);
    await this.resolveStack();
    return true;
  }

  // ---------- Sparring partner: a goldfish that fights back ----------
  // Interaction is spread out so you learn to play around it: a clock from round 4, spot removal,
  // an occasional counterspell for big spells and one board wipe.
  sparringCounters(pl, card) {
    const sp = this.players.find((p) => p.sparring && !p.lost);
    if (!sp || pl === sp || card.def.cmc < 4 || (pl.turnsTaken || 0) < 3) return false;
    if (sp.spar.lastCounter != null && (pl.turnsTaken || 0) - sp.spar.lastCounter < 3) return false;
    if (this.rng() > 0.3) return false;
    sp.spar.lastCounter = pl.turnsTaken || 0;
    return true;
  }
  async sparringTurn(sp) {
    const t = sp.turnsTaken || 0;
    const foes = this.opponents(sp);
    const value = (c) => (this.isCreature(c) ? this.power(c) * 1.5 + this.toughness(c) : 2) + c.def.cmc + (c.isCommander ? 4 : 0) + c.def.statics.length * 2 + c.def.triggers.length;
    if (t >= 3 && this.rng() < 0.4) {
      const cands = foes.flatMap((o) => o.battlefield.filter((c) => !this.isLand(c) && !c.isToken && c.def.cmc >= 2));
      const tgt = cands.length ? maxBy(cands, value) : null;
      if (tgt) { this.log(`Sparring partner casts removal on ${tgt.def.name}.`, 'big'); await this.destroy(tgt); }
    }
    if (!sp.spar.wiped && t >= 6 && foes.some((o) => o.battlefield.filter((c) => this.isCreature(c)).length >= 4) && this.rng() < 0.4) {
      sp.spar.wiped = true;
      this.log('Sparring partner casts a board wipe! All creatures are destroyed.', 'big');
      for (const c of this.allPerms().filter((x) => this.isCreature(x))) await this.destroy(c);
    }
    if (t >= 4) for (const o of foes) {
      const n = Math.min(10, t - 2);
      o.life -= n; o.lastHitBy = sp;
      this.log(`Sparring partner's phantom attackers hit ${o.name} for ${n} (${o.life}).`, 'combat');
    }
    await this.checkSBA();
  }

  describeTargets(targets) {
    const names = (targets || []).flat().filter(Boolean).map((t) => (t.kind === 'player' ? t.player.name : t.kind === 'perm' ? t.perm.def.name : t.kind === 'ability' ? `${t.ab?.source?.def?.name || 'an'} ability` : t.item.card.def.name));
    return names.length ? ` targeting ${names.join(', ')}` : '';
  }

  // Each player (starting after the caster) may respond to the top of the stack.
  async resolveStack() {
    let safety = 0;
    while (this.stack.length && !this.over && safety++ < 30) {
      const top = this.stack[this.stack.length - 1];
      let responded = false;
      for (const p of this.turnOrderFrom(top.controller).slice(1)) {
        const acts = this.legalActions(p, { instantOnly: true });
        if (!acts.length) continue;
        const a = await p.ctrl.respond(this, p, acts, top);
        if (a && a.type !== 'pass') { await this.perform(p, a); responded = true; break; }
      }
      if (responded) continue; // the response resolved inside perform(); re-check the stack
      this.stack.pop();
      await this.resolveItem(top);
      await this.checkSBA();
    }
  }

  async resolveItem(item) {
    const { card, controller: pl } = item;
    if (item.countered) return;
    const def = card.def;
    if (def.isPermanentCard) {
      this.log(`${def.name} resolves.`);
      if (item.isCopy) { await this.createTokenFromSf(pl, def.sf, def, item.x ? { xPaid: item.x } : null); return; }
      if (item.mutate) { // v1.162: merge if the creature is still a legal target; otherwise it's just a creature (702.140b)
        const h = item.attachTo; item.attachTo = null;
        if (h?.zone === 'battlefield' && this.isCreature(h) && h.owner === pl && !this.hasSubtype(h, 'human') && !this.protFrom(h, card)) { await this.mutateOnto(item, h); return; }
      }
      card.zone = null;
      if (item.gift) await this.giveGift(item.gift, def.kw.gift, pl);
      const altP = card.flags?.altPaid; const fl = {}; if (altP && !item.isCopy) fl.altPaid = altP; if (card.flags?.paragon && !item.isCopy) fl.paragon = true; /* v1.169 */ if (card.flags?.chorus && !item.isCopy) fl.chorus = card.flags.chorus; if (card.flags?.btGiven && !item.isCopy) fl.btGiven = card.flags.btGiven; if (card.flags?.convokedBy?.length && !item.isCopy) fl.convokedBy = card.flags.convokedBy; if (card.flags?.emergeTough != null) fl.emergeTough = card.flags.emergeTough; if (altP === 'blitz') fl.blitzed = true; if (item.impending) fl.impending = true; if (altP === 'dash') { fl.hasteTurn = this.turn; } if (item.kicks) fl.kicks = item.kicks; if (item.squad) fl.squad = item.squad; if (item.kickedWith) fl.kickedWith = item.kickedWith; if (item.escaped) fl.escaped = true; if (item.x && !item.isCopy) fl.xPaid = item.x; if (item.sunburst) fl.sunburstGranted = true; if (item.suspended && def.isCreature) fl.suspendHaste = true; if (item.offspring) fl.offspring = true; if (item.topBonus?.haste) fl.hasteTurn = this.turn; if (item.spent?.length) fl.spent = item.spent; if (item.gift) fl.gift = item.gift.id; if (item.artifactMana) fl.artifactMana = item.artifactMana; if (item.fromHand) fl.castFromHand = true; if (!item.isCopy) fl.wasCast = true; if (card.exileOnDiesNext) { fl.exileOnDies = true; delete card.exileOnDiesNext; } if (item.enchantPlayer) fl.enchantedPlayer = item.enchantPlayer.id;
      await this.moveCard(card, 'battlefield', { controller: pl, attachTo: item.attachTo, flags: Object.keys(fl).length ? fl : undefined });
      if (altP === 'warp' && card.zone === 'battlefield') card.flags.atEnd = 'warp'; // v1.157 (702.185)
      if (altP === 'blitz' && card.zone === 'battlefield') card.flags.atEnd = 'sacrifice'; // v1.161 (702.152)
      if (item.hasteMana && card.zone === 'battlefield') card.flags.hasteTurn = this.turn;
      if (altP === 'dash' && card.zone === 'battlefield') { card.flags.atEnd = 'bounce'; card.flags.hasteTurn = this.turn; }
      if (altP === 'evoke' && card.zone === 'battlefield') { await this.flushEvents(); if (card.zone === 'battlefield') { this.log(`${def.name} was evoked: it's sacrificed.`); await this.sacrifice(card); } } // v1.155
      if (item.topBonus?.counter && card.zone === 'battlefield') this.addCounters(card, 'p1p1', 1);
      if (item.flashSac && card.zone === 'battlefield') { card.flags.sacCleanup = true; this.log(`${def.name} was cast as though it had flash: it's sacrificed at the next cleanup step.`); }
      // Galea: "When you cast an Equipment spell this way, it gains 'When ~ enters, attach it to target creature you control.'"
      if (item.topBonus?.equipAttach && card.zone === 'battlefield') {
        const cands = pl.battlefield.filter((c) => this.isCreature(c)).map((c) => ({ kind: 'perm', perm: c }));
        const t = cands.length ? await pl.ctrl.chooseTargets(this, pl, { count: 1, types: ['creature'], controller: 'you' }, cands, { type: 'equip' }, card) : [];
        if (t?.[0]?.perm) { card.attachedTo = t[0].perm; this.log(`${def.name} is attached to ${t[0].perm.def.name}.`); }
      }
      // Offspring: "When this creature enters, create a 1/1 token copy of it."
      if (item.offspring && card.zone === 'battlefield' && def.sf) { const tk = await this.createTokenFromSf(pl, { ...def.sf, power: '1', toughness: '1', oracle_id: (def.sf.oracle_id || def.name) + ':offspring' }); if (tk) this.log(`${pl.name} creates a 1/1 token copy of ${def.name} (offspring).`); }
      return;
    }
    const spell = item.spell || def.spell;
    // Instant / sorcery: check targets are still legal.
    const anyTargeted = item.chosen.targets.some((t) => t && t.length);
    const stillLegal = item.chosen.targets.map((ts) => (ts || []).filter((t) => this.targetStillLegal(t)));
    if (anyTargeted && stillLegal.every((t) => !t.length) && item.chosen.effects.every((e) => e.target || e.type === 'counter')) {
      this.log(`${def.name} fizzles (no legal targets).`);
    } else {
      this.log(`${def.name} resolves.`);
      if (item.gift) await this.giveGift(item.gift, def.kw.gift, pl);
      await this.runEffects(item.chosen.effects, { source: card, controller: pl, targets: stillLegal, x: item.x, item });
      if (spell.unhandled.length) await this.assist(pl, card, spell.unhandled);
    }
    if (item.isCopy) { this.io.update(); return; }
    // v1.132: Cipher — "Then you may exile this spell card encoded on a creature you control."
    if (def.kw?.cipher && !item.flashback && !item.buyback && !item.shuffleBack) {
      const crs = pl.battlefield.filter((q) => this.isCreature(q));
      if (crs.length) {
        const ev = (q) => this.power(q) + (this.hasKw(q, 'flying') || this.hasKw(q, 'unblockable') || this.hasKw(q, 'menace') ? 3 : 0) + (this.hasKw(q, 'defender') ? -9 : 0);
        const [on] = pl.isAI ? [[...crs].sort((x1, x2) => ev(x2) - ev(x1))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Cipher: encode ${def.name} on a creature you control? (choose none to skip)`, cards: crs, min: 0, max: 1, purpose: 'cipher', source: card });
        if (on) { card.zone = null; this.put(card, card.owner, 'exile'); card.flags.encodedOn = on.id; this.log(`${def.name} is encoded on ${on.def.name}.`); this.io.update(); return; }
      }
    }
    card.zone = null;
    if (item.shuffleBack) { this.put(card, card.owner, 'library'); this.shuffleLibrary(card.owner); this.io.update(); return; }
    if (item.rebound && item.fromHand && !item.flashback) { this.put(card, card.owner, 'exile'); card.flags.rebound = true; this.log(`${def.name} is exiled with rebound.`); this.io.update(); return; }
    if (item.buyback && !item.flashback && !item.toExile) { this.put(card, card.owner, 'hand'); this.log(`${def.name} returns to ${card.owner.name}'s hand (buyback).`); this.io.update(); return; }
    if (item.toBottom && !item.flashback && !item.toExile) { this.put(card, card.owner, 'library', false); this.log(`${def.name} is put on the bottom of ${card.owner.name}'s library.`); this.io.update(); return; } // v1.169
    this.put(card, card.owner, item.flashback || item.toExile ? 'exile' : 'graveyard');
    // v1.130: Arc Blade, Cyclical Evolution — "Exile ~ with three time counters on it." (it's suspended again)
    if (item.suspendN && card.zone === 'exile' && !item.flashback && !card.isCommander) { card.counters.time = item.suspendN; card.flags.suspended = true; this.log(`${def.name} is exiled with ${item.suspendN} time counter${item.suspendN === 1 ? '' : 's'} on it (suspended).`); }
    if (card.isCommander) await this.moveCard(card, 'command');
    this.io.update();
  }

  // Taigam, Ojutai Master: "Instant, sorcery, and Dragon spells you control can't be countered."
  uncounterable(item) {
    const d = item.card.def;
    if (d.flags?.uncounterable || item.uncounterable || this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'noCounters'))) return true;
    if (d.isCreature && item.controller.creatureUncounter === this.turn) return true; // v1.170: Domri
    if (d.isCreature && item.controller.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'bigUncounter' && (parseInt(d.power, 10) || 0) >= st.n))) return true; // v1.171: Spellbreaker Behemoth
    return item.controller.battlefield.some((src) => src.def.statics.some((st) => st.kind === 'uncounterable' && st.filter.some((f) => (['instant', 'sorcery', 'creature', 'artifact', 'enchantment', 'planeswalker', 'battle'].includes(f) ? d.types.includes(f) : this.defHasSubtype(d, f, item.controller)))));
  }

  targetStillLegal(t) {
    if (!t) return false;
    if (t.kind === 'player') return !t.player.lost;
    if (t.kind === 'perm') return t.perm.zone === 'battlefield';
    if (t.kind === 'ability') return !!t.ab && !t.ab.countered;
    if (t.kind === 'spell') return this.stack.includes(t.item);
    return false;
  }

  async assist(pl, source, texts, why = 'resolve') {
    this.log(`Manual step for ${source.def.name}: ${texts.join(' ')}`, 'warn');
    await this.io.assist({ player: pl, source, texts, why });
  }

  // v1.170: the other costs of an activated ability (cost.more). canMore: can they all be paid; maxMore: the largest X; payMore pays.
  rmPool(pl, perm, m) { const kinds = (p) => Object.keys(p.counters || {}).filter((k) => p.counters[k] > 0 && (!m.kind || k === m.kind) && (!m.kinds || m.kinds.includes(k)));
    const fits = (p) => { const w = m.what || 'permanent'; return w === 'permanent' || (w === 'nonland permanent' ? !this.isLand(p) : w.split(/ or |\//).some((t) => (t === 'creature' ? this.isCreature(p) : this.isType(p, t)))); };
    return (m.self ? [perm] : pl.battlefield.filter((p) => (!m.another || p !== perm) && fits(p))).map((p) => [p, kinds(p)]).filter(([, k]) => k.length); }
  maxMore(pl, perm, m) {
    if (m.pay === 'energy') return pl.energy || 0;
    if (m.pay === 'exileGy') { const ok = (q) => q.graveyard.filter((c) => c !== perm && (!m.filter || m.filter.split(' or ').some((f) => this.cardMatchesText(c.def, f)))).length; return m.single ? Math.max(0, ...this.players.map(ok)) : ok(pl); }
    if (m.pay === 'rmFrom') { const t = this.rmPool(pl, perm, m).map(([p, ks]) => ks.reduce((s, k) => s + p.counters[k], 0)); return m.among ? t.reduce((s, v) => s + v, 0) : Math.max(0, ...t); }
    if (m.pay === 'untap') return pl.battlefield.filter((p) => p.tapped && this.isCreature(p)).length;
    if (m.pay === 'process') return this.players.flatMap((q) => q.exile).filter((c) => this.opponents(pl).includes(c.owner)).length;
    if (m.pay === 'tapN') return pl.battlefield.filter((c) => c !== perm && !c.tapped && (m.what === 'token' ? c.isToken : this.sacMatches(c, m.what))).length;
    if (m.pay === 'discardN') return pl.hand.filter((c) => c !== perm).length;
    if (m.pay === 'mill') return pl.library.length;
    return 1;
  }
  canMore(pl, perm, ab) {
    for (const m of ab.cost?.more || []) {
      if ((m.pay === 'discardSelf' || m.pay === 'revealSelf') && perm.zone !== 'hand') return false;
      if (pl.isAI && ['discardHand', 'bounceSelf', 'bottomSelf', 'rmFrom', 'discardN'].includes(m.pay)) return false; // the AI doesn't judge these
      if (m.n != null && this.maxMore(pl, perm, m) < (m.n === 'x' ? 1 : m.n)) return false;
    }
    return true;
  }
  async payMore(pl, perm, ab, ax) {
    for (const m of ab.cost?.more || []) {
      const n = m.n === 'x' ? ax : m.n;
      if (m.pay === 'energy') { pl.energy = Math.max(0, (pl.energy || 0) - n); this.log(`${pl.name} pays ${n} energy (${pl.energy} left).`); }
      else if (m.pay === 'discardSelf') { this.log(`${pl.name} discards ${perm.def.name}.`); await this.moveCard(perm, 'graveyard'); }
      else if (m.pay === 'revealSelf') this.log(`${pl.name} reveals ${perm.def.name}.`);
      else if (m.pay === 'discardHand') for (const c of [...pl.hand]) await this.moveCard(c, 'graveyard');
      else if (m.pay === 'discardN') { const xs = await pl.ctrl.chooseCards(this, pl, { title: `Discard ${n} cards`, cards: pl.hand.filter((c) => c !== perm), min: n, max: n, purpose: 'discard', source: perm }); for (const c of xs || []) await this.moveCard(c, 'graveyard'); }
      else if (m.pay === 'tapN') { const pool = pl.battlefield.filter((c) => c !== perm && !c.tapped && (m.what === 'token' ? c.isToken : this.sacMatches(c, m.what))); const xs = pl.isAI ? pool.slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Tap ${n} untapped ${m.what}(s)`, cards: pool, min: n, max: n, purpose: 'tapCost', source: perm }); for (const c of xs || []) { c.tapped = true; this.queueEvent('tapped', { subject: c, player: pl }); } }
      else if (m.pay === 'bounceSelf') await this.moveCard(perm, 'hand');
      else if (m.pay === 'bottomSelf') await this.moveCard(perm, 'library', { top: false });
      else if (m.pay === 'mill') for (let i = 0; i < n && pl.library.length; i++) { const c = pl.library.pop(); this.put(c, pl, 'graveyard'); }
      else if (m.pay === 'exileGy') {
        const ok = (c) => c !== perm && (!m.filter || m.filter.split(' or ').some((f) => this.cardMatchesText(c.def, f))); let own = pl;
        if (m.single) { const qs = this.players.filter((q) => q.graveyard.filter(ok).length >= n); own = pl.isAI ? qs.find((q) => q !== pl) || pl : qs.length > 1 ? await pl.ctrl.pickPlayer?.(`${perm.def.name}: exile from whose graveyard?`, qs, perm) || qs[0] : qs[0]; }
        const pool = own.graveyard.filter(ok); const xs = pl.isAI ? [...pool].sort((a, b) => (a.def.cmc || 0) - (b.def.cmc || 0)).slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Exile ${n} card(s) from ${own === pl ? 'your' : own.name + "'s"} graveyard`, cards: pool, min: n, max: n, purpose: 'exileGy', source: perm });
        for (const c of xs || []) await this.moveCard(c, 'exile'); perm.paidExile = xs || []; }
      else if (m.pay === 'untap') { const pool = pl.battlefield.filter((p) => p.tapped && this.isCreature(p)); const xs = pl.isAI ? pool.slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Untap ${n} creature(s)`, cards: pool, min: n, max: n, purpose: 'untap', source: perm }); for (const p of xs || []) p.tapped = false; }
      else if (m.pay === 'process') { const pool = this.players.flatMap((q) => q.exile).filter((c) => this.opponents(pl).includes(c.owner)); const xs = pl.isAI ? pool.slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: 'Put an exiled card into its owner\'s graveyard', cards: pool, min: n, max: n, purpose: 'exileGy', source: perm }); for (const c of xs || []) { this.remove(c); this.put(c, c.owner, 'graveyard'); } }
      else if (m.pay === 'rmFrom') for (let left = n; left > 0;) {
        const pool = this.rmPool(pl, perm, m); if (!pool.length) break; const enough = m.among ? pool : pool.filter(([p, ks]) => ks.reduce((s, k) => s + p.counters[k], 0) >= left); const list = (enough.length ? enough : pool).map(([p]) => p);
        const p = list.length === 1 ? list[0] : (await pl.ctrl.chooseCards(this, pl, { title: `Remove ${left > 1 ? left + ' counters' : 'a counter'} from which permanent?`, cards: list, min: 1, max: 1, purpose: 'counters', source: perm }))?.[0] || list[0];
        while (left > 0) { const ks = this.rmPool(pl, perm, m).find(([q]) => q === p)?.[1] || []; if (!ks.length) break;
          const k = ks.length === 1 ? ks[0] : (await pl.ctrl.chooseModes(this, pl, ks.map((z) => ({ text: `A ${z === 'p1p1' ? '+1/+1' : z === 'm1m1' ? '-1/-1' : z} counter`, effects: [], z })), 1, p))?.[0]?.z || ks[0];
          p.counters[k]--; left--; if (m.among) break; } } 
    }
  }
  madX(card, x, base) { return card?.flags?.castMode === 'madness' ? x || 0 : base; }
  // v1.171: an emblem with an activated ability is used through a small stand-in card in the command zone.
  actEmblems(pl) {
    const list = (pl.emblems || []).filter((em) => em.kind === 'act'); if (!list.length) return []; const cache = (this._actEm ||= new WeakMap());
    return list.map((em) => { let c = cache.get(em); if (!c) { const def = emblemActDef(em.text, em.from ? `${em.from} emblem` : 'Emblem'); if (!def) return null; c = { id: uid('em'), def, zone: 'command', controller: pl, owner: pl, counters: {}, flags: {}, temp: [], isEmblem: true }; cache.set(em, c); } return c; }).filter(Boolean);
  }
  async activate(pl, perm, index) {
    const ab = perm.zone === 'battlefield' ? this.activatedOf(perm)[index] : perm.def.activated[index];
    if (!this.canPayAbility(pl, perm, ab)) return false;
    // v1.112: X in an activated ability's cost — "{X}{X}{G}{G}, Discard ~: Return X target …", "Remove X storage counters
    // from ~: Add X mana …". The AI takes the most it can; a person chooses.
    let ax = 0;
    if (ab.cost.mana?.X) { const mx = maxX(this, pl, this.abilityMana(perm, ab, null)); ax = pl.isAI ? mx : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, perm, mx)) ?? mx)); }
    else if (ab.cost.removeCounter?.all) ax = perm.counters?.[ab.cost.removeCounter.kind] || 0; // v1.159: Catti-brie
    else if (ab.cost.removeCounter?.x) { const mx = perm.counters?.[ab.cost.removeCounter.kind] || 0; ax = pl.isAI ? mx : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, perm, mx)) ?? mx)); }
    if (ab.cost.more?.some((m) => m.n === 'x')) { // v1.170: X is how much energy, how many cards or counters
      const mx = Math.min(ab.cost.mana?.X ? maxX(this, pl, this.abilityMana(perm, ab, null)) : Infinity, ...ab.cost.more.filter((m) => m.n === 'x').map((m) => this.maxMore(pl, perm, m))); ax = ab.cost.mana?.X ? Math.min(ax, mx) : pl.isAI ? mx : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, perm, mx)) ?? mx)); if (!ax) return false; }
    else if (ab.cost.sac?.n === 'x' && !ab.effects.some((e) => e.type === 'reanimate')) { const mx = pl.battlefield.filter((q) => (!ab.cost.sac.another || q !== perm) && this.sacMatches(q, ab.cost.sac.filter) && !this.cantSac(q)).length; ax = pl.isAI ? Math.min(mx, 3) : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, perm, mx)) ?? mx)); if (!ax) return false; } // v1.170: Chatterfang, Grim Hireling
    else if (ab.cost.sac?.n === 'x') { // v1.169: Champion of Stray Souls — as many as there are creature cards to return
      const own = pl.battlefield.filter((q) => q !== perm && this.sacMatches(q, ab.cost.sac.filter) && !this.cantSac(q)); const gy = pl.graveyard.filter((q) => q.def.isCreature); const mx = Math.min(own.length, gy.length);
      if (pl.isAI) { const a = own.map((q) => (q.isToken ? 0 : q.def.cmc || 0)).sort((i, j) => i - j); const b = gy.map((q) => q.def.cmc || 0).sort((i, j) => j - i); while (ax < mx && b[ax] > a[ax] + 1) ax++; } else ax = Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, perm, mx)) ?? mx));
      if (!ax) return false;
    }
    if (ab.cost.mana?.X && ab.cost.removeCounter?.x) ax = Math.min(ax, perm.counters?.[ab.cost.removeCounter.kind] || 0); // v1.171: Marath
    if (!ax && ab.cost.mana?.X && ab.cost.removeCounter?.x) return false;
    if (ab.effects.some((e) => e.xImprint)) { const im = this.exiledWith(perm)[0]; if (!im) { this.log(`${perm.def.name}: no card is exiled with it.`); return false; } const need = im.def.cmc || 0; if (need > maxX(this, pl, this.abilityMana(perm, ab, null))) { this.log(`${perm.def.name}: X has to be ${need}.`); return false; } ax = need; } // v1.171: Prototype Portal
    if (ab.effects.some((e) => e.mvX)) { // v1.159: Sequence Engine — there has to be a creature card with that mana value
      const mvs = this.players.flatMap((q) => q.graveyard).filter((c) => c.def.isCreature).map((c) => c.def.cmc || 0); if (pl.isAI) ax = Math.max(-1, ...mvs.filter((v) => v <= ax));
      if (!mvs.includes(ax)) { this.log(`${perm.def.name}: no creature card with mana value ${Math.max(0, ax)} in a graveyard.`); return false; }
    }
    if (perm.zone === 'graveyard') (this.th.gyAct ||= {})[pl.index] = 1; // v1.170
    const chosen = await this.chooseForEffects(pl, ab.effects, perm, ax);
    if (chosen && ab.outlast) this.queueEvent('outlasted', { subject: perm, player: pl }); // v1.161
    if (!chosen) { this.log(`${perm.def.name}: ability not used (no target chosen).`); return false; }
    const c = ab.cost;
    if (c.mana) {
      const hojo = pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'hojo')) && this.hojoApplies(pl, ab, chosen);
      const plan = planPayment(this, pl, this.abilityMana(perm, ab, chosen), ax, 0, { artifact: true });
      if (!plan) { this.log(`${pl.name} can't pay for ${perm.def.name}'s ability.`); return false; }
      await executePayment(this, pl, plan);
      if (hojo) pl.hojoTurn = this.turn;
    }
    if (c.tap) { perm.tapped = true; this.queueEvent('tapped', { subject: perm, player: pl }); }
    if (c.life) this.loseLife(pl, c.life, perm, true);
    if (c.lifeCI) this.loseLife(pl, this.ciCount(pl), perm, true);
    if (c.discard) { const d = await pl.ctrl.chooseCards(this, pl, { title: 'Discard a card', cards: pl.hand, min: 1, max: 1, purpose: 'discard' }); for (const x of d) await this.moveCard(x, 'graveyard'); }
    // Kozilek: "Discard a card with mana value X" — X is the targeted spell's mana value.
    if (c.discardMvX) { const sp = (chosen.targets || []).flat().find((z) => z?.kind === 'spell'); const mv = sp?.item?.card?.def?.cmc; const cands = pl.hand.filter((x) => x.def.cmc === mv); const [d] = cands.length ? await pl.ctrl.chooseCards(this, pl, { title: `Discard a card with mana value ${mv}`, cards: cands, min: 1, max: 1, purpose: 'discard' }) : []; if (!d) return false; await this.moveCard(d, 'graveyard'); this.log(`${pl.name} discards ${d.def.name} (mana value ${mv}).`); }
    if (c.removeCounter) { const k = c.removeCounter.kind; perm.counters[k] = Math.max(0, (perm.counters[k] || 0) - (c.removeCounter.x ? ax : Math.max(1, c.removeCounter.n))); }
    if (c.addCounter) perm.counters[c.addCounter] = (perm.counters[c.addCounter] || 0) + 1;
    if (c.more) await this.payMore(pl, perm, ab, ax); // v1.170
    if (c.sacSelf) await this.sacrifice(perm);
    if (c.exertSelf) { perm.flags.skipUntap = true; perm.flags.exertedTurn = this.turn; this.log(`${pl.name} exerts ${perm.def.name}.`); }
    const exiledCost = [];
    if (c.exileNamed) for (const n of c.exileNamed) { const x = pl.battlefield.find((q) => q.def.types.includes('artifact') && q.def.name.toLowerCase() === n); if (x) { exiledCost.push(x); await this.moveCard(x, 'exile'); } }
    if (c.exileSelf && perm.zone === 'battlefield') { exiledCost.unshift(perm); await this.moveCard(perm, 'exile'); }
    if (c.fromGraveyard && perm.zone === 'graveyard') { this.log(`${perm.def.name} is exiled from the graveyard.`); await this.moveCard(perm, 'exile'); }
    let sacPower = 0; let sacMv = 0; let sacToughness = 0; let sacLooks = null;
    if (c.sac) {
      const cands = pl.battlefield.filter((x) => (!c.sac.another || x !== perm) && this.sacMatches(x, c.sac.filter) && !this.cantSac(x));
      const sn = c.sac.n === 'x' ? ax : c.sac.n;
      const picked = await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice ${sn} ${c.sac.filter}`, cards: cands, min: sn, max: sn, purpose: ab.effects.some((e) => e.xCount === '@sacPower') ? 'sacPower' : 'sacrifice' });
      sacPower = picked.reduce((s, x) => s + (this.isCreature(x) ? Math.max(0, this.power(x)) : 0), 0);
      sacMv = picked.reduce((s, x) => s + (x.def.cmc || 0), 0); sacLooks = picked.map((x) => this.lookOf(x));
      sacToughness = picked.reduce((s, x) => s + (this.isCreature(x) ? Math.max(0, this.toughness(x)) : 0), 0);
      for (const x of picked) await this.sacrifice(x);
    }
    if (c.tapOthers) {
      const cands = pl.battlefield.filter((x) => (x !== perm || !(c.tap || c.tapOthers.another)) && !x.tapped && this.sacMatches(x, c.tapOthers.filter)); // v1.170: it can tap itself too (Captivating Vampire)
      const picked = await pl.ctrl.chooseCards(this, pl, { title: `Tap ${c.tapOthers.n} untapped ${c.tapOthers.filter}`, cards: cands, min: c.tapOthers.n, max: c.tapOthers.n, purpose: 'tapCost' });
      for (const x of picked) x.tapped = true;
    }
    if (c.bounce) {
      const cands = pl.battlefield.filter((x) => this.sacMatches(x, c.bounce.filter));
      if (c.bounce.n) { const xs = await pl.ctrl.chooseCards(this, pl, { title: `Return ${c.bounce.n} ${c.bounce.filter}s you control to their owner's hand`, cards: cands, min: c.bounce.n, max: c.bounce.n, purpose: 'bounceCost', source: perm }); for (const q of xs) await this.moveCard(q, 'hand'); }
      const [x] = c.bounce.n ? [] : await pl.ctrl.chooseCards(this, pl, { title: `Return ${/^[aeiou]/.test(c.bounce.filter) ? 'an' : 'a'} ${c.bounce.filter} you control to its owner's hand`, cards: cands, min: 1, max: 1, purpose: 'bounceCost', source: perm });
      if (x) { this.log(`${x.def.name} returns to its owner's hand.`); await this.moveCard(x, 'hand'); }
    }
    if (ab.oncePerTurn) perm.flags.usedTurn = { ...(perm.flags.usedTurn || {}), [index]: this.turn };
    if (ab.oncePerGame) perm.flags.usedEver = { ...(perm.flags.usedEver || {}), [index]: true };
    if (ab.perTurnMax) { const u = perm.flags.usedCount?.[index]; perm.flags.usedCount = { ...(perm.flags.usedCount || {}), [index]: { turn: this.turn, n: (u?.turn === this.turn ? u.n : 0) + 1 } }; }
    if (ab.boast) { const u = perm.flags.boasted; perm.flags.boasted = { turn: this.turn, n: (u?.turn === this.turn ? u.n : 0) + 1 }; this.queueEvent('boast', { player: pl, subject: perm }); }
    if (c.discardOf) { const [d] = await pl.ctrl.chooseCards(this, pl, { title: `Discard a ${c.discardOf} card`, cards: pl.hand.filter((q) => this.cardMatchesText(q.def, c.discardOf)), min: 1, max: 1, purpose: 'discard' }); if (d) await this.moveCard(d, 'graveyard'); }
    if (c.revealColor) { const r = pl.hand.find((q) => q.def.colors?.includes(c.revealColor)); if (r) this.log(`${pl.name} reveals ${r.def.name}.`); }
    // v1.156: turning a card face up is a special action (702.37e): nobody can respond, and it isn't an ability being activated.
    if (ab.effects[0]?.type === 'unmorph') { await this.turnFaceUp(perm, ax, !!perm.def.sf?.mega); await this.flushEvents(); this.io.update(); return true; }
    this.log(`${pl.name} activates ${perm.def.name}${this.describeTargets(chosen.targets)}.`);
    this.abilityActivated(pl, perm, false);
    // Professor Hojo: "Whenever one or more creatures you control become the target of an activated ability" (once per controller).
    { const hit = new Set(); for (const z of (chosen.targets || []).flat()) if (z?.kind === 'perm' && z.perm.zone === 'battlefield' && this.isCreature(z.perm) && !hit.has(z.perm.controller)) { hit.add(z.perm.controller); this.queueEvent('targetedByAbility', { subject: z.perm, player: z.perm.controller, that: pl }); } }
    if (!(await this.payTargetTax(pl, chosen, perm))) { this.io.update(); return true; }
    await this.targetEvents(pl, chosen);
    if ((await this.abilityWindow(pl, perm, chosen)).countered) { this.io.update(); return true; }
    // v1.170: Battlemage's Bracers — the copy resolves first.
    for (const eq of this.allPerms().filter((q) => q.attachedTo === perm && q.def.statics.some((st) => st.kind === 'copyHostAbility'))) { const o = eq.controller; const plan = planPayment(this, o, parseCost('{1}'), 0, 0, { artifact: true }); if (!plan || !(o.isAI || await o.ctrl.yesNo(this, o, `Pay {1} to copy ${perm.def.name}'s ability?`, eq))) continue; await executePayment(this, o, plan);
      const ch = await this.chooseForEffects(o, ab.effects, perm, ax); if (ch) { this.log(`${eq.def.name} copies ${perm.def.name}'s ability.`); await this.runEffects(ch.effects, { source: perm, controller: o, targets: ch.targets, sacPower, sacMv, sacToughness, sacLooks, x: ax }); } }
    await this.runEffects(chosen.effects, { source: perm, controller: pl, targets: chosen.targets, sacPower, sacMv, sacToughness, sacLooks, exiledCost, x: ax, resN: this.bumpResolved(`res:${perm.id}:${perm.ts || 0}:${ab.text || perm.def.activated?.indexOf(ab)}`) });
    if (ab.unhandled.length) await this.assist(pl, perm, ab.unhandled);
    this.io.update();
    return true;
  }

  async loyalty(pl, perm, index) {
    const ab = perm.def.loyaltyAbilities[index];
    const chosen = await this.chooseForEffects(pl, ab.effects, perm);
    if (!chosen) { this.log(`${perm.def.name}: ability not used (no target chosen).`); return false; }
    perm.flags.loyaltyUsed = true;
    perm.counters.loyalty = (perm.counters.loyalty || 0) + (typeof ab.cost === 'number' ? ab.cost : 0);
    this.log(`${pl.name} uses ${perm.def.name} [${ab.cost > 0 ? '+' : ''}${ab.cost}]${this.describeTargets(chosen.targets)}.`);
    await this.runEffects(chosen.effects, { source: perm, controller: pl, targets: chosen.targets });
    if (ab.unhandled.length) await this.assist(pl, perm, ab.unhandled);
    await this.checkSBA();
    return true;
  }

  // v1.160: pays a reconfigure cost (Razorfield Ripper: {2} or three energy).
  async payReconfigure(pl, perm, ab) {
    const mana = planPayment(this, pl, ab.cost.mana); const en = ab.orEnergy && (pl.energy || 0) >= ab.orEnergy; if (!mana && !en) return false;
    if (en && (!mana || (!pl.isAI && (await pl.ctrl.yesNo(this, pl, `Pay ${ab.orEnergy} energy instead of mana to reconfigure ${perm.def.name}?`, perm))))) { pl.energy -= ab.orEnergy; this.log(`${pl.name} pays ${ab.orEnergy} energy (${pl.energy} left).`); return true; }
    await executePayment(this, pl, mana); return true;
  }
  async equip(pl, perm, index, unattach = false) {
    const ab = this.activatedOf(perm)[index]; if (!ab) return false;
    if (ab.reconfigure) {
      if (unattach) {
        if (!this.reconfigured(perm) || !(await this.payReconfigure(pl, perm, ab))) return false;
        perm.attachedTo = null; this.log(`${pl.name} reconfigures ${perm.def.name}: it's unattached and a creature again.`); await this.checkSBA(); this.io.update(); return true;
      }
      const cs = this.legalTargets({ count: 1, types: ['creature'], controller: 'you' }, pl, perm).filter((z) => z.perm && z.perm !== perm && z.perm !== perm.attachedTo);
      const pick = cs.length ? await pl.ctrl.chooseTargets(this, pl, { count: 1, types: ['creature'], controller: 'you' }, cs, { type: 'equip' }, perm) : [];
      if (!pick?.length || !(await this.payReconfigure(pl, perm, ab))) return false;
      perm.attachedTo = pick[0].perm; this.log(`${pl.name} reconfigures ${perm.def.name}: it's attached to ${pick[0].perm.def.name} and isn't a creature.`); await this.checkSBA(); this.io.update(); return true;
    }
    const cands = pl.battlefield.filter((c) => this.isCreature(c) && c !== perm.attachedTo && this.equipFits(ab, c)).map((c) => ({ kind: 'perm', perm: c }));
    const t = await pl.ctrl.chooseTargets(this, pl, { count: 1, types: ['creature'], controller: 'you' }, cands, { type: 'equip' }, perm);
    if (!t?.length) return false;
    await executePayment(this, pl, planPayment(this, pl, this.equipMana(pl, ab)));
    pl.equipTurn = this.turn;
    perm.attachedTo = t[0].perm;
    this.log(`${pl.name} equips ${perm.def.name} to ${t[0].perm.def.name}.`);
    this.io.update();
    return true;
  }

  // ---------- keyword actions ----------
  // v1.160: Casualty N — as you cast the spell, you may sacrifice a creature with power N or greater. Its own casualty and the
  // ones other cards give it (Anhelo, Ashad, Silverquill) are each paid on their own. Returns the power sacrificed for each one paid.
  casualtyOf(pl, def) {
    const out = []; const k = def.kw?.casualty; if (k != null && k !== true) out.push(/^x/.test(String(k)) ? 'x' : +k || 1);
    const is = (d, f) => (f === 'nonlegendary artifact' ? d.types.includes('artifact') && !(d.isLegendary ?? (d.supertypes || []).includes('legendary')) : d.types.includes('instant') || d.types.includes('sorcery'));
    for (const src of pl.battlefield) for (const st of src.def.statics) if (st.kind === 'grantCasualty' && is(def, st.filter)) {
      if (st.first && this.histList('casts', { ctl: pl }).filter((r) => r.c && is(r.c, st.filter)).length > 1) continue; // this spell is already in the turn record
      out.push(st.n);
    }
    return out;
  }
  async payCasualty(pl, card, x = 0) {
    const paid = []; if (card.isCopy && !card.castCopy) return paid;
    for (const need of this.casualtyOf(pl, card.def)) {
      const cands = pl.battlefield.filter((c) => c !== card && this.isCreature(c) && this.power(c) >= (need === 'x' ? 0 : need));
      if (!cands.length) continue;
      // The AI gives up its least valuable creature, and only when the copy is worth more than the creature.
      const worth = (c) => (c.isToken ? 0 : c.def.cmc || 0) * 0.8 + this.power(c) + (c.isCommander ? 50 : 0);
      let pick = null;
      if (pl.isAI) { const best = [...cands].sort((a, b) => worth(a) - worth(b)).filter((c) => need !== 'x' || this.power(c) >= 2)[0]; if (best && worth(best) <= (card.def.cmc || 0) + x) pick = best; }
      else [pick] = await pl.ctrl.chooseCards(this, pl, { title: `Casualty ${need === 'x' ? 'X' : need}: sacrifice a creature${need === 'x' ? ' (X = its power)' : ` with power ${need} or greater`} to copy ${card.def.name}?`, cards: cands, min: 0, max: 1, purpose: 'sacrifice' }) || [];
      if (!pick) continue;
      paid.push(this.power(pick)); this.log(`${pl.name} sacrifices ${pick.def.name} (casualty).`); await this.sacrifice(pick);
    }
    return paid;
  }
  async cycle(pl, card, kind, costStr = null) {
    const cost = parseCost(costStr || (typeof card.def.kw?.[kind] === 'string' ? card.def.kw[kind] : '{2}'));
    // Cycling {X}{1}{U} (Shark Typhoon): choose X; "When you cycle ~, create an X/X …" uses it (v1.43).
    let x = 0;
    if (cost.X) { const mx = maxX(this, pl, cost); x = pl.isAI ? mx : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, card, mx)) ?? mx)); }
    const plan = planPayment(this, pl, cost, x); if (!plan) return false;
    await executePayment(this, pl, plan);
    this.log(`${pl.name} ${kind === 'cycling' ? 'cycles' : 'uses ' + kind + ' on'} ${card.def.name}.`);
    await this.moveCard(card, 'graveyard');
    if (kind === 'cycling') await this.draw(pl, 1);
    else if (kind === 'transmute') {
      const mv = card.def.cmc || 0; const cands = pl.library.filter((c) => (c.def.cmc || 0) === mv);
      if (cands.length) {
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Transmute: search for a card with mana value ${mv}`, cards: cands, min: 0, max: 1, purpose: 'tutor' });
        if (c) { this.remove(c); this.put(c, pl, 'hand'); this.log(`${pl.name} reveals ${c.def.name} and puts it into their hand.`); }
      }
      this.shuffleLibrary(pl);
    } else {
      const type = kind === 'basic landcycling' ? 'basic land' : kind === 'landcycling' ? 'land' : kind.replace(/cycling$/, '');
      const cands = pl.library.filter((c) => (type === 'basic land' ? c.def.isLand && c.def.supertypes.includes('basic') : type === 'land' ? c.def.isLand : c.def.subtypes.includes(type) || c.def.types.includes(type)));
      if (cands.length) {
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Search for a ${type} card`, cards: cands, min: 0, max: 1, purpose: 'ramp' });
        if (c) { this.remove(c); this.put(c, pl, 'hand'); this.log(`${pl.name} puts ${c.def.name} into their hand.`); }
      }
      this.shuffleLibrary(pl);
    }
    await this.fireTriggers('cycled', { subject: card, player: pl, x });
    return true;
  }

  // v1.144 (nightly): Cloudspire Captain — "crews Vehicles as though its power were 2 greater".
  // v1.146: the Vehicle can favour a pilot by name (Tyrannosaurus Zord and Red Ranger); only the face that is up counts.
  crewPower(c, vehicle = null) {
    const own = c.def.statics.filter((st) => st.kind === 'crewBonus').reduce((k, st) => k + st.n, 0);
    const pilot = (vehicle?.def.statics || []).filter((st) => st.kind === 'crewedByBonus' && st.name === c.def.name.toLowerCase()).reduce((k, st) => k + st.n, 0);
    return Math.max(0, this.power(c) + own + pilot);
  }
  // v1.149: a Vehicle that is already a creature is worth crewing only while a "becomes crewed" ability can still trigger this turn.
  crewPowersUp(v) {
    return v.def.triggers.some((t, i) => t.on?.some((o) => o.event === 'crewed') && !(t.oncePerTurn && this.onceUsed(`trig:${v.id}:${v.ts || 0}:${i}`)));
  }
  async crew(pl, vehicle, n) {
    const cands = pl.battlefield.filter((c) => c !== vehicle && this.isCreature(c) && !c.tapped);
    const picked = await pl.ctrl.chooseCards(this, pl, { title: `Crew ${vehicle.def.name}: tap creatures with total power ${n}+`, cards: cands, min: 1, max: cands.length, purpose: 'crew', need: n, vehicle });
    const power = picked.reduce((s2, c) => s2 + this.crewPower(c, vehicle), 0);
    if (power < n) { this.log(`Not enough power to crew ${vehicle.def.name}.`); return false; }
    for (const c of picked) c.tapped = true;
    this.th.crews.push({ v: vehicle.id, ids: picked.map((c) => c.id), names: picked.map((c) => c.def.name.toLowerCase()) }); // v1.115: "each creature that crewed it this turn"
    if (!this.isCreature(vehicle)) { vehicle.flags.animated = true; vehicle.flags.animatedEOT = true; }
    this.log(`${pl.name} crews ${vehicle.def.name}.`);
    await this.fireTriggers('crewed', { subject: vehicle, player: pl }); // v1.148
    this.io.update();
    return true;
  }

  async cascade(pl, card, limit = card.def.cmc - 1, toHand = false) {
    const exiled = [];
    let hit = null;
    while (pl.library.length) {
      const c = pl.library.pop(); exiled.push(c); c.zone = 'exile'; c.zoneOwner = pl;
      if (!c.def.isLand && c.def.cmc <= limit) { hit = c; break; }
    }
    this.log(`${card.def.name} cascades${hit ? ` into ${hit.def.name}` : ''}.`);
    let cast = false;
    if (hit && (!hit.def.spell || this.castHasTargets(pl, hit)) && (await pl.ctrl.yesNo(this, pl, `Cascade: cast ${hit.def.name} for free?`, hit))) {
      exiled.splice(exiled.indexOf(hit), 1);
      pl.exile.push(hit);
      cast = await this.castSpell(pl, hit, { free: true });
      if (!cast && hit.zone === 'exile') { this.remove(hit); exiled.push(hit); }
    }
    if (hit && !cast && toHand && exiled.includes(hit)) { exiled.splice(exiled.indexOf(hit), 1); hit.zone = null; this.put(hit, pl, 'hand'); this.log(`${pl.name} puts ${hit.def.name} into their hand.`); } // v1.162: Discover — cast it or keep it
    shuffle(exiled, this.rng);
    for (const c of exiled) { c.zone = 'library'; pl.library.unshift(c); }
    return hit;
  }

  // ---------- triggers ----------
  // event: etb, leaves, dies, toGy, attacks, youAttack, combatDamage, combatDamageOnce, cast, cycled,
  //        upkeep, drawstep, main1, combat, endstep, draw, gainLife.
  // ctx.player: the player the event is about (whose turn, who cast, who controls the subject).
  trigMatches(on, src, ev, ctx) {
    if (on.event !== ev && !(on.orCopy && on.event === 'cast' && ev === 'copySpell')) return false; // v1.135: magecraft also triggers on copies
    if (ev === 'combatDamage' && ctx.toPw && !on.orPw) return false; // v1.164
    if (ev === 'attackedN') return src.zone === 'battlefield' && ctx.defender === src.controller && ctx.amount >= on.min; // v1.166
    if (on.oppSpell && ctx.that === src.controller) return false; // v1.166: "a spell an opponent controls"
    if (ev === 'chapter') return ctx.subject === src && on.n.includes(ctx.chapter);
    if (on.nonartifact && ctx.subject && this.isType(ctx.subject, 'artifact')) return false;
    const subj = ctx.subject;
    if (src.wasFaceDown && src === subj && src.zone !== 'battlefield' && ['dies', 'leaves', 'toGy'].includes(ev)) return false; // v1.156
    // Boneyard Scourge: works only from its owner's graveyard; nothing else triggers from a graveyard.
    if (on.fromGy) { if (src.zone !== 'graveyard') return false; } else if (src.zone === 'graveyard' && subj !== src) return false;
    if (on.enchanted) return src.zone === 'battlefield' && !!ctx.defender && src.flags.enchantedPlayer === ctx.defender.id;
    if (on.enchantedP) return src.zone === 'battlefield' && !!ctx.player && src.flags.enchantedPlayer === ctx.player.id; // v1.114: "whenever enchanted player draws a card"
    if (on.countSubtype && !(this.combat?.attackers || []).some((a) => a.attacker.controller === src.controller && this.hasSubtype(a.attacker, on.countSubtype))) return false;
    // ---- v1.158: js/parts.js ----
    // "one or more artifact creatures you control deal combat damage to a player": one of the creatures that did it has to fit.
    if (ev === 'combatDamageOnce' && ctx.dealers && (on.subtype || on.alsoType || on.notSubtype || on.color || on.colorless || on.notColor || on.token || on.nontoken || on.legendary || on.isAll || on.traits || on.minPower != null || on.withKw) && !ctx.dealers.some((d) => this.trigMatches({ ...on, event: 'x' }, src, 'x', { subject: d, player: d.controller }))) return false;
    if (on.squad && !(src.flags?.squad > 0)) return false; // v1.159
    if (on.while && !this.condMet(src.zone === 'battlefield' ? src.controller : src.owner, on.while, src, 0, ctx)) return false;
    if (on.combatOnly && !ctx.combat) return false;
    if (on.noncombat && ctx.combat) return false;
    if (on.fromZone && ctx.from !== on.fromZone) return false;
    if (on.byOpp && !(ctx.by && ctx.by !== src.owner)) return false;
    if (on.n != null && ev === 'expend' && ctx.n !== on.n) return false;
    if (on.counterKind && ctx.kind !== on.counterKind) return false;
    if (on.srcCreature && !(subj && this.isCreature(subj))) return false;
    if (on.srcCtl) { const me = src.zone === 'battlefield' ? src.controller : src.owner; if (!ctx.srcCtl || (ctx.srcCtl === me) !== (on.srcCtl === 'you')) return false; }
    if (on.subjCtl && (subj?.controller === src.controller) !== (on.subjCtl === 'you')) return false;
    if (on.atkWith && (this.combat?.attackers || []).filter((a) => this.trigMatches({ ...on.atkWith, event: 'x' }, src, 'x', { subject: a.attacker, player: a.attacker.controller })).length < on.atkMin) return false;
    if (subj && (on.ToughMin != null || on.ToughMax != null)) { const v = subj.zone === 'battlefield' ? this.toughness(subj) : subj.lastToughness ?? (parseInt(subj.def.toughness, 10) || 0); if (v < (on.ToughMin ?? -99) || v > (on.ToughMax ?? 999)) return false; }
    if (subj && ((on.MvMin != null && (subj.def.cmc || 0) < on.MvMin) || (on.MvMax != null && (subj.def.cmc || 0) > on.MvMax))) return false;
    if (on.isState && !(subj && on.isState.some((w) => (subj.zone === 'battlefield' ? this.permIs(subj, { is: w }) : !!subj.lastIs?.includes(w))))) return false;
    if (on.fromHand && !ctx.fromHand) return false;
    if (on.toZone && ctx.toZone !== on.toZone) return false;
    // v1.110 (Captain America deck): "your commander", first damage / first tap this turn, attacking with N or more.
    if (on.commander && !(subj?.isCommander && subj.owner === (src.zone === 'battlefield' ? src.controller : src.owner))) return false;
    if (on.firstTime && !ctx.first) return false;
    // ---- v1.115: turn-record triggers ----
    if (on.nth != null && ev === 'draw' && ctx.nth !== on.nth) return false;
    if (on.nth != null && ev === 'cast') { const h = this.th.casts; const upto = ctx.castRec ? h.slice(0, h.indexOf(ctx.castRec) + 1) : h; if (upto.filter((r) => r.p === ctx.player?.index && this.castFilterMatches(on.castFilter, { def: r.c })).length !== on.nth) return false; }
    if (on.firstTurn && ev === 'discarded') { const r = this.th.toGy.find((z) => z.from === 'hand' && z.owner === ctx.player?.index && (!on.cardIs || on.cardIs.every((w) => this.histMatch(z.c, w)))); if (!r || r.c.id !== subj?.id) return false; }
    if (on.firstAttack && this.th.attacks.filter((r) => r.ids.includes(src.id)).length !== 1) return false;
    if (on.dmgBySelf) { const r = [...this.th.left].reverse().find((z) => z.c.id === subj?.id); if (!r || !r.dmgBy.includes(src.id)) return false; }
    if (on.alone && (this.combat?.attackers || []).length !== 1) return false; // v1.114: attacks alone
    if (ev === 'dieRolled' && ((on.minRoll != null && ctx.n < on.minRoll) || (on.maxRoll != null && ctx.n > on.maxRoll) || (on.perInstruction && !ctx.firstOfRoll))) return false; // v1.114
    if (on.n != null && ev === 'nthCounter' && ctx.n !== on.n) return false;
    if (on.enteredTapped && !subj?.tapped) return false; // v1.170
    if (on.defOpp && !(ctx.defender && this.opponents(src.controller).includes(ctx.defender))) return false; // v1.171: Gahiji
    if (on.exploreLand != null && ctx.land !== on.exploreLand) return false; // v1.171
    if (on.hasTargets && !this.spellTargetCount(subj)) return false; // v1.170
    if (on.artOrCre && !(subj && (this.isCreature(subj) || this.isType(subj, 'artifact')))) return false;
    if (on.hadP1p1 && !(subj?.lastCounters?.p1p1 > 0)) return false;
    if (on.ownYours && subj?.owner !== (src.zone === 'battlefield' ? src.controller : src.owner)) return false; // v1.170
    if (on.wasMonarch && this.th.monarch !== (src.controller || src.owner)?.index) return false; // v1.170
    if (on.putWith && !(subj && src.flags?.putId === subj.id)) return false; // v1.169
    if (on.byChosen && ctx.player?.id !== src.flags?.chosenPlayer) return false; // v1.168
    if (on.colored && !(subj?.def?.colors || []).length) return false; // v1.167
    if (on.maxAttackers && (this.combat?.attackers || []).filter((a) => a.attacker.controller === ctx.player).length > on.maxAttackers) return false;
    if (on.minAttackers && (this.combat?.attackers || []).filter((a) => a.attacker.controller === ctx.player).length < on.minAttackers) return false;
    if (on.yourTurn && this.activePlayer() !== (src.zone === 'battlefield' ? src.controller : src.owner)) return false;
    if (on.firstTap && ctx.tapN !== 1) return false;
    if (on.notDrawStepFirst && ctx.drawStepFirst) return false; // Orcish Bowmasters (v1.122)
    if (on.attachedCtl && !(src.attachedTo && ctx.player === src.attachedTo.controller)) return false; // Cursed Land (v1.123)
    if (on.notMana && ctx.mana) return false; // Runic Armasaur (v1.128)
    if (on.creatureOrLand && !(subj && (this.isCreature(subj) || this.isLand(subj)))) return false;
    if (on.mvEqCounters && (subj?.def?.cmc || 0) !== ((src.counters || {})[on.mvEqCounters] || 0)) return false; // Chalice of the Void (v1.122)
    if (on.castKw && !(subj?.def?.keywords?.has(on.castKw) || subj?.def?.kw?.[on.castKw] != null || (on.castKw === 'cascade' && /\bcascade\b/i.test(String(subj?.def?.sf?.keywords || ''))))) return false; // v1.154
    // ---- v1.155: what the cast spell targets, and where it was cast from ----
    if (on.castAt) { const it = this.stack.find((q) => q.card === subj); const ts = [...(it?.chosen?.targets || []).flat().filter((z) => z?.kind === 'perm').map((z) => z.perm), ...(it?.attachTo ? [it.attachTo.perm || it.attachTo] : [])].filter((q) => q?.def);
      if (!ts.some((q) => (on.castAt === 'self' ? q === src : on.castAt === 'creature' ? this.isCreature(q) : on.castAt === 'permanent' ? true : on.castAt === 'theirCreature' ? this.isCreature(q) && q.controller !== (src.controller || src.owner) : q.controller === (src.controller || src.owner) && (on.castAt === 'yourPermanent' || this.isCreature(q))))) return false; }
    if (on.castAtOnly) { const it = this.stack.find((q) => q.card === subj); if (new Set((it?.chosen?.targets || []).flat().map((z) => z?.perm || z?.player || z)).size !== 1) return false; }
    if (on.castFrom && ctx.castRec?.from !== on.castFrom) return false;
    if (on.castChosenColor && !(src.flags.chosenColor && this.colorsOf(subj).includes(src.flags.chosenColor))) return false;
    if (on.notFromHand && ctx.fromHand) return false;
    if (on.castAdventure && !(subj?.def?.adventure || /adventure/i.test(`${subj?.def?.sf?.layout || ''} ${(subj?.def?.sf?.card_faces || []).map((z) => z.type_line).join(' ')}`))) return false;
    if (on.castX && !/\{X\}/i.test(subj?.def?.sf?.mana_cost || subj?.def?.manaCostStr || '')) return false;
    if (on.castPow != null && (parseInt(subj?.def?.power, 10) || 0) < on.castPow) return false;
    if (on.notFirstCast && this.th.casts.filter((r) => r.p === ctx.player?.index).length < 2) return false;
    if (on.notFromBf && ctx.from === 'battlefield') return false; // v1.154: Syr Konrad
    if (ev === 'nthCounter' && (on.kind || 'p1p1') !== (ctx.kind || 'p1p1')) return false; // v1.154: Midnight Clock
    if (on.needSubj && !subj) return false; // v1.154: Call of the Ring (a Ring-bearer was chosen)
    if (on.legendary && !(subj && this.isLegend(subj))) return false; // v1.154: Thranduil
    if (on.anyCommander && !subj?.isCommander) return false; // v1.154: "a commander you control"
    if (on.noManaSpent && (this.stack.find((it) => it.card === subj)?.spent || [1]).length) return false; // Vexing Bauble (v1.122)
    if (on.notSubtype && subj && this.hasSubtype(subj, on.notSubtype)) return false;
    // v1.112: "deals damage to an opponent", "attacks one of your opponents", "with a -1/-1 counter on it", "discard a creature card".
    if (on.toOpp && (!ctx.that || ctx.that === (src.zone === 'battlefield' ? src.controller : src.owner) || !this.opponents(src.controller || src.owner).includes(ctx.that))) return false;
    if (on.attacksOpp && !(ctx.defender && this.opponents(src.controller || src.owner).includes(ctx.defender))) return false;
    if (on.withM1M1 && !(((subj?.zone === 'battlefield' ? subj.counters : subj?.lastCounters) || {}).m1m1 > 0)) return false;
    if (on.cardIs && !(subj && on.cardIs.every((w) => (w.startsWith('non') ? !subj.def.types.includes(w.slice(3)) : subj.def.types.includes(w))))) return false;
    if (on.thatKw && !(ctx.that?.def && this.hasKw(ctx.that, on.thatKw))) return false; // v1.129: Ezuri's Archers
    if (on.self) return subj === src;
    if (on.ownerYou && subj?.owner !== (src.zone === 'battlefield' ? src.controller : src.owner)) return false; // v1.164: "put into your graveyard"
    if (on.ownerOther && (!subj || subj.owner === (src.zone === 'battlefield' ? src.controller : src.owner))) return false;
    if (on.attached) return !!subj && (ctx.attachments ? ctx.attachments.includes(src) : src.attachedTo === subj);
    if (subj === src && src.zone !== 'battlefield' && !on.includeSelf) return false;
    const ref = ctx.player; const ctl = src.zone === 'battlefield' ? src.controller : src.owner;
    if (on.scope === 'you' && ref !== ctl) return false;
    if (on.scope === 'opponent' && (!ref || ref === ctl)) return false;
    if (on.attacksYou && ctx.defender !== src.controller) return false;
    if (on.nth && ev !== 'cast' && ctx.nth !== on.nth) return false; // (cast: the nth matching spell, checked above from the turn record)
    if (on.atPlayer && (this.combat?.attackers || []).find((a) => a.attacker === src)?.pw) return false;
    if (subj && ev !== 'cast') {
      if (on.other && subj === src && !on.includeSelf) return false;
      if (on.types?.length && !on.types.some((t) => (t === 'permanent' ? true : t === 'nonland' ? !subj.def.isLand : t === 'creature' ? subj.def.isCreature || this.isCreature(subj) : subj.def.types.includes(t)))) return false;
      if (on.subtype && !this.hasSubtype(subj, on.subtype)) return false;
      if (on.colorless && this.colorsOf(subj).length) return false;
      const isNow = (w) => (subj.zone === 'battlefield' ? this.permIs(subj, { is: w }) : !!subj.lastIs?.includes(w));
      if (on.isAll && !on.isAll.every(isNow)) return false; // v1.158: "an enchanted creature", "a goaded creature"
      if (on.pt && !(this.isCreature(subj) && this.power(subj) === on.pt[0] && this.toughness(subj) === on.pt[1])) return false;
      if (on.alsoType && !on.alsoType.every((w) => this.isType(subj, w))) return false;
      if (on.notColor && this.colorsOf(subj).includes(on.notColor)) return false;
      if (on.traits && !on.traits.every((w) => (w === 'multicolored' ? this.colorsOf(subj).length > 1 : w === 'nonlegendary' ? !this.isLegend(subj) : w === 'nonbasic' ? !subj.def.supertypes?.includes('basic') : w === 'nonland' ? !this.isLand(subj) : w === 'nonartifact' ? !this.isType(subj, 'artifact') : w === 'noncreature' ? !this.isCreature(subj) : true))) return false;
      if (on.snow && !subj.def.supertypes?.includes('snow')) return false; // v1.158
      if (on.historic && !this.cardMatchesText(subj.def, 'historic')) return false;
      if (on.color && !this.colorsOf(subj).includes(on.color)) return false;
      if (on.nontoken && subj.isToken) return false;
      if (on.token && !subj.isToken) return false;
      if (on.minPower != null && (subj.zone === 'battlefield' ? this.power(subj) : subj.lastPower ?? (parseInt(subj.def.power, 10) || 0)) < on.minPower) return false;
      if (on.maxPower != null && (subj.zone === 'battlefield' ? this.power(subj) : subj.lastPower ?? (parseInt(subj.def.power, 10) || 0)) > on.maxPower) return false;
      const cts = subj.zone === 'battlefield' ? subj.counters : subj.lastCounters || subj.counters;
      if (on.withCounter && !Object.values(cts || {}).some((k) => k > 0)) return false;
      if (on.withP1P1 && !((cts || {}).p1p1 > 0)) return false;
      if (on.modified && !(subj.zone === 'battlefield' ? this.isModified(subj) : subj.lastIs?.includes('modified'))) return false;
      if (on.toOpponent && (!ctx.that || ctx.that === src.controller)) return false;
      if (on.withKw && !this.hasKw(subj, on.withKw)) return false;
      if (on.chosenOf && !(src.flags.chosenType && this.hasSubtype(subj, src.flags.chosenType))) return false;
    }
    if ((ev === 'cast' || ev === 'copySpell') && on.castFilter && !this.castFilterMatches(on.castFilter, subj)) return false;
    if (ev === 'cast' && on.castMvMin != null && (subj?.def?.cmc || 0) < on.castMvMin) return false;
    if (ev === 'cast' && on.castMvMax != null && (subj?.def?.cmc || 0) > on.castMvMax) return false;
    if (ev === 'cast' && on.castFromGy && !ctx.fromGy) return false;
    if (ev === 'cast' && on.castChosen && !(src.flags.chosenType && this.defHasSubtype(subj.def, src.flags.chosenType, subj.controller || subj.owner))) return false;
    if (ev === 'cast' && on.oppTurn && this.activePlayer() === src.controller) return false;
    if (ev === 'cast' && on.myTurn && this.activePlayer() !== src.controller) return false;
    // "your first [instant or sorcery] spell each turn": the first spell of that kind this turn (v1.115: counts only matching spells).
    if (ev === 'cast' && on.firstEachTurn && this.histList('casts', { ctl: ctx.player }).filter((r) => this.castFilterMatches(on.castFilter, { def: r.c }) && (!on.castX || r.x)).length !== 1) return false;
    return true;
  }

  hasSubtype(c, sub) {
    if (sub.includes('|')) return sub.split('|').some((x) => this.hasSubtype(c, x)); // "Mutant, Ninja, or Turtle"
    sub = sub.toLowerCase().replace(/s$/, '');
    if (c.flags?.typeSet?.turn === this.turn && c.zone === 'battlefield' && this.isCreature(c)) return sub === c.flags.typeSet.sub.replace(/s$/, ''); // v1.129: Mistform (only the chosen creature type)
    if (c.flags?.landTypeEot?.turn === this.turn && c.zone === 'battlefield' && ['plains', 'plain', 'island', 'swamp', 'mountain', 'forest'].includes(sub)) return c.flags.landTypeEot.sub.replace(/s$/, '') === sub.replace(/s$/, ''); // v1.129: Jinx
    if (this.reconfigured(c)) return sub === 'equipment'; // v1.160
    if (this.waiting(c)) return false;
    if (c.flags?.addSubtypes?.includes(sub)) return true;
    if (sub === 'island' && c.flags?.flooded && c.counters?.flood > 0 && c.zone === 'battlefield') return true; // v1.171: Xolatoyac
    if (sub === 'elemental' && this.belloRule(c)) return true; // v1.170
    if (sub === 'food' && c.zone === 'battlefield' && c.controller && c.def.types.includes('artifact') && this.activePlayer() === c.controller && c.controller.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'artifactsFood'))) return true; // v1.170: Gourmand's Talent
    if (c.flags?.eotSubtypes?.[sub] === this.turn) return true;
    if (c.zone === 'battlefield' && this.allPerms().some((a) => a.attachedTo === c && a.def.statics.some((st) => st.addSub?.includes(sub)))) return true; // v1.114: "is a Knight in addition to its other types"
    if (c.flags?.imprinted && c.def.statics.some((st) => st.kind === 'duplicant') && (c.flags.imprinted.subtypes || []).includes(sub)) return true;
    if (c.def.subtypes.includes(sub) || c.def.subtypes.includes(sub + 's') || (c.def.isCreature && c.def.keywords?.has('changeling')) || !!c.temp?.some((t) => t.keywords?.includes('changeling'))) return true;
    if (c.def.isLand && c.zone === 'battlefield' && this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'allLandsType' && st.sub === sub))) return true;
    if (c.zone === 'battlefield' && c.controller && c.controller.battlefield.some((r) => r !== c && r.def.statics.some((st) => st.kind === 'groupBase' && st.addSub === sub)) && this.isCreature(c)) return true; // Graaz
    if (!c.def.isCreature && !c.def.subtypes.includes('sliver')) return false;
    if (c.flags?.chosenType === sub && c.def.statics.some((st) => st.kind === 'selfChosenType')) return true;
    const who = c.zone === 'battlefield' ? c.controller : c.owner;
    if (c.def.isCreature && this.everyCreatureType(c.zone === 'stack' ? c.controller || who : who, c.zone === 'battlefield')) return true;
    if (who && (c.def.subtypes.includes('sliver') || !c.isToken)) for (const r of who.battlefield) if (r.flags?.chosenType === sub && r.def.statics.some((st) => st.kind === 'typeAdd')) return true;
    return false;
  }

  // v1.164: emblems with triggered abilities listen from the command zone (one small stand-in card for each emblem).
  emblemCards() {
    const out = [];
    for (const q of this.alive) (q.emblems || []).forEach((em, i) => {
      if (em.kind !== 'trig' || (em.turn != null && em.turn !== this.turn)) return; const name = em.from ? `${em.from} emblem` : 'Emblem'; const d = emblemDef(em.text, name); if (!d) return;
      const k = `${q.index}:${i}`; const c = (this._emCards ||= {})[k];
      if (c) c.vs = em.vs; out.push(c && c.def === d && c.owner === q ? c : (this._emCards[k] = { id: `em${k}`, def: d, owner: q, controller: q, zone: 'emblem', flags: {}, counters: {}, temp: [], ts: 0, vs: em.vs }));
    });
    return out;
  }
  async fireTriggers(event, ctx) {
    if (this.over) return;
    // v1.144 (nightly): Torpor Orb, Hushwing Gryff — "Creatures entering don't cause abilities to trigger."
    if (event === 'etb' && ctx?.subject && this.isCreature(ctx.subject) && this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'noCreatureEtbTriggers'))) { this.log(`${ctx.subject.def.name} entering doesn't trigger abilities.`); return; }
    if (this.triggerDepth > (this.loop ? LOOP_CAP * 6 : 8)) { if (this.loop && !this.loop.stopped) await this.loopLimit(); return; }
    if (ctx.batch == null && this.effSeq != null) ctx = { ...ctx, batch: `e${this.effSeq}` }; // v1.158
    const cause = ctx.cause !== undefined ? ctx.cause : this.curCause || null;
    const list = [];
    const srcs = [...this.allPerms(), ...this.emblemCards()];
    if (ctx.subject && ctx.subject.zone !== 'battlefield' && ['dies', 'leaves', 'toGy', 'cast', 'cycled', 'plotted', 'sacrificed', 'discarded', 'exploited', 'emergeSac', 'destroyedByOpp'].includes(event)) srcs.push(ctx.subject);
    for (const q of this.alive) for (const c of q.command || []) if (c !== ctx.subject && c.def.triggers?.some((t) => t.on?.some((o) => o.eminence && o.event === event))) srcs.push(c); // v1.170: Eminence
    for (const q of this.alive) for (const c of q.graveyard) if (c !== ctx.subject && c.def.triggers.some((t) => t.on?.some((o) => o.fromGy && o.event === event))) srcs.push(c);
    // Abilities granted by Auras and Equipment ("Enchanted creature has 'Whenever this creature attacks…'").
    const granted = new Map();
    for (const a of srcs) if (a.attachedTo) for (const s of a.def.statics) if (s.grant) { if (!granted.has(a.attachedTo)) granted.set(a.attachedTo, []); granted.get(a.attachedTo).push(s.grant); }
    for (const src of srcs) {
      if (src.temp?.some((t) => t.keywords?.includes('noabilities'))) continue;
      const tdef = src === ctx.subject && src.zone !== 'battlefield' && src.lastLeftDef && ['dies', 'leaves', 'toGy', 'sacrificed'].includes(event) ? src.lastLeftDef : src.def; // v1.162
      let trs = granted.has(src) ? tdef.triggers.concat(granted.get(src)) : tdef.triggers;
      if (src.zone === 'battlefield') { const gg = this.grantsFor(src); if (gg.length) trs = trs.concat(gg.flatMap((x) => x.triggers)); }
      // Triggered keywords GIVEN by another permanent ("Other creatures you control have evolve", Tyranid Prime;
      // "… have melee", Skyhunter Strike Force): the creature gets the keyword's trigger unless its own text has it.
      if (src.zone === 'battlefield' && GRANTED_KW_TRIGGERS[event]) for (const kw of GRANTED_KW_TRIGGERS[event]) {
        if (!this.hasKw(src, kw) || new RegExp(`(^|\\n|, )${kw}\\b`, 'i').test(src.def.oracle || '')) continue;
        const kt = keywordTrigger(kw); if (kt) trs = trs.concat(kt);
      }
      if (event === 'leaves' && src === ctx.subject && src.zone === 'graveyard' && src.lastParagon) trs = trs.concat(PARAGON_DIES); // v1.169
      if (event === 'dies' && src === ctx.subject && src.lastBlitzed) trs = trs.concat(BLITZ_DIES); // v1.161
      if (src.flags.permTrigs?.length) trs = trs.concat(src.flags.permTrigs); else if (src === ctx.subject && src.lastPermTrigs?.length && ['dies', 'leaves', 'toGy'].includes(event)) trs = trs.concat(src.lastPermTrigs); // v1.170
      if (src.flags.eotTrigs?.length) { src.flags.eotTrigs = src.flags.eotTrigs.filter((x) => x.turn === this.turn && (!x.combat || this.combat)); trs = trs.concat(src.flags.eotTrigs.map((x) => x.t)); }
      for (const t of trs) {
        if (!t.on || (src.vs != null && ctx.that?.index !== src.vs)) continue;
        const hit = t.on.find((on) => (src.zone !== 'command' || on.eminence) && this.trigMatches(on, src, event, ctx));
        if (hit) {
          // v1.158: "one or more …" — once for a whole group of events that happen together (one per player involved).
          if (hit.batch && ctx.batch != null) { const bk = `${src.id}|${t.text || src.def.triggers.indexOf(t)}|${ctx.batch}|${ctx.player?.index}`; if ((this.batchSeen ||= new Set()).has(bk)) continue; if (this.batchSeen.size > 500) this.batchSeen.clear(); this.batchSeen.add(bk); }
          const who = src.zone === 'battlefield' || src.zone === 'emblem' ? src.controller : (src.zone === 'graveyard' || src.zone === 'command') && src !== ctx.subject ? src.owner : (ctx.player || src.owner);
          list.push([src, t, who]);
          if (ctx.amount > 1 && t.on.some((o) => o.each && o.event === event)) for (let i = 1; i < Math.min(ctx.amount, 20); i++) list.push([src, t, who]); // Fathom Mage: once per counter
          // Krang: abilities triggered by drawing trigger an additional time.
          if ((event === 'cast' || event === 'copySpell') && src.zone === 'battlefield' && ctx.player === who && ctx.subject?.def?.types.some((ty) => ty === 'instant' || ty === 'sorcery')) for (const k of who.battlefield) for (const st of k.def.statics) if (st.kind === 'spellTriggersTwice') list.push([src, t, who]); // v1.166: Veyran
          if (event === 'draw' && src.zone === 'battlefield' && who.battlefield.some((k) => k.def.statics.some((st) => st.kind === 'drawTriggersTwice'))) list.push([src, t, who]);
          // v1.154: Echoes of Eternity (a colorless spell you control or another colorless permanent you control); Cloud, Midgar
          // Mercenary (while equipped: his own abilities and those of Equipment attached to him).
          for (const k of who.battlefield) for (const st of k.def.statics) {
            if (st.kind === 'dealtTwice' && ['dealtDamage', 'damageToCreature'].includes(event) && ctx.subject && src.zone === 'battlefield' && src.controller === who && ctx.subject.controller === who && this.isCreature(ctx.subject)) list.push([src, t, who]); // v1.169: Wayta
            if (st.kind === 'attackTwice' && ['attacks', 'youAttack', 'attackedN', 'playerAttacked'].includes(event) && src.zone === 'battlefield' && src.controller === who) list.push([src, t, who]); // Windcrag Siege
            if (st.kind === 'chosenTwice' && src !== k && src.zone === 'battlefield' && src.controller === who && this.isCreature(src) && k.flags.chosenType && this.hasSubtype(src, k.flags.chosenType)) list.push([src, t, who]); // v1.168: Roaming Throne
            if (st.kind === 'colorlessTwice' && src !== k && !this.colorsOf(src).length && ((src.zone === 'battlefield' && src.controller === who) || (event === 'cast' && src === ctx.subject))) list.push([src, t, who]);
            if (st.kind === 'equippedTwice' && src.zone === 'battlefield' && this.allPerms().some((a) => a.attachedTo === k && a.def.subtypes.includes('equipment')) && (src === k || (src.attachedTo === k && src.def.subtypes.includes('equipment')))) list.push([src, t, who]);
          }
          // Panharmonicon (v1.71): an artifact or creature entering makes your permanents' triggers trigger an additional time.
          if (event === 'etb' && src.zone === 'battlefield' && ctx.subject && who === src.controller) for (const k of who.battlefield) for (const st of k.def.statics) if (st.kind === 'etbTriggersTwice' && (!st.types.length || st.types.some((ty) => (ty === 'creature' ? this.isCreature(ctx.subject) : ctx.subject.def.types.includes(ty))))) list.push([src, t, who]);
        }
      }
    }
    // Monarch: draw at the beginning of the monarch's end step.
    if (event === 'endstep' && this.monarch === ctx.player && !ctx.player.lost) { await this.draw(ctx.player, 1); this.log(`${ctx.player.name} draws a card (monarch).`); }
    if (!list.length) return;
    // v1.161: Ulalek copies the other abilities you control that are waiting: it goes first, and the rest of the list can grow.
    const isUl = ([, t]) => (t.effects || []).some((e) => e.type === 'copyAllMine'); if (list.some(isUl)) list.sort((a, b) => isUl(b) - isUl(a));
    this.triggerDepth++; const outerWait = this.trigWait;
    try {
      for (let li = 0; li < list.length; li++) { const [src, t, pl] = list[li]; this.trigWait = { list, li };
        if (pl.lost || this.over) continue;
        if (t.duringAttackers && this.combat?.step !== 'attackers') continue; // Misleading Signpost: only triggers in the declare attackers step
        // "This ability triggers only once each turn" (603.2h-style limit): one use per ability of this object per turn (v1.115: the turn record, per ability).
        if (t.oncePerTurn) { const ti = src.def.triggers.indexOf(t); const ok = `trig:${src.id}:${src.ts || 0}:${ti >= 0 ? ti : t.text || 'g'}`; if (this.onceUsed(ok)) continue; this.markOnce(ok); }
        // Infinite combo safety: a trigger caused (through other triggers) by itself is a loop.
        const key = `${src.id}|${t.text || src.def.triggers.indexOf(t)}`;
        const node = { key, parent: cause, name: src.def.name, lives: this.players.map((q) => q.life), board: this.players.map((q) => q.battlefield.length + q.hand.length) };
        const inLoop = this.loop && this.loop.keys.has(key);
        if (inLoop) { if (!(await this.loopStep(key, pl))) continue; }
        else if (!t.isCopy && !this.loop && this.repeats(node) >= 2) { if (!(await this.startLoop(node, pl))) continue; }
        const doKey = t.doOnce ? `do:${src.id}:${src.ts || 0}:${t.text || src.def.triggers.indexOf(t)}` : null; // v1.154: "Do this only once each turn." — used up only when you do it
        if (doKey && this.onceUsed(doKey)) continue;
        if (t.optional && !inLoop && !(await pl.ctrl.yesNo(this, pl, `Use ${src.def.name}'s trigger? ${t.text}`, src))) continue;
        if (doKey) this.markOnce(doKey);
        const prevT = inLoop ? this.loop.targets.get(key) : null;
        const chosen = prevT && prevT.targets.every((ts) => (ts || []).every((z) => this.targetStillLegal(z))) ? prevT : await (async () => { const o2 = this.trigSubject; this.trigSubject = ctx.subject; try { return await this.chooseForEffects(pl, t.effects, src, 0, ctx.that || null); } finally { this.trigSubject = o2; } })();
        if (!chosen) { if (t.effects.length) this.log(`${src.def.name}'s trigger has no legal targets.`); continue; }
        if (this.loop?.keys.has(key)) this.loop.targets.set(key, chosen);
        if (!(await this.payTargetTax(pl, chosen, src))) continue;
        this.log(`${src.def.name} triggers${this.describeTargets(chosen.targets)}.`, 'trigger');
        await this.targetEvents(pl, chosen);
        if (!t.isCopy && !this.loop?.keys.has(key) && (await this.abilityWindow(pl, src, chosen, true)).countered) continue;
        const extra = this.copyNext || 0; this.copyNext = 0; if (extra) for (let i = 0; i < extra; i++) list.splice(li + 1, 0, [src, { ...t, optional: false, oncePerTurn: false, isCopy: true }, pl]); // v1.166: Strionic Resonator
        const outer = this.curCause; this.curCause = node; this.curBatch = null;
        const rk = `res:${src.id}:${src.ts || 0}:${t.text || src.def.triggers.indexOf(t)}`; const resN = this.bumpResolved(rk); // v1.158: "the second time this ability has resolved this turn"
        try {
        await this.runEffects(chosen.effects, { source: src, controller: pl, targets: chosen.targets, victim: ctx.victim, that: ctx.that || ctx.player, subject: ctx.subject, amount: ctx.amount, dealers: ctx.dealers, x: ctx.x ?? (src === ctx.subject && src.flags?.xPaid ? src.flags.xPaid : undefined), trigOn: t.on, ...(t.useThat && ctx.that?.def && ctx.that.zone === 'battlefield' ? { prevPerm: ctx.that } : {}), resN, spentN: ctx.spentN, ctxPlayer: ctx.player, kind: ctx.kind, blockers: ctx.blockers });
        // In a detected loop, the manual part is shown once, not on every repeat (v1.43).
        if (t.unhandled.length && !(inLoop && (this.loop.assisted ||= new Set()).has(key))) { if (inLoop) this.loop.assisted.add(key); await this.assist(pl, src, t.unhandled, 'trigger'); }
        } finally { this.curCause = outer; }
      }
    } finally { this.trigWait = outerWait; this.triggerDepth--; if (!this.triggerDepth && !this._flushing) this.endLoop(); }
  }

  // ---------- infinite combo safety ----------
  // How many times this trigger already appears in the chain of triggers that caused it.
  repeats(node) {
    let k = 0; let n = node.parent;
    for (let i = 0; n && i < 60; i++, n = n.parent) if (n.key === node.key) k++;
    return k;
  }
  // A loop was found: ask the player who controls it how many more times it should repeat (a number or ∞).
  async startLoop(node, pl) {
    // The loop: this trigger back to its last appearance in the chain that caused it.
    const ring = []; let prev = null;
    for (let n = node.parent, i = 0; n && i < 60; n = n.parent, i++) { if (n.key === node.key) { prev = n; break; } ring.unshift(n); }
    const keys = new Set([node.key, ...ring.map((x) => x.key)]);
    const names = [...new Set([node.name, ...ring.map((x) => x.name)])];
    const before = prev?.lives || node.lives; const now = this.players.map((q) => q.life);
    const bBefore = prev?.board || node.board;
    const info = { names, owner: pl, delta: now.map((v, i) => v - before[i]), cards: this.players.map((q, i) => q.battlefield.length + q.hand.length - bBefore[i]), players: this.players };
    let n = pl.ctrl?.chooseLoop ? await pl.ctrl.chooseLoop(this, pl, info) : this.aiLoopChoice(pl, info);
    n = n === Infinity || n === 'inf' ? Infinity : Math.max(0, Math.floor(+n || 0));
    this.loop = { keys, anchor: node.key, left: n, iter: 0, owner: pl, names, targets: new Map(), prev: now, stopped: false };
    this.log(`Infinite combo: ${names.length > 1 ? `${names.join(' ↔ ')} keep triggering each other` : `${names[0]} keeps triggering itself`}. ${pl.name} ${n === 0 ? 'stops it' : `repeats it ${n === Infinity ? '∞' : n} more time${n === 1 ? '' : 's'}`}.`, 'big');
    if (n === 0) { this.loop.stopped = true; return false; }
    return this.loopStep(node.key, pl);
  }
  // The AI repeats a loop forever when it helps it (it gains life or its opponents lose it) and stops one that hurts it.
  aiLoopChoice(pl, info) {
    const mine = info.delta[pl.index] || 0;
    const opps = this.opponents(pl); const theirs = opps.length ? sum(opps, (o) => info.delta[o.index] || 0) / opps.length : 0;
    const cardsMine = info.cards?.[pl.index] || 0; const cardsTheirs = opps.length ? sum(opps, (o) => info.cards?.[o.index] || 0) / opps.length : 0;
    const score = mine - theirs + 2 * (cardsMine - cardsTheirs);
    return score > 0 ? Infinity : score < 0 ? 0 : 5;
  }
  // One more trigger inside a running loop. Returns false when the loop is over and this trigger is skipped.
  async loopStep(key, pl) {
    const L = this.loop;
    if (L.stopped) return false;
    if (key !== L.anchor) return true;
    L.iter++;
    if (L.iter > 2) this.quiet = true; // don't flood the log
    if (L.left !== Infinity && L.iter > L.left) { this.stopLoop(`The combo stops after ${L.left} more time${L.left === 1 ? '' : 's'}.`); return false; }
    if (L.left === Infinity) {
      await this.checkSBA();
      if (this.over || L.owner.lost) { this.stopLoop(); return false; }
      if (L.iter >= LOOP_CAP) { await this.loopLimit(); return false; }
    }
    L.prev = this.players.map((q) => q.life);
    return true;
  }
  // A loop chosen as ∞ that hasn't ended by itself: finish it — anyone losing life each time drops to 0, anyone gaining has ∞ life.
  async loopLimit() {
    const L = this.loop; if (!L || L.stopped) return;
    const out = [];
    if (L.left === Infinity) {
      for (const q of this.alive) {
        const d = q.life - (L.prev[q.index] ?? q.life);
        if (d < 0) { this.credit(q, { controller: L.owner }, q.life); q.life = 0; out.push(`${q.name} loses all their life`); }
        else if (d > 0) { q.life = INF_LIFE; out.push(`${q.name} has ∞ life`); }
      }
    }
    this.stopLoop(`The infinite combo is played out after ${L.iter} repeats${out.length ? `: ${out.join(', ')}` : ''}.`);
    await this.checkSBA();
  }
  stopLoop(msg) {
    if (!this.loop) return;
    this.loop.stopped = true; // stays quiet until the whole chain has unwound (endLoop)
    const n = this.loop.iter;
    if (msg || n > 2) this.log(`${msg || `The combo ends after ${n} repeat${n === 1 ? '' : 's'}.`} Life: ${this.players.map((q) => `${q.name} ${q.lost ? 'out' : q.life >= INF_LIFE ? '∞' : q.life}`).join(', ')}.`, 'big');
  }
  endLoop() { if (this.loop) { if (!this.loop.stopped) this.stopLoop(); this.loop = null; } this.quiet = false; }

  castFilterMatches(f, card) {
    if (!f) return true;
    const d = card.def; f = f.toLowerCase().trim();
    // "an Adventure or Dragon spell", "instant or sorcery", "artifact, creature, or enchantment": any one of them.
    const parts = f.split(/,? or |, | and /).map((x) => x.trim()).filter(Boolean);
    if (parts.length > 1) return parts.some((x) => this.castFilterMatches(x, card));
    // Every word has to fit: "Dragon creature" = a Dragon AND a creature; "multicolored instant".
    const COL = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
    const TYPES = ['creature', 'artifact', 'enchantment', 'instant', 'sorcery', 'planeswalker', 'land', 'battle', 'kindred', 'tribal'];
    const one = (w) => {
      if (w === 'spell' || w === 'spells' || w === 'a' || w === 'an' || w === 'other') return true;
      if (w === 'outlaw') return ['assassin', 'mercenary', 'pirate', 'rogue', 'warlock'].some((x) => this.defHasSubtype(d, x));
      if (w.startsWith('non') && w.length > 3) return !one(w.slice(3));
      if (w === 'creature') return !!d.isCreature;
      if (TYPES.includes(w)) return d.types.includes(w);
      if (w === 'legendary') return !!d.isLegendary;
      if (w === 'historic') return !!d.isLegendary || d.types.includes('artifact') || d.subtypes.includes('saga');
      if (w === 'permanent') return !!d.isPermanentCard;
      if (w === 'colorless') return !(d.colors || []).length;
      if (w === 'colored') return !!(d.colors || []).length;
      if (w === 'multicolored') return (d.colors || []).length > 1;
      if (w === 'monocolored') return (d.colors || []).length === 1;
      if (COL[w]) return (d.colors || []).includes(COL[w]);
      return this.defHasSubtype(d, w.replace(/s$/, ''), card.controller || card.owner) || d.subtypes.includes(w);
    };
    return f.split(/\s+/).every(one);
  }

  // ---------- effects ----------
  async runEffects(effects, ctx) {
    this.lastAffected = null; // "if it was an artifact" looks at what the earlier part of this ability affected
    const memo = { prev: ctx.prevPerm ? [{ perm: ctx.prevPerm, controller: ctx.prevPerm.controller, power: this.power(ctx.prevPerm), toughness: this.toughness(ctx.prevPerm) }] : [], exiled: [], all: effects };
    const outerSeq = this.effSeq; // v1.158: everything one effect does happens together ("one or more …" triggers once)
    for (let i = 0; i < effects.length; i++) {
      if (this.over) return;
      const t = ctx.targets?.[i] || [];
      // Remember what this effect targets so a following "its controller …" sentence can refer to it.
      const perms = t.filter((z) => z?.kind === 'perm').map((z) => ({ perm: z.perm, controller: z.perm.controller, power: this.isCreature(z.perm) ? this.power(z.perm) : 0, toughness: this.isCreature(z.perm) ? this.toughness(z.perm) : 0 }));
      if (perms.length) { memo.before = memo.prev; memo.prev = perms; }
      // v1.127: "Creatures target player controls get -1/-1 … If kicked, those creatures get -2/-2 instead" (Marsh Casualties).
      if (effects[i].type === 'pumpTargetPlayer') { const q = t.find((z) => z?.kind === 'player')?.player; if (q) { memo.before = memo.prev; memo.prev = q.battlefield.filter((p) => this.isCreature(p)).map((p) => ({ perm: p, controller: p.controller, power: this.power(p), toughness: this.toughness(p) })); } }
      if (effects[i].type === 'sameForAttackers') {
        // Curses: "Each opponent attacking that player does the same."
        const a = ctx.ctxPlayer;
        if (a && a !== ctx.controller && !a.lost && this.opponents(ctx.controller).includes(a)) { this.log(`${a.name} does the same.`); await this.runEffects(effects.slice(0, i), { ...ctx, controller: a, targets: [] }); }
        continue;
      }
      // v1.153: "Create a 3/3 Monster token, then put three +1/+1 counters on it." — "it" is the token just made.
      if (effects[i].onPrev && effects[i - 1]?.type === 'token' && memo.tokStep?.i === i - 1 && memo.tokStep.list.length) { memo.before = memo.prev; memo.prev = memo.tokStep.list.filter((c) => c.zone === 'battlefield').map((c) => ({ perm: c, controller: c.controller, power: this.isCreature(c) ? this.power(c) : 0 })); }
      const d0 = this.dmgSeq || 0; const c0 = memo.created?.length || 0;
      this.effSeq = this.effCount = (this.effCount || 0) + 1;
      let stop; try { stop = await this.runEffect(effects[i], { ...ctx, t, memo, ...(memo.that ? { that: memo.that } : {}) }); } finally { this.effSeq = outerSeq; }
      if (stop === 'stop') break;
      if (effects[i].type === 'token') memo.tokStep = { i, list: (memo.created || []).slice(c0) };
      if ((this.dmgSeq || 0) > d0) memo.dmgDealt = (memo.dmgDealt || 0) + this.dmgSeq - d0; // v1.126: "the damage dealt this way" (Creeping Bloodsucker)
      await this.flushEvents();
    }
    this.io.update();
  }

  // Living players in turn order, starting with the player whose turn it is (101.4).
  turnOrder(pl) { const at = Math.max(0, this.players.indexOf(this.activePlayer?.() || pl)); return [...this.players.slice(at), ...this.players.slice(0, at)].filter((q) => !q.lost); }
  // The players a creature can't attack (nor their planeswalkers): Vows and Assault Suit (attached), a vow counter
  // (Promise of Loyalty), or a deal its controller took (Orzhov Advokist).
  cantAttackPlayers(c) {
    const s = new Set(this.allPerms().filter((q) => q.attachedTo === c && q.def.statics.some((st) => st.noAttackYou)).map((q) => q.controller));
    if (c.counters?.vow > 0) for (const i of c.flags?.vowTo || []) s.add(this.players[i]);
    for (const q of this.allPerms()) if (q.def.statics.some((st) => st.kind === 'groupNoAttackYou' && this.matchesFilter(c, st.filter, q.controller, q))) s.add(q.controller); // v1.165: Sandwurm Convergence
    for (const q of this.allPerms()) if (q.def.statics.some((st) => st.kind === 'namedNoAttackYou' && c.def.name.replace(/ Token$/, '').toLowerCase() === st.name)) s.add(q.controller); // v1.164
    for (const i of c.controller?.noAttackOn || []) s.add(this.players[i]);
    if (c.owner && c.def.statics.some((st) => st.kind === 'xantchaAttack')) s.add(c.owner); // v1.170
    for (const q of this.allPerms()) if (q.controller !== c.controller && q.def.statics.some((st) => st.kind === 'subLock' && this.hasSubtype(c, st.sub))) s.add(q.controller); // v1.171
    for (const q of this.allPerms()) if (q.flags.direction && q.def.statics.some((st) => st.kind === 'attackDirection') && c.controller) { // v1.168: Pramikon — only the next player in the chosen direction
      const n = this.players.length; let i = c.controller.index; const step = q.flags.direction === 'left' ? 1 : n - 1; do { i = (i + step) % n; } while (this.players[i].lost && i !== c.controller.index); for (const z of this.players) if (z.index !== i) s.add(z); }
    const must = this.mustAttackP(c); if (must && !s.has(must)) for (const q of this.players) if (q !== must) s.add(q);
    return s;
  }
  // Who a creature is goaded by: a goad effect, or an Aura like Psychic Impetus ("enchanted creature is goaded").
  goader(p) {
    if (p.goadedBy) return p.goadedBy;
    { const kd = this.alive.find((q) => q.kardurOn && q !== p.controller); if (kd && this.isCreature(p)) return kd.id; } // v1.171: Kardur
    const aura = this.allPerms().find((a) => a.attachedTo === p && a.def.statics.some((s) => s.kind === 'attachedIf' && s.keywords?.includes('goadedAura')));
    return aura ? aura.controller.id : null;
  }
  // v1.129: divided damage (601.2d) — every target gets at least 1, then each creature/planeswalker in the order chosen
  // gets enough to be destroyed, and the rest goes to the first player chosen (else the last target).
  divideDamage(list, n) {
    const out = list.map(() => (n > 0 ? 1 : 0)); let left = n - out.reduce((a, b) => a + b, 0); if (!list.length) return out;
    list.forEach((z, i) => { if (left <= 0 || z.kind !== 'perm') return; const p = z.perm; const need = this.isCreature(p) ? this.toughness(p) - (p.damage || 0) : (p.counters?.loyalty || 0); const add = Math.max(0, Math.min(left, need - out[i])); out[i] += add; left -= add; });
    if (left > 0) { const pi = list.findIndex((z) => z.kind === 'player'); out[pi >= 0 ? pi : list.length - 1] += left; }
    return out;
  }
  // v1.133: a preventDmg static on the creature itself or on an Aura attached to it.
  dmgPrevented(src, to, combat) {
    if (to?.zone === 'battlefield' && to.def.statics.some((st) => st.kind === 'sanwellShield') && this.combat?.attackers.some((a) => a.attacker.controller === to.controller && a.attacker.zone === 'battlefield' && this.isType(a.attacker, 'artifact'))) return true; // v1.171: Sanwell
    const hit = (p, side) => { if (!p || p.zone !== 'battlefield') return false; const on = (q, att) => !q.temp?.some((t) => t.keywords?.includes('noabilities')) && q.def.statics.some((st) => st.kind === 'preventDmg' && !!st.onAttached === att && st[side] && (!st.combat || combat) && (!st.fromCreatures || (src && src.zone === 'battlefield' && this.isCreature(src))));
      return on(p, false) || this.allPerms().some((a) => a.attachedTo === p && on(a, true)); };
    if (combat && to?.zone === 'battlefield' && this.isCreature(to) && this.combat?.attackers.some((a) => a.attacker === to) && to.controller.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'safeAttackers' && this.isType(to, st.type)))) return true; // v1.170: Losheel
    if (to?.zone === 'battlefield' && to.temp?.some((t) => t.keywords?.includes('nodmgto'))) return true;
    if (src?.zone === 'battlefield' && src.temp?.some((t) => t.keywords?.includes('nodmgfrom'))) return true; // v1.150: a source of your choice (Pay No Heed) // v1.135: "Prevent all damage that would be dealt to it this turn"
    return hit(to, 'to') || hit(src, 'by');
  }
  // v1.135: Telepathy, Seer's Vision: "Your opponents play with their hands revealed." True when `viewer` controls one and `pl` is an opponent.
  handRevealedTo(pl, viewer) { return !!viewer && pl !== viewer && viewer.battlefield.some((c) => c.def.statics.some((st) => st.kind === 'oppHandsRevealed')); }
  hasFogBank(p) { return !!p?.def?.statics?.some((s) => s.kind === 'fogBank') || !!p?.temp?.some((t) => t.keywords?.includes('fogbank')); } // v1.129: Maze of Ith (this turn)
  // Extra filter words shared by targets and groups (modified, equipped, tokens, counters, types, colours…).
  // v1.164: the limits read by takeLimits (js/cards.js).
  limitFits(p, lim, source) {
    const ats = this.combat?.attackers || []; const atk = ats.find((a) => a.attacker === p); const blk = ats.some((a) => a.blockers?.includes(p)); const colors = () => this.colorsOf(p);
    const stat = (q, s) => (s === 'power' ? this.power(q) : s === 'toughness' ? this.toughness(q) : q.def.cmc || 0);
    const one = (l) => {
      switch (l.k) {
        case 'non': case 'is': { const sup = p.def.supertypes || []; const has = l.t === 'basic' || l.t === 'snow' ? sup.includes(l.t) : this.isType(p, l.t); return l.k === 'is' ? has : !has; }
        case 'historic': return this.isLegend(p) || this.isType(p, 'artifact') || this.hasSubtype(p, 'saga');
        case 'notAttacking': return !atk; case 'notBlocking': return !blk; case 'blocked': return !!atk?.blockers?.length; case 'blockPair': return blk || !!atk?.blockers?.length; case 'alone': return !!atk && ats.length === 1;
        case 'isnt': return l.what === 'enchanted' ? !this.allPerms().some((a) => a.attachedTo === p && a.def.subtypes.includes('aura')) : l.what === 'legendary' ? !this.isLegend(p) : l.what === 'colorless' ? colors().length > 0 : l.what === 'all colors' ? colors().length < 5 : colors().length !== 2;
        case 'chosenType': { const ty = this.limMemo?.chosenType || source?.flags?.chosenType || (source?.controller && this.favouriteType(source.controller)); return ty ? this.hasSubtype(p, ty) !== !!l.not : false; }
        case 'dealt': { const own = source?.controller; return this.histList('damage', { src: p.id }).some((r) => !l.you || (own && r.toP === own.index)); }
        case 'attacked': return this.histList('attacks').some((r) => r.ids.includes(p.id)) !== !!l.not;
        case 'fought': return this.th?.fought?.some((r) => r[1] === p.id || (!l.block && r[0] === p.id)) || blk || (!l.block && !!atk?.blockers?.length);
        case 'withSelf': { const s2 = ats.find((a) => a.attacker === source); const mine = ats.filter((a) => a.blockers?.includes(source)).map((a) => a.attacker); const blocksMe = !!s2?.blockers?.includes(p); const blockedByMe = mine.includes(p); return l.as === 'blocked' ? blockedByMe : l.as === 'blocking' ? blocksMe : blocksMe || blockedByMe; }
        case 'powOrTough': { const ok = (v) => (l.less ? v <= l.n : v >= l.n); return ok(this.power(p)) || ok(this.toughness(p)); }
        case 'powPlusTough': { const v = this.power(p) + this.toughness(p); return l.less ? v <= l.n : v >= l.n; }
        case 'exactly': { const v = stat(p, l.stat); return (l.n === 'x' ? this.limX == null || v === this.limX : v === l.n) || v === l.n2; }
        case 'vsCount': { const own = source?.controller; const v = stat(p, l.stat); const k = !own ? 0 : l.text === 'your life total' ? own.life : this.countFor(own, l.text, source); return l.op === 'equal to' ? v === k : l.op === 'less than or equal to' ? v <= k : l.op === 'greater than or equal to' ? v >= k : l.op === 'less than' ? v < k : v > k; }
        case 'spellMv': return (p.def.cmc || 0) === (this.trigSubject?.def?.cmc || 0);
        case 'attachedPrev': return (this.limMemo?.prev || []).some((z) => z.perm && p.attachedTo === z.perm);
        case 'ownOrControl': return p.owner === source?.controller || p.controller === source?.controller;
        case 'types': return l.of.some((t) => (t === 'creature' ? this.isCreature(p) : this.isType(p, t)));
        case 'overTarget': return this.limPow != null && this.power(p) > this.limPow;
        case 'ctlHit': return this.histList('damage', { combat: true, src: source?.id, toP: p.controller }).length > 0;
        case 'creatureOrOn': return this.isCreature(p) || (p.attachedTo?.zone === 'battlefield' && this.isCreature(p.attachedTo));
        case 'dust': { if (this.isType(p, 'artifact') || this.isType(p, 'enchantment')) return true; const cv = this.allPerms().filter((q) => (source?.flags?.convokedBy || []).includes(q.id)); return this.isCreature(p) && !cv.some((q) => this.sharesCreatureType(p, q)); }
        case 'notSpared': return !this.limMemo?.spared || p.id !== this.limMemo.spared;
        case 'noCounters': return !Object.values(p.counters).some((n) => n > 0);
        case 'notColors': return !l.of.some((c) => colors().includes(c));
        case 'capX': { const v = stat(p, l.stat); return this.limX == null || (l.less ? v <= this.limX : v >= this.limX); }
        case 'notSub': return !this.hasSubtype(p, l.sub);
        case 'except': return !l.what.some((w) => (w === '~' ? p === source : w === 'tokens' ? p.isToken : w === 'artifacts' ? this.isType(p, 'artifact') : w === 'commanders' ? p.isCommander : w === 'lands' ? this.isLand(p) : this.isLand(p) && (p.def.supertypes || []).includes('basic')));
        case 'secretCtl': return !!source?.flags?.secretOpp && p.controller?.id === source.flags.secretOpp;
        case 'attackingYou': return !!atk && atk.defender === source?.controller;
        case 'greatest': { const own = source?.controller; const pool = this.allPerms().filter((q) => this.isCreature(q) && (!l.among || (l.among === 'you' ? q.controller === own : q.controller !== own))); return pool.includes(p) && stat(p, l.stat) >= Math.max(...pool.map((q) => stat(q, l.stat))); }
        case 'kw': return this.hasKw(p, l.kw) || p.def.kw?.[l.kw] != null;
        case 'pumped': return this.power(p) > (parseInt(p.def.power, 10) || 0);
        default: return false;
      }
    };
    return lim.every(one);
  }
  // "All permanents of the color of your choice": asked as it resolves (the AI takes the color its opponents have most of).
  async withColor(e, pl) { if (!e.pickColor) return e; const c = pl.isAI ? this.protColorFor(pl) || 'W' : await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']); this.log(`${pl.name} chooses ${({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[c]}.`); return { ...e, pickColor: false, filter: { ...e.filter, color: c } }; }
  // Whose permanents "destroy all … target opponent controls" is about.
  groupOwner(e, ctx, players) { return e.of === 'target' ? players[0] || false : e.of === 'that' ? ctx.that?.battlefield ? ctx.that : ctx.player || false : null; }
  matchesExtra(p, f, source) {
    if (f.lim && !this.limitFits(p, f.lim, source)) return false;
    if (f.modified && !this.isModified(p)) return false;
    if (f.equipped && !this.allPerms().some((a) => a.attachedTo === p && a.def.subtypes.includes('equipment'))) return false;
    if (f.equippedOrEnchanted && !this.allPerms().some((a) => a.attachedTo === p && (a.def.subtypes.includes('equipment') || a.def.subtypes.includes('aura')))) return false; // v1.154: Halvar
    if (f.enchanted && !this.allPerms().some((a) => a.attachedTo === p && a.def.subtypes.includes('aura'))) return false;
    if (f.token && !p.isToken) return false;
    if (f.nontoken && p.isToken) return false;
    if (f.untapped && p.tapped) return false;
    if (f.tapped && !p.tapped) return false;
    if (f.blocking && !(this.combat?.attackers || []).some((a) => a.blockers?.includes(p))) return false;
    if (f.legendary && !this.isLegend(p)) return false;
    if (f.commander && !p.isCommander) return false;
    if (f.counters === 'p1p1' && !(p.counters.p1p1 > 0)) return false;
    if (f.counters && !['p1p1', 'any'].includes(f.counters) && !(p.counters[f.counters] > 0)) return false; // v1.163: a named counter
    if (f.counters === 'any' && !Object.values(p.counters).some((n) => n > 0)) return false;
    if (f.noCounter && p.counters[f.noCounter] > 0) return false;
    if (f.noP1p1 && p.counters.p1p1 > 0) return false; // v1.161: Arcus Acolyte
    if (f.withCounter && !Object.values(p.counters).some((n) => n > 0)) return false;
    if (f.notSubtype && this.hasSubtype(p, f.notSubtype)) return false;
    if (f.notSubtypes && f.notSubtypes.some((t) => this.hasSubtype(p, t))) return false;
    if (f.subtype && !this.hasSubtype(p, f.subtype)) return false;
    if (f.subtypeAny && !f.subtypeAny.some((t) => this.hasSubtype(p, t))) return false;
    const pc = this.colorsOf(p);
    if (f.color && !pc.includes(f.color)) return false;
    if (f.notColor && pc.includes(f.notColor)) return false;
    if (f.colorless && pc.length) return false;
    if (f.colored && !pc.length) return false;
    if (f.enteredThisTurn && p.flags.enteredTurn !== this.turn) return false;
    if (f.multicolored && pc.length < 2) return false;
    // v1.155: words that used to be skipped
    if (f.monocolored && pc.length !== 1) return false;
    if (f.colorsAny && !f.colorsAny.some((c) => pc.includes(c))) return false;
    if (f.chosenColor && !(source?.flags?.chosenColor && pc.includes(source.flags.chosenColor))) return false;
    if (f.nonlegendary && this.isLegend(p)) return false;
    if (f.nonbasic && p.def.supertypes?.includes('basic')) return false;
    if (f.snow && !p.def.supertypes?.includes('snow') && !/\bsnow\b/i.test(p.def.typeLine || p.def.sf?.type_line || '')) return false;
    if (f.minTough != null && (this._staticEval > 0 ? +p.def.toughness || 0 : this.toughness(p)) < f.minTough) return false;
    if (f.maxTough != null && (this._staticEval > 0 ? +p.def.toughness || 0 : this.toughness(p)) > f.maxTough) return false;
    if (f.wasDamaged && p.flags.dmgTurn !== this.turn) return false;
    const st = this._staticEval > 0;
    const pow = () => (st ? +p.def.power || 0 : this.power(p)); const kwh = (k) => (st ? p.def.keywords.has(k) : this.hasKw(p, k));
    if (f.maxPower != null && pow() > f.maxPower) return false;
    if (f.hasKw && !kwh(f.hasKw)) return false;
    if (f.noKw && kwh(f.noKw)) return false;
    if (f.unblocked && !(this.combat?.attackers || []).some((a) => a.attacker === p && !a.blockers?.length)) return false;
    if (f.nonartifact && this.isType(p, 'artifact')) return false;
    return true;
  }
  protColorFor(pl) {
    const n = {}; for (const o of this.opponents(pl)) for (const p of o.battlefield) for (const c of this.colorsOf(p)) n[c] = (n[c] || 0) + 1;
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0];
  }
  // Modified: has counters, or is equipped, or is enchanted by an Aura its controller controls.
  isModified(p) {
    if (Object.values(p.counters).some((n) => n > 0)) return true;
    return this.allPerms().some((a) => a.attachedTo === p && (a.def.subtypes.includes('equipment') || (a.def.subtypes.includes('aura') && a.controller === p.controller)));
  }
  // Protection: "prot:R" (a colour), "prot:all" (everything), "prot:creatures".
  protFrom(p, src) {
    if (!src?.def || src === p) return false;
    if (p.flags?.chosenPlayer && src.controller?.id === p.flags.chosenPlayer && this.hasKw(p, 'prot:@player')) return true; // v1.168: True-Name Nemesis
    const kw = this.keywords(p); if (!kw.size) return false;
    if (kw.has('prot:all')) return true;
    if (kw.has('prot:creatures') && src.def.isCreature) return true;
    if (kw.has('prot:artifacts') && src.def.types?.includes('artifact')) return true; // v1.114
    if (kw.has('prot:nonCI') && p.controller) { const ci = new Set(); for (const c of [...p.controller.command, ...p.controller.battlefield, ...p.controller.graveyard, ...p.controller.exile]) if (c.isCommander && c.owner === p.controller) c.def.ci.forEach((k) => ci.add(k)); if (this.colorsOf(src).some((k) => !ci.has(k))) return true; } // Commander's Plate
    // "Protection from mana value N or less" (Reaver Titan): 'prot:mvN'.
    for (const k of kw) if (/^prot:mv\d+$/.test(k) && (src.def.cmc || 0) <= +k.slice(7)) return true;
    return this.colorsOf(src).some((c) => kw.has('prot:' + c));
  }
  matchesFilter(p, f, controller, source) {
    if (f.other && p === source) return false;
    if (f.noFlying && this.hasKw(p, 'flying')) return false;
    if (f.attacking && !(this.combat?.attackers || []).some((a) => a.attacker === p)) return false;
    if (f.controller === 'opponent' && p.controller === controller) return false;
    if (f.controller === 'you' && p.controller !== controller) return false;
    if (f.nonland && this.isLand(p)) return false;
    if (f.noncreature && this.isCreature(p)) return false;
    if (f.minPower != null && (this._staticEval > 0 ? +p.def.power || 0 : this.power(p)) < f.minPower) return false;
    if (f.maxCmc != null && p.def.cmc > f.maxCmc) return false;
    if (f.minCmc != null && p.def.cmc < f.minCmc) return false;
    if (!this.matchesExtra(p, f, source)) return false;
    if (!f.types?.length) return true;
    const isT = (t) => (t === 'creature' ? this.isCreature(p) : this.isType(p, t));
    return f.allTypes ? f.types.every(isT) : f.types.some(isT);
  }

  cardMatchesText(def, filter) {
    const f = (filter || '').toLowerCase().replace(/\bcards?\b/g, '').trim();
    if (!f) return true;
    if (/basic land/.test(f)) return def.isLand && def.supertypes.includes('basic');
    if (/^basic /.test(f) && !(def.supertypes || []).includes('basic')) return false; // "basic Plains, Island, or Swamp"
    const kinds = f.replace(/^basic /, '').split(/,? or |, | and\/or /).map((s) => s.trim().replace(/^(a|an|basic) /, '')).filter(Boolean);
    const one = (k) => {
      if (k === 'nonlegendary') return !def.isLegendary;
      if (k === 'outlaw') return ['assassin', 'mercenary', 'pirate', 'rogue', 'warlock'].some((z) => def.subtypes.includes(z));
      if (k === 'permanent') return !def.types.some((ty) => ty === 'instant' || ty === 'sorcery');
      if (COLOR_OF[k]) return (def.colors || []).includes(COLOR_OF[k]); // v1.112: "black creature card"
      if (k === 'multicolored') return (def.colors || []).length > 1;
      if (k === 'colorless') return !(def.colors || []).length;
      if (k.startsWith('non')) return !def.types.includes(k.slice(3));
      if (['creature', 'land', 'artifact', 'enchantment', 'instant', 'sorcery', 'planeswalker'].includes(k)) return def.types.includes(k);
      if (k === 'legendary') return def.isLegendary;
      return def.subtypes.includes(k) || def.types.includes(k) || def.subtypes.includes(k.replace(/s$/, ''));
    };
    // "Dinosaur creature", "legendary artifact": every word has to fit.
    return kinds.some((k) => (k.includes(' ') ? k.split(/\s+/).every(one) : one(k)));
  }

  async runEffect(e, ctx) {
    const { controller: pl, source, t } = ctx;
    this.effCtl = pl; this.limMemo = ctx.memo || null;
    let x = ctx.memo?.paidX ?? ctx.x ?? 0; this.limX = x;
    if (['tutor', 'ramp', 'searchToGy', 'landsBehind'].includes(e.type) && !e.forTarget && !e.forPrevCtl && !e.target && this.opponents(pl).some((o) => o.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'oppsCantSearch')))) { this.log(`${pl.name} can't search their library.`); this.lastDid = false; return; } // v1.170: Stranglehold
    // v1.114: Curses — "that attacking player may …": the attacking player does it (a person is asked; the AI accepts).
    if (e.forPlayer === 'attacker') {
      const c2 = ctx.ctxPlayer; if (!c2 || c2.lost || c2 === pl) return;
      if (e.attackerMay && !c2.isAI && !(await c2.ctrl.yesNo(this, c2, `${source?.def?.name || 'Curse'}: do it?`, source))) return;
      return this.runEffect({ ...e, forPlayer: null, attackerMay: false }, { ...ctx, controller: c2 });
    }
    if (e.forPlayer === 'subjectCtl') { const c2 = ctx.subject?.controller; if (c2 && c2 !== pl && !c2.lost) return this.runEffect({ ...e, forPlayer: null }, { ...ctx, controller: c2 }); }
    if (e.cond && !this.condMet(pl, e.cond, source, ctx.x || 0, ctx)) return;
    // v1.130: "A creature destroyed this way can't be regenerated." (Damn, Soul Rend)
    if (e.noRegen && !this._noRegen) { this._noRegen = true; try { return await this.runEffect(e, ctx); } finally { this._noRegen = false; } }
    // v1.114: "… at random": every card choice this effect asks for is made by the seeded rng instead of a player.
    if (e.random) {
      const saved = this.players.map((q) => q.ctrl);
      for (const q of this.players) {
        const base = q.ctrl;
        q.ctrl = Object.create(base, { chooseCards: { value: async (g, who, spec) => { const k = Math.min(spec.max ?? spec.min ?? 1, spec.cards.length); const got = this.randomPick(spec.cards, k); if (got.length) this.log(`At random: ${got.map((c) => c.def.name).join(', ')}.`); return got; } } });
      }
      try { return await this.runEffect({ ...e, random: false, cond: null }, ctx); } finally { this.players.forEach((q, i) => { q.ctrl = saved[i]; }); }
    }
    if (e.mayDraw && !pl.isAI && !(await pl.ctrl.yesNo(this, pl, `Draw a card (${source?.def?.name || 'trigger'})?`, source))) return;
    if (e.xFrom === 'attackingPower') x = (this.combat?.attackers || []).reduce((n2, a) => n2 + Math.max(0, this.power(a.attacker)), 0);
    // v1.113: "for each tapped creature target opponent controls": counted from the targeted player's side.
    if (e.xFor === 'defending' || e.xFor === 'that') { const tp = this.whoList({ who: e.xFor }, ctx, pl, [], source)[0]; x = tp ? this.countFor(tp, e.xCount, null) * (e.xMul || 1) : 0; }
    else if (e.xFor === 'target') { const tp = (t || []).find((z) => z?.kind === 'player')?.player || (ctx.targets || []).flat().find((z) => z?.kind === 'player')?.player; x = tp ? this.countFor(tp, e.xCount, null) * (e.xMul || 1) : 0; }
    else if (e.xCount && !String(e.xCount).startsWith('@') && !/^(other )?[a-z]+s?$/.test(e.xCount)) x = this.countFor(pl, e.xCount, source) * (e.xMul || 1);
    else if (e.xCount === '@discarded') x = ctx.memo?.discarded || 0;
    else if (e.xCount === '@lifeLost') x = ctx.memo?.lifeLost || 0;
    else if (e.xCount === '@dmgDealt') x = ctx.memo?.dmgDealt || 0;
    else if (e.xCount === '@prevCmc') x = (ctx.memo?.prev || []).length ? (ctx.memo.prev).reduce((s2, z) => s2 + (z.perm?.def?.cmc || 0), 0) : ctx.memo?.revealed?.def?.cmc || 0; // v1.113: or the card just revealed (Dark Confidant)
    else if (e.xCount === '@destroyed') x = ctx.memo?.destroyed || 0;
    else if (e.xCount === '@destroyedAll') x = (ctx.memo?.died || []).length; // v1.154
    else if (e.xCount === '@destroyedTough') x = Math.max(0, (ctx.memo?.died || []).find((w) => w.creature)?.tough || 0);
    else if (e.xCount === '@milledCreatures') x = (ctx.memo?.milled || []).filter((c) => c.def.isCreature && c.zone === 'graveyard').length;
    else if (e.xCount === '@fiveIfKicked') x = this.condMet(pl, { k: 'kicked' }, source, 0, ctx) ? 5 : 1;
    else if (e.xCount === '@selfPrintedPower') x = Math.max(0, parseInt(source?.def?.power, 10) || 0); // v1.155: Scavenge
    else if (e.xCount === '@bearerPower') { const rb = pl.battlefield.find((c) => c.flags.ringBearer); x = rb ? Math.max(0, this.power(rb)) : 0; } // v1.155
    else if (/^@opps:(fewer|more):/.test(e.xCount || '')) { const [, cmp, ty] = e.xCount.split(':'); const n0 = (q) => q.battlefield.filter((c) => this.isType(c, ty)).length; x = this.opponents(pl).filter((o) => (cmp === 'fewer' ? n0(o) < n0(pl) : n0(o) > n0(pl))).length; } // v1.165: Voice of Many
    else if (e.xCount === '@oppsMoreCards') x = this.opponents(pl).filter((o) => o.hand.length > pl.hand.length).length; // v1.154: Wojek Investigator
    else if (e.xCount === '@emergeTough') x = source?.flags?.emergeTough || 0; // v1.161
    // v1.160: "this way" amounts that were always 0
    else if (e.xCount === '@tappedN') x = ctx.memo?.tappedN || 0;
    else if (e.xCount === '@bounced') x = ctx.memo?.bounced || 0;
    else if (e.xCount === '@energy') x = pl.energy || 0;
    else if (e.xCount === '@destroyedMine') x = (ctx.memo?.died || []).filter((w) => w.creature && w.controller === pl && w.p && !w.p.isToken).length;
    else if (e.xCount === '@discardedTypes') x = new Set((ctx.memo?.discardedCards || []).flatMap((c) => c.def.types)).size;
    else if (e.xCount === '@exiledN') x = ctx.memo?.exiledN ?? (ctx.memo?.exiled || []).length; // v1.133: "for each card exiled this way"
    else if (e.xCount === '@targetHand') x = ((t || []).find((z) => z?.kind === 'player')?.player?.hand.length) || 0; // v1.130: Gaze of Adamaro
    else if (e.xCount === '@amount') x = ctx.amount ?? ctx.memo?.returnedCount ?? 0; // "that many": the trigger's amount, or the cards just returned (Vengeful Regrowth)
    else if (e.xCount === '@blockers') x = ctx.blockers || 0;
    else if (e.xCount === '@subjectPower') x = ctx.subject ? (ctx.subject.zone === 'battlefield' ? this.power(ctx.subject) : parseInt(ctx.subject.def?.power, 10) || 0) : 0;
    else if (e.xCount === '@dieRoll') x = ctx.memo?.dieRoll ?? ((ctx.trigOn || []).some((o) => o.event === 'dieRolled') ? ctx.amount : null) ?? 0;
    else if (e.xCount === '@flipsWon' || e.xCount === '@flipsLost') { const f = ctx.memo?.flip || this.lastFlip; x = (f ? (e.xCount === '@flipsWon' ? f.won : f.lost) : 0) * (e.xMul || 1); } // v1.114
    else if (e.xCount === '@subjectToughness') x = ctx.subject ? (ctx.subject.zone === 'battlefield' ? this.toughness(ctx.subject) : parseInt(ctx.subject.def?.toughness, 10) || 0) : 0;
    else if (e.xCount === '@selfP1P1') x = source?.zone === 'battlefield' ? source.counters.p1p1 || 0 : source?.lastCounters?.p1p1 || 0;
    else if (e.xCount === '@damagedCount') x = ctx.memo?.damagedCount || 0;
    else if (e.xCount === '@sacPower') x = ctx.memo?.sacPower ?? ctx.sacPower ?? 0;
    else if (e.xCount === '@sacToughness') x = Math.max(0, ctx.memo?.sacToughness ?? ctx.sacToughness ?? 0);
    else if (e.xCount === '@sacMv') x = ctx.memo?.sacMv ?? ctx.sacMv ?? 0; // v1.158
    else if (e.xCount === '@itsToughness') { const pv = (ctx.memo?.prev || [])[0]; const sj = ctx.subject || source; x = Math.max(0, pv?.perm ? (pv.perm.zone === 'battlefield' ? this.toughness(pv.perm) : pv.toughness || 0) : ctx.memo?.sacLooks ? ctx.memo.sacToughness || 0 : sj ? (sj.zone === 'battlefield' ? this.toughness(sj) : sj.lastToughness ?? (parseInt(sj.def?.toughness, 10) || 0)) : 0); }
    // "It deals damage equal to its power to target creature": the creature the sentence before was about (this effect's own target is the one hit).
    else if (e.xCount === '@doerPower' || e.xCount === '@doerToughness') { const pv = (((t || []).some((z) => z?.kind === 'perm') ? ctx.memo?.before : ctx.memo?.prev) || [])[0]?.perm; const d = pv || (ctx.subject?.def?.isCreature && source !== ctx.subject && !this.isCreature(source) ? ctx.subject : source); const pw = e.xCount === '@doerPower'; x = Math.max(0, d?.zone === 'battlefield' ? (pw ? this.power(d) : this.toughness(d)) : (pw ? d?.lastPower : d?.lastToughness) ?? (parseInt(pw ? d?.def?.power : d?.def?.toughness, 10) || 0)); }
    else if (e.xCount === '@spellSpent') x = ctx.spentN || 0;
    else if (e.xCount === '@selfSpent') x = (ctx.item?.spent || source?.flags?.spent || []).length;
    else if (e.xCount === '@kicks') x = ctx.item?.card?.flags?.kicks ?? source?.flags?.kicks ?? 0;
    else if (e.xCount === '@maxHit') x = this.maxHit?.turn === this.turn ? this.maxHit.n : 0; // v1.171
    else if (e.xCount === '@goneCounters') { const p = (ctx.memo?.prev || [])[0]?.perm; x = p ? Object.values(p.zone === 'battlefield' ? p.counters : p.lastCounters || {}).reduce((s2, v) => s2 + (v > 0 ? v : 0), 0) : 0; }
    else if (e.xCount === '@spite') x = source?.counters?.spite || source?.lastCounters?.spite || 0;
    else if (e.xCount === '@madnessX') x = this.madX(ctx.item?.card || source, x, e.base); // v1.171
    else if (e.xCount === '@exiledPermMv') { const c = (ctx.memo?.exiled || [])[0] || (ctx.memo?.prev || [])[0]?.perm; x = c && c.zone !== 'battlefield' ? c.def.cmc || 0 : 0; } // v1.171
    else if (e.xCount === '@exiledCreatures') x = (ctx.memo?.exiled || []).filter((c) => c.def?.isCreature).length;
    else if (e.xCount === '@destroyedCreatures') x = (ctx.memo?.died || []).filter((w) => w.creature).length; // v1.127 (Ayli, Bushmeat Poacher)
    else if (e.xCount === '@attackingSubtype') { const sub = (ctx.trigOn || []).find((o) => o.countSubtype)?.countSubtype; x = (this.combat?.attackers || []).filter((a) => a.attacker.controller === pl && (!sub || this.hasSubtype(a.attacker, sub))).length; }
    else if (e.xCount === '@spellTargets') x = this.spellTargetCount(ctx.subject); // v1.170
    else if (/^@landHit:/.test(e.xCount || '')) x = ctx.subject && this.hasSubtype(ctx.subject, e.xCount.slice(9)) ? 2 : 1; // v1.170: Akoum Hellkite
    else if (e.xCount === '@joined') x = ctx.memo?.joined || 0; // v1.170: Join forces
    else if (e.xCount === '@subjectMvLess') x = (ctx.subject?.def?.cmc || 0) - 1; // v1.170: Scrap Trawler
    else if (e.xCount === '@mostShared') x = this.mostShared(pl);
    else if (e.xCount === '@playersTwoMoreLands') { const lc = (q) => q.battlefield.filter((c) => this.isLand(c)).length; x = this.alive.filter((q) => lc(q) >= lc(pl) + 2).length; } // v1.170
    else if (e.xCount === '@attackersAll') x = (this.combat?.attackers || []).filter((a) => a.attacker.zone === 'battlefield').length;
    else if (e.xCount === '@revealedMv') x = ctx.item?.revealedMv || 0;
    else if (e.xCount === '@trampleHits') x = (this.lastHits || []).filter((h) => h.ctl === pl && h.trample && h.to === ctx.that).reduce((s, h) => s + h.n, 0); // v1.169
    else if (e.xCount === '@excess') x = Math.max(0, [...this.th.damage].reverse().find((r) => r.toC != null && r.src === (source?.id ?? null))?.excess || 0); // v1.168: Goblin Negotiation
    else if (e.xCount === '@gainedTurn') x = pl.lifeGainedTurn || 0;
    else if (e.xCount === '@library') x = pl.library.length; // v1.167
    else if (e.xCount === '@lifePaidIn') x = source?.flags?.lifePaidIn || 0;
    else if (e.xCount === '@lastPower') { const r = [...this.th.left].reverse().find((q) => q.c.id === source?.id); x = Math.max(0, r?.c.power ?? r?.c.p ?? (parseInt(source?.def?.power, 10) || 0)); }
    else if (e.xCount === '@beforeCmc') x = (ctx.memo?.before || [])[0]?.perm?.def?.cmc || 0; // v1.166: Orim's Thunder — "that permanent", not this effect's own target
    else if (e.xCount === '@attackersSharing') x = !ctx.subject ? 0 : (this.combat?.attackers || []).filter((a) => a.attacker !== ctx.subject && a.attacker.zone === 'battlefield' && this.sharesCreatureType(a.attacker, ctx.subject)).length; // v1.166
    else if (e.xCount === '@spellColors') x = ctx.subject?.def?.colors?.length || 0;
    else if (e.xCount === '@discardedMv') x = ctx.memo?.discardedMv || 0;
    else if (e.xCount === '@sacThisWay') x = (ctx.memo?.sacrificed || []).length * (e.xMul || 1); // v1.115: Voracious Fell Beast
    else if (/^@exiled(Power|Toughness|Mv)$/.test(e.xCount || '')) { const c = this.lastAffected; const k = e.xCount.slice(8); x = !c ? 0 : k === 'Mv' ? c.def.cmc || 0 : Math.max(0, parseInt(k === 'Power' ? c.def.power : c.def.toughness, 10) || 0); } // v1.115: the exiled card's printed power / toughness (it's a card in exile)
    else if (e.xCount === '@chosenPower') x = (ctx.memo?.chosenPerms || []).filter((p) => p.zone === 'battlefield').reduce((s2, p) => s2 + Math.max(0, this.power(p)), 0);
    else if (/^@devotion:/.test(e.xCount || '')) x = this.devotion(pl, e.xCount.slice(10));
    else if (e.xCount === '@selfPowerToughness') x = source?.zone === 'battlefield' ? Math.max(0, this.power(source)) + Math.max(0, this.toughness(source)) : 0; // v1.141: Ultrazord
    else if (e.xCount === '@targetPower') { const tp = (t || []).find((z) => z?.kind === 'perm')?.perm || (ctx.memo?.sacPower != null ? null : ctx.subject); x = tp ? Math.max(0, tp.zone === 'battlefield' ? this.power(tp) : tp.lastPower || 0) /* v1.159: as it last was (it counted 0 once it had died) */ : Math.max(0, ctx.memo?.sacPower || 0); } // v1.155: Disciple of Bolas — the creature just sacrificed
    else if (e.xCount === '@spellMv') x = ctx.subject?.def?.cmc ?? (ctx.targets || []).flat().find((z) => z?.kind === 'spell')?.item?.card?.def?.cmc ?? ctx.memo?.spellMv ?? 0; // v1.158: or the spell this one targets (Overwhelming Intellect)
    else if (e.xCount === '@chosenTypeCount') { const ty = ctx.memo?.chosenType || source?.flags?.chosenType; x = ty ? pl.battlefield.filter((p) => this.hasSubtype(p, ty)).length : 0; }
    else if (e.xCount === '@prevMv') x = (e.target && (t || []).some((z) => z?.kind === 'perm') ? ctx.memo?.gyPicked?.[0]?.def?.cmc : null) /* v1.166: Pyretic Rebirth */ ?? ctx.memo?.prev?.[0]?.perm?.def?.cmc ?? ctx.memo?.revealed?.def?.cmc ?? ctx.subject?.def?.cmc ?? 0;
    else if (e.xCount === '@subjectP1P1') x = ctx.subject ? (ctx.subject.zone === 'battlefield' ? ctx.subject.counters.p1p1 || 0 : ctx.subject.lastCounters?.p1p1 || 0) : 0;
    // Off the battlefield (a dies trigger, Termagant Swarm): its last known power — printed power plus its counters.
    else if (e.xCount === '@selfPower') x = source?.zone === 'battlefield' ? Math.max(0, this.power(source)) : Math.max(0, (parseInt(source?.def?.power, 10) || 0) + (source?.lastCounters?.p1p1 || 0) - (source?.lastCounters?.m1m1 || 0));
    // v1.113: "its power" — the creature an earlier part of the ability targeted, else the trigger's creature, else this card.
    else if (e.xCount === '@itsPower') {
      const pv = (ctx.memo?.prev || [])[0]; const sj = ctx.subject;
      if (pv?.perm) x = pv.perm.zone === 'battlefield' ? Math.max(0, this.power(pv.perm)) : Math.max(0, pv.power || 0);
      else if (ctx.memo?.sacLooks) x = Math.max(0, ctx.memo.sacPower || 0); // v1.158: the creature just sacrificed
      else if (sj && sj !== source && sj.def?.isCreature && (sj.zone === 'battlefield' || sj.zone === 'graveyard')) x = sj.zone === 'battlefield' ? Math.max(0, this.power(sj)) : Math.max(0, parseInt(sj.def.power, 10) || 0);
      else x = source?.zone === 'battlefield' ? Math.max(0, this.power(source)) : Math.max(0, (parseInt(source?.def?.power, 10) || 0) + (source?.lastCounters?.p1p1 || 0) - (source?.lastCounters?.m1m1 || 0));
    }
    else if (e.xCount === '@lastCardPower') x = Math.max(0, parseInt(this.lastAffected?.def?.power, 10) || 0); // v1.113 (Mirkwood Elk)
    else if (e.xCount === '@selfToughness') x = source?.zone === 'battlefield' ? Math.max(0, this.toughness(source)) : 0;
    else if (e.xCount === '@targetSpellMv') x = (ctx.targets || []).flat().find((z) => z?.kind === 'spell')?.item?.card?.def?.cmc ?? ctx.memo?.spellMv ?? 0;
    else if (e.xCount === '@lastCountersAll') x = Object.values(source?.zone === 'battlefield' ? source.counters : source?.lastCounters || {}).reduce((a2, b2) => a2 + (b2 || 0), 0);
    // Dragon's Fire (v1.122): the base amount, or the power of a Dragon in your hand or on your battlefield if higher.
    else if (e.xCount === '@revealPower') x = Math.max(e.xBase || 0, ...pl.hand.filter((c) => c.def.subtypes?.includes(e.xSub)).map((c) => +(c.def.power ?? c.def.sf?.power) || 0), ...pl.battlefield.filter((p) => this.isCreature(p) && this.hasSubtype(p, e.xSub)).map((p) => this.power(p)));
    else if (e.xCount === '@oppsAttacked') x = this.countPer(pl, 'opponent you attacked this turn');
    else if (e.xCount) x = (e.xCount === '@sacPower' ? (ctx.sacPower || 0) : e.xCount === '@hand' ? pl.hand.length : e.xCount === '@life' ? pl.life : pl.battlefield.filter((p) => this.cardMatchesText(p.def, e.xCount.replace(/s$/, '').replace(/^(other )?/, ''))).length) * (e.xMul || 1);
    if (e.xHalf) x = e.xHalf === 'up' ? Math.ceil(x / 2) : Math.floor(x / 2);
    if (e.xTimes) x *= e.xTimes; // v1.113: "equal to twice its power" (Duggan)
    if (e.xAdd) x += e.xAdd; // v1.158: "1 plus the number of …"
    if (e.who === 'sameTarget') { const prev = (ctx.targets || []).flat().filter((z) => z?.kind === 'player').map((z) => z.player); for (const p of prev) this.loseLife(p, this.num(e.n, x), source); return; }
    if (e.who === 'that' && ctx.that) {
      if (e.type === 'loseLife' && !e.unlessPay) { this.loseLife(ctx.that, this.num(e.n, x), source); return; }
      if (e.type === 'draw') { await this.draw(ctx.that, this.num(e.n, x)); return; }
    }
    const n = e.nIf && this.condMet(pl, e.nIf.cond, source, x, ctx) ? this.num(e.nIf.n, x) : e.n != null ? this.num(e.n, x) : 0; // v1.131: "…, it deals 4 damage instead"
    let perms = (t || []).filter((z) => z?.kind === 'perm' && z.perm.zone === 'battlefield').map((z) => z.perm);
    if (e.onAttached) perms = [source?.attachedTo || (source?.zone !== 'battlefield' && source?.lastAttached)].filter((q) => q?.zone === 'battlefield'); // v1.114: "untap equipped creature"
    // "…that creature" / "…it": the permanent targeted by the previous sentence, or the trigger's subject.
    this.limX = x;
    if (e.onCreated) { const cr = [...(ctx.memo?.created || []), ...(ctx.memo?.reanimated || [])].filter((p) => p.zone === 'battlefield'); perms = cr.length ? cr : (ctx.memo?.prev || []).map((z) => z.perm).filter((p) => p?.zone === 'battlefield'); }
    if (e.onPrev) { const prev = (ctx.memo?.prev || []).map((z) => z.perm).filter((p) => p?.zone === 'battlefield'); const rean = (ctx.memo?.reanimated || []).filter((p) => p.zone === 'battlefield'); perms = prev.length ? prev : rean.length ? rean : [ctx.victim || ctx.subject].filter((p) => p?.zone === 'battlefield'); } // v1.113: or the card just returned (Defy Death)
    if (e.onSelf) perms = [source].filter((q) => q?.zone === 'battlefield'); // v1.127: "Tap ~.", "~ phases out."
    const players = (t || []).filter((z) => z?.kind === 'player' && !z.player.lost).map((z) => z.player);
    switch (e.type) {
      case 'noop': return;
      case 'switchPT': for (const p of (e.who === 'self' ? [source].filter((q) => q?.zone === 'battlefield') : perms)) { p.temp.push({ p: 0, t: 0, swap: true }); this.log(`${p.def.name}'s power and toughness are switched until end of turn (${this.power(p)}/${this.toughness(p)}).`); } return;
      case 'selfHarm': for (const p of perms) { const k = this.power(p); if (k > 0) this.dealDamage(p, { kind: 'perm', perm: p }, k); } return;
      case 'pumpTargetPlayer': for (const q of players) { const list = q.battlefield.filter((p) => this.isCreature(p)); for (const p of list) p.temp.push({ p: e.p, t: e.t }); this.log(`Creatures ${q.name} controls get ${e.p >= 0 ? '+' : ''}${e.p}/${e.t >= 0 ? '+' : ''}${e.t} until end of turn.`); } return;
      case 'removeAllCountersOf': for (const q of perms) if (q.counters[e.kind]) { this.log(`All ${e.kind} counters are removed from ${q.def.name}.`); q.counters[e.kind] = 0; } return; // v1.135
      case 'removeSelfCounter': { if (source?.zone !== 'battlefield') return; const k = Math.min(n, source.counters[e.kind] || 0); if (!k) return; source.counters[e.kind] -= k; this.log(`${source.def.name} loses ${k} counter(s).`); return; }
      case 'preventNext': for (const z of (e.onSelf ? [{ kind: 'perm', perm: source }].filter((z2) => z2.perm?.zone === 'battlefield') : t)) if (this.targetStillLegal(z)) { const h = z.kind === 'player' ? z.player : z.perm; const sh = h.preventShield?.turn === this.turn ? h.preventShield : { turn: this.turn, n: 0 }; sh.n += n; h.preventShield = sh; this.log(`The next ${n} damage to ${h.def ? h.def.name : h.name} this turn will be prevented.`); } return;
      case 'repeat': for (let i = 0; i < n; i++) await this.runEffect(e.effect, ctx); return; // v1.112: "populate X times"
      // ---- v1.41: K'rrik deck ("Evil") ----
      case 'exhume': {
        for (const p of this.alive) {
          const cands = p.graveyard.filter((c) => c.def.isCreature);
          if (!cands.length) continue;
          const [c] = await p.ctrl.chooseCards(this, p, { title: `${source?.def?.name || 'Exhume'}: put a creature card from your graveyard onto the battlefield`, cards: cands, min: 1, max: 1, purpose: 'reanimate', source });
          if (c) { this.log(`${p.name} puts ${c.def.name} onto the battlefield.`); await this.moveCard(c, 'battlefield', { controller: p }); }
        }
        return;
      }
      case 'devotionMana': {
        const cols = ['W', 'U', 'B', 'R', 'G'];
        const col = pl.isAI ? maxBy(cols, (c2) => this.devotion(pl, c2)) : await pl.ctrl.chooseColor(this, pl, cols);
        const k = this.devotion(pl, col);
        for (let i = 0; i < k; i++) pl.pool.push(col);
        this.log(`${pl.name} adds ${k} ${col} (devotion).`);
        return;
      }
      case 'destroySelf': if (source?.zone === 'battlefield') { this.log(`${source.def.name} is destroyed.`); await this.destroy(source); } return;
      case 'commanderToHand': {
        const c = pl.command.find((q) => q.isCommander);
        if (!c) return;
        this.remove(c); this.put(c, pl, 'hand'); this.log(`${pl.name} puts ${c.def.name} into their hand from the command zone.`);
        return;
      }
      // Liliana, Dreadhorde General −9 (v1.88): each opponent keeps one permanent of each permanent type, sacrifices the rest.
      case 'keepEachType': {
        const TYPES = e.types || ['artifact', 'creature', 'enchantment', 'land', 'planeswalker', 'battle']; const lose = [];
        const has = (c, t) => (t === 'creature' ? this.isCreature(c) : (c.def.types || []).includes(t));
        for (const p of e.each ? this.turnOrder(pl) : this.opponents(pl)) {
          if (p.lost) continue;
          const keep = new Set(e.nonland ? p.battlefield.filter((c) => this.isLand(c)) : []); const lands = keep.size;
          for (const t of TYPES) {
            const pool = p.battlefield.filter((c) => has(c, t) && !(e.nonland && this.isLand(c)));
            if (!pool.length) continue;
            if (pool.some((c) => keep.has(c))) continue; // one already kept covers this type too
            let pick;
            const by = e.byYou ? pl : p; const dir = by === p ? 1 : -1; // v1.166: Tragic Arrogance — you choose for everyone (the AI leaves its opponents their worst)
            if (by.isAI || !by.ctrl.chooseCards) pick = [...pool].sort((a2, b2) => dir * (by.ctrl.permValue ? by.ctrl.permValue(this, b2) - by.ctrl.permValue(this, a2) : (b2.def.cmc || 0) - (a2.def.cmc || 0)))[0];
            else pick = (await by.ctrl.chooseCards(this, by, { title: `${source?.def?.name || 'An effect'}: choose ${by === p ? '' : `${p.name}'s `}${by === p ? `a ${t}` : t} to keep (the rest are sacrificed)`, cards: pool, min: 1, max: 1, purpose: 'keep', source }))?.[0] || pool[0];
            keep.add(pick);
          }
          const gone = p.battlefield.filter((c) => !keep.has(c));
          if (gone.length) this.log(`${p.name} keeps ${[...keep].slice(lands).map((c) => c.def.name).join(', ') || 'nothing'} and sacrifices ${gone.length} permanent${gone.length === 1 ? '' : 's'}.`);
          if (e.each) lose.push(...gone); else for (const c of gone) if (c.zone === 'battlefield') await this.sacrifice(c);
        }
        for (const c of lose) if (c.zone === 'battlefield') await this.sacrifice(c);
        return;
      }
      case 'keepN': {
        const p = ctx.that && !ctx.that.lost ? ctx.that : null; if (!p) return;
        const k = this.num(e.n, x);
        const mine = p.battlefield.filter((c) => this.isCreature(c));
        if (mine.length <= k) return;
        const keep = p.isAI ? [...mine].sort((a2, b2) => (p.ctrl.permValue ? p.ctrl.permValue(this, b2) - p.ctrl.permValue(this, a2) : this.power(b2) - this.power(a2))).slice(0, k)
          : await p.ctrl.chooseCards(this, p, { title: `${source?.def?.name || 'An effect'}: choose up to ${k} creatures to keep (the rest are sacrificed)`, cards: mine, min: 0, max: k, purpose: 'keep', source });
        for (const c of mine) if (!keep.includes(c) && c.zone === 'battlefield') { this.log(`${p.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); }
        return;
      }
      case 'lordVoid': {
        const p = ctx.that && !ctx.that.lost ? ctx.that : null; if (!p) return;
        const k = this.num(e.n, x); const got = [];
        for (let i = 0; i < k && p.library.length; i++) { const c = p.library[p.library.length - 1]; await this.moveCard(c, 'exile'); got.push(c); }
        this.log(`${pl.name} exiles the top ${got.length} cards of ${p.name}'s library.`);
        const cands = got.filter((c) => c.def.isCreature);
        if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Put a creature card onto the battlefield under your control', cards: cands, min: 1, max: 1, purpose: 'reanimate', source });
        if (c) { this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); await this.moveCard(c, 'battlefield', { controller: pl }); }
        return;
      }
      case 'sacIfFewGy': {
        if (pl.graveyard.filter((c) => c.def.isCreature).length >= this.num(e.n, x)) return;
        const mine = pl.battlefield.filter((c) => this.isCreature(c));
        if (!mine.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'An effect'}: sacrifice a creature`, cards: mine, min: 1, max: 1, purpose: 'sacrifice', source });
        if (c) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); }
        return;
      }
      case 'loseLostThisTurn': {
        for (const o of this.opponents(pl)) { const k = o.lifeLostTurn || 0; if (k > 0) this.loseLife(o, k, source); }
        return;
      }
      case 'exileSubjectGy': { const c = ctx.subject; if (c && c.zone === 'graveyard') { this.remove(c); this.put(c, c.owner, 'exile'); if (source?.id) c.flags.exiledWith = source.id; if (ctx.memo) (ctx.memo.exiled ||= []).push(c); } return; }
      // v1.112: "If that creature would die this turn, exile it instead" (Agate Assault, Fanged Flames): the creature just damaged.
      case 'exileIfDies': { const list = (ctx.memo?.prev || []).map((z) => z.perm).filter((q) => q?.zone === 'battlefield'); for (const q of list) q.flags.exileIfDiesTurn = this.turn; return; }
      case 'exileIfLeaves': { const c = this.lastAffected; if (c && c.zone === 'battlefield') c.flags.exileIfLeaves = true; return; }
      case 'rebirth': { for (const p of perms) p.flags.rebirth = this.turn; if (perms[0]) this.log(`${perms[0].def.name} will return if it dies this turn.`); return; }
      case 'necro': {
        const c = pl.library[pl.library.length - 1]; if (!c) return;
        await this.moveCard(c, 'exile'); c.flags.faceDown = true; c.flags.toHandAtEnd = true;
        this.log(`${pl.name} exiles the top card of their library face down (it goes to their hand at the end step).`);
        return;
      }
      case 'animateDead': {
        const cands = this.alive.flatMap((p) => p.graveyard).filter((c) => c.def.isCreature);
        if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'Animate Dead'}: choose a creature card from a graveyard`, cards: cands, min: 1, max: 1, purpose: 'reanimate', source });
        if (!c) return;
        this.log(`${pl.name} returns ${c.def.name} to the battlefield.`);
        await this.moveCard(c, 'battlefield', { controller: pl });
        if (source?.zone === 'battlefield' && c.zone === 'battlefield') { source.attachedTo = c; source.flags.animated = c.id; }
        return;
      }
      case 'gifted2': {
        const names = new Set(); const pool = [];
        for (const c of [...pl.library].reverse()) if (c.def.name !== source?.def?.name && !names.has(c.def.name)) { names.add(c.def.name); pool.push(c); }
        const picks = pool.length >= 2 ? await pl.ctrl.chooseCards(this, pl, { title: 'Search for two cards with different names (an opponent picks which one you get)', cards: pool, min: 2, max: 2, purpose: 'tutor', source }) : [];
        this.shuffleLibrary(pl);
        if (picks.length < 2) return;
        const opp = this.opponents(pl)[0];
        let give = picks[0];
        if (opp) { if (opp.isAI) give = minBy(picks, (c) => c.def.cmc + (c.def.isCreature ? 1 : 0)); else [give] = await opp.ctrl.chooseCards(this, opp, { title: `${pl.name} gets one of these in hand (the other goes to the graveyard)`, cards: picks, min: 1, max: 1, purpose: 'target', source }); }
        for (const c of picks) { this.remove(c); this.put(c, pl, c === give ? 'hand' : 'graveyard'); }
        this.log(`${pl.name} reveals ${picks.map((c) => c.def.name).join(' and ')}; ${give.def.name} goes to their hand.`);
        return;
      }
      case 'hailfire': {
        const k = this.num(e.n, x);
        for (let i = 0; i < k && !this.over; i++) for (const o of this.opponents(pl)) {
          const perms2 = o.battlefield.filter((c) => !this.isLand(c));
          let pay = 'life';
          if (perms2.length || o.hand.length) {
            if (o.isAI) pay = o.life <= 3 * (k - i) + 3 || o.life <= 12 ? (o.hand.length ? 'discard' : 'sac') : 'life';
            else pay = (await o.ctrl.yesNo(this, o, `Torment ${i + 1}/${k}: lose 3 life? (No = sacrifice a nonland permanent or discard a card)`)) ? 'life' : (o.hand.length ? 'discard' : 'sac');
            if (pay === 'discard' && !o.hand.length) pay = perms2.length ? 'sac' : 'life';
            if (pay === 'sac' && !perms2.length) pay = o.hand.length ? 'discard' : 'life';
          }
          if (pay === 'life') this.loseLife(o, 3, source);
          else if (pay === 'discard') { const [c] = await o.ctrl.chooseCards(this, o, { title: 'Discard a card', cards: o.hand, min: 1, max: 1, purpose: 'discard' }); if (c) { this.log(`${o.name} discards ${c.def.name}.`); await this.moveCard(c, 'graveyard'); } }
          else { const [c] = await o.ctrl.chooseCards(this, o, { title: 'Sacrifice a nonland permanent', cards: perms2, min: 1, max: 1, purpose: 'sacrifice' }); if (c) { this.log(`${o.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } }
          await this.flushEvents();
        }
        await this.checkSBA();
        return;
      }
      // ---- v1.38 ----
      // ---- v1.38: Slivers / Eldrazi ----
      case 'endTurn': {
        // Sundial of the Infinite: exile every spell on the stack, leave combat, go straight to the cleanup step.
        for (const it of [...this.stack]) { this.stack.splice(this.stack.indexOf(it), 1); it.countered = true; if (!it.isCopy) { it.card.zone = null; this.put(it.card, it.card.owner, 'exile'); } }
        this.combat = null; this.endTurnNow = true; this.log(`${pl.name} ends the turn.`, 'big'); return 'stop';
      }
      // v1.126 (Thrull Parasite): remove a counter of the chosen kind. The AI takes good counters off opponents' permanents and
      // bad ones (-1/-1, stun, …) off its own.
      case 'removeAnyCounter': {
        const BAD = ['m1m1', 'stun', 'age', 'bounty', 'doom', 'blight'];
        for (const p of perms) {
          for (let i = 0; i < (e.n || 1); i++) {
            const kinds = Object.keys(p.counters || {}).filter((k) => p.counters[k] > 0); if (!kinds.length) break;
            const mine = p.controller === pl; const pref = kinds.filter((k) => (BAD.includes(k)) === mine);
            const k = kinds.length === 1 ? kinds[0] : pl.isAI ? (pref[0] || kinds[0]) : ((await pl.ctrl.chooseModes(this, pl, kinds.map((k2) => ({ text: `${k2} counter (${p.counters[k2]})`, effects: [], k: k2 })), 1, source))?.[0]?.k || kinds[0]);
            p.counters[k]--; this.log(`${pl.name} removes a ${k} counter from ${p.def.name}.`);
          }
        }
        return;
      }
      // v1.126 (Shadowspear): the permanents opponents control right now lose these keywords until end of turn.
      case 'loseKwOpp': { for (const o of this.opponents(pl)) for (const p of o.battlefield) if (e.what !== 'creature' || this.isCreature(p)) { p.flags.loseKw = { turn: this.turn, kws: [...(p.flags.loseKw?.turn === this.turn ? p.flags.loseKw.kws : []), ...e.kws] }; } this.log(`Permanents ${pl.name}'s opponents control lose ${e.kws.join(' and ')} until end of turn.`); return; }
      case 'noHexproofOpp': pl.lighthouseTurn = this.turn; this.log(`Creatures ${pl.name}'s opponents control lose hexproof and shroud until end of turn.`); return;
      // v1.110: "For each opponent, destroy / exile / tap / goad / return up to one target <group> that player controls",
      // "For each opponent, ~ deals 3 damage to up to one target creature that player controls" (Tri-Sentinel), and
      // "… put up to one target creature card from that player's graveyard onto the battlefield under your control".
      case 'perOppAct': {
        const chosen = [];
        for (const o of e.everyone && !pl.isAI ? [...this.opponents(pl), pl] : this.opponents(pl)) { // v1.169: "for each player" — your own is optional, and the AI leaves its own alone
          const fromGy = e.act === 'reanimate';
          const cands = fromGy ? o.graveyard.filter((c) => this.cardMatchesText(c.def, e.cardFilter || 'creature'))
            : o.battlefield.filter((q) => this.matchesFilter(q, { ...e.filter, controller: null }, o, source) && (e.filter.types.includes('creature') ? this.isCreature(q) : true) && !this.hasKw(q, 'hexproof') && !this.hasKw(q, 'shroud') && !this.protFrom(q, source));
          if (!cands.length) continue;
          const [c] = await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'Effect'}: choose up to one ${fromGy ? 'card in ' + o.name + "'s graveyard" : 'permanent ' + o.name + ' controls'}`, cards: cands, min: 0, max: 1, purpose: 'target', negative: e.act !== 'reanimate', source });
          if (c) chosen.push(c);
        }
        for (const c of chosen) {
          if (e.act === 'reanimate') { if (c.zone === 'graveyard') { this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); await this.moveCard(c, 'battlefield', { controller: pl }); } continue; }
          if (c.zone !== 'battlefield') continue;
          if (e.act === 'destroy') { this.log(`${c.def.name} is destroyed.`); await this.destroy(c); }
          else if (e.act === 'exile') { if (e.untilLeaves && source?.zone !== 'battlefield') continue; this.log(`${c.def.name} is exiled.`); await this.moveCard(c, 'exile'); if (e.untilLeaves && c.zone === 'exile') { c.flags.exiledWith = source.id; c.flags.exiledUntil = source.id; } }
          else if (e.act === 'bounce') { this.log(`${c.def.name} returns to its owner's hand.`); await this.moveCard(c, 'hand'); }
          else if (e.act === 'tap') { c.tapped = true; this.log(`${c.def.name} is tapped.`); }
          else if (e.act === 'stealEOT') this.changeControl(c, pl, { eot: true }); // v1.144 (nightly)
          else if (e.act === 'steal') this.changeControl(c, pl, {});
          else if (e.act === 'goad') { c.goadedBy = pl.id; this.log(`${c.def.name} is goaded: it must attack, and not ${pl.name}, if able.`); }
          else if (e.act === 'damage') this.dealDamage(source, { kind: 'perm', perm: c }, n);
        }
        const live = chosen.filter((c) => c.zone === 'battlefield');
        if (ctx.memo) { ctx.memo.chosenPerms = live; ctx.memo.prev = live.map((c) => ({ perm: c, controller: c.controller, power: this.isCreature(c) ? this.power(c) : 0 })); }
        return;
      }
      case 'perOppPick': {
        const odd = e.parity === 'odd';
        for (const o of this.opponents(pl)) {
          const cands = o.battlefield.filter((q) => (q.def.cmc || 0) % 2 === (odd ? 1 : 0) && !this.hasKw(q, 'hexproof') && !this.hasKw(q, 'shroud') && !this.protFrom(q, source));
          if (!cands.length) continue;
          const [c] = await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: exile up to one permanent ${o.name} controls with an ${e.parity} mana value`, cards: cands, min: 0, max: 1, purpose: 'target', negative: true });
          if (c) { this.log(`${c.def.name} is exiled.`); await this.moveCard(c, 'exile'); }
        }
        return;
      }
      case 'forgeCounter': for (const p of perms) { if (this.isCreature(p)) this.addCounters(p, 'p1p1', 1); if (this.isType(p, 'planeswalker')) p.counters.loyalty = (p.counters.loyalty || 0) + 1; this.log(`${p.def.name} gets a counter (Forge of Heroes).`); } return;
      case 'stealSubject': { const c = ctx.subject; if (c && !c.isToken && c.zone === 'graveyard') { this.log(`${pl.name} puts ${c.def.name} onto the battlefield under their control.`); await this.moveCard(c, 'battlefield', { controller: pl }); } return; }
      case 'exileVictim': { const v = ctx.victim; if (v?.zone === 'battlefield') { this.log(`${v.def.name} is exiled.`); await this.moveCard(v, 'exile'); } return; }
      case 'sacSelfTokensPower': {
        if (source?.zone !== 'battlefield') return;
        const k = Math.max(0, this.power(source)); await this.sacrifice(source);
        for (let i = 0; i < this.tokenCount(pl, e.token, k); i++) await this.createToken(pl, e.token, 0, null);
        this.log(`${pl.name} sacrifices ${source.def.name} and creates ${k} ${e.token.name} token(s).`); return;
      }
      case 'sowerExile': {
        const o = players[0]; if (!o) return;
        for (let i = 0; i < n && o.library.length; i++) { const c = o.library.pop(); c.zone = null; this.put(c, o, 'exile'); }
        this.log(`${o.name} exiles the top ${n} cards of their library.`);
        const lands = o.exile.filter((c) => c.def.isLand);
        const pick = pl.isAI ? lands : await pl.ctrl.chooseCards(this, pl, { title: `Put any number of ${o.name}'s exiled lands onto the battlefield under your control`, cards: lands, min: 0, max: lands.length, purpose: 'reanimate' });
        for (const c of pick) await this.moveCard(c, 'battlefield', { controller: pl });
        if (pick.length) this.log(`${pl.name} puts ${pick.length} land(s) from ${o.name}'s exile onto the battlefield.`);
        return;
      }
      case 'addSubtype': for (const p of perms) { (p.flags.addSubtypes ||= []).push(e.sub); this.log(`${p.def.name} becomes a ${e.sub[0].toUpperCase() + e.sub.slice(1)} in addition to its other types.`); } return;
      case 'turnFaceUp': {
        const fd = pl.battlefield.filter((q) => this.isFaceDown(q) || (q.manifestOf?.zone === 'exile' && q.manifestOf.def.isCreature)); const rd = (q) => q.permDef || q.manifestOf.def;
        if (!fd.length) return;
        const [m] = pl.isAI ? [...fd].sort((a2, b2) => (rd(b2).cmc || 0) - (rd(a2).cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Turn a face-down creature face up', cards: fd, min: 0, max: 1, purpose: 'target' });
        if (m) await this.turnFaceUp(m);
        return;
      }
      case 'exileTopFaceDown': { const c = pl.library.pop(); if (!c) return; c.zone = null; this.put(c, pl, 'exile'); c.flags.faceDown = true; ctx.memo.faceDown = c; this.log(`${pl.name} exiles the top card of their library face down.`); return; }
      case 'linkExiledToToken': { const tk = (ctx.memo?.created || []).filter((q) => q.zone === 'battlefield').pop(); if (tk && ctx.memo.faceDown) tk.linkedExile = ctx.memo.faceDown; return; }
      case 'copyAbility': {
        const pa = this.pendingAbility; if (!pa || pa.countered || (e.trig && !pa.isTrig)) return;
        if (e.trig) { this.copyNext = (this.copyNext || 0) + 1; this.log(`${source?.def?.name || 'An effect'} copies ${pa.source.def.name}'s triggered ability.`); return; } // it runs just before the original, with all it knows about the event
        const ch = await this.chooseForEffects(pl, pa.effects, pa.source) || { effects: pa.effects, targets: pa.targets };
        this.log(`${source?.def?.name || 'An effect'} copies ${pa.source.def.name}'s ability.`);
        await this.runEffects(ch.effects, { source: pa.source, controller: pl, targets: ch.targets });
        return;
      }
      case 'mentor': {
        if (!source || source.zone !== 'battlefield') return;
        const cands = (this.combat?.attackers || []).map((a) => a.attacker).filter((q) => q !== source && q.zone === 'battlefield' && this.power(q) < this.power(source) && !this.protFrom(q, source) && !(q.controller !== pl && (this.hasKw(q, 'hexproof') || this.hasKw(q, 'shroud'))));
        if (!cands.length) return;
        const pick = pl.isAI ? cands.filter((q) => q.controller === pl).sort((a2, b2) => this.power(b2) - this.power(a2))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: mentor — a +1/+1 counter on an attacking creature with less power`, cards: cands, min: 1, max: 1, purpose: 'target' }))[0];
        if (pick) { this.addCounters(pick, 'p1p1', 1); this.log(`${source.def.name} mentors ${pick.def.name}.`); }
        return;
      }
      case 'selfToLibraryNth': {
        const c = source; if (!c || !['graveyard', 'exile'].includes(c.zone) || c.isToken) return;
        if (!(c.owner.isAI || await c.owner.ctrl.yesNo(this, c.owner, `Put ${c.def.name} into your library ${e.n === 3 ? 'third' : e.n === 2 ? 'second' : e.n + 'th'} from the top?`, c))) return;
        this.remove(c); const lib = c.owner.library; c.zone = 'library'; c.zoneOwner = c.owner; lib.splice(Math.max(0, lib.length - (e.n - 1)), 0, c);
        this.log(`${c.def.name} is put into its owner's library ${e.n === 3 ? 'third' : e.n} from the top.`);
        return;
      }
      case 'attachEquip': {
        const eqs = e.attachedOnly ? this.allPerms().filter((q) => (q.def.subtypes.includes('equipment') || (q.def.subtypes.includes('aura') && /^creature/.test(q.def.enchant || ''))) && q.attachedTo?.zone === 'battlefield' && q.attachedTo.controller === pl && this.isCreature(q.attachedTo)) /* v1.154: Halvar */ : e.which === 'target' ? (ctx.targets || []).flat().map((z) => z?.perm).filter((q) => q?.zone === 'battlefield' && q.def.subtypes.includes('equipment')) : e.which === 'self' ? [source].filter((q) => q?.zone === 'battlefield') : pl.battlefield.filter((q) => q.def.subtypes.includes('equipment') || (e.auras && q.def.subtypes.includes('aura') && /^creature/.test(q.def.enchant || ''))); // v1.126: Auras too (Codsworth)
        const to = e.to === 'target' ? perms[0] : (ctx.memo?.created || []).filter((q) => q.zone === 'battlefield').pop() || (ctx.memo?.prev || []).map((z) => z.perm).find((q) => q?.zone === 'battlefield') || ctx.subject;
        if (!to || to.zone !== 'battlefield' || !this.isCreature(to) || !eqs.length) return;
        const pick = e.which === 'self' || e.which === 'target' ? eqs[0] : pl.isAI ? eqs.filter((q) => q.attachedTo !== to).sort((a2, b2) => (a2.attachedTo ? 1 : 0) - (b2.attachedTo ? 1 : 0) || b2.def.cmc - a2.def.cmc)[0] : (await pl.ctrl.chooseCards(this, pl, { title: `Attach ${e.auras ? 'an Aura or Equipment' : 'an Equipment'} to ${to.def.name}?`, cards: eqs, min: 0, max: 1, purpose: 'equip' }))[0];
        if (!pick || pick.attachedTo === to) return;
        pick.attachedTo = to; this.log(`${pick.def.name} is attached to ${to.def.name}.`);
        return;
      }
      case 'attackedLose': {
        if (source?.flags?.attackedTurn !== this.turn) return;
        const ids = new Set(source.flags.attackedIds?.turn === this.turn ? source.flags.attackedIds.ids : [source.flags.lastAttackedId]);
        for (const o of this.opponents(pl)) if (ids.has(o.id)) await this.eliminate(o, `${source.def.name}: ${pl.name} has 15 or more life than they started with`);
        await this.checkSBA(); return;
      }
      case 'exploreEach': for (const q of pl.battlefield.filter((c) => this.isCreature(c) && this.hasSubtype(c, e.filter))) await this.runEffect({ type: 'explore', who: 'subject' }, { ...ctx, subject: q, targets: [] }); return;
      case 'returnAllGy': {
        let list = (e.allGy ? this.alive.flatMap((q) => q.graveyard) : pl.graveyard).filter((c) => (e.filter === 'permanent' ? c.def.isPermanentCard || c.def.isLand : this.cardMatchesText(c.def, e.filter))); // v1.165: allGy — "from all graveyards … under their owners' control"
        if (e.chosen) { const ty = ctx.memo?.chosenType || this.favouriteType(pl); list = list.filter((c) => this.hasSubtype(c, ty)); } // v1.154: Bloodline Bidding
        if (e.distinct) { const seen = new Set(); list = list.filter((c) => !seen.has(c.def.name) && seen.add(c.def.name)); if (!pl.isAI) list = await pl.ctrl.chooseCards(this, pl, { title: 'Return any number of permanent cards with different names', cards: list, min: 0, max: list.length, purpose: 'reanimate' }); }
        this.log(`${pl.name} returns ${list.length} ${e.filter} card(s) from the graveyard to the battlefield${e.tapped ? ' tapped' : ''}.`);
        for (const c of list) if (c.zone === 'graveyard') await this.moveCard(c, 'battlefield', { controller: e.allGy && !e.mine ? c.owner : pl, tapped: e.tapped });
        if (ctx.memo) ctx.memo.reanimated = list.filter((c) => c.zone === 'battlefield'); // v1.170
        return;
      }
      case 'sacAllColored': for (const q of this.alive) for (const c of [...q.battlefield]) if (this.colorsOf(c).length) await this.sacrifice(c); this.log('Each player sacrifices their colored permanents.'); return;
      case 'copyEachToken': for (const tk of pl.battlefield.filter((q) => q.isToken && this.isCreature(q))) { const sf = tk.def.sf || { name: tk.def.name, type_line: tk.def.typeLine, oracle_text: tk.def.oracle, power: tk.def.power, toughness: tk.def.toughness }; await this.createTokenFromSf(pl, sf, tk.def); } return;
      case 'copySelfToken': { if (!source?.def) return; await this.createTokenFromSf(pl, source.def.sf || null, source.def); return; }
      case 'castCommanderFree': {
        const cs = pl.command.filter((c) => c.isCommander);
        const pick = cs.length > 1 ? (await pl.ctrl.chooseCards(this, pl, { title: 'Cast a commander for free', cards: cs, min: 0, max: 1, purpose: 'cast' }))[0] : cs[0];
        if (pick && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Cast ${pick.def.name} without paying its mana cost (commander tax still applies)?`, source))) await this.castSpell(pl, pick, { free: true, keepTax: true });
        return;
      }
      case 'revealTop': { const c = pl.library[pl.library.length - 1]; if (ctx.memo) ctx.memo.revealed = c || null; if (c) this.log(`${pl.name} reveals ${c.def.name}.`); return; }
      case 'revealedToBattlefield': { const c = (ctx.memo.revealed ??= pl.library[pl.library.length - 1] || null); ctx.memo.revealedDone = false; if (c && c.zone === 'library' && (c.def.isPermanentCard || c.def.isLand) && c.def.cmc <= e.maxCmc && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Put ${c.def.name} onto the battlefield?`, source))) { ctx.memo.revealedDone = true; await this.moveCard(c, 'battlefield', { controller: pl }); } return; }
      case 'revealedToHand': { const c = ctx.memo?.revealed; if (c && c.zone === 'library' && !ctx.memo.revealedDone) { this.remove(c); this.put(c, pl, 'hand'); this.log(`${pl.name} puts ${c.def.name} into their hand.`); } return; }
      case 'sacAnyDraw': {
        const cands = pl.battlefield.filter((c) => c !== source);
        const pick = pl.isAI ? cands.filter((c) => c.isToken && !this.isCreature(c)) : await pl.ctrl.chooseCards(this, pl, { title: 'Sacrifice any number of other permanents (draw that many)', cards: cands, min: 0, max: cands.length, purpose: 'sacrifice' });
        for (const c of pick) await this.sacrifice(c);
        if (pick.length) { this.log(`${pl.name} sacrifices ${pick.length} permanent(s) and draws that many.`); await this.draw(pl, pick.length); }
        return;
      }
      // ---- v1.150 (nightly) ----
      // Torrential Gearhulk, Efreet Flamepainter, Dreadhorde Arcanist: cast an instant/sorcery card from your graveyard now, free (then exile it).
      // Chandra, Acolyte of Flame (not free): it may be cast from the graveyard this turn.
      case 'castGyNow': {
        const maxMv = e.maxMv === '@selfPower' ? (source?.zone === 'battlefield' ? Math.max(0, this.power(source)) : 0) : e.maxMv;
        const cands = (e.anyGy ? this.players.flatMap((q) => q.graveyard) : pl.graveyard).filter((c) => (!c.def.isLand || (e.play && this.activePlayer() === pl && pl.landsPlayed < this.landCap(pl))) && this.cardMatchesText(c.def, e.filter) && (maxMv == null || (c.def.cmc || 0) <= maxMv));
        if (!cands.length) return;
        const best = [...cands].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0];
        const [c] = pl.isAI ? [best] : await pl.ctrl.chooseCards(this, pl, { title: `${e.play ? 'Play' : 'Cast'} a ${e.filter} card from ${e.anyGy ? 'a' : 'your'} graveyard${e.free ? ' without paying its mana cost' : ' this turn'}`, cards: cands, min: 0, max: 1, purpose: 'tutor' });
        if (!c) return;
        if (!e.free) { c.flags.castFromGyTurn = this.turn; if (e.exileAfter) c.flags.fbTurn = this.turn; this.log(`${pl.name} may cast ${c.def.name} from the graveyard this turn.`); return; }
        if (c.def.isLand) { c.flags.castFromGyTurn = this.turn; await this.playLand(pl, c); return; } // v1.167: Horde of Notions
        this.log(`${pl.name} casts ${c.def.name} from the graveyard without paying its mana cost.`);
        await this.castSpell(pl, c, { free: true, exileAfter: !!e.exileAfter });
        return;
      }
      case 'prevGainToughness': for (const p of ctx.memo?.prev || []) this.gainLife(p.controller, p.toughness ?? (p.perm ? this.toughness(p.perm) : 0)); return; // Condemn
      case 'preventFromChosen': { // Pay No Heed: "Prevent all damage a source of your choice would deal this turn."
        const cands = this.allPerms().filter((q) => this.isCreature(q) || q.def.types.includes('planeswalker'));
        if (!cands.length) return;
        const theirs = cands.filter((q) => q.controller !== pl).sort((a2, b2) => (this.combat?.attackers?.some((z) => z.attacker === b2) - this.combat?.attackers?.some((z) => z.attacker === a2)) || this.power(b2) - this.power(a2));
        const [c] = pl.isAI ? [theirs[0] || cands[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Choose a source: all damage it would deal this turn is prevented', cards: cands, min: 1, max: 1, purpose: 'target' });
        if (!c) return;
        c.temp.push({ p: 0, t: 0, keywords: ['nodmgfrom'] }); this.log(`All damage ${c.def.name} would deal this turn will be prevented.`); return;
      }
      case 'fightPrevPair': { // Arena: your tapped creature fights a creature of an opponent's choice that they control.
        const got = (ctx.memo?.prev || []).map((z) => z.perm).filter((q) => q?.zone === 'battlefield' && this.isCreature(q));
        let [a, b] = got;
        if (a && !b) {
          const opps = this.opponents(a.controller).filter((o) => o.battlefield.some((q) => this.isCreature(q)));
          const o = pl.isAI ? opps.sort((x1, x2) => x2.battlefield.filter((q) => this.isCreature(q)).length - x1.battlefield.filter((q) => this.isCreature(q)).length)[0] : opps.length > 1 ? (await pl.ctrl.chooseCards(this, pl, { title: 'Choose an opponent', cards: opps.map((q) => q.battlefield.find((z) => this.isCreature(z))), min: 1, max: 1, purpose: 'target' }))?.[0]?.controller : opps[0];
          if (!o) return;
          const theirs = o.battlefield.filter((q) => this.isCreature(q));
          const pick = o.isAI ? [...theirs].sort((x1, x2) => (this.toughness(x2) > this.power(a)) - (this.toughness(x1) > this.power(a)) || this.power(x2) - this.power(x1))[0] : (await o.ctrl.chooseCards(this, o, { title: `Choose a creature you control to fight ${a.def.name}`, cards: theirs, min: 1, max: 1, purpose: 'target' }))?.[0];
          if (!pick) return; b = pick; b.tapped = true; this.log(`${o.name} chooses ${b.def.name}; it is tapped.`);
        }
        if (!a || !b) return;
        this.log(`${a.def.name} fights ${b.def.name}.`);
        const pa = this.power(a); const pb = this.power(b);
        this.dealDamage(a, { kind: 'perm', perm: b }, pa); this.dealDamage(b, { kind: 'perm', perm: a }, pb);
        return;
      }
      case 'animateVehicles': for (const p of pl.battlefield) if (this.hasSubtype(p, 'vehicle') && !this.isCreature(p)) { p.flags.animated = true; p.flags.animatedEOT = true; } this.log(`${pl.name}'s Vehicles become artifact creatures until end of turn.`); return;
      case 'transformNextUpkeep': if (source?.zone === 'battlefield') { (this.upkeepTransforms ||= []).push(source.id); this.log(`${source.def.name} will transform at the beginning of the next upkeep.`); } return;
      case 'regrowOpp': { // Nullmage Advocate: "Return two target cards from an opponent's graveyard to their hand."
        const opps = this.opponents(pl).filter((o) => o.graveyard.length >= e.n);
        if (!opps.length) return;
        const o = pl.isAI ? opps.sort((x1, x2) => x2.graveyard.filter((c) => c.def.isLand).length - x1.graveyard.filter((c) => c.def.isLand).length)[0] : opps[0];
        const picks = pl.isAI ? [...o.graveyard].sort((x1, x2) => (x2.def.isLand - x1.def.isLand) || (x1.def.cmc || 0) - (x2.def.cmc || 0)).slice(0, e.n) : await pl.ctrl.chooseCards(this, pl, { title: `Return ${e.n} cards from ${o.name}'s graveyard to their hand`, cards: o.graveyard, min: e.n, max: e.n, purpose: 'regrow' });
        for (const c of picks || []) { this.remove(c); this.put(c, o, 'hand'); }
        if (picks?.length) this.log(`${picks.map((c) => c.def.name).join(' and ')} return${picks.length === 1 ? 's' : ''} to ${o.name}'s hand.`);
        return;
      }
      case 'castFromGyThisTurn': {
        const cands = (e.anyGy ? this.players.flatMap((q) => q.graveyard) : pl.graveyard).filter((c) => !c.def.isLand && c.flags.castFromGyTurn !== this.turn && this.cardMatchesText(c.def, e.filter));
        if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Choose a ${e.filter || ''}${e.filter ? ' ' : ''}card you may cast from ${e.anyGy ? 'a' : 'your'} graveyard this turn`, cards: cands, min: 1, max: 1, purpose: 'regrow', source });
        if (c && c.owner !== pl) c.flags.gyBy = pl.index; if (c && e.lich && source?.id) c.flags.lichBy = { id: source.id, turn: this.turn };
        if (c) { c.flags.castFromGyTurn = this.turn; if (e.flashback || e.exileAfter) c.flags.fbTurn = this.turn; this.log(`${pl.name} may cast ${c.def.name} from the graveyard this turn${e.flashback ? ' (flashback: then it is exiled)' : ''}.`); }
        return;
      }
      case 'drawUpTo': { const k = Math.max(0, e.n - pl.hand.length); if (k) await this.draw(pl, k); return; }
      // Smothering Tithe (v1.84): the drawing player may pay {N}; if they don't, the rest happens.
      case 'unlessPays': {
        const who = ctx.that;
        if (who && !who.lost && who !== pl) {
          const plan = planPayment(this, who, parseCost(`{${e.n}}`), 0, 0);
          const pays = plan && (who.isAI ? this.activePlayer() === who && who.hand.length < 4 : await who.ctrl.yesNo(this, who, `Pay {${e.n}} for ${source?.def?.name || 'this'}? If you don't, ${pl.name} gets its effect.`, source));
          if (pays) { await executePayment(this, who, plan); this.log(`${who.name} pays {${e.n}} for ${source?.def?.name || 'it'}.`); return; }
        }
        await this.runEffects(e.effects, { ...ctx, targets: [] });
        return;
      }
      case 'drawUnlessPays': {
        const who = ctx.that; if (!who || who.lost || who === pl) { await this.draw(pl, 1); return; }
        if (e.n === 'x') e = { ...e, n: Math.max(0, x) }; // v1.154: Esper Sentinel
        const cost = parseCost(`{${e.n}}`); const plan = planPayment(this, who, cost, 0, 0);
        // The AI pays when it can spare the mana (keeps enough for its own turn only on an opponent's turn).
        const pays = plan && (who.isAI ? this.activePlayer() === who || e.n <= 1 || who.hand.length < 3 : await who.ctrl.yesNo(this, who, `Pay {${e.n}} so ${pl.name} doesn't draw a card (${source?.def?.name || ''})?`, source));
        if (pays) { await executePayment(this, who, plan); this.log(`${who.name} pays {${e.n}}.`); return; }
        const wants = pl.isAI || await pl.ctrl.yesNo(this, pl, `${source?.def?.name || ''}: draw a card?`, source);
        if (wants) await this.draw(pl, 1);
        return;
      }
      case 'extraTurnLoseMark': { const tags = pl.extraTurnTags || []; if (tags.length) tags[tags.length - 1] = 'lose'; return; } // v1.135: Final Fortune
      case 'extraTurn': { const who = players[0] || pl; who.extraTurns = (who.extraTurns || 0) + 1; (who.extraTurnTags ||= []).push(null); this.log(`${who.name} will take an extra turn after this one.`, 'big'); return; }
      // v1.114: "Choose an opponent": the AI picks the opponent with the most life (the biggest threat); a person picks.
      case 'chooseOpp': {
        const os = this.opponents(pl); if (!os.length) return;
        const o = pl.isAI || !pl.ctrl.pickPlayer || os.length === 1 ? [...os].sort((a, b) => b.life - a.life)[0] : (await pl.ctrl.pickPlayer(`${source?.def?.name || 'Choose'}: choose an opponent`, os)) || os[0];
        ctx.memo.that = o; this.log(`${pl.name} chooses ${o.name}.`); return;
      }
      case 'randomOpp': { const os = e.any ? [...this.alive] : this.opponents(pl); if (!os.length) return; const o = os[Math.floor(this.rng() * os.length)]; ctx.memo.that = o; this.log(`${source?.def?.name || 'An effect'} chooses ${o === pl ? pl.name : o.name} at random.`); return; }
      case 'addCounter': for (const p of e.who === 'self' ? [source].filter((q) => q?.zone === 'battlefield') : perms) { if (e.kind === 'loyalty' && !this.isType(p, 'planeswalker')) continue; p.counters[e.kind] = (p.counters[e.kind] || 0) + n; this.log(`${p.def.name} gets ${n} ${e.kind} counter(s).`); } return;
      case 'gainPerHand': { const o = players[0]; if (o) this.gainLife(pl, e.n * o.hand.length); return; }
      case 'winGame': {
        if (this.opponents(pl).some((o) => this.cantLoseOwn(o)) || pl.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'oppsCantLose'))) { this.log(`${pl.name} can't win the game right now.`, 'big'); return; } // v1.154: "your opponents can't win the game"
        this.log(`${pl.name} wins the game (${source?.def?.name || 'an effect'}).`, 'big');
        for (const o of this.opponents(pl)) await this.eliminate(o, `${pl.name} won the game with ${source?.def?.name || 'an effect'}`);
        await this.checkSBA(); return;
      }
      case 'subjectBitesSelf': { const sj = ctx.subject; if (sj?.zone === 'battlefield' && source?.zone === 'battlefield' && this.isCreature(sj)) { this.log(`${sj.def.name} deals ${this.power(sj)} damage to ${source.def.name}.`); this.dealDamage(sj, { kind: 'perm', perm: source }, this.power(sj)); } return; }
      case 'gainControl': {
        const list = e.itself ? [source].filter((p) => p?.zone === 'battlefield') : e.attached ? [source?.attachedTo].filter((p) => p?.zone === 'battlefield') : perms;
        const to = e.toThat ? ctx.that : pl; if (!to || to.lost) return;
        for (const p of list) this.changeControl(p, to, { eot: e.eot, whileSource: e.whileSource ? source : null, whileTapped: !!e.whileTapped });
        return;
      }
      // ---- v1.167: the newest precons ----
      case 'station': { // 702.184a: tapping isn't {T}, so a creature that just came in can do it
        const cs = pl.battlefield.filter((q) => q !== source && this.isCreature(q) && !q.tapped); if (!cs.length || source?.zone !== 'battlefield') return;
        const [c] = pl.isAI ? [[...cs].sort((a2, b2) => this.power(b2) - this.power(a2))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: tap which creature? It gets charge counters equal to its power.`, cards: cs, min: 0, max: 1, purpose: 'tap', source }); if (!c) return;
        c.tapped = true; this.queueEvent('tapped', { subject: c, player: pl }); const k = Math.max(0, this.power(c)); if (k) this.addCounters(source, 'charge', k); this.log(`${c.def.name} stations ${source.def.name}: ${source.counters.charge || 0} charge counter(s).`); this.syncStation(); return;
      }
      case 'phaseProliferated': { const cs = (ctx.memo?.proliferated || []).filter((q) => q.zone === 'battlefield'); if (!cs.length) return; const d = pl.isAI ? (this.stack.some((s) => s.controller !== pl) ? cs : []) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: which permanents phase out?`, cards: cs, min: 0, max: cs.length, purpose: 'keep', source }); for (const q of d || []) await this.phaseOut(q); return; }
      case 'counterChoice': { const q = perms[0]; if (!q) return; const p1 = pl.isAI ? !(q.def.station || q.def.statics.some((st) => st.kind === 'winAtCounters')) && this.isCreature(q) : (await pl.ctrl.chooseModes(this, pl, [{ text: 'A +1/+1 counter', effects: [], k: 1 }, { text: 'Two charge counters', effects: [], k: 0 }], 1, source))?.[0]?.k === 1; this.addCounters(q, p1 ? 'p1p1' : 'charge', p1 ? 1 : 2); this.log(`${q.def.name} gets ${p1 ? 'a +1/+1 counter' : 'two charge counters'}.`); return; }
      case 'animateArtifacts': return this.runEffects([{ type: 'animateTarget', p: e.p, t: e.t, keywords: [] }], { ...ctx, targets: [pl.battlefield.filter((q) => q.def.types.includes('artifact') && !this.isCreature(q)).map((perm) => ({ kind: 'perm', perm }))] });
      case 'giveLostCounters': { const q = perms[0]; const had = ctx.subject?.lastCounters || {}; if (!q) return; for (const [k, v] of Object.entries(had)) if (v > 0) this.addCounters(q, k, v); this.log(`${ctx.subject?.def?.name}'s counters go to ${q.def.name}.`); return; }
      case 'moveAllCounters': { const [from, to] = perms; if (!from || !to || from === to) return; const kinds = Object.entries(from.counters).filter(([, v]) => v > 0); if (!kinds.length) return;
        for (const [k, v] of kinds) { const m = pl.isAI ? v : Math.max(0, Math.min(v, (await pl.ctrl.chooseX(this, pl, source, v)) ?? v)); if (!m) continue; from.counters[k] -= m; this.addCounters(to, k, m); } this.log(`Counters move from ${from.def.name} to ${to.def.name}.`); return; }
      case 'copyArtifactX': { const cs = pl.battlefield.filter((q) => q !== source && q.def.types.includes('artifact') && !q.isToken && q.def.sf && (q.def.cmc || 0) === x); if (!cs.length || source?.zone !== 'battlefield') return; const [q] = pl.isAI ? cs : await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: become a copy of which artifact?`, cards: cs, min: 1, max: 1, purpose: 'copy', source }); if (!q) return; const was = source.def.name; source.def = makeDef({ ...q.def.sf }); this.log(`${was} becomes a copy of ${source.def.name}.`); return; }
      // ---- v1.171 (fourth part) ----
      case 'kardur': pl.kardurOn = true; this.log(`Until ${pl.name}'s next turn, opponents' creatures must attack, and not ${pl.name} if able.`); return;
      case 'riches': { let k = 0; const h0 = pl.library.length; await this.draw(pl, 1); if (h0) k++; for (const q of this.alive) if (q !== pl && q.library.length && (q.isAI ? this.alive.length > 2 : await q.ctrl.yesNo(this, q, `Draw a card? Each card drawn deals ${e.n} damage to a random opponent of ${pl.name}.`, source))) { await this.draw(q, 1); k++; } for (let i = 0; i < k; i++) { const os = this.opponents(pl).filter((o) => !o.lost); if (!os.length) return; const o = os[Math.floor(this.rng() * os.length)]; this.dealDamage(source, { kind: 'player', player: o }, e.n); this.log(`${o.name} is chosen at random and takes ${e.n} damage.`); } return; }
      case 'tormentor': { const o = players[0]; if (o && !o.lost) { const cs = o.battlefield.filter((c) => this.isCreature(c) && !this.cantSac(c)); const canPay = o.life >= e.n; let how = null; if (o.isAI) { const tk = cs.find((c) => c.isToken && this.power(c) <= 1); how = tk ? 'sac' : canPay && o.life > 12 ? 'life' : null; if (how === 'sac') { await this.sacrifice(tk); this.log(`${o.name} sacrifices ${tk.def.name}.`); return; } } else { const opts = [...(cs.length ? [{ text: 'Sacrifice a creature', effects: [], z: 'sac' }] : []), ...(canPay ? [{ text: `Pay ${e.n} life`, effects: [], z: 'life' }] : []), { text: `Let ${pl.name} draw a card`, effects: [], z: null }]; how = (await o.ctrl.chooseModes(this, o, opts, 1, source))?.[0]?.z; if (how === 'sac') { const [c] = await o.ctrl.chooseCards(this, o, { title: 'Sacrifice a creature', cards: cs, min: 1, max: 1, purpose: 'sacrifice', source }) || []; await this.sacrifice(c || cs[0]); return; } } if (how === 'life') { this.loseLife(o, e.n, source); this.log(`${o.name} pays ${e.n} life.`); return; } } await this.draw(pl, 1); this.log(`${pl.name} draws a card.`); return; }
      case 'debase': { const o = (this.combat?.attackers || []).find((a) => a.attacker === source)?.defender || ctx.that; const cs = (o?.graveyard || []).filter((c) => c.def.isCreature); if (!cs.length) return; const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: `Take which creature card from ${o.name}'s graveyard?`, cards: cs, min: 1, max: 1, purpose: 'reanimate', source }) || []; if (c) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); } return; }
      case 'scythe': { const got = []; for (const o of this.opponents(pl)) { if (!o.hand.length) continue; const [c] = await o.ctrl.chooseCards(this, o, { title: 'Discard a card (the highest mana value costs life)', cards: o.hand, min: 1, max: 1, purpose: 'discard', source }) || []; got.push([o, c || o.hand[0]]); } for (const [o, c] of got) { await this.moveCard(c, 'graveyard'); this.log(`${o.name} discards ${c.def.name}.`); } const top = Math.max(0, ...got.map(([, c]) => c.def.cmc || 0)); if (top) for (const [o, c] of got) if ((c.def.cmc || 0) === top) { this.loseLife(o, top, source); this.log(`${o.name} loses ${top} life.`); } return; }
      case 'soulShatter': { const got = []; for (const o of this.opponents(pl)) { const cs = o.battlefield.filter((c) => (this.isCreature(c) || this.isType(c, 'planeswalker'))); const top = Math.max(-1, ...cs.map((c) => c.def.cmc || 0)); const xs = cs.filter((c) => (c.def.cmc || 0) === top && !this.cantSac(c)); if (!xs.length) continue; const [c] = xs.length === 1 ? xs : await o.ctrl.chooseCards(this, o, { title: 'Sacrifice one with the highest mana value', cards: xs, min: 1, max: 1, purpose: 'sacrifice', source }) || []; got.push([o, c || xs[0]]); } for (const [o, c] of got) { this.log(`${o.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } return; }
      case 'wildfire': { const q = this.alive[Math.floor(this.rng() * this.alive.length)]; this.log(`${q.name} is chosen at random.`); const cs = q.graveyard.filter((c) => c.def.isInstant || c.def.isSorcery || c.def.types.includes('instant') || c.def.types.includes('sorcery')); if (!cs.length) return; const [c] = q.isAI ? [...cs].sort((a2, b2) => (q === pl ? (b2.def.cmc || 0) - (a2.def.cmc || 0) : (a2.def.cmc || 0) - (b2.def.cmc || 0))) : await q.ctrl.chooseCards(this, q, { title: `Exile an instant or sorcery card (${pl.name} may cast a copy)`, cards: cs, min: 1, max: 1, purpose: 'exileGy', source }) || []; const c2 = c || cs[0]; await this.moveCard(c2, 'exile'); this.log(`${q.name} exiles ${c2.def.name}.`);
        const cp = { ...this.makeCard(c2.def, pl), isCopy: true, castCopy: true }; if (!this.castHasTargets(pl, cp) || !(pl.isAI || await pl.ctrl.yesNo(this, pl, `Cast a copy of ${c2.def.name} for free?`, c2))) return; this.put(cp, pl, 'exile'); const ok = await this.castSpell(pl, cp, { free: true, exileAfter: true }); if (!ok && cp.zone === 'exile') this.remove(cp); return; }
      case 'boxIn': { const c = pl.library[pl.library.length - 1]; if (!c) return; if (!pl.isAI) await pl.ctrl.chooseCards(this, pl, { title: 'The top card of your library (it is exiled face down)', cards: [c], min: 0, max: 0, purpose: 'look', source }); await this.moveCard(c, 'exile'); if (c.zone === 'exile') { c.flags.exiledWith = source?.id; c.flags.faceDown = true; } this.log(`${pl.name} exiles the top card of their library face down.`); return; }
      case 'boxOut': { const cs = this.exiledWith(source).filter((c) => c.owner === pl); for (const c of cs) Object.assign(c.flags, { playBy: pl, playUntil: 1e9, playOnlyTurn: this.turn }); this.log(`${pl.name} may play ${cs.length} card(s) exiled with ${source.def.name} this turn.`); return; }
      case 'marchAll': return this.runEffect({ type: 'copyToken' }, { ...ctx, t: pl.battlefield.filter((q) => this.isCreature(q) && this.isType(q, 'artifact')).map((perm) => ({ kind: 'perm', perm })) });
      case 'sanwell': { const top = []; for (let i = 0; i < 6 && pl.library.length; i++) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'exile'); top.push(c); } this.log(`${pl.name} exiles ${top.map((c) => c.def.name).join(', ')}.`); const cs = top.filter((c) => c.zone === 'exile' && (c.def.subtypes.includes('vehicle') || (c.def.isCreature && c.def.types.includes('artifact')))); const can = cs.filter((c) => this.canAfford(pl, this.castCost(c).cost)); const [c] = !can.length ? [] : pl.isAI ? [...can].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Cast one of these (you pay its cost)?', cards: can, min: 0, max: 1, purpose: 'tutor', source }) || []; if (c) await this.castSpell(pl, c, {}); for (const r of top.filter((z) => z.zone === 'exile').sort(() => this.rng() - 0.5)) { this.remove(r); this.put(r, pl, 'library', false); } return; }
      case 'scholar': { const cs = pl.library.filter((c) => c.def.isLand && c.def.subtypes.includes('plains')); const [c] = !cs.length ? [] : pl.isAI ? cs : await pl.ctrl.chooseCards(this, pl, { title: 'Search for a Plains card', cards: cs, min: 0, max: 1, purpose: 'ramp', source }) || []; if (c) { const nl = (q) => q.battlefield.filter((z) => this.isLand(z)).length; const ok = this.opponents(pl).some((o) => nl(o) > nl(pl)); if (ok && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Put ${c.def.name} onto the battlefield tapped? (No: into your hand)`, c))) await this.moveCard(c, 'battlefield', { controller: pl, tapped: true }); else { this.remove(c); this.put(c, pl, 'hand'); } this.log(`${pl.name} finds ${c.def.name}.`); } this.shuffleLibrary(pl); return; }
      case 'copyPaidExile': { const c = (source?.paidExile || [])[0]; if (!c?.def?.sf) return; const sf = c.def.types.includes('artifact') ? c.def.sf : { ...c.def.sf, type_line: String(c.def.sf.type_line).replace(/^((?:Legendary |Snow |Token )*)/, '$1Artifact '), oracle_id: `${c.def.sf.oracle_id}:art` }; await this.createTokenFromSf(pl, sf); this.log(`${pl.name} creates a copy of ${c.def.name}.`); return; }
      case 'wreck': { const q = players[0]; if (!q) return; const ids = new Set(this.th.toGy.filter((r) => r.from === 'battlefield').map((r) => r.c.id)); const k = q.graveyard.filter((c) => !c.def.isLand && ids.has(c.id)).length; if (k) await this.runEffect({ type: 'token', n: k, tapped: true, kind: 'powerstone', name: 'Powerstone' }, { ...ctx, targets: [], t: [] }); return; }
      case 'satchel': { const c = pl.library[pl.library.length - 1]; if (!c) return; this.log(`${pl.name} reveals ${c.def.name}.`); if (c.def.isCreature) await this.runEffect({ type: 'token', n: 1, p: 1, t: 1, colors: ['G'], name: 'Saproling', subtypes: ['saproling'], text: '' }, { ...ctx, targets: [], t: [] }); if (c.def.isLand) await this.moveCard(c, 'battlefield', { controller: pl }); if (!c.def.isCreature && !c.def.isLand) await this.runEffect({ type: 'gainLife', n: 2 }, { ...ctx, targets: [], t: [] }); return; }
      case 'fromAshes': { const cnt = new Map(); for (const p of this.allPerms()) if (this.isLand(p) && !p.def.supertypes?.includes('basic')) { const o = p.controller; await this.destroy(p); if (p.zone !== 'battlefield') cnt.set(o, (cnt.get(o) || 0) + 1); } for (const [o, k] of cnt) { const cs = o.library.filter((c) => c.def.isLand && c.def.supertypes?.includes('basic')); const picks = !cs.length ? [] : o.isAI ? cs.slice(0, k) : await o.ctrl.chooseCards(this, o, { title: `Search for up to ${k} basic land${k === 1 ? '' : 's'}`, cards: cs, min: 0, max: Math.min(k, cs.length), purpose: 'ramp', source }) || []; for (const c of picks) await this.moveCard(c, 'battlefield', { controller: o }); this.shuffleLibrary(o); this.log(`${o.name} loses ${k} nonbasic land(s) and finds ${picks.length} basic(s).`); } return; }
      case 'chooseDirection': { if (source?.zone !== 'battlefield') return; const [d] = pl.isAI ? [{ z: 'left' }] : await pl.ctrl.chooseModes(this, pl, [{ text: 'Left — each player attacks the next player in turn order', effects: [], z: 'left' }, { text: 'Right — each player attacks the previous player', effects: [], z: 'right' }], 1, source) || []; source.flags.direction = d?.z || 'left'; this.log(`${source.def.name}: ${source.flags.direction} is chosen.`); return; }
      case 'warCadence': this.warCadence = { turn: this.turn, n: (this.warCadence?.turn === this.turn ? this.warCadence.n : 0) + x }; this.log(`This turn each blocking creature costs {${x}}.`); return;
      case 'witchHunt': { const os = this.opponents(pl).filter((o) => !o.lost); if (!os.length || source?.zone !== 'battlefield') return; this.changeControl(source, os[Math.floor(this.rng() * os.length)], {}); return; }
      // ---- v1.171 (third part) ----
      case 'welder': { const p = perms[0]; if (p?.zone !== 'battlefield') return; const o = p.controller; const cs = o.graveyard.filter((c) => c.def.types.includes('artifact')); if (!cs.length) return; const v = (c) => c.def.cmc || 0; const srt = [...cs].sort((a2, b2) => (o === pl ? v(b2) - v(a2) : v(a2) - v(b2)));
        const [c] = pl.isAI ? srt : await pl.ctrl.chooseCards(this, pl, { title: `Which artifact card comes back for ${p.def.name}?`, cards: cs, min: 1, max: 1, purpose: 'reanimate', source }) || []; const c2 = c || srt[0]; if (pl.isAI && (o === pl ? v(c2) <= v(p) : v(c2) >= v(p))) return; await this.sacrifice(p); if (p.zone === 'battlefield') return; await this.moveCard(c2, 'battlefield', { controller: o }); this.log(`${o.name} trades ${p.def.name} for ${c2.def.name}.`); return; }
      case 'inciteRebellion': { const hits = this.alive.map((q) => [q, q.battlefield.filter((c) => this.isCreature(c))]); for (const [q, cs] of hits) { if (!cs.length) continue; this.dealDamage(source, { kind: 'player', player: q }, cs.length); for (const c of cs) if (c.zone === 'battlefield') this.dealDamage(source, { kind: 'perm', perm: c }, cs.length); this.log(`${q.name} and their creatures take ${cs.length} damage each.`); } return; }
      case 'enchBane': { const p = perms[0]; if (p?.zone !== 'battlefield') return; const o = p.controller; const k = p.def.cmc || 0; if (!k) return; const sac = o.isAI ? k >= o.life || (k >= 5 && k > (p.def.cmc || 0) + 2) : await o.ctrl.yesNo(this, o, `Sacrifice ${p.def.name}? Otherwise it deals ${k} damage to you.`, p); if (sac) { await this.sacrifice(p); this.log(`${o.name} sacrifices ${p.def.name}.`); } else this.dealDamage(p, { kind: 'player', player: o }, k); return; }
      case 'readRunes': { const h0 = pl.hand.length; await this.draw(pl, x); const k = Math.max(0, pl.hand.length - h0); for (let i = 0; i < k; i++) { const own = pl.battlefield.filter((c) => !this.cantSac(c)); let sac = null; if (own.length && !pl.isAI) [sac] = await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice a permanent, or choose none to discard a card (${i + 1} of ${k})`, cards: own, min: 0, max: 1, purpose: 'sacrifice', source }) || []; else if (pl.isAI) sac = own.find((c) => c.isToken && !this.isCreature(c)) || null; if (sac) { await this.sacrifice(sac); this.log(`${pl.name} sacrifices ${sac.def.name}.`); } else await this.runEffect({ type: 'loot', draw: 0, discard: 1, discardFirst: true }, { ...ctx, targets: [] }); } return; }
      case 'dieSuspend': { const c = ctx.subject?.def ? ctx.subject : source; if (c?.zone !== 'graveyard' || c.isToken) return; await this.moveCard(c, 'exile'); if (c.zone === 'exile') { c.counters = { time: e.n }; c.flags.suspended = true; this.log(`${c.def.name} is exiled with ${e.n} time counters (suspend).`); } return; }
      case 'liquimetal': for (const p of perms) { p.temp.push({ p: 0, t: 0, addTypes: ['artifact'] }); this.log(`${p.def.name} is also an artifact until end of turn.`); } return;
      case 'nextAffinity': pl.nextLess = { turn: this.turn, n: 0, per: 'artifact' }; this.log(`${pl.name}'s next spell this turn has affinity for artifacts.`); return;
      case 'urn': { if (source?.zone !== 'battlefield' || source.tapped) return; const q = this.activePlayer(); const k = q.battlefield.filter((c) => this.isType(c, 'artifact')).length; if (k) { await this.runEffect({ type: 'addMana', symbols: Array(k).fill('C') }, { ...ctx, controller: q, targets: [] }); this.log(`${q.name} adds ${k} colorless mana.`); } return; }
      case 'humiliate': for (const o of this.opponents(pl)) for (const p of o.battlefield) if (this.isCreature(p)) p.temp.push({ base: [e.p, e.t], keywords: ['noabilities'] }); this.log(`Opponents' creatures are ${e.p}/${e.t} with no abilities until end of turn.`); return;
      case 'untapSelfAnd': for (const p of pl.battlefield) if (p === source || (e.sub && this.hasSubtype(p, e.sub))) p.tapped = false; this.log(`${source?.def?.name} and the other ${e.sub} untap.`); return;
      case 'trialBounce': { const p = perms[0]; if (!p) return; const cs = new Set(); for (const a of this.combat?.attackers || []) { if (a.attacker === p) for (const q of a.blockers) cs.add(q); if (a.blockers.includes(p)) cs.add(a.attacker); } for (const q of cs) if (q.zone === 'battlefield') { await this.moveCard(q, 'hand'); this.log(`${q.def.name} returns to its owner's hand.`); } return; }
      case 'armory': { if (source?.zone !== 'battlefield') return; const cs = this.legalTargets({ types: ['artifact'], controller: null, count: 1 }, pl, source).map((z) => z.perm).filter((q) => q && this.hasSubtype(q, 'equipment') && q.attachedTo !== source); if (!cs.length) return; const picks = pl.isAI ? cs : await pl.ctrl.chooseCards(this, pl, { title: `Attach which Equipment to ${source.def.name}?`, cards: cs, min: 0, max: cs.length, purpose: 'equipMany', source }) || []; for (const q of picks) { q.attachedTo = source; this.queueEvent('attached', { subject: q, player: pl }); this.log(`${q.def.name} is attached to ${source.def.name}.`); } return; }
      case 'exileOtherMade': { const now = new Set((ctx.memo?.created || []).filter((q) => q?.isToken)); for (const q of now) q.flags.madeWith = source?.id; if (!now.size) return; for (const q of this.allPerms()) if (q.isToken && q.flags.madeWith === source?.id && !now.has(q)) { await this.moveCard(q, 'exile'); this.log(`${q.def.name} is exiled.`); } return; }
      case 'nab': { const p = ctx.subject; if (p?.zone !== 'battlefield' || p.controller === pl) return; const back = p.controller.index; this.changeControl(p, pl, {}); if (p.controller === pl) p.flags.nabbed = { by: pl.index, back, at: (pl.turnsTaken || 0) + 1 }; return; }
      // ---- v1.171 (second part) ----
      case 'grandeur': { const who = []; for (const q of [...this.alive]) { const n2 = Math.max(0, ...[...q.command, ...this.allPerms()].filter((c) => c.isCommander && c.owner === q).map((c) => c.def.cmc || 0)); if (q.isAI ? n2 > q.hand.length && q.library.length > n2 + 5 : await q.ctrl.yesNo(this, q, `Discard your hand (${q.hand.length}) and draw ${n2} card${n2 === 1 ? '' : 's'}?`, source)) who.push([q, n2]); }
        for (const [q] of who) for (const c of [...q.hand]) await this.moveCard(c, 'graveyard'); for (const [q, n2] of who) { await this.draw(q, n2); this.log(`${q.name} discards their hand and draws ${n2}.`); } return; }
      case 'mobRule': { const cs = this.allPerms().filter((p) => this.isCreature(p) && (e.less ? this.power(p) <= e.n : this.power(p) >= e.n)); for (const p of cs) if (p.controller !== pl) this.changeControl(p, pl, { eot: true }); if (ctx.memo) ctx.memo.prev = cs.map((perm) => ({ kind: 'perm', perm })); this.log(`${pl.name} controls every creature with power ${e.n} or ${e.less ? 'less' : 'greater'} this turn.`); return; }
      case 'predHour': for (const p of pl.battlefield) if (this.isCreature(p)) p.temp.push({ p: 0, t: 0, keywords: ['menace'], gives: "Whenever ~ deals combat damage to a player, exile the top card of that player's library face down. You may look at and play that card for as long as it remains exiled, and you may spend mana as though it were mana of any color to cast that spell." }); this.log(`${pl.name}'s creatures gain menace and steal cards this turn.`); return;
      case 'predExile': { const o = ctx.that?.library ? ctx.that : null; const c = o?.library[o.library.length - 1]; if (!c) return; await this.moveCard(c, 'exile'); if (c.zone === 'exile') { Object.assign(c.flags, { playBy: pl, playUntil: 1e9, faceDown: true, anyMana: true }); this.log(`${pl.name} exiles the top card of ${o.name}'s library face down and may play it.`); } return; }
      case 'sinisterWaltz': { const cs = pl.graveyard.filter((c) => c.def.isCreature); if (cs.length < 3) { this.log('There are not three creature cards to choose.'); return; } const picks = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)).slice(0, 3) : await pl.ctrl.chooseCards(this, pl, { title: 'Choose three creature cards: two return at random', cards: cs, min: 3, max: 3, purpose: 'regrowMany', source }) || []; if (picks.length < 3) return;
        const last = picks.splice(Math.floor(this.rng() * 3), 1)[0]; for (const c of picks) await this.moveCard(c, 'battlefield', { controller: pl }); await this.moveCard(last, 'library', { top: false }); this.log(`${picks.map((c) => c.def.name).join(' and ')} return; ${last.def.name} goes to the bottom of the library.`); return; }
      case 'tapSubAny': { this.lastDid = false; const cs = pl.battlefield.filter((p) => this.isCreature(p) && !p.tapped && this.hasSubtype(p, e.sub)); const picks = !cs.length ? [] : pl.isAI ? (this.activePlayer() === pl && this.phase === 'main1' ? [] : cs) : await pl.ctrl.chooseCards(this, pl, { title: `Tap any number of ${e.sub}s: each gets a +1/+1 counter`, cards: cs, min: 0, max: cs.length, purpose: 'tap', source }) || []; for (const p of picks) { p.tapped = true; this.queueEvent('tapped', { subject: p, player: pl }); } if (ctx.memo) ctx.memo.tappedNow = picks; this.lastDid = picks.length > 0; return; }
      case 'countersTapped': for (const p of ctx.memo?.tappedNow || []) if (p.zone === 'battlefield') this.addCounters(p, 'p1p1', 1); return;
      case 'capriMove': if (source?.zone === 'battlefield') { const en = this.combat?.attackers.find((a) => a.attacker === source); const cands = this.alive.filter((q) => q !== source.controller).map((player) => ({ kind: 'player', player })); if (!en || cands.length < 2) return; const pick = pl.isAI ? cands.filter((z) => z.player !== pl).sort((a2, b2) => b2.player.life - a2.player.life)[0] : (await pl.ctrl.chooseTargets(this, pl, { count: 1, types: [], upTo: true }, cands, { type: 'reselectAttack' }, source))?.[0]; if (pick) { en.defender = pick.player; en.pw = null; this.log(`${source.def.name} now attacks ${pick.player.name}.`); } } return;
      case 'dredgeMire': { const got = []; for (const o of this.opponents(pl)) { const cs = o.graveyard.filter((c) => c.def.isCreature); if (!cs.length) continue; const [c] = o.isAI ? [...cs].sort((a2, b2) => (a2.def.cmc || 0) - (b2.def.cmc || 0)) : await o.ctrl.chooseCards(this, o, { title: `Choose a creature card for ${pl.name} to take`, cards: cs, min: 1, max: 1, purpose: 'give', source }) || []; got.push(c || cs[0]); }
        for (const c of got) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); } return; }
      case 'returnAllExiledWith': for (const c of this.exiledWith(source).filter((q) => this.cardMatchesText(q.def, e.filter))) { await this.moveCard(c, 'battlefield', { controller: c.owner }); this.log(`${c.def.name} returns to the battlefield.`); } return;
      case 'finality': { const cs = pl.battlefield.filter((p) => this.isCreature(p)); const [c] = !cs.length ? [] : pl.isAI ? [...cs].sort((a2, b2) => (this.toughness(b2) > 2) - (this.toughness(a2) > 2) || (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Put two +1/+1 counters on a creature?', cards: cs, min: 0, max: 1, purpose: 'counters', source }) || []; if (c) this.addCounters(c, 'p1p1', 2); for (const p of this.allPerms()) if (this.isCreature(p)) p.temp.push({ p: -4, t: -4 }); this.log('All creatures get -4/-4 until end of turn.'); return; }
      case 'nissaTop': { const c = pl.library[pl.library.length - 1]; if (!c) return; const ok = c.def.isLand || (c.def.isCreature && (c.def.cmc || 0) <= (source?.counters?.loyalty || 0)); if (!pl.isAI && !ok) { await pl.ctrl.chooseCards(this, pl, { title: 'The top card of your library (it stays there)', cards: [c], min: 0, max: 0, purpose: 'look', source }); return; } if (ok && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Put ${c.def.name} onto the battlefield?`, c))) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); } return; }
      case 'nissaLands': for (const z of ctx.memo?.prev || []) { const q = z.perm; if (q?.zone !== 'battlefield') continue; q.flags.animated = true; q.flags.animatedEOT = true; (q.flags.eotSubtypes ||= {}).elemental = this.turn; q.temp.push({ base: [5, 5], keywords: ['flying', 'haste'] }); this.log(`${q.def.name} becomes a 5/5 Elemental creature with flying and haste until end of turn.`); } return;
      // ---- v1.171 (first part) ----
      case 'aetherSnap': for (const p of this.allPerms()) if (Object.values(p.counters || {}).some((v) => v > 0)) { for (const k of Object.keys(p.counters)) p.counters[k] = 0; } for (const p of [...this.allPerms()]) if (p.isToken) await this.moveCard(p, 'exile'); this.log('All counters are removed and all tokens are exiled.'); return;
      case 'infernalOffer': { const os = this.opponents(pl); if (!os.length) return; const best = (q) => sum(q.graveyard.filter((c) => c.def.isCreature), (c) => c.def.cmc || 0);
        const o = os.length === 1 ? os[0] : pl.isAI ? [...os].sort((a2, b2) => (e.part === 1 ? b2.battlefield.filter((c) => this.isCreature(c)).length - a2.battlefield.filter((c) => this.isCreature(c)).length : best(a2) - best(b2)))[0] : (await pl.ctrl.pickPlayer(e.part === 1 ? 'Who sacrifices a creature with you and draws two?' : 'Who also returns a creature card?', os, source)) || os[0];
        this.log(`${pl.name} chooses ${o.name}.`); if (e.part === 1) { const picks = []; for (const q of [pl, o]) { const cs = q.battlefield.filter((c) => this.isCreature(c) && !this.cantSac(c)); if (!cs.length) continue; const [c] = await q.ctrl.chooseCards(this, q, { title: 'Sacrifice a creature', cards: cs, min: 1, max: 1, purpose: 'sacrifice', source }) || []; picks.push([q, c || cs[0]]); }
          for (const [q, c] of picks) { this.log(`${q.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } for (const [q] of picks) await this.draw(q, 2); return; }
        for (const q of [pl, o]) { const cs = q.graveyard.filter((c) => c.def.isCreature); if (!cs.length) continue; const [c] = await q.ctrl.chooseCards(this, q, { title: 'Return a creature card to the battlefield', cards: cs, min: 1, max: 1, purpose: 'reanimate', source }) || []; const c2 = c || cs[0]; await this.moveCard(c2, 'battlefield', { controller: q }); this.log(`${q.name} returns ${c2.def.name} to the battlefield.`); } return; }
      case 'xathrid': { const cs = pl.battlefield.filter((c) => c !== source && this.isCreature(c) && !this.cantSac(c)); if (!cs.length) { if (source?.zone === 'battlefield' && !source.tapped) { source.tapped = true; this.queueEvent('tapped', { subject: source, player: source.controller }); } this.loseLife(pl, e.n, source); this.log(`${pl.name} can't sacrifice a creature and loses ${e.n} life.`); return; }
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Sacrifice another creature', cards: cs, min: 1, max: 1, purpose: 'sacrifice', source }) || []; const c2 = c || cs[0]; const k = Math.max(0, this.power(c2)); await this.sacrifice(c2); this.log(`${pl.name} sacrifices ${c2.def.name}: each opponent loses ${k} life.`); if (k) for (const o of this.opponents(pl)) this.loseLife(o, k, source); return; }
      case 'commit': for (const z of t || []) { let c = null; if (z?.kind === 'spell' && this.stack.includes(z.item)) { this.stack.splice(this.stack.indexOf(z.item), 1); c = z.item.card; if (z.item.isCopy || c.isCopy) { this.log(`The copy of ${c.def.name} ceases to exist.`); continue; } c.zone = null; if (c.isCommander) { await this.moveCard(c, 'command'); continue; } this.put(c, c.owner, 'library', true); } else if (z?.perm?.zone === 'battlefield') { c = z.perm; await this.moveCard(c, 'library', { top: true }); }
        if (c && c.zone === 'library') { const lib = c.owner.library; const i = lib.indexOf(c); if (i > 0) { lib.splice(i, 1); lib.splice(Math.max(0, lib.length - 1), 0, c); } this.log(`${c.def.name} goes into ${c.owner.name}'s library, second from the top.`); } } return;
      case 'floodLand': for (const p of perms) { this.addCounters(p, 'flood', 1); p.flags.flooded = true; this.log(`${p.def.name} gets a flood counter and is also an Island.`); } return;
      case 'equipPrevToSelf': { const p = (ctx.memo?.prev || []).map((z) => z.perm).find((q) => q?.zone === 'battlefield' && q.controller === pl && this.hasSubtype(q, 'equipment')); if (p && source?.zone === 'battlefield') { p.attachedTo = source; this.queueEvent('attached', { subject: p, player: pl }); this.log(`${p.def.name} is attached to ${source.def.name}.`); } return; }
      // ---- v1.170 (ninth part) ----
      case 'windgraceDraw': await this.draw(pl, (ctx.memo?.discardedCards || []).some((c) => c.def.isLand) ? 2 : 1); return;
      case 'borderland': { const did = []; for (const q of [...this.alive]) { if (!q.hand.length) continue; const [c] = q.isAI ? (q.hand.length > 1 ? [[...q.hand].sort((a2, b2) => (a2.def.isLand ? 1 : 0) - (b2.def.isLand ? 1 : 0) || (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : []) : await q.ctrl.chooseCards(this, q, { title: 'Discard a card to look for a basic land?', cards: q.hand, min: 0, max: 1, purpose: 'discard', source }) || []; if (c) did.push([q, c]); }
        for (const [q, c] of did) { await this.moveCard(c, 'graveyard'); this.log(`${q.name} discards ${c.def.name}.`); } for (const [q] of did) await this.runEffect({ type: 'ramp', n: 1, filter: 'basic land', dest: 'hand', splitHand: false }, { ...ctx, controller: q, targets: [] }); return; }
      case 'gyrus': { if (!source) return; const pw = this.power(source); const cs = pl.graveyard.filter((c) => c.def.isCreature && c.def.sf && (Number(c.def.sf.power) || 0) < pw); if (!cs.length) return; const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Exile a creature card and attack with a copy?', cards: cs, min: 0, max: 1, purpose: 'copy', source }) || []; if (!c) return;
        await this.moveCard(c, 'exile'); if (c.zone !== 'exile') return; const tk = await this.createTokenFromSf(pl, c.def.sf); if (!tk || tk.zone !== 'battlefield') return; const at = (this.combat?.attackers || []).find((a) => a.attacker === source); if (at && this.isCreature(tk)) { tk.tapped = true; this.combat.attackers.push({ attacker: tk, defender: at.defender, ...(at.pw ? { pw: at.pw } : {}), blockers: [] }); } (this.eocExile ||= []).push(tk); this.log(`${pl.name} makes a copy of ${c.def.name}, tapped and attacking.`); return; }
      case 'huntingWilds': for (const p of ctx.memo?.ramped || []) if (p.zone === 'battlefield') { p.tapped = false; p.flags.animated = true; p.flags.animatedEOT = false; p.flags.basePTFixed = [3, 3]; p.flags.colorSet = ['G']; p.temp.push({ p: 0, t: 0, until: 'always', keywords: ['haste'] }); this.log(`${p.def.name} becomes a 3/3 creature with haste.`); } return;
      case 'realityScramble': { const p = perms[0]; if (!p) return; const types = [...p.def.types]; const own = p.owner; await this.moveCard(p, 'library', { top: false }); const seen = []; let hit = null; while (own.library.length) { const c = own.library.pop(); if (types.some((q) => c.def.types.includes(q))) { hit = c; own.library.push(c); break; } seen.push(c); }
        this.log(`${own.name} reveals ${seen.length + (hit ? 1 : 0)} card(s)${hit ? ` and finds ${hit.def.name}` : ''}.`); if (hit) await this.moveCard(hit, 'battlefield', { controller: pl }); for (const c of seen.sort(() => this.rng() - 0.5)) this.put(c, own, 'library', false); return; }
      case 'xantcha': if (source?.controller && !source.controller.lost) { this.loseLife(source.controller, 2); this.log(`${source.controller.name} loses 2 life.`); } await this.draw(pl, 1); return;
      case 'grudges': { const it = [...this.stack].reverse().find((q) => q.controller?.id === source?.flags?.secretOpp && q.kind === 'spell' && this.singleTargetOf(q) && (q.chosen.targets[this.singleTargetOf(q).idx] || []).some((z) => z.player === pl || z.perm?.controller === pl)); if (!it) { this.log('No spell of the chosen player targets you.'); return; } await this.runEffect({ type: 'redirect' }, { ...ctx, targets: [[{ kind: 'spell', item: it }]], t: [{ kind: 'spell', item: it }] }); return; }
      // ---- v1.170 (eighth part) ----
      case 'countersPerColor': for (const p of perms) { const k = this.colorsOf(p).length; if (k) this.addCounters(p, 'p1p1', k); this.log(`${p.def.name} gets ${k} +1/+1 counter(s).`); } return;
      case 'jaredReturn': { const cs = pl.graveyard.filter((c) => (c.def.colors || []).length > 1); if (!cs.length) return; const [c] = pl.isAI ? [...cs].sort((a2, b2) => b2.def.colors.length - a2.def.colors.length || (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Return a multicolored card to your hand', cards: cs, min: 1, max: 1, purpose: 'regrow', source }) || []; if (!c) return; await this.moveCard(c, 'hand'); this.log(`${pl.name} returns ${c.def.name} to their hand.`);
        if (c.def.colors.length === 5) { await this.draw(pl, 1); await this.runEffect({ type: 'token', n: 'two', kind: 'treasure', name: 'Treasure' }, { ...ctx, targets: [] }); } return; }
      case 'relicMana': { const k = source?.counters?.[e.kind] || 0; if (!k) return; source.counters[e.kind] = 0; this.log(`${k} ${e.kind} counter(s) are removed from ${source.def.name}.`); await this.runEffect({ type: 'addMana', n: k, any: true }, { ...ctx, targets: [] }); return; }
      case 'castUpToTotal': { const top = []; for (let i = 0; i < e.n && pl.library.length; i++) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'exile'); top.push(c); } let left = e.total; this.log(`${pl.name} exiles the top ${top.length} cards of their library.`);
        for (let guard = 0; guard < 10; guard++) { const cs = top.filter((c) => c.zone === 'exile' && !c.def.isLand && (c.def.cmc || 0) <= left && this.castHasTargets(pl, c)); if (!cs.length) return; const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: `Cast one for free? (${left} mana value left)`, cards: cs, min: 0, max: 1, purpose: 'tutor', source }) || []; if (!c) return; if (!(await this.castSpell(pl, c, { free: true }))) return; left -= c.def.cmc || 0; } return; }
      case 'tiller': { const ld = ctx.subject; const cs = this.legalTargets({ types: ['permanent'], controller: 'opponent', count: 1, nonland: true }, pl, source).filter((z) => z.perm && !z.perm.tapped); const unt = { text: 'Untap that land', effects: [], z: 'u' }; const tap = { text: 'Tap target nonland permanent an opponent controls', effects: [], z: 't' };
        const m2 = !cs.length || pl.isAI ? unt : (await pl.ctrl.chooseModes(this, pl, [unt, tap], 1, source))?.[0] || unt; if (m2.z === 'u') { if (ld?.zone === 'battlefield') { ld.tapped = false; this.log(`${ld.def.name} untaps.`); } return; }
        const [z] = await pl.ctrl.chooseTargets(this, pl, { types: ['permanent'], controller: 'opponent', count: 1, nonland: true }, cs, { type: 'tap' }, source) || []; if (z?.perm) { z.perm.tapped = true; this.queueEvent('tapped', { subject: z.perm, player: z.perm.controller }); this.log(`${z.perm.def.name} is tapped.`); } return; }
      // ---- v1.170 (seventh part) ----
      case 'giveBloodthirst': if (ctx.subject) { ctx.subject.flags.btGiven = (ctx.subject.flags.btGiven || 0) + e.n; this.log(`${ctx.subject.def.name} gains bloodthirst ${e.n}.`); } return;
      case 'kindredCharge': { const ty = ctx.memo?.chosenType; if (!ty) return; const bf = new Set(pl.battlefield); for (const p of pl.battlefield.filter((c) => this.isCreature(c) && this.hasSubtype(c, ty))) await this.runEffect({ type: 'copyToken', target: { types: ['creature'], controller: 'you', count: 1 } }, { ...ctx, t: [{ kind: 'perm', perm: p }] }); for (const c of pl.battlefield) if (!bf.has(c)) { c.temp.push({ p: 0, t: 0, keywords: ['haste'] }); c.flags.atEnd = 'exile'; } return; }
      case 'bounty': for (const p of perms) if (p.zone === 'battlefield') { this.addCounters(p, 'bounty', 1); if (!p.flags.permTrigs?.some((t) => t.bounty)) (p.flags.permTrigs ||= []).push({ bounty: true, on: [{ event: 'dies', self: true }], optional: false, oncePerTurn: false, effects: [{ type: 'bountyPaid' }], unhandled: [], text: 'When this creature dies, each opponent draws a card and gains 2 life. (bounty counter)' }); this.log(`${p.def.name} gets a bounty counter.`); } return;
      case 'bountyPaid': if (!(source?.lastCounters?.bounty > 0)) return; for (const o of this.opponents(pl)) { await this.draw(o, 1); this.gainLife(o, 2); } this.log(`${pl.name}'s opponents each draw a card and gain 2 life.`); return;
      case 'mindEater': { const q = ctx.that; if (!q?.hand?.length) return; const [c] = q.isAI ? [...q.hand].sort((a2, b2) => (a2.def.cmc || 0) - (b2.def.cmc || 0)) : await q.ctrl.chooseCards(this, q, { title: 'Exile a card from your hand face down', cards: q.hand, min: 1, max: 1, purpose: 'discard', source }) || []; if (!c) return; await this.moveCard(c, 'exile'); if (c.zone === 'exile') Object.assign(c.flags, { exiledWith: source?.id, faceDown: true, playBy: pl, playUntil: 1e9, playWhile: source?.id }); this.log(`${q.name} exiles a card from their hand face down.`); return; }
      case 'coppercoats': { const k = players.reduce((s, q) => s + q.battlefield.filter((c) => this.isCreature(c)).length, 0); for (let i = 0; i < Math.min(k, 120); i++) await this.runEffect(e.token, { ...ctx, targets: [] }); return; }
      case 'armTokens': { const free = new Set(pl.battlefield.filter((c) => c.def.subtypes.includes('equipment'))); for (const c of (ctx.memo?.created || []).filter((q) => q.zone === 'battlefield' && this.isCreature(q))) { if (!free.size) return; const list = [...free]; const [eq] = pl.isAI ? list.filter((z) => !z.attachedTo) : await pl.ctrl.chooseCards(this, pl, { title: `Attach an Equipment to ${c.def.name}?`, cards: list, min: 0, max: 1, purpose: 'equip', source }) || []; if (!eq) continue; eq.attachedTo = c; free.delete(eq); this.log(`${eq.def.name} is attached to ${c.def.name}.`); } return; }
      case 'roarPump': for (const a of this.combat?.attackers || []) if (this.opponents(pl).includes(a.defender) && a.attacker.zone === 'battlefield') a.attacker.temp.push({ p: e.n, t: 0 }); this.log(`Creatures attacking ${pl.name}'s opponents get +${e.n}/+0.`); return;
      case 'neyali': { const ds = new Set((this.combat?.attackers || []).filter((a) => a.attacker.isToken && a.attacker.controller === pl && !a.pw).map((a) => a.defender)); for (let i = 0; i < ds.size && pl.library.length; i++) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'exile'); if (c.zone === 'exile') Object.assign(c.flags, { playBy: pl, playUntil: 1e9, playTokenTurn: true }); this.log(`${pl.name} exiles ${c.def.name} (playable on turns they attacked with a token).`); } return; }
      // ---- v1.170 (sixth part) ----
      case 'flurryCopy': { const it = this.stack.find((s) => s.kind === 'spell' && s.card === ctx.subject); if (it && (it.chosen?.targets || []).flat().some((z) => z?.kind === 'perm' || z?.kind === 'player')) await this.runEffect({ type: 'copySpell', who: 'subject', n: 1 }, ctx); else { await this.draw(pl, 1); this.log(`${pl.name} draws a card.`); } return; }
      case 'castCountered': { const c = ctx.memo?.counteredCard; if (!c || c.zone !== 'exile' || c.isCopy) return; if (!pl.isAI && !(await pl.ctrl.yesNo(this, pl, `Cast ${c.def.name} without paying its mana cost?`, c))) return; await this.castSpell(pl, c, { free: true }); return; }
      case 'baralCast': { const sj = ctx.subject?.def; const cs = pl.hand.filter((c) => !c.def.isLand && (c.def.cmc || 0) < (sj?.cmc || 0) && c.def.types.some((t) => sj.types.includes(t)) && this.castHasTargets(pl, c)); const [c] = !cs.length ? [] : pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Cast one of these without paying its mana cost?', cards: cs, min: 0, max: 1, purpose: 'tutor', source }) || [];
        if (c && await this.castSpell(pl, c, { free: true })) return; const tk = await this.createToken(pl, e.token, 0, source); if (tk) tk.temp.push({ p: 0, t: 0, keywords: ['haste'] }); this.log(`${pl.name} creates First Mate Ragavan.`); return; }
      case 'flourish': { const z = (ctx.memo?.prev || [])[0]; const q = z?.controller; if (!q || q.lost || z.perm?.zone === 'battlefield') return; let hit = null; while (q.library.length && !hit) { const c = q.library[q.library.length - 1]; await this.moveCard(c, 'exile'); if (c.zone !== 'exile') break; if (!c.def.isLand) hit = c; } if (!hit) return; this.log(`${q.name} exiles cards until ${hit.def.name}.`); if (q.isAI ? this.castHasTargets(q, hit) : await q.ctrl.yesNo(this, q, `Cast ${hit.def.name} without paying its mana cost?`, hit)) await this.castSpell(q, hit, { free: true }); return; }
      case 'giveForGood': for (const p of perms) if (p.zone === 'battlefield') { (p.flags.permTrigs ||= []).push(e.trigger); this.log(`${p.def.name} gains "${e.trigger.text}"`); } return;
      case 'copyNextCast': pl.copyNext = { turn: this.turn, n: (pl.copyNext?.turn === this.turn ? pl.copyNext.n : 0) + 1 }; this.log(`${pl.name}'s next instant or sorcery this turn is copied.`); return;
      case 'returnKilled': for (const z of ctx.memo?.prev || []) if (z.perm?.zone === 'graveyard' && !z.perm.isToken) { await this.moveCard(z.perm, 'battlefield', { controller: pl }); this.log(`${z.perm.def.name} returns under ${pl.name}'s control.`); } return;
      case 'tapOrToken': { const p = ctx.subject; if (p?.zone !== 'battlefield' || p.tapped) return; const q = p.controller; if (q.isAI ? !this.isCreature(p) || !this.hasKw(p, 'haste') : await q.ctrl.yesNo(this, q, `Tap ${p.def.name}? If not, ${pl.name} creates a token.`, p)) { p.tapped = true; this.queueEvent('tapped', { subject: p, player: q }); this.log(`${q.name} taps ${p.def.name}.`); } else await this.runEffect(e.token, { ...ctx, targets: [] }); return; }
      case 'retype': { // New Blood
        const p = perms[0]; if (p?.zone !== 'battlefield') return; const cur = (p.def.subtypes || []).filter((s) => s !== e.sub); if (!cur.length || !p.def.sf) return; const old = pl.isAI || cur.length === 1 ? cur[0] : (await pl.ctrl.chooseModes(this, pl, cur.map((s) => ({ text: s[0].toUpperCase() + s.slice(1), effects: [], s })), 1, p))?.[0]?.s || cur[0];
        const cap = (w) => w[0].toUpperCase() + w.slice(1); const pls = (w) => (/lf$/.test(w) ? w.replace(/f$/, 'ves') : w + 's'); const re = (t) => String(t || '').replace(new RegExp(`\\b${cap(pls(old))}\\b`, 'g'), cap(pls(e.sub))).replace(new RegExp(`\\b${cap(old)}\\b`, 'g'), cap(e.sub));
        const nm = p.def.sf.name; const sf = { ...p.def.sf, type_line: re(p.def.sf.type_line), oracle_text: String(p.def.sf.oracle_text || '').split(nm).map(re).join(nm), oracle_id: `${p.def.sf.oracle_id || nm}:${old}>${e.sub}` }; if (!p.cloneOf) p.cloneOf = p.def; const tk = p.def.isTokenDef; p.def = makeDef(sf); if (tk) p.def.isTokenDef = true; this.log(`${nm}: ${cap(old)} becomes ${cap(e.sub)}.`); return; }
      case 'timothar': { const c = ctx.subject; if (c?.zone !== 'graveyard') return; const plan = planPayment(this, pl, parseCost('{1}'), 0, 0, { artifact: true }); if (!plan || !(pl.isAI || await pl.ctrl.yesNo(this, pl, `Pay {1} and exile ${c.def.name} for a Bat?`, c))) return; await executePayment(this, pl, plan); await this.moveCard(c, 'exile'); if (c.zone !== 'exile') return;
        const b = await this.createToken(pl, e.token, 0, source); if (b) { c.flags.exiledWith = b.id; (b.flags.permTrigs ||= []).push({ on: [{ event: 'combatDamage', self: true }], optional: false, oncePerTurn: false, effects: [{ type: 'batBack' }], unhandled: [], text: 'When this creature deals combat damage to a player, sacrifice it and return the exiled card to the battlefield tapped.' }); } return; }
      case 'batBack': { if (source?.zone !== 'battlefield') return; const c = this.exiledWith(source)[0]; await this.sacrifice(source); if (c) { await this.moveCard(c, 'battlefield', { controller: c.owner, tapped: true }); this.log(`${c.def.name} returns to the battlefield tapped.`); } return; }
      // ---- v1.170 (fifth part) ----
      case 'damageOrSac': { const q = players[0]; if (!q || q.lost) return; const cs = q.battlefield.filter((c) => this.isCreature(c) && !this.cantSac(c)); const val = (c) => (c.def.cmc || 0) + this.power(c);
        const [c] = !cs.length ? [] : q.isAI ? (q.life <= n + 5 || val([...cs].sort((a2, b2) => val(a2) - val(b2))[0]) <= 2 ? [...cs].sort((a2, b2) => val(a2) - val(b2)) : []) : await q.ctrl.chooseCards(this, q, { title: `Sacrifice a creature, or take ${n} damage`, cards: cs, min: 0, max: 1, purpose: 'sacrifice', source }) || []; if (c) { this.log(`${q.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } else this.dealDamage(source, { kind: 'player', player: q }, n); return; }
      case 'thundermaw': { const list = this.opponents(pl).flatMap((q) => q.battlefield).filter((p) => this.isCreature(p) && this.hasKw(p, 'flying')); for (const p of list) { this.dealDamage(source, { kind: 'perm', perm: p }, 1); if (!p.tapped) { p.tapped = true; this.queueEvent('tapped', { subject: p, player: p.controller }); } } this.log(`${list.length} flying creature(s) are hit and tapped.`); return; }
      case 'oversimplify': { const list = this.allPerms().filter((p) => this.isCreature(p)).map((p) => [p, p.controller, Math.max(0, this.power(p))]); const tot = new Map(); for (const [p, q, k] of list) { await this.moveCard(p, 'exile'); if (p.zone !== 'battlefield') tot.set(q, (tot.get(q) || 0) + k); }
        for (const q of [...this.alive]) { const c = await this.createToken(q, { ...e.token }, 0, source); if (c && tot.get(q)) this.addCounters(c, 'p1p1', tot.get(q)); } this.log('All creatures are exiled; each player gets a Fractal.'); return; }
      case 'endCounters': if (ctx.subject?.zone === 'battlefield') (this.endCts ||= []).push({ c: ctx.subject, n: e.n }); return;
      case 'commandersInsight': { const q = players[0]; if (!q) return; const k = x + Object.values(q.commanderCasts || {}).reduce((s, v) => s + v, 0); if (k) await this.draw(q, k); this.log(`${q.name} draws ${k}.`); return; }
      case 'cutpurse': this.cutpurse = { turn: this.turn, by: pl.index }; this.log(`Tokens your opponents would create this turn go to ${pl.name}.`); return;
      case 'plainToHand': { const cs = pl.graveyard.filter((c) => c.def.isCreature && this.hasNoAbilities(c)); if (!cs.length) return; const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Return a creature card with no abilities to your hand', cards: cs, min: 1, max: 1, purpose: 'regrow', source }) || []; if (c) { await this.moveCard(c, 'hand'); this.log(`${pl.name} returns ${c.def.name} to their hand.`); } return; }
      case 'turnEmblem': (pl.emblems ||= []).push({ kind: 'trig', text: e.text, from: source?.def?.name || '', turn: this.turn }); this.log(`This turn: ${e.text}`); return;
      // ---- v1.170 (fourth part) ----
      case 'creaturesUncounter': pl.creatureUncounter = this.turn; this.log(`${pl.name}'s creature spells can't be countered this turn.`); return;
      case 'fightGrothama': { const gr = this.allPerms().find((q) => q !== source && q.def.statics.some((st) => st.kind === 'groupGrant' && st.grant?.triggers?.some((t) => t.effects.some((z) => z.type === 'fightGrothama')))); if (!gr || source?.zone !== 'battlefield' || !this.isCreature(gr)) return;
        if (!(pl.isAI ? this.power(source) >= 5 && (gr.controller !== pl || this.power(source) < this.toughness(gr)) && this.toughness(source) > this.power(gr) : await pl.ctrl.yesNo(this, pl, `Have ${source.def.name} fight ${gr.def.name}?`, gr))) return; this.log(`${source.def.name} fights ${gr.def.name}.`); const [p1, p2] = [this.power(source), this.power(gr)]; this.dealDamage(source, { kind: 'perm', perm: gr }, p1); this.dealDamage(gr, { kind: 'perm', perm: source }, p2); return; }
      case 'drawPerDamageToMe': for (const q of [...this.alive]) { const k = this.th.damage.filter((r) => r.toC === source?.id && r.srcCtl === q.index).reduce((s, r) => s + r.n, 0); if (k) { await this.draw(q, k); this.log(`${q.name} draws ${k}.`); } } return;
      case 'loamShuffle': { const q = players[0]; if (!q) return; const xs = pl.isAI ? (q === pl ? q.graveyard.filter((c) => !c.def.isLand && (c.def.cmc || 0) >= 3) : [...q.graveyard].filter((c) => c.def.isCreature)) : await pl.ctrl.chooseCards(this, pl, { title: `Shuffle any number of ${q.name}'s cards into their library`, cards: q.graveyard, min: 0, max: q.graveyard.length, purpose: 'exileGy', source }); for (const c of xs || []) await this.moveCard(c, 'library'); this.shuffleLibrary(q); this.log(`${q.name} shuffles ${(xs || []).length} card(s) into their library.`); return; }
      case 'drawPerTheirs': { const k = players.slice(0, 2).reduce((s, q) => s + q.battlefield.filter((c) => this.isCreature(c)).length, 0); if (k) await this.draw(pl, k); this.log(`${pl.name} draws ${k}.`); return; }
      case 'dragonsIn': { const cs = pl.battlefield.filter((c) => this.isCreature(c)); let k = 0; for (const c of cs) { await this.moveCard(c, 'exile'); if (c.zone !== 'battlefield') k++; if (c.zone === 'exile' && source?.id) c.flags.exiledWith = source.id; } this.log(`${k} creature(s) are exiled.`); for (let i = 0; i < k; i++) await this.runEffect(e.token, { ...ctx, targets: [] }); return; }
      case 'dragonsOut': { for (const c of pl.battlefield.filter((q) => this.hasSubtype(q, e.sub))) await this.sacrifice(c); for (const c of this.exiledWith(source)) if (c.def.isPermanentCard) await this.moveCard(c, 'battlefield', { controller: pl }); this.log('The exiled cards return.'); return; }
      case 'mirrorMatch': for (const a of [...(this.combat?.attackers || [])]) { if (a.defender !== pl || a.attacker.zone !== 'battlefield' || !a.attacker.def.sf) continue; const bf = new Set(pl.battlefield); await this.runEffect({ type: 'copyToken', target: { types: ['creature'], controller: null, count: 1 } }, { ...ctx, t: [{ kind: 'perm', perm: a.attacker }] }); for (const c of pl.battlefield.filter((q) => !bf.has(q))) { if (this.isCreature(c)) (a.blockers ||= []).push(c); (this.eocExile ||= []).push(c); } } return;
      case 'snakeform': for (const p of perms) if (p.zone === 'battlefield') { p.temp.push({ base: [e.p, e.t], keywords: ['noabilities'] }); p.flags.typeSet = { turn: this.turn, sub: e.sub }; p.flags.colorEOT = { turn: this.turn, colors: [e.color] }; this.log(`${p.def.name} becomes a ${e.p}/${e.t} ${e.sub} with no abilities until end of turn.`); } return;
      case 'syntheticDestiny': { const cs = pl.battlefield.filter((c) => this.isCreature(c)); for (const c of cs) await this.moveCard(c, 'exile'); this.log(`${cs.length} creature(s) are exiled.`); if (cs.length) (this.destinies ||= []).push({ p: pl.index, n: cs.length }); return; }
      // ---- v1.170 (third part) ----
      case 'anyPlayerMay': return;
      case 'freezeWhile': for (const p of perms) if (p.zone === 'battlefield' && source?.id) p.flags.freeze = { src: source.id, by: pl.index }; return;
      case 'malfegor': { const k = pl.hand.length; for (const c of [...pl.hand]) await this.moveCard(c, 'graveyard'); this.log(`${pl.name} discards ${k} card(s).`); if (k) await this.runEffect({ type: 'edict', who: 'opponent', n: k, filter: { types: ['creature'] } }, { ...ctx, targets: [] }); return; }
      case 'joinForces': { let tot = 0; const n0 = this.players.length; for (let i = 0; i < n0; i++) { const q = this.players[(pl.index + i) % n0]; if (q.lost) continue; const mx = maxX(this, q, parseCost('{X}')); if (!mx) continue; const k = q.isAI ? (q === pl ? mx : 0) : Math.max(0, Math.min(mx, (await q.ctrl.chooseX(this, q, source, mx)) || 0)); if (!k) continue; await executePayment(this, q, planPayment(this, q, parseCost('{X}'), k), k); tot += k; this.log(`${q.name} pays {${k}}.`); }
        if (ctx.memo) ctx.memo.joined = tot; return; }
      case 'eachPlayerToken': for (const q of [...this.alive]) await this.runEffect(e.token, { ...ctx, controller: q, targets: [] }); return;
      case 'prevGetsToken': { const z = (ctx.targets || []).flat().find((q) => q?.kind === 'player' || q?.kind === 'perm'); const q = z?.kind === 'player' ? z.player : (ctx.memo?.prev || [])[0]?.controller || z?.perm?.controller; if (q && !q.lost) await this.runEffect(e.token, { ...ctx, controller: q, targets: [] }); return; }
      case 'warcraft': this.warcraft = { turn: this.turn, by: pl.index }; this.log(`${pl.name} chooses which creatures attack and block this turn.`); return;
      case 'bounceWhere': { const isl = pl.battlefield.filter((p) => this.hasSubtype(p, 'island')).length; const list = this.allPerms().filter((p) => this.isCreature(p) && (e.except ? !e.except.some((s) => this.hasSubtype(p, s)) : this.opponents(pl).includes(p.controller) && this.toughness(p) <= isl)); for (const p of list) await this.moveCard(p, 'hand'); this.log(`${list.length} creature(s) return to their owners' hands.`); return; }
      case 'attackNextCombat': for (const p of perms) { p.flags.attackNext = true; this.log(`${p.def.name} attacks during its controller's next combat phase if able.`); } return;
      case 'stripTarget': for (const p of perms) { const k = Object.values(p.counters || {}).reduce((s, v) => s + (v > 0 ? v : 0), 0); for (const z of Object.keys(p.counters || {})) p.counters[z] = 0; this.log(`All ${k} counter(s) are removed from ${p.def.name}.`); if (ctx.memo) ctx.memo.stripped = k; } return;
      case 'kaalia': { const o = ctx.that || ctx.defender; if (this.combat?.attackers.find((a) => a.attacker === source)?.pw) return; const cs = pl.hand.filter((c) => c.def.isCreature && e.subs.some((s) => this.defHasSubtype(c.def, s, pl))); if (!cs.length) return;
        const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Put one of these onto the battlefield attacking?', cards: cs, min: 0, max: 1, purpose: 'reanimate', source }) || []; if (!c) return;
        await this.moveCard(c, 'battlefield', { controller: pl, tapped: true }); if (c.zone === 'battlefield') { c.tapped = true; if (this.combat && o?.battlefield) this.combat.attackers.push({ attacker: c, defender: o, pw: null, blockers: [] }); this.log(`${pl.name} puts ${c.def.name} onto the battlefield attacking.`); } return; }
      // ---- v1.170 (second part) ----
      case 'prevIncubates': { const p = (ctx.memo?.prev || [])[0]; const q = p?.controller; if (!q || q.lost) return; await this.runEffect({ type: 'incubate', n: p.perm?.def?.cmc || 0 }, { ...ctx, controller: q, targets: [] }); return; }
      case 'alsoArtifact': for (const p of e.onPrev ? perms : ctx.memo?.reanimated || []) if (p?.zone === 'battlefield' && !this.isType(p, 'artifact')) { (p.flags.alsoTypes ||= []).push('artifact'); this.log(`${p.def.name} is an artifact in addition to its other types.`); } return;
      case 'returnEachType': { const got = new Set(); for (const ty of e.types) { const cs = pl.graveyard.filter((c) => !got.has(c) && c.def.types.includes(ty)); if (!cs.length) continue; const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: `Return up to one ${ty} card`, cards: cs, min: 0, max: 1, purpose: 'regrow', source }) || []; if (c) got.add(c); }
        for (const c of got) await this.moveCard(c, 'hand'); this.log(`${pl.name} returns ${[...got].map((c) => c.def.name).join(', ') || 'nothing'}.`); return; }
      case 'castFromTop': { // Velomachus Lorehold
        const mv = ctx.subject?.def?.cmc || 0; const n1 = Math.min(e.n === 'mv' ? mv : e.n, pl.library.length); if (!n1) return; const top = pl.library.splice(-n1).reverse(); const cap = e.cap === 'mv' ? mv : source?.zone === 'battlefield' ? this.power(source) : source?.lastPower ?? 0; for (const c of top) this.put(c, pl, 'exile');
        const cs = top.filter((c) => !c.def.isLand && (!e.filter || c.def.types.includes('instant') || c.def.types.includes('sorcery')) && (c.def.cmc || 0) <= cap); if (!pl.isAI && !cs.length) await pl.ctrl.chooseCards(this, pl, { title: `The top ${top.length} cards of your library`, cards: top, min: 0, max: 0, purpose: 'look' });
        const [c] = !cs.length ? [] : pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Cast one without paying its mana cost?', cards: cs, min: 0, max: 1, purpose: 'tutor', source }) || [];
        if (c) await this.castSpell(pl, c, { free: true }); for (const q of top.filter((z) => z.zone === 'exile' && z !== c).concat(c?.zone === 'exile' ? [c] : []).sort(() => this.rng() - 0.5)) { this.remove(q); this.put(q, pl, 'library', false); } return; }
      case 'copyTokenMore': { const p = perms[0]; if (!p || !p.isToken) return; const k = this.hasSubtype(p, e.sub) ? 2 : 1; for (let i = 0; i < k; i++) await this.runEffect({ type: 'copyToken', target: e.target }, { ...ctx, t: [{ kind: 'perm', perm: p }] }); return; }
      case 'frugivore': for (let i = 0; i < 30; i++) { await this.runEffect({ type: 'token', n: 'a', kind: 'food', name: 'Food' }, { ...ctx, targets: [] }); if (pl.graveyard.length < 3) return; if (!pl.isAI && !(await pl.ctrl.yesNo(this, pl, 'Exile three cards from your graveyard to make another Food?', source))) return; if (pl.isAI && pl.graveyard.length < 8) return;
        const xs = pl.isAI ? [...pl.graveyard].sort((a2, b2) => (a2.def.cmc || 0) - (b2.def.cmc || 0)).slice(0, 3) : await pl.ctrl.chooseCards(this, pl, { title: 'Exile three cards', cards: pl.graveyard, min: 3, max: 3, purpose: 'exileGy', source }); if ((xs || []).length < 3) return; for (const c of xs) await this.moveCard(c, 'exile'); } return;
      case 'cacheGrab': { const cs = (ctx.memo?.milled || []).filter((c) => c.zone === 'graveyard' && (c.def.isPermanentCard || c.def.isLand)); const [c] = !cs.length ? [] : pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Put a permanent card into your hand?', cards: cs, min: 0, max: 1, purpose: 'regrow', source }) || [];
        if (c) { await this.moveCard(c, 'hand'); this.log(`${pl.name} puts ${c.def.name} into their hand.`); } if ((c && this.defHasSubtype(c.def, e.sub, pl)) || pl.battlefield.some((q) => this.hasSubtype(q, e.sub))) await this.runEffect({ type: 'token', n: 'a', kind: 'food', name: 'Food' }, { ...ctx, targets: [] }); return; }
      case 'massacreExcept': { const is = (c) => e.subs.some((s) => this.hasSubtype(c, s)); const k = pl.battlefield.filter((c) => this.isCreature(c) && is(c)).length; if (!k) return; for (const c of this.allPerms()) if (this.isCreature(c) && !is(c)) c.temp.push({ p: -k, t: -k }); this.log(`Other creatures get -${k}/-${k} until end of turn.`); return; }
      case 'wheelMay': { const who = []; for (const q of [...this.alive]) if (q.isAI ? q.hand.length <= 3 && q.library.length > e.n + 5 : await q.ctrl.yesNo(this, q, `Discard your hand and draw ${e.n} cards?`, source)) who.push(q); for (const q of who) { for (const c of [...q.hand]) await this.moveCard(c, 'graveyard'); await this.draw(q, e.n); this.log(`${q.name} discards their hand and draws ${e.n}.`); } return; }
      case 'mirrorweave': { const tg = perms[0]; if (!tg) return; for (const p of this.allPerms()) if (p !== tg && this.isCreature(p)) await this.runEffect({ type: 'tempCopy' }, { ...ctx, source: p, t: [{ kind: 'perm', perm: tg }] }); return; }
      case 'manifoldInsights': { const top = pl.library.splice(-Math.min(10, pl.library.length)).reverse(); this.log(`${pl.name} reveals ${top.map((c) => c.def.name).join(', ')}.`); const got = []; const n0 = this.players.length;
        for (let i = 1; i < n0; i++) { const o = this.players[(pl.index + i) % n0]; if (o.lost || !this.opponents(pl).includes(o)) continue; const cs = top.filter((c) => !c.def.isLand && !got.includes(c)); if (!cs.length) break; const c = o.isAI ? [...cs].sort((a2, b2) => (a2.def.cmc || 0) - (b2.def.cmc || 0))[0] : (await o.ctrl.chooseCards(this, o, { title: `Choose a card for ${pl.name}'s hand`, cards: cs, min: 1, max: 1, purpose: 'tutor', source }))?.[0] || cs[0]; got.push(c); this.log(`${o.name} chooses ${c.def.name}.`); }
        for (const c of got) this.put(c, pl, 'hand'); for (const c of top.filter((z) => !got.includes(z)).sort(() => this.rng() - 0.5)) this.put(c, pl, 'library', false); return; }
      case 'distributeAmong': { let left = e.commanders ? x : ctx.memo?.paidX || 0; const cs = this.legalTargets({ types: ['creature'], controller: null, count: 1 }, pl, source).map((z) => z.perm).concat(e.commanders ? this.allPerms().filter((p) => p !== source && p.isCommander && this.isCreature(p)) : []).filter((p, i, a) => p && a.indexOf(p) === i && (e.commanders ? p === source || p.isCommander : this.hasSubtype(p, e.sub)) && (!pl.isAI || p.controller === pl)); if (!cs.length) return; const add = new Map();
        while (left > 0) { const c = pl.isAI ? [...cs].sort((a2, b2) => this.power(b2) - this.power(a2))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `Put a +1/+1 counter on… (${left} left)`, cards: cs, min: 1, max: 1, purpose: 'counters', source }))?.[0] || cs[0]; const k = pl.isAI ? left : 1; add.set(c, (add.get(c) || 0) + k); left -= k; }
        for (const [c, k] of add) { this.addCounters(c, 'p1p1', k); this.log(`${c.def.name} gets ${k} +1/+1 counter(s).`); } return; }
      case 'serpentPact': { const q = players[0]; if (!q || q.lost) return; const ty = await this.pickCreatureType(pl, source); const k = q.battlefield.filter((c) => this.isCreature(c) && this.hasSubtype(c, ty)).length; this.log(`${pl.name} chooses ${ty}: ${q.name} draws ${k} and loses ${k} life.`); if (k) { await this.draw(q, k); this.loseLife(q, k, source); } return; }
      case 'rootsReturn': { const cs = pl.graveyard.filter((c) => c.def.isLand || this.defHasSubtype(c.def, e.sub, pl)); if (!cs.length) { await this.draw(pl, 1); this.log(`${pl.name} draws a card.`); return; } const c = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0] : (await pl.ctrl.chooseCards(this, pl, { title: 'Return a card to your hand', cards: cs, min: 1, max: 1, purpose: 'regrow', source }))?.[0]; if (c) { await this.moveCard(c, 'hand'); this.log(`${pl.name} returns ${c.def.name} to their hand.`); } return; }
      case 'exileDeadWith': if (ctx.subject?.zone === 'graveyard') { await this.moveCard(ctx.subject, 'exile'); if (ctx.subject.zone === 'exile' && source?.id) ctx.subject.flags.exiledWith = source.id; this.log(`${ctx.subject.def.name} is exiled.`); } return;
      case 'castOneExiled': { const id = uid('o'); const cs = this.exiledWith(source).filter((c) => this.cardMatchesText(c.def, e.filter)); for (const c of cs) Object.assign(c.flags, { playBy: pl, playUntil: 1e9, playOnlyTurn: this.turn, castOnly: true, oneOf: id }); this.log(cs.length ? `${pl.name} may cast one of these this turn: ${cs.map((c) => c.def.name).join(', ')}.` : 'No card to cast.'); return; }
      // ---- v1.170 ----
      case 'exiledWithBack': for (const c of this.exiledWith(source)) if (c.def.isPermanentCard || c.def.isLand) { await this.moveCard(c, 'battlefield', { controller: c.owner }); this.log(`${c.def.name} enters the battlefield.`); } return;
      case 'landCreature': for (const p of perms) if (p.zone === 'battlefield') { p.flags.animated = true; p.flags.animatedEOT = false; p.flags.basePTFixed = [0, 0]; if (!(p.flags.addSubtypes ||= []).includes(e.sub)) p.flags.addSubtypes.push(e.sub); p.temp.push({ p: 0, t: 0, until: 'always', keywords: e.keywords }); this.log(`${p.def.name} becomes a 0/0 ${e.sub} creature that's still a land.`); } return;
      case 'cmdToBf': if (source?.zone === 'command') { await this.moveCard(source, 'battlefield', { controller: pl }); this.log(`${source.def.name} enters the battlefield from the command zone.`); } return;
      case 'notInCombat': return;
      case 'exchangeTwo': { // Djinn of Infinite Deceits
        let two = perms.filter((p) => p.zone === 'battlefield'); const val = (p) => (p.def.cmc || 0) + this.power(p) + this.toughness(p);
        if (pl.isAI) { const ok = this.legalTargets({ ...e.target, count: 1 }, pl, source).map((z) => z.perm).filter(Boolean); const mine = ok.filter((p) => p.controller === pl && p !== source).sort((a2, b2) => val(a2) - val(b2))[0]; const best = ok.filter((p) => p.controller !== pl).sort((a2, b2) => val(b2) - val(a2))[0]; two = mine && best && val(best) > val(mine) ? [mine, best] : []; }
        if (two.length !== 2 || two[0].controller === two[1].controller) { this.log('Nothing is exchanged.'); return; }
        const [c1, c2] = [two[0].controller, two[1].controller]; this.changeControl(two[0], c2, {}); this.changeControl(two[1], c1, {}); this.log(`${two[0].def.name} and ${two[1].def.name} change controllers.`); return; }
      case 'flickerform': { const host = source?.attachedTo; if (!host || host.zone !== 'battlefield') return; const auras = this.allPerms().filter((a) => a.attachedTo === host && a.def.subtypes.includes('aura')); this.log(`${host.def.name} and its Auras are exiled until the next end step.`);
        for (const c of [...auras, host]) await this.moveCard(c, 'exile', { returnsAtOnce: true }); if (host.zone === 'exile') (this.endActs ||= []).push({ card: host, zone: 'exile', act: 'battlefield', auras }); return; }
      case 'sacSmallTokens': { // Angelic Aberration
        const cs = pl.battlefield.filter((p) => this.isCreature(p) && !this.cantSac(p) && ((parseInt(p.def.power, 10) || 0) <= 1 || (parseInt(p.def.toughness, 10) || 0) <= 1)); if (!cs.length) return;
        const xs = pl.isAI ? cs.filter((p) => this.power(p) + this.toughness(p) < 6 && !p.isCommander) : await pl.ctrl.chooseCards(this, pl, { title: 'Sacrifice any number of these creatures', cards: cs, min: 0, max: cs.length, purpose: 'sacrifice', source });
        for (const p of xs || []) { this.log(`${pl.name} sacrifices ${p.def.name}.`); await this.sacrifice(p); } for (let i = 0; i < (xs || []).length; i++) await this.runEffect(e.token, { ...ctx, targets: [] }); return; }
      case 'stripCounters': { // Mutated Cultist
        const tot = (o) => Object.values(o || {}).reduce((s, v) => s + (v > 0 ? v : 0), 0); const ops = this.opponents(pl).filter((o) => !this.playerHexproof(o)); const PC = ['poison', 'energy', 'experience', 'rad'];
        const cs = this.legalTargets({ types: ['permanent'], controller: null, count: 1 }, pl, source).map((z) => z.perm).filter((p) => p && tot(p.counters)); const pc = (o) => PC.reduce((s, k) => s + (o[k] || 0), 0); const withC = ops.filter((o) => pc(o)); let n0 = 0; let pick = null;
        if (pl.isAI) pick = cs.filter((p) => p.controller !== pl).sort((a2, b2) => tot(b2.counters) - tot(a2.counters))[0] || null;
        else { if (cs.length) [pick] = await pl.ctrl.chooseCards(this, pl, { title: 'Remove all counters from which permanent? (none: choose an opponent)', cards: cs, min: 0, max: 1, purpose: 'target', source }) || [];
          if (!pick) for (const o of withC) if (await pl.ctrl.yesNo(this, pl, `Remove all counters from ${o.name}? (${pc(o)})`, source)) { n0 = pc(o); for (const k of PC) if (o[k]) o[k] = 0; this.log(`${o.name} loses all counters (${n0}).`); break; } }
        if (pick) { n0 = tot(pick.counters); for (const k of Object.keys(pick.counters)) pick.counters[k] = 0; this.log(`All ${n0} counter(s) are removed from ${pick.def.name}.`); }
        if (ctx.memo) ctx.memo.stripped = n0; return; }
      case 'nextSpellLess': { const k = ctx.memo?.stripped || 0; if (k) { pl.nextLess = { turn: this.turn, n: k }; this.log(`${pl.name}'s next spell this turn costs {${k}} less.`); } return; }
      case 'processN': { // Ulamog's Nullifier
        const cs = this.players.filter((q) => q !== pl).flatMap((q) => q.exile).filter((c) => c.owner !== pl); if (cs.length < e.n) return 'stop'; if (!pl.isAI && !(await pl.ctrl.yesNo(this, pl, `Put ${e.n} cards your opponents own from exile into their graveyards?`, source))) return 'stop';
        const xs = pl.isAI ? [...cs].sort((a2, b2) => (a2.def.cmc || 0) - (b2.def.cmc || 0)).slice(0, e.n) : await pl.ctrl.chooseCards(this, pl, { title: `Choose ${e.n} cards`, cards: cs, min: e.n, max: e.n, purpose: 'exileGy', source }); if ((xs || []).length < e.n) return 'stop';
        for (const c of xs) { this.remove(c); this.put(c, c.owner, 'graveyard'); } this.log(`${pl.name} puts ${xs.map((c) => c.def.name).join(', ')} into the graveyard.`); return; }
      case 'sufferPast': { const q = players[0]; if (!q || q.lost) return; const k = Math.min(x, q.graveyard.length); if (!k) return;
        const xs = pl.isAI ? [...q.graveyard].sort((a2, b2) => (b2.def.isCreature - a2.def.isCreature) || (b2.def.cmc || 0) - (a2.def.cmc || 0)).slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `Exile ${k} card(s) from ${q.name}'s graveyard`, cards: q.graveyard, min: k, max: k, purpose: 'exileGy', source });
        let got = 0; for (const c of xs || []) { await this.moveCard(c, 'exile'); if (c.zone === 'exile') got++; } this.log(`${got} card(s) are exiled from ${q.name}'s graveyard.`); for (let i = 0; i < got; i++) { this.loseLife(q, 1, source); this.gainLife(pl, 1); } return; }
      case 'planarNothing': this.log("Nothing happens, because this isn't a Planechase game."); return;
      case 'hawkHome': { const o = ctx.that; const lc = (q) => q.battlefield.filter((c) => this.isLand(c)).length; if (!o?.battlefield || lc(o) <= lc(pl) || source?.zone !== 'battlefield') return;
        await this.moveCard(source, 'hand'); this.log(`${source.def.name} returns to its owner's hand.`); if (pl.isAI || await pl.ctrl.yesNo(this, pl, `Search for a ${e.filter} card?`, source)) await this.runEffect({ type: 'ramp', n: 1, filter: e.filter, dest: 'battlefield', tapped: true, splitHand: false }, { ...ctx, targets: [] }); return; }
      case 'lureAttacks': for (const q of players) if (source?.id) { q.lure = { id: source.id, at: (q.turnsTaken || 0) + 1 }; this.log(`${q.name}'s creatures attack ${source.def.name} on their next turn if able.`); } return;
      case 'hexproofYou': pl.hexTurn = this.turn; this.log(`${pl.name} gains hexproof until end of turn.`); return;
      case 'gyManyTurn': pl.gyMany = { turn: this.turn, filter: e.filter }; this.log(`${pl.name} may cast ${e.filter} spells from their graveyard this turn.`); return;
      case 'basePtEot': for (const p of perms) if (p.zone === 'battlefield') { p.temp.push({ base: [e.p, e.t], keywords: e.keywords || [] }); this.log(`${p.def.name} has base power and toughness ${e.p}/${e.t} until end of turn.`); } return;
      case 'dawnbreak': { // Dawnbreak Reclaimer
        const foes = this.opponents(pl).flatMap((q) => q.graveyard).filter((c) => c.def.isCreature); const val = (c) => (c.def.cmc || 0); let theirs = null;
        if (foes.length) theirs = pl.isAI ? [...foes].sort((a2, b2) => val(a2) - val(b2))[0] : (await pl.ctrl.chooseCards(this, pl, { title: "Choose a creature card in an opponent's graveyard", cards: foes, min: 1, max: 1, purpose: 'tutor', source }))?.[0];
        const own = pl.graveyard.filter((c) => c.def.isCreature); const by = theirs?.owner || this.opponents(pl)[0]; let mine = null;
        if (own.length && by) mine = by.isAI ? [...own].sort((a2, b2) => val(a2) - val(b2))[0] : (await by.ctrl.chooseCards(this, by, { title: `Choose a creature card in ${pl.name}'s graveyard`, cards: own, min: 1, max: 1, purpose: 'tutor', source }))?.[0];
        const both2 = [theirs, mine].filter(Boolean); if (!both2.length) return; if (!(pl.isAI ? mine && (!theirs || val(mine) >= val(theirs)) : await pl.ctrl.yesNo(this, pl, `Return ${both2.map((c) => c.def.name).join(' and ')} to the battlefield?`, source))) return;
        for (const c of both2) { await this.moveCard(c, 'battlefield', { controller: c.owner }); this.log(`${c.def.name} returns to the battlefield under ${c.owner.name}'s control.`); } return; }
      case 'graveSifter': for (const q of [...this.alive]) { if (!q.graveyard.length) continue; // Grave Sifter
        const count = {}; for (const c of q.graveyard) for (const s of c.def.subtypes || []) if (c.def.isCreature) count[s] = (count[s] || 0) + 1; const best = Object.entries(count).sort((a2, b2) => b2[1] - a2[1])[0]?.[0];
        const ty = q.isAI ? best : await this.pickCreatureType(q, source); if (!ty) continue; const cs = q.graveyard.filter((c) => this.defHasSubtype(c.def, ty, q)); if (!cs.length) continue;
        const xs = q.isAI ? cs : await q.ctrl.chooseCards(this, q, { title: `Return any number of ${ty} cards to your hand`, cards: cs, min: 0, max: cs.length, purpose: 'regrow', source }); for (const c of xs || []) await this.moveCard(c, 'hand'); this.log(`${q.name} chooses ${ty} and returns ${(xs || []).length} card(s).`); } return;
      case 'waveOfVitriol': { const got = []; // Wave of Vitriol
        const gone = [...this.alive].flatMap((q) => q.battlefield.filter((c) => !this.cantSac(c) && (this.isType(c, 'artifact') || this.isType(c, 'enchantment') || (this.isLand(c) && !c.def.supertypes?.includes('basic')))).map((c) => [q, c, this.isLand(c)]));
        for (const [q, c, ld] of gone) { await this.sacrifice(c); if (ld && c.zone !== 'battlefield') got[q.index] = (got[q.index] || 0) + 1; } this.log(`${gone.length} permanent(s) are sacrificed.`);
        for (const q of this.alive) if (got[q.index]) await this.runEffect({ type: 'ramp', n: got[q.index], filter: 'basic land', dest: 'battlefield', tapped: true, splitHand: false }, { ...ctx, controller: q, targets: [] }); return; }
      // ---- v1.169 ----
      case 'typeLoot': { // Titan of Littjara
        const k = !source ? 0 : pl.battlefield.filter((c) => c !== source && this.isCreature(c) && this.sharesCreatureType(source, c)).length;
        if (!k || (pl.isAI ? pl.library.length <= k + 3 : !(await pl.ctrl.yesNo(this, pl, `Draw ${k} card${k > 1 ? 's' : ''}, then discard a card?`, source)))) return;
        await this.draw(pl, k); this.log(`${pl.name} draws ${k}.`); await this.runEffect({ type: 'loot', draw: 0, discard: 'a', discardFirst: true }, { ...ctx, targets: [] }); return; }
      case 'landsBehind': for (let i = 0; i < e.times; i++) { // Claim Jumper
        if (!this.condMet(pl, { k: 'behind', what: 'lands' }, source)) return; if (!pl.isAI && !(await pl.ctrl.yesNo(this, pl, `Search for a ${e.filter} card?`, source))) return;
        await this.runEffect({ type: 'ramp', n: 1, filter: e.filter, dest: 'battlefield', tapped: true, splitHand: false }, { ...ctx, targets: [] }); } return;
      case 'castDiscarded': { // Conspiracy Theorist
        const ids = ctx.subject?.discGroup || [ctx.subject?.id]; const cs = pl.graveyard.filter((c) => ids.includes(c.id) && !c.def.isLand); if (!cs.length) return;
        const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Exile one of these? You may cast it this turn', cards: cs, min: 0, max: 1, purpose: 'tutor', source }); if (!c) return;
        await this.moveCard(c, 'exile'); if (c.zone !== 'exile') return; Object.assign(c.flags, { playBy: pl, playUntil: pl.turnsTaken || 0, playOnlyTurn: this.turn, castOnly: true }); this.log(`${pl.name} exiles ${c.def.name} and may cast it this turn.`); return; }
      case 'spiritReturn': { // Excava, the Risen Past
        const cs = pl.graveyard.filter((c) => (c.def.cmc || 0) <= e.maxMv && c.def.sf && (c.def.isCreature || c.def.types.includes('artifact') || (c.def.types.includes('enchantment') && !c.def.subtypes.includes('aura')))); if (!cs.length) return;
        const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Return a card to the battlefield as a 1/1 flying Spirit', cards: cs, min: 0, max: 1, purpose: 'reanimate', source }); if (!c) return;
        const was = c.def; c.def = makeDef(this.exceptSf(was.sf, { types: ['Creature'], subs: ['Spirit'], pt: [1, 1], kws: ['flying'] })); c.cloneOf = was;
        await this.moveCard(c, 'battlefield', { controller: pl }); if (c.zone === 'battlefield') { c.counters.finality = 1; this.log(`${was.name} returns as a 1/1 Spirit with flying and a finality counter.`); } return; }
      case 'castExiledWith': { // Quintorius, Loremaster
        const cs = this.exiledWith(source).filter((c) => !c.def.isLand); if (!cs.length) return;
        const [c] = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Choose a card you may cast this turn without paying its mana cost', cards: cs, min: 1, max: 1, purpose: 'tutor', source }); if (!c) return;
        Object.assign(c.flags, { playBy: pl, playUntil: 1e9, playOnlyTurn: this.turn, playFree: true, castOnly: true, bottomAfter: true }); this.log(`${pl.name} may cast ${c.def.name} this turn without paying its mana cost.`); return; }
      case 'copyLeftGy': { // Spirit of Resilience
        if (source?.zone !== 'battlefield') return; const ids = ctx.subject?.leftGroup || [ctx.subject?.id];
        const cs = this.players.flatMap((q) => [...q.graveyard, ...q.exile, ...q.hand, ...q.battlefield, ...q.library, ...(q.command || [])]).concat(this.stack.map((s) => s.card).filter(Boolean)).filter((c, i, a) => a.indexOf(c) === i && ids.includes(c.id) && (c.def.isCreature || c.def.types.includes('artifact'))); if (!cs.length) return;
        const val = (c) => (c.def.isCreature ? (parseInt(c.def.power, 10) || 0) + (parseInt(c.def.toughness, 10) || 0) : 0);
        const [c] = pl.isAI ? [...cs].sort((a2, b2) => val(b2) - val(a2)).filter((c2) => this.activePlayer() === pl && val(c2) > (parseInt(source.def.power, 10) || 0) + (parseInt(source.def.toughness, 10) || 0)) : await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: become a copy until end of turn?`, cards: cs, min: 0, max: 1, purpose: 'copy', source }); if (!c) return;
        const was = this.lastFound; this.lastFound = c; try { await this.runEffect({ type: 'tempCopy', fromFound: true }, { ...ctx, targets: [] }); } finally { this.lastFound = was; } return; }
      case 'votesMillBurn': { // Fateful Tempest
        const k = Math.min(ctx.memo?.votes?.[e.opt] || 0, pl.library.length); let mv = 0;
        for (let i = 0; i < k; i++) { const c = pl.library.pop(); mv += c.def.cmc || 0; this.put(c, pl, 'graveyard'); } if (!k) return;
        this.log(`${pl.name} mills ${k} (total mana value ${mv}).`); if (mv) for (const o of this.opponents(pl)) this.dealDamage(source, { kind: 'player', player: o }, mv); return; }
      case 'flashNextType': { const sub = source?.flags?.chosenType; if (!sub) return; pl.flashNext = { turn: this.turn, sub }; this.log(`${pl.name} may cast their next ${sub} spell this turn as though it had flash.`); return; }
      case 'gySelfTop': if (source?.zone === 'graveyard') { this.remove(source); this.put(source, source.owner, 'library'); this.log(`${source.def.name} is put on top of ${source.owner.name}'s library.`); } return;
      case 'exilePutWith': for (const p of this.allPerms().filter((q) => source?.id && q.flags.putBy === source.id)) { this.log(`${p.def.name} is exiled.`); await this.moveCard(p, 'exile'); } return;
      case 'exileItSelfHand': if (ctx.subject?.zone === 'graveyard') { await this.moveCard(ctx.subject, 'exile'); this.log(`${ctx.subject.def.name} is exiled.`); } if (source?.zone === 'battlefield') { await this.moveCard(source, 'hand'); this.log(`${source.def.name} returns to its owner's hand.`); } return;
      case 'gyAllToHand': { const cs = pl.graveyard.filter((c) => this.cardMatchesText(c.def, e.filter)); for (const c of cs) await this.moveCard(c, 'hand'); this.log(`${pl.name} returns ${cs.length} ${e.filter} card(s) to their hand.`); return; }
      case 'destroySubject': if (ctx.subject?.zone === 'battlefield' && this.isCreature(ctx.subject)) { this.log(`${ctx.subject.def.name} is destroyed.`); await this.destroy(ctx.subject); } return;
      case 'countersForExiled': { // Augusta, Order Returned (a separate trigger: the target is chosen after the exiling)
        const k = (ctx.memo?.exiled || []).filter((c) => !c.def.isLand).length; if (!k) return; const spec = { types: ['creature'], controller: null, count: 1, upTo: false, attacking: true }; const cands = this.legalTargets(spec, pl, source); if (!cands.length) return;
        const [z] = (await pl.ctrl.chooseTargets(this, pl, spec, cands, { type: 'counters', n: k }, source)) || []; if (z?.perm) { this.addCounters(z.perm, 'p1p1', k); this.log(`${z.perm.def.name} gets ${k} +1/+1 counter(s).`); } return; }
      case 'gyShuffleChosen': { // Perpetual Timepiece
        const cs = [...pl.graveyard]; const xs = pl.isAI ? cs.filter((c) => !c.def.isLand && (c.def.cmc || 0) >= 3) : await pl.ctrl.chooseCards(this, pl, { title: 'Shuffle any number of these cards into your library', cards: cs, min: 0, max: cs.length, purpose: 'tutor', source });
        for (const c of xs || []) await this.moveCard(c, 'library'); this.shuffleLibrary(pl); this.log(`${pl.name} shuffles ${(xs || []).length} card(s) from their graveyard into their library.`); return; }
      case 'allHitSelf': { const list = this.allPerms().filter((p) => this.isCreature(p)).map((p) => [p, Math.max(0, this.power(p))]); for (const [p, k] of list) if (k) this.dealDamage(p, { kind: 'perm', perm: p }, k); this.log('Each creature deals damage to itself equal to its power.'); return; }
      case 'paragonDies': if (source?.zone === 'graveyard') { await this.moveCard(source, 'exile'); this.log(`${source.def.name} is exiled.`); } this.gainLife(pl, 2); return;
      // ---- v1.168 ----
      case 'noBlockFrom': { const c = perms[0]; if (!c) return; const top = Math.max(...this.alive.map((q) => q.life)); const qs = this.alive.filter((q) => q.life === top); const q = qs.length === 1 || pl.isAI || !pl.ctrl.pickPlayer ? qs.find((z) => z !== pl) || qs[0] : (await pl.ctrl.pickPlayer(`${source?.def?.name}: which player with the most life?`, qs, source)) || qs[0]; c.flags.noBlockFrom = { turn: this.turn, id: q.id }; this.log(`${q.name}'s creatures can't block ${c.def.name} this turn.`); return; }
      case 'livingLore': { if (source?.zone !== 'battlefield') return; const c = this.exiledWith(source)[0]; await this.sacrifice(source); if (c?.zone === 'exile' && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Cast ${c.def.name} without paying its mana cost?`, c))) await this.castSpell(pl, c, { free: true }); return; }
      case 'rad': { const q = ctx.that; if (!q || q.lost) return; const k = (e.twice ? 2 : 1) * (ctx.amount || 1); q.rad = (q.rad || 0) + k; this.log(`${q.name} gets ${k} rad counter(s) (${q.rad}).`); return; }
      case 'oppsDrawYou': { let k = 0; for (const o of this.opponents(pl)) { const h = o.drawsThisTurn || 0; await this.draw(o, 1); k += Math.max(0, (o.drawsThisTurn || 0) - h); } if (k) await this.draw(pl, k); return; }
      case 'returnOwnDraw': { const cs = pl.battlefield.filter((c) => c.owner === pl && !this.isLand(c)); if (!cs.length) return; const etb = (c) => c.def.triggers.some((t) => t.on.some((o) => o.event === 'etb' && o.self)); const [c] = pl.isAI ? cs.filter((q) => !q.isToken && (q.def.cmc || 0) <= 3 && etb(q)) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: return which nonland permanent to your hand, then draw a card?`, cards: cs, min: 0, max: 1, purpose: 'bounce', source }); if (!c) return; await this.moveCard(c, 'hand'); this.log(`${c.def.name} returns to hand.`); await this.draw(pl, 1); return; }
      case 'damageSelf': if (source?.zone === 'battlefield') this.dealDamage(source, { kind: 'perm', perm: source }, e.n); return; // Stuffy Doll
      case 'glimpse': { const cards = (ctx.memo?.exiled || []).filter((c) => c.zone === 'exile'); const id = uid('g'); for (const c of cards) c.flags.glimpse = id; if (cards.length) (this.glimpses ||= []).push({ id, cards, pl, token: e.token }); return; }
      case 'flashbackAll': { const cs = pl.graveyard.filter((c) => c.def.types.includes('instant') || c.def.types.includes('sorcery')); for (const c of cs) { c.flags.castFromGyTurn = this.turn; c.flags.fbTurn = this.turn; } this.log(`${pl.name} may cast ${cs.length} instant and sorcery card(s) from the graveyard this turn (then they're exiled).`); return; }
      case 'counterEntered': { const cs = pl.battlefield.filter((c) => this.isCreature(c) && c.flags.enteredTurn === this.turn); let k = 0; for (const c of cs) k += this.addCounters(c, 'p1p1', 1) || 0; this.log(`${cs.length} creature(s) get a +1/+1 counter.`); if (Math.max(k, cs.length) >= 2) await this.draw(pl, 1); return; }
      case 'timeDraw': { if (source?.zone !== 'battlefield') return; this.addCounters(source, 'time', 1); await this.draw(pl, source.counters.time || 0); if ((source.counters.time || 0) >= e.max && source.zone === 'battlefield') { this.log(`${source.def.name} is sacrificed.`); await this.sacrifice(source); } return; }
      case 'reselectAttack': { // Tuvok
        const atts = (this.combat?.attackers || []).filter((a) => a.attacker.zone === 'battlefield'); if (!atts.length) return; const mine = pl.isAI ? atts.filter((a) => a.defender === pl).sort((a2, b2) => this.power(b2.attacker) - this.power(a2.attacker)).slice(0, e.n) : null;
        const picks = pl.isAI ? mine.map((a) => a.attacker) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: choose up to ${e.n} attacking creatures to redirect`, cards: atts.map((a) => a.attacker), min: 0, max: Math.min(e.n, atts.length), purpose: 'target', source });
        for (const c of picks || []) { const a = atts.find((z) => z.attacker === c); const os = this.alive.filter((q) => q !== c.controller); const q = pl.isAI || !pl.ctrl.pickPlayer ? os.filter((z) => z !== pl)[0] || a.defender : (await pl.ctrl.pickPlayer(`${c.def.name} attacks which player?`, os, c)) || a.defender; a.defender = q; a.pw = null; this.log(`${c.def.name} is now attacking ${q.name}.`); } return; }
      case 'revealDrawOr': { const c = pl.library[pl.library.length - 1]; const yes = c && c.def.types.includes(e.what); if (c && (pl.isAI ? yes : await pl.ctrl.yesNo(this, pl, `Reveal ${c.def.name} from the top of your library? You draw a card if it's an ${e.what}.`, c)) && yes) { this.log(`${pl.name} reveals ${c.def.name}.`); await this.draw(pl, 1); return; } if (source?.zone === 'battlefield') this.addCounters(source, 'p1p1', e.n); return; } // B'Elanna Torres
      case 'letThemCast': { // Cmdr. Troi
        const o = this.activePlayer(); if (!o || o === pl || o.lost) return; const cs = o.hand.filter((c) => !c.def.isLand); let c = null;
        if (cs.length) c = o.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)).find((z) => (z.def.cmc || 0) >= 4 && !(z.def.spell?.effects || []).some((q) => q.type === 'counter')) : (await o.ctrl.chooseCards(this, o, { title: `${source?.def?.name}: cast a spell from your hand for free? ${pl.name} copies it.`, cards: cs, min: 0, max: 1, purpose: 'cast', source }))?.[0];
        const ok = c && await this.castSpell(o, c, { free: true }); if (!ok) { await this.draw(pl, 1); return; }
        const it = this.stack.find((s) => s.card === c); { const cc = { ...c, id: uid('c'), isCopy: true, flags: {}, zone: null }; const ch = c.def.isPermanentCard ? { effects: [], targets: [] } : await this.chooseForEffects(pl, it?.chosen.effects || c.def.spell?.effects || [], cc, it?.x || 0); if (ch) { this.stack.push({ id: uid('s'), kind: 'spell', card: cc, controller: pl, x: it?.x || 0, chosen: ch, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: cc }); this.log(`${pl.name} copies ${c.def.name}.`); } } return; }
      case 'turnTrig': { const o = players[0]; if (!o) return; (pl.emblems ||= []).push({ kind: 'trig', text: e.text, from: source?.def?.name || '', turn: this.turn, vs: o.index }); this.log(`This turn, ${pl.name} gets a Treasure when a creature deals combat damage to ${o.name}.`); return; }
      case 'noAttackMe': for (const q of this.opponents(pl)) q.noAttackOn = [...new Set([...(q.noAttackOn || []), pl.index])]; this.log(`Creatures can't attack ${pl.name} until ${pl.name}'s next turn.`); return;
      case 'giveUntilNext': { const list = pl.battlefield.filter((c) => this.isCreature(c)); for (const c of list) c.temp.push({ p: 0, t: 0, until: pl.id, gives: e.text }); this.log(`Until ${pl.name}'s next turn, their creatures have "${e.text}"`); return; }
      case 'exileGyCopy': { // Lazotep Quarry
        const cs = pl.graveyard.filter((c) => this.cardMatchesText(c.def, e.filter) && (c.def.cmc || 0) === x); if (!cs.length) return;
        const [c] = pl.isAI ? cs : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: exile which card with mana value ${x} and copy it?`, cards: cs, min: 1, max: 1, purpose: 'copy', source }); if (!c) return;
        await this.moveCard(c, 'exile'); if (c.zone === 'exile' && c.def.sf) { const sf = this.exceptSf(c.def.sf, { pt: e.only.pt }); sf.type_line = `${String(sf.type_line).split(' — ')[0]} — ${e.only.sub}`; sf.colors = [e.only.color]; sf.oracle_id += `:${e.only.color}${e.only.sub}`; await this.createTokenFromSf(pl, sf); } return; // it's only that color and creature type now
      }
      case 'wastewake': { // Eumidian Wastewaker
        const foe = (this.combat?.attackers || []).find((a) => a.attacker === source)?.defender; let lands = 0;
        for (const q of [pl, foe]) { if (!q || q.lost) continue; const perms2 = q.battlefield.filter((c) => !this.cantSac(c)); const cs = [...q.hand, ...perms2]; if (!cs.length) continue;
          const c = q.isAI ? [...q.hand].sort((a2, b2) => (b2.def.isLand - a2.def.isLand) || a2.def.cmc - b2.def.cmc)[0] || [...perms2].sort((a2, b2) => (b2.isToken - a2.isToken) || a2.def.cmc - b2.def.cmc)[0] : (await q.ctrl.chooseCards(this, q, { title: `${source?.def?.name}: discard a card or sacrifice a permanent`, cards: cs, min: 1, max: 1, purpose: 'sacrifice', source }))?.[0] || cs[0];
          const land = c.def.isLand && !c.isToken; if (c.zone === 'hand') { this.log(`${q.name} discards ${c.def.name}.`); await this.moveCard(c, 'graveyard'); } else { this.log(`${q.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); } if (land && c.zone === 'graveyard') lands++; }
        if (lands) await this.draw(pl, lands); return;
      }
      case 'loamcraft': { // Loamcrafter Faun
        const ls = pl.hand.filter((c) => c.def.isLand); const ok = () => pl.graveyard.filter((c) => c.def.isPermanentCard && !c.def.isLand); if (!ls.length) return;
        const d = pl.isAI ? ls.slice(0, Math.min(ok().length, Math.max(0, ls.length - 1), 2)) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: discard any number of lands to get that many cards back`, cards: ls, min: 0, max: ls.length, purpose: 'discard', source }); if (!d?.length) return;
        for (const c of d) { this.log(`${pl.name} discards ${c.def.name}.`); await this.moveCard(c, 'graveyard'); } const cs = ok(); if (!cs.length) return; const k = Math.min(d.length, cs.length);
        const got = pl.isAI ? [...cs].sort((a2, b2) => b2.def.cmc - a2.def.cmc).slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `Return up to ${k} card(s) to your hand`, cards: cs, min: 0, max: k, purpose: 'return', source }); for (const c of got || []) { this.remove(c); this.put(c, pl, 'hand'); this.log(`${c.def.name} returns to ${pl.name}'s hand.`); } return;
      }
      case 'landFromAnyGy': { const cs = this.players.flatMap((q) => q.graveyard).filter((c) => c.def.isLand); if (!cs.length) return; const [c] = pl.isAI ? [[...cs].sort((a2, b2) => !!a2.def.supertypes?.includes('basic') - !!b2.def.supertypes?.includes('basic'))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: put which land onto the battlefield?`, cards: cs, min: 0, max: 1, purpose: 'ramp', source }); if (c) { await this.moveCard(c, 'battlefield', { controller: pl, tapped: e.tapped }); this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); } return; }
      case 'keepLands': { const out = []; for (const q of this.turnOrder(pl)) { const ls = q.battlefield.filter((c) => this.isLand(c)); if (ls.length <= e.n) continue; const keep = q.isAI ? [...ls].sort((a2, b2) => (a2.tapped - b2.tapped) || (!!a2.def.supertypes?.includes('basic') - !!b2.def.supertypes?.includes('basic'))).slice(0, e.n) : await q.ctrl.chooseCards(this, q, { title: `${source?.def?.name}: choose ${e.n} lands to keep (the rest are sacrificed)`, cards: ls, min: e.n, max: e.n, purpose: 'keep', source }); out.push([q, ls.filter((c) => !keep.includes(c))]); }
        for (const [q, ls] of out) { this.log(`${q.name} sacrifices ${ls.length} land(s).`); for (const c of ls) await this.sacrifice(c); } return; }
      case 'landsHandGy': { const k = x; const cs = [...pl.hand, ...pl.graveyard].filter((c) => c.def.isLand); if (!(k > 0) || !cs.length) return; const d = pl.isAI ? [...cs].sort((a2, b2) => (b2.zone === 'graveyard') - (a2.zone === 'graveyard')).slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: put up to ${k} lands from your hand or graveyard onto the battlefield`, cards: cs, min: 0, max: Math.min(k, cs.length), purpose: 'ramp', source }); for (const c of d || []) await this.moveCard(c, 'battlefield', { controller: pl, tapped: e.tapped }); if (d?.length) this.log(`${pl.name} puts ${d.map((c) => c.def.name).join(', ')} onto the battlefield.`); return; }
      case 'watchTrig': { // creatures get a triggered ability for this turn or combat
        const list = e.who === 'attackers' ? (this.combat?.attackers || []).map((a) => a.attacker).filter((p) => p.controller === pl) : perms.length ? perms : (ctx.memo?.prev || []).map((z) => z.perm);
        const t = e.mine ? { ...e.trigger, effects: [{ type: 'asSource', id: source?.id, ctl: pl.index, effects: e.trigger.effects }] } : e.trigger;
        for (const p of list) if (p?.zone === 'battlefield') { (p.flags.eotTrigs ||= []).push({ turn: this.turn, ...(e.combat ? { combat: true } : {}), t }); if (e.keywords) p.temp.push({ p: 0, t: 0, keywords: e.keywords }); }
        return;
      }
      case 'asSource': { const s2 = this.allPerms().find((q) => q.id === e.id); if (s2) await this.runEffects(e.effects, { ...ctx, source: s2, controller: this.players[e.ctl], targets: [], memo: undefined }); return; }
      case 'loseCounters': for (const o of this.opponents(pl)) { for (const k of ['poison', 'energy', 'experience', 'rad']) if (o[k]) o[k] = 0; this.log(`${o.name} loses all counters.`); } return; // Final Act
      case 'gyPick': {
        const gone = ctx.memo?.sacrificed || []; if (e.ifSacd && !gone.some((c) => c.owner === pl || c.lastController === pl)) return;
        const cs = pl.graveyard.filter((c) => !gone.includes(c) && (e.filter === 'permanent' ? c.def.isPermanentCard || c.def.isLand : this.cardMatchesText(c.def, e.filter))); if (!cs.length) return;
        const [c] = pl.isAI ? [[...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'Return'}: return ${/^[aeiou]/.test(e.filter) ? 'an' : 'a'} ${e.filter} card to your hand`, cards: cs, min: e.may ? 0 : 1, max: 1, purpose: 'return', source }); if (!c) return;
        this.remove(c); this.put(c, pl, 'hand'); this.log(`${c.def.name} returns to ${pl.name}'s hand.`); return;
      }
      case 'counterMine': {
        const cs = pl.battlefield.filter((c) => this.isCreature(c)); if (!cs.length) return; const val = (c) => (pl.ctrl.permValue ? pl.ctrl.permValue(this, c) : c.def.cmc || 0);
        const [c] = pl.isAI ? [[...cs].sort((a2, b2) => val(b2) - val(a2))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: put a ${e.kind === 'shield' ? 'shield' : '+1/+1'} counter on which creature?`, cards: cs, min: 1, max: 1, purpose: 'counter', source });
        if (c) { this.addCounters(c, e.kind, 1); this.log(`${c.def.name} gets a ${e.kind === 'shield' ? 'shield' : '+1/+1'} counter.`); } return;
      }
      case 'drawIfPower': for (const q of this.turnOrder(pl)) if (q.battlefield.some((c) => this.isCreature(c) && this.power(c) >= e.min)) await this.draw(q, 1); return; // Shatter the Sky
      case 'countersNamed': { if (!(x > 0)) return; const nm = source?.def?.name; for (const c of pl.battlefield) if (c !== source && this.isCreature(c) && c.def.name.replace(/ Token$/, '') === nm.replace(/ Token$/, '')) this.addCounters(c, 'p1p1', x); this.log(`Each ${nm} gets ${x} +1/+1 counters.`); return; } // Gruff Triplets
      case 'kindredSummons': {
        const ty = ctx.memo?.chosenType; const want = pl.battlefield.filter((c) => this.isCreature(c) && this.hasSubtype(c, ty)).length; const got = []; const seen = [];
        for (let i = pl.library.length - 1; i >= 0 && got.length < want; i--) { const c = pl.library[i]; seen.push(c); if (c.def.isCreature && this.defHasSubtype(c.def, ty, pl)) got.push(c); }
        if (seen.length) this.log(`${pl.name} reveals ${seen.length} card(s) and finds ${got.map((c) => c.def.name).join(', ') || 'none'}.`); for (const c of got) await this.moveCard(c, 'battlefield', { controller: pl }); this.shuffleLibrary(pl); return;
      }
      case 'returnOfType': { // Haunting Voyage
        const ty = ctx.memo?.chosenType; const cs = pl.graveyard.filter((c) => c.def.isCreature && this.defHasSubtype(c.def, ty, pl)); const all = this.condMet(pl, e.allIf, ctx.item?.card || source, x, ctx); const best = [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0));
        const pick = all || cs.length === 0 ? cs : pl.isAI ? best.slice(0, e.n) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: return up to ${e.n} ${ty} cards to the battlefield`, cards: cs, min: 0, max: Math.min(e.n, cs.length), purpose: 'return', source });
        for (const c of pick || []) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${c.def.name} returns to the battlefield.`); } return;
      }
      case 'keepOneOnTop': { // Cream of the Crop
        const k = Math.min(x, pl.library.length); if (k < 1) return; const top = pl.library.slice(-k).reverse(); const [c] = pl.isAI ? [[...top].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: which card stays on top?`, cards: top, min: 1, max: 1, purpose: 'tutor', source });
        const keep = c || top[0]; for (const q of top) if (q !== keep) { this.remove(q); this.put(q, pl, 'library', false); } this.log(`${pl.name} looks at the top ${k} card(s) and keeps one on top.`); return;
      }
      // ---- v1.166: 25 more precon cards ----
      case 'preventAllYou': pl.preventAllTurn = this.turn; this.log(`All damage to ${pl.name} this turn will be prevented.`); return;
      case 'secretOpp': { // Stalking Leonin: nobody else is told
        const os = this.opponents(pl); if (!os.length || !source) return;
        const o = pl.isAI || !pl.ctrl.pickPlayer || os.length === 1 ? [...os].sort((a2, b2) => sum(b2.battlefield.filter((c) => this.isCreature(c)), (c) => this.power(c)) - sum(a2.battlefield.filter((c) => this.isCreature(c)), (c) => this.power(c)))[0] : (await pl.ctrl.pickPlayer(`${source.def.name}: secretly choose an opponent`, os)) || os[0];
        source.flags.secretOpp = o.id; this.log(`${pl.name} secretly chooses an opponent.`); return;
      }
      case 'exiledOwnerToken': for (const c of this.exiledWith(source)) { const mv = c.def.cmc || 0; this.log(`${c.owner.name} gets a ${mv}/${mv} token (${c.def.name} was exiled).`); await this.runEffect(e.token, { controller: c.owner, source, targets: [], x: mv, memo: {} }); } return; // Skyclave Apparition
      case 'vatOthers': { const now = ctx.subject; if (now?.zone !== 'exile') return; for (const c of this.exiledWith(source).filter((z) => z !== now)) { this.remove(c); this.put(c, c.owner, 'graveyard'); this.log(`${c.def.name} returns to ${c.owner.name}'s graveyard.`); } return; } // Mimic Vat
      case 'tokensBecome': { // Brudiclad
        const mine = pl.battlefield.filter((c) => c.isToken); if (mine.length < 2) return; const val = (c) => (pl.ctrl.permValue ? pl.ctrl.permValue(this, c) : c.def.cmc || 0);
        let pick; if (pl.isAI) pick = mine.filter((c) => !c.def.isLegendary).sort((a2, b2) => val(b2) - val(a2))[0]; else pick = (await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: every other token you control becomes a copy of which token?`, cards: mine, min: 0, max: 1, purpose: 'copy', source }))?.[0]; if (!pick) return;
        for (const c of mine) if (c !== pick) { delete c.permDef; c.def = { ...(pick.permDef || pick.def) }; } this.log(`${pl.name}'s other tokens become copies of ${pick.def.name}.`); return;
      }
      case 'castEachGy': // Diluvian Primordial
        for (const o of this.opponents(pl)) {
          const cs = o.graveyard.filter((c) => this.cardMatchesText(c.def, e.filter) && !c.isCopy); if (!cs.length) continue;
          const pick = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)).find((c) => !(c.def.spell?.effects || []).some((z) => z.type === 'counter') && (!pl.ctrl.effectsValue || pl.ctrl.effectsValue(this, pl, c.def.spell?.effects || [], c) > 0))
            : (await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: cast a card from ${o.name}'s graveyard for free?`, cards: cs, min: 0, max: 1, purpose: 'tutor', source }))?.[0]; if (!pick) continue;
          this.log(`${pl.name} casts ${pick.def.name} from ${o.name}'s graveyard for free.`); await this.castSpell(pl, pick, { free: true, exileAfter: true });
        }
        return;
      case 'destroyRest': { // Duneblast
        const cs = this.allPerms().filter((c) => this.isCreature(c)); if (!cs.length) return; const val = (c) => (pl.ctrl.permValue ? pl.ctrl.permValue(this, c) : c.def.cmc || 0);
        const pick = pl.isAI ? cs.filter((c) => c.controller === pl).sort((a2, b2) => val(b2) - val(a2))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: choose up to one creature that survives`, cards: cs, min: 0, max: 1, purpose: 'keep', source }))?.[0];
        if (pick) this.log(`${pl.name} spares ${pick.def.name}.`); if (ctx.memo) ctx.memo.spared = pick?.id || null;
        return this.runEffect({ type: 'destroyAll', filter: { types: ['creature'], lim: [{ k: 'notSpared' }] } }, { ...ctx, targets: [] });
      }
      case 'tempt': { // "Tempting offer": you, then each opponent who wants it, then you again for each of them
        const go = (q) => this.runEffects(e.effects, { source, controller: q, targets: [], x }); await go(pl); let k = 0;
        for (const o of this.turnOrder(pl).filter((q) => q !== pl)) { if (o.isAI ? this.opponents(o).length < 2 && !(pl.life < 5) : !(await o.ctrl.yesNo(this, o, `Accept the offer? You do what ${source?.def?.name} says, and ${pl.name} does it one more time.`, source))) { this.log(`${o.name} turns the offer down.`); continue; } k++; this.log(`${o.name} accepts the offer.`); await go(o); }
        for (let i = 0; i < k; i++) await go(pl); return;
      }
      case 'tokensAtEach': // Furygale Flocking
        for (const o of this.opponents(pl)) { const before = (ctx.memo.created ||= []).length; await this.runEffect(e.token, ctx); for (const c of ctx.memo.created.slice(before)) c.flags.attackP = { turn: this.turn, player: o.index }; }
        return;
      case 'swapArmies': { // Reins of Power
        const o = players[0]; if (!o || o.lost) return; const a1 = pl.battlefield.filter((c) => this.isCreature(c)); const b1 = o.battlefield.filter((c) => this.isCreature(c));
        for (const c of [...a1, ...b1]) c.tapped = false; for (const c of a1) this.changeControl(c, o, { eot: true }); for (const c of b1) this.changeControl(c, pl, { eot: true });
        for (const c of [...a1, ...b1]) if (c.zone === 'battlefield') c.temp.push({ p: 0, t: 0, keywords: ['haste'] }); return;
      }
      case 'temptLands': { // Tempt with Discovery
        const land = (q) => this.runEffect({ type: 'ramp', n: 1, filter: 'land', dest: 'battlefield' }, { controller: q, source, targets: [], memo: {} }); await land(pl); let k = 0;
        for (const o of this.turnOrder(pl).filter((q) => q !== pl)) { if (!o.library.some((c) => c.def.isLand)) continue; if (o.isAI ? this.opponents(o).length < 2 : !(await o.ctrl.yesNo(this, o, `Search your library for a land and put it onto the battlefield? ${pl.name} gets one more land for each opponent who does.`, source))) continue; k++; await land(o); }
        for (let i = 0; i < k; i++) await land(pl); return;
      }
      case 'peekExile': { // Gonti, Lord of Luxury
        const o = players[0]; if (!o || o.lost || !o.library.length) return; const top = o.library.slice(-Math.min(this.num(e.n, x), o.library.length)).reverse();
        const pick = pl.isAI ? [...top].sort((a2, b2) => (b2.def.isLand ? -1 : b2.def.cmc || 0) - (a2.def.isLand ? -1 : a2.def.cmc || 0))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: exile which card face down? You may cast it later.`, cards: top, min: 1, max: 1, purpose: 'tutor', source }))?.[0] || top[0];
        this.remove(pick); this.put(pick, o, 'exile'); pick.flags.faceDown = true; if (source?.id) pick.flags.exiledWith = source.id; (ctx.memo.exiled ||= []).push(pick);
        const rest = shuffle(top.filter((c) => c !== pick), this.rng); for (const c of rest) { this.remove(c); this.put(c, o, 'library', false); } this.log(`${pl.name} exiles a card from ${o.name}'s library face down.`); return;
      }
      case 'ricochet': { // Wild Ricochet
        const cs = this.stack.filter((s) => s.kind === 'spell' && s !== ctx.item && s.card.def.types.some((ty) => ty === 'instant' || ty === 'sorcery')); if (!cs.length) return;
        const card = pl.isAI || cs.length === 1 ? (cs.find((s) => s.controller !== pl) || cs[0]).card : (await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: which spell?`, cards: cs.map((s) => s.card), min: 1, max: 1, purpose: 'copy', source }))?.[0]; const it = cs.find((s) => s.card === card); if (!it) return;
        if ((it.chosen?.targets || []).some((z) => z?.length) && (pl.isAI ? it.controller !== pl : await pl.ctrl.yesNo(this, pl, `Choose new targets for ${it.card.def.name}?`, it.card))) {
          const own = it.controller; const keep = own.ctrl; let ch; if (pl.isAI) ch = await this.chooseForEffects(pl, it.chosen.effects, it.card, it.x); else { own.ctrl = pl.ctrl; try { ch = await this.chooseForEffects(own, it.chosen.effects, it.card, it.x); } finally { own.ctrl = keep; } }
          if (ch) { it.chosen = ch; this.log(`${pl.name} chooses new targets for ${it.card.def.name}${this.describeTargets(ch.targets)}.`); }
        }
        return this.runEffect({ type: 'copySpell', who: 'subject', n: 1 }, { ...ctx, subject: it.card, targets: [] });
      }
      // ---- v1.164: the next 25 unread precon cards ----
      case 'drawDiff': { const o = ctx.that; const k = (o?.hand?.length || 0) - pl.hand.length; if (k > 0) { await this.draw(pl, k); this.log(`${pl.name} draws ${k}.`); } return; }
      case 'serenity': { // Angel of Serenity
        const onBf = this.legalTargets({ types: ['creature'], controller: null, count: 1, other: true }, pl, source).map((z) => z.perm); const inGy = this.alive.flatMap((q) => q.graveyard.filter((c) => c.def.isCreature));
        const val = (c) => (pl.ctrl.permValue ? pl.ctrl.permValue(this, c) : c.def.cmc || 0);
        const picks = pl.isAI ? [...onBf.filter((c) => c.controller !== pl).sort((a2, b2) => val(b2) - val(a2)), ...pl.graveyard.filter((c) => c.def.isCreature).sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))].slice(0, e.n)
          : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: exile up to ${e.n} creatures and/or creature cards from graveyards`, cards: [...onBf, ...inGy], min: 0, max: e.n, purpose: 'exile', source });
        for (const c of picks || []) { await this.moveCard(c, 'exile'); if (c.zone === 'exile') c.flags.exiledWith = source.id; }
        if (picks?.length) this.log(`${source.def.name} exiles ${picks.map((c) => c.def.name).join(', ')}.`); return;
      }
      case 'parley': { this.revealMv = { turn: this.turn, n: this.alive.reduce((s2, q) => s2 + (q.library[q.library.length - 1]?.def.cmc || 0), 0) }; ctx.memo.parley = this.alive.filter((q) => q.library.length).map((q) => { const c = q.library[q.library.length - 1]; this.log(`${q.name} reveals ${c.def.name}.`); return !!c.def.isLand; }); return; }
      case 'forEachParley': { const k = (ctx.memo?.parley || []).filter((z) => z === e.land).length; for (let i = 0; i < k; i++) for (const e2 of e.effects) await this.runEffect(e2, { ...ctx, targets: [] }); return; }
      case 'auraToToken': { // Ajani's Chosen (the AI leaves its Auras where they are)
        const a = ctx.subject; const tk = (ctx.memo?.created || []).filter((q) => q.zone === 'battlefield').pop(); if (!tk || a?.zone !== 'battlefield' || !a.def.subtypes.includes('aura') || !/creature|permanent/.test(a.def.enchant || '') || pl.isAI) return;
        if (await pl.ctrl.yesNo(this, pl, `Attach ${a.def.name} to the ${tk.def.name}?`, a)) { a.attachedTo = tk; this.log(`${a.def.name} is attached to ${tk.def.name}.`); } return;
      }
      case 'excavate': { const was = pl.drawsThisTurn || 0; await this.draw(pl, pl.hand.length); const k = Math.min(pl.hand.length, Math.max(0, (pl.drawsThisTurn || 0) - was)); this.log(`${pl.name} draws ${k}, then discards ${k}.`); if (k) await this.runEffect({ type: 'loot', draw: 0, discard: k, discardFirst: true }, { ...ctx, targets: [] }); return; }
      case 'millUntil': for (const q of this.whoList(e, ctx, pl, players, source)) { let k = 0; while (q.library.length) { const c = q.library.pop(); this.put(c, q, 'graveyard'); k++; if (ctx.memo) (ctx.memo.milled ||= []).push(c); if (!!c.def.isLand === e.land) break; } this.log(`${q.name} reveals ${k} card${k === 1 ? '' : 's'} and puts ${k === 1 ? 'it' : 'them'} into their graveyard.`); } return;
      case 'exiledOneToGy': { // Currency Converter
        const pool = this.exiledWith(source); this.lastAffected = null; if (!pool.length) return;
        const c = pl.isAI || pool.length === 1 ? pool.find((z) => !z.def.isLand) || pool[0] : (await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: put which card into the graveyard?`, cards: pool, min: 1, max: 1, purpose: 'exiled', source }))?.[0]; if (!c) return;
        this.remove(c); this.put(c, c.owner, 'graveyard'); this.lastAffected = c; this.log(`${c.def.name} goes to ${c.owner.name}'s graveyard.`); return;
      }
      case 'loseDiedOwn': for (const q of this.turnOrder(pl)) { const k = (ctx.memo?.died || []).filter((z) => z.creature && z.controller === q).length; if (k) this.loseLife(q, k, source); } return; // Deadly Tempest
      case 'attackerTaps': { // Curse of Inertia: the attacking player chooses
        const q = ctx.ctxPlayer; if (!q || q.lost) return; const def1 = this.players.find((z) => z.id === source?.flags?.enchantedPlayer); const cands = this.legalTargets({ types: ['permanent'], controller: null, count: 1 }, q, source).map((z) => z.perm); if (!cands.length) return; const val = (c) => (q.ctrl.permValue ? q.ctrl.permValue(this, c) : c.def.cmc || 0);
        const c = q.isAI ? cands.filter((z) => (z.tapped ? z.controller === q : z.controller === def1 && this.isCreature(z))).sort((a2, b2) => val(b2) - val(a2))[0]
          : (await q.ctrl.chooseCards(this, q, { title: `${source?.def?.name}: tap or untap a permanent?`, cards: cands, min: 0, max: 1, purpose: 'target', source }))?.[0]; if (!c) return;
        c.tapped = !c.tapped; this.log(`${q.name} ${c.tapped ? 'taps' : 'untaps'} ${c.def.name}.`); if (c.tapped) this.queueEvent('tapped', { subject: c, player: q }); return;
      }
      // ---- v1.163: the unread cards in the most Commander precons ----
      case 'vowKeep': { // Promise of Loyalty: everyone chooses in turn order, then all the others are sacrificed together.
        const all = this.turnOrder(pl); const keep = new Set();
        for (const q of all) {
          const mine = q.battlefield.filter((c) => this.isCreature(c)); if (!mine.length) continue;
          const c = q.isAI || mine.length === 1 ? [...mine].sort((a2, b2) => (q.ctrl.permValue ? q.ctrl.permValue(this, b2) - q.ctrl.permValue(this, a2) : this.power(b2) - this.power(a2)))[0]
            : (await q.ctrl.chooseCards(this, q, { title: `${source?.def?.name}: choose a creature to keep (your others are sacrificed)`, cards: mine, min: 1, max: 1, purpose: 'keep', source }))?.[0] || mine[0];
          this.addCounters(c, 'vow', 1); (c.flags.vowTo ||= []).push(pl.index); keep.add(c); this.log(`${q.name} keeps ${c.def.name}, with a vow counter: it can't attack ${pl.name}.`);
        }
        for (const q of all) for (const c of q.battlefield.filter((z) => this.isCreature(z) && !keep.has(z))) await this.sacrifice(c);
        return;
      }
      case 'advokist': { // Orzhov Advokist
        for (const q of this.turnOrder(pl)) {
          const mine = q.battlefield.filter((c) => this.isCreature(c)); if (!mine.length) continue;
          if (q.isAI ? !e.goad && q !== pl && pl.life <= 8 && this.opponents(q).length === 1 : !(await q.ctrl.yesNo(this, q, `Put ${e.n} +1/+1 counters on a creature you control?${e.goad ? ' That creature is goaded.' : q === pl ? '' : ` If you do, your creatures can't attack ${pl.name} until their next turn.`}`, source))) continue;
          const c = q.isAI || mine.length === 1 ? [...mine].sort((a2, b2) => this.power(b2) - this.power(a2))[0] : (await q.ctrl.chooseCards(this, q, { title: `Put ${e.n} +1/+1 counters on which creature?`, cards: mine, min: 1, max: 1, purpose: 'counter', source }))?.[0];
          if (!c) continue;
          this.addCounters(c, 'p1p1', e.n); this.log(`${q.name} puts ${e.n} +1/+1 counters on ${c.def.name}.`);
          if (e.goad) { c.goadedBy = pl.id; this.log(`${c.def.name} is goaded.`); continue; } // v1.164: Agitator Ant
          if (q !== pl) { q.noAttackOn = [...new Set([...(q.noAttackOn || []), pl.index])]; this.log(`${q.name}'s creatures can't attack ${pl.name} until ${pl.name}'s next turn.`); }
        }
        return;
      }
      case 'lendAttached': { // Assault Suit
        const c = source?.attachedTo; const to = ctx.that?.battlefield ? ctx.that : ctx.player; if (c?.zone !== 'battlefield' || !to || to.lost) return;
        if (pl.isAI && this.opponents(pl).length < 2) return; // with one opponent it could only block for them
        this.changeControl(c, to, { eot: true }); c.tapped = false; return;
      }
      case 'returnDied': { // Necromantic Selection
        if (e.all) { // Cleansing Meditation, with threshold
          if (!ctx.memo?.threshold) return;
          for (const z of ctx.memo?.died || []) if (z.p.zone === 'graveyard' && z.p.owner === pl && !z.p.isToken) { this.log(`${z.p.def.name} returns to the battlefield.`); await this.moveCard(z.p, 'battlefield', { controller: pl }); }
          return;
        }
        const dead = (ctx.memo?.died || []).map((z) => z.p).filter((c) => c.zone === 'graveyard' && c.def.isCreature && !c.isToken); if (!dead.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: return which creature under your control?`, cards: dead, min: 1, max: 1, purpose: 'reanimate', source }) || []; if (!c) return;
        this.log(`${pl.name} returns ${c.def.name} to the battlefield.`); await this.moveCard(c, 'battlefield', { controller: pl });
        if (c.zone === 'battlefield') { c.flags.colorSet = [...new Set([...this.colorsOf(c), e.color])]; (c.flags.addSubtypes ||= []).push(e.sub); this.log(`${c.def.name} is a black ${e.sub[0].toUpperCase() + e.sub.slice(1)} too.`); }
        return;
      }
      case 'drawOrMillDamage': { // Combustible Gearhulk
        const o = players[0]; if (!o || o.lost) return;
        const lets = o.isAI ? o.life <= 12 : await o.ctrl.yesNo(this, o, `Let ${pl.name} draw ${e.n} cards? If you don't, they mill ${e.mill} and you take damage equal to those cards' total mana value.`, source);
        if (lets) { this.log(`${o.name} lets ${pl.name} draw ${e.n}.`); await this.draw(pl, e.n); return; }
        let sum = 0; const got = []; for (let i = 0; i < e.mill && pl.library.length; i++) { const c = pl.library.pop(); this.put(c, pl, 'graveyard'); got.push(c.def.name); sum += c.def.cmc || 0; }
        this.log(`${pl.name} mills ${got.join(', ') || 'nothing'}: ${sum} damage to ${o.name}.`); if (sum) this.dealDamage(source, { kind: 'player', player: o }, sum); return;
      }
      case 'moveOneCounter': { // Nesting Grounds, Leech Bonder
        if (e.part === 'from') { if (ctx.memo) ctx.memo.counterFrom = perms[0] || null; return; }
        const from = ctx.memo?.counterFrom; const to = perms[0]; if (!to || from?.zone !== 'battlefield' || from === to) return;
        const kinds = Object.keys(from.counters).filter((k) => from.counters[k] > 0); if (!kinds.length) { this.log(`${from.def.name} has no counters to move.`); return; }
        const label = (k) => ({ p1p1: '+1/+1', m1m1: '-1/-1' })[k] || k; let k = kinds[0];
        if (kinds.length > 1 && !pl.isAI) for (const z of kinds.slice(0, -1)) { if (await pl.ctrl.yesNo(this, pl, `Move a ${label(z)} counter from ${from.def.name} to ${to.def.name}? (No = the next kind)`, from)) { k = z; break; } k = kinds[kinds.length - 1]; }
        from.counters[k] -= 1; if (!from.counters[k]) delete from.counters[k]; this.addCounters(to, k, 1);
        this.log(`A ${label(k)} counter moves from ${from.def.name} to ${to.def.name}.`); return;
      }
      case 'countConvoked': for (const c of this.allPerms().filter((q) => (source?.flags?.convokedBy || []).includes(q.id) && this.isCreature(q))) this.addCounters(c, e.kind, 1); return;
      case 'unlessCtlPays': { const who = ctx.subject?.controller; if (await this.payToAvoid(who, e.n, source, `${pl.name} gets a token`)) return; for (const e2 of e.effects) await this.runEffect(e2, { ...ctx, targets: [] }); return; } // Kazuul
      case 'forceAttack': for (const q of e.who === 'target' ? players : this.opponents(pl)) { q.mustAttackTurn = this.turn; this.log(`${q.name}'s creatures attack this turn if able.`); } return;
      case 'pumpAttackingOpps': for (const a of this.combat?.attackers || []) if (a.attacker !== ctx.subject && !a.pw && a.defender !== pl && a.attacker.zone === 'battlefield') a.attacker.temp.push({ p: this.signed(e.p), t: this.signed(e.t) }); return;
      case 'thresholdMark': if (ctx.memo) ctx.memo.threshold = pl.graveyard.length >= 7; return;
      case 'buryFromLib': { // Life's Finale
        const o = players[0]; if (!o || o.lost) return; const cands = o.library.filter((c) => this.cardMatchesText(c.def, e.filter));
        const picks = !cands.length ? [] : pl.isAI ? [...cands].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)).slice(0, e.n) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: up to ${e.n} creature cards from ${o.name}'s library to put into their graveyard`, cards: cands, min: 0, max: Math.min(e.n, cands.length), purpose: 'tutor', source });
        for (const c of picks || []) await this.moveCard(c, 'graveyard'); this.log(`${o.name} puts ${(picks || []).map((c) => c.def.name).join(', ') || 'nothing'} from their library into their graveyard.`);
        this.shuffleLibrary(o); return;
      }
      case 'alsoIs': for (const c of ctx.memo?.reanimated || []) if (c.zone === 'battlefield') { c.flags.colorSet = [...new Set([...this.colorsOf(c), e.color])]; (c.flags.addSubtypes ||= []).push(e.sub); this.log(`${c.def.name} is a ${e.sub[0].toUpperCase() + e.sub.slice(1)} too.`); } return;
      case 'clearCounters': for (const c of this.allPerms()) if (c.counters[e.kind]) delete c.counters[e.kind]; return; // Oblivion Stone
      case 'planarDie': this.log(`${pl.name} rolls the planar die: nothing happens, because this isn't a Planechase game.`); return;
      case 'abilityCostMore': return; // counted while paying (abilityMana)
      case 'gainControlAll': {
        const pool = e.who === 'that' ? (ctx.that ? ctx.that.battlefield : []) : e.who === 'target' ? players.flatMap((q) => q.battlefield) : this.allPerms();
        for (const p of [...pool]) if (p.controller !== pl && (e.filter === 'permanent' || (e.filter === 'creature' ? this.isCreature(p) : this.cardMatchesText(p.def, e.filter)))) this.changeControl(p, pl, {});
        return;
      }
      case 'gyToTop': {
        const cands = pl.graveyard.filter((c) => this.cardMatchesText(c.def, e.filter));
        if (!cands.length) return;
        const picks = await pl.ctrl.chooseCards(this, pl, { title: `Put ${e.many ? 'any number of' : 'a'} ${e.filter || ''} card${e.many ? 's' : ''} from your graveyard on top of your library`, cards: cands, min: 0, max: e.many ? cands.length : 1, purpose: e.many ? 'regrowMany' : 'regrow' }); // v1.132: any number (Bone Harvest)
        for (const c of picks || []) { this.remove(c); this.put(c, pl, 'library', true); this.log(`${pl.name} puts ${c.def.name} on top of their library.`); }
        return;
      }
      case 'sacUnless': {
        const cands = pl.battlefield.filter((c) => c !== source && this.cardMatchesText(c.def, e.filter));
        const keep = cands.length && (pl.isAI ? true : await pl.ctrl.yesNo(this, pl, `Sacrifice a ${e.filter} to keep ${source.def.name}?`, source));
        if (keep) { const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice a ${e.filter}`, cards: cands, min: 1, max: 1, purpose: 'sacrifice' }); if (c) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); return; } }
        if (source?.zone === 'battlefield') { this.log(`${pl.name} sacrifices ${source.def.name}.`); await this.sacrifice(source); }
        return;
      }
      // ---- Sliver Swarm / Turtle Power! review (v35) ----
      case 'pumpNotChosen': { const ty = ctx.memo?.chosenType || source?.flags?.chosenType; for (const p of this.allPerms()) if (this.isCreature(p) && !(ty && this.hasSubtype(p, ty))) p.temp.push({ p: this.signed(e.p, x), t: this.signed(e.t, x) }); this.log(`Creatures that aren't ${ty || 'the chosen type'} get ${e.p}/${e.t} until end of turn.`); return; }
      case 'eachChooseType': { ctx.memo.chosenTypes = []; for (const q of this.alive) { const ty = await this.pickCreatureType(q, source, `${source?.def?.name || 'Each player'}: choose a creature type`); if (ty) ctx.memo.chosenTypes.push(ty); } this.log(`Chosen creature types: ${ctx.memo.chosenTypes.join(', ') || 'none'}.`); return; }
      case 'destroyNotChosen': { const ts = ctx.memo?.chosenTypes || []; const list = this.allPerms().filter((p) => this.isCreature(p) && !ts.some((ty) => this.hasSubtype(p, ty))); this.log(`Destroying ${list.length} creature(s).`); for (const p of list) { p.flags.regen = null; await this.destroy(p); } return; }
      case 'windfall': if (e.minusOne) { const ks = this.alive.map((q) => [q, q.hand.length]); for (const [q] of ks) for (const c of [...q.hand]) await this.moveCard(c, 'graveyard'); for (const [q, k] of ks) if (k > 1) await this.draw(q, k - 1); this.log('Each player discards their hand and draws that many minus one.'); return; } { const n2 = Math.max(0, ...this.alive.map((q) => q.hand.length)); for (const q of this.alive) for (const c of [...q.hand]) await this.moveCard(c, 'graveyard'); for (const q of this.alive) await this.draw(q, n2); this.log(`Each player discards their hand and draws ${n2}.`); return; }
      case 'tempTop': pl.tempTop = { turn: this.turn, st: { ...e.st } }; this.log(`${pl.name} may play from the top of their library this turn.`); return;
      case 'tempTopCitadel': if (pl.tempTop?.turn === this.turn) pl.tempTop.st.citadel = true; return;
      case 'lookTop': ctx.memo.looked = pl.library.slice(-n).reverse(); return;
      case 'takeLooked': {
        const ty = ctx.memo?.chosenType || source?.flags?.chosenType; const looked = ctx.memo?.looked || [];
        const cands = looked.filter((c) => c.zone === 'library' && (!e.chosen || (ty && this.hasSubtype(c, ty))));
        const take = cands.length ? await pl.ctrl.chooseCards(this, pl, { title: `Reveal any number of ${ty || ''} cards to put into your hand`, cards: cands, min: 0, max: cands.length, purpose: 'take' }) : [];
        for (const c of take) { this.remove(c); this.put(c, pl, 'hand'); }
        const rest = looked.filter((c) => c.zone === 'library' && !take.includes(c));
        for (const c of rest) { this.remove(c); this.put(c, pl, 'library', false); }
        shuffle(rest, this.rng);
        this.log(`${pl.name} reveals ${take.map((c) => c.def.name).join(', ') || 'nothing'} and puts the rest on the bottom.`);
        return;
      }
      case 'descFury': {
        const hit = (ctx.dealers || []).filter((q) => q.zone === 'battlefield' && q.controller === pl);
        if (!hit.length) return;
        const [sac] = await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: sacrifice one of them? (optional)`, cards: hit, min: 0, max: 1, purpose: 'sacrifice' });
        if (!sac) return;
        const types = sac.def.subtypes.filter((ty) => !['legendary'].includes(ty)); const changeling = this.hasKw(sac, 'changeling');
        await this.sacrifice(sac);
        const revealed = [];
        while (pl.library.length) {
          const c = pl.library.pop(); revealed.push(c);
          if (c.def.isCreature && (changeling || c.def.keywords?.has('changeling') || types.some((ty) => this.hasSubtype(c, ty)))) {
            this.log(`${pl.name} reveals ${revealed.length} card(s) and puts ${c.def.name} onto the battlefield.`);
            revealed.pop(); this.put(c, pl, 'hand'); await this.moveCard(c, 'battlefield', { controller: pl });
            break;
          }
        }
        shuffle(revealed, this.rng); for (const c of revealed) this.put(c, pl, 'library', false);
        return;
      }
      case 'monarch': this.becomeMonarch(pl); return;
      // ---- v1.54: Spirit Dragons / Ramos ----
      case 'tutorMany': {
        const ws = String(e.filter || '').toLowerCase();
        let cands = pl.library.filter((c) => this.cardMatchesText(c.def, ws) && !(e.notSelf && source && c.def.name === source.def.name));
        const got = [];
        const max = Math.min(e.max, cands.length);
        if (max) {
          if (e.distinct) {
            // Different names (Tiamat): one choice of up to N, one card per name.
            const seen = new Set(); const uniq = cands.filter((c) => !seen.has(c.def.name) && seen.add(c.def.name));
            const k = Math.min(e.max, uniq.length);
            const picks = await pl.ctrl.chooseCards(this, pl, { title: `Search your library for up to ${e.max} ${ws} cards with different names`, cards: uniq, min: pl.isAI ? k : 0, max: k, purpose: 'tutor' });
            for (const c of picks) if (!got.some((g) => g.def.name === c.def.name)) got.push(c);
          } else got.push(...(await pl.ctrl.chooseCards(this, pl, { title: `Search your library for ${e.max >= 99 ? 'any number of' : 'up to ' + e.max} ${ws} cards`, cards: cands, min: pl.isAI ? max : 0, max, purpose: 'tutor' })));
        }
        for (const c of got) { if (e.dest === 'battlefield') await this.moveCard(c, 'battlefield', { controller: pl, tapped: e.tapped }); else { this.remove(c); this.put(c, pl, 'hand'); } }
        this.shuffleLibrary(pl);
        this.log(`${pl.name} searches their library and ${e.dest === 'battlefield' ? 'puts' : 'reveals'} ${got.length ? got.map((c) => c.def.name).join(', ') : 'nothing'}${e.dest === 'battlefield' ? ' onto the battlefield' : ' and puts them into their hand'}.`);
        return;
      }
      case 'regrowMany': {
        const kinds = e.filter ? e.filter.split('|') : null; // v1.131: no filter = any cards (Restock)
        const cands = pl.graveyard.filter((c) => !kinds || kinds.some((k) => c.def.types.includes(k) || this.cardMatchesText(c.def, k)));
        const max = Math.min(e.max, cands.length); if (!max) return;
        const got = await pl.ctrl.chooseCards(this, pl, { title: `Return ${e.exact ? '' : 'up to '}${e.max} ${kinds ? kinds.join(' and/or ') + ' ' : ''}cards to your hand`, cards: cands, min: pl.isAI || e.exact ? max : 0, max, purpose: 'regrow' });
        for (const c of got) { this.remove(c); this.put(c, pl, 'hand'); }
        if (got.length) this.log(`${pl.name} returns ${got.map((c) => c.def.name).join(' and ')} to their hand.`);
        return;
      }
      case 'bounceTotalMv': {
        // Kairi: any number of nonland permanents with total mana value N or less (chosen as the ability resolves).
        const cands = this.allPerms().filter((q) => !this.isLand(q) && !this.hasKw(q, 'hexproof') && !this.hasKw(q, 'shroud') || (q.controller === pl && !this.isLand(q)));
        let picked;
        if (pl.isAI) {
          picked = []; let left = e.max;
          const opp = cands.filter((q) => q.controller !== pl).sort((a, b) => (b.isToken ? 0 : b.def.cmc) - (a.isToken ? 0 : a.def.cmc));
          for (const q of opp) { const mv = q.isToken ? 0 : q.def.cmc; if (mv <= left && (q.isToken || mv > 0)) { picked.push(q); left -= mv; } }
        } else {
          picked = await pl.ctrl.chooseCards(this, pl, { title: `Return nonland permanents with total mana value ${e.max} or less`, cards: cands, min: 0, max: cands.length, purpose: 'bounce' });
          let tot = 0; picked = picked.filter((q) => { const mv = q.isToken ? 0 : q.def.cmc; if (tot + mv > e.max) return false; tot += mv; return true; });
        }
        for (const q of picked) { this.log(`${q.def.name} returns to its owner's hand.`); await this.moveCard(q, 'hand'); }
        return;
      }
      case 'skipUntapPlayer': for (const q of players) { q.skipUntapSteps = (q.skipUntapSteps || 0) + 1; this.log(`${q.name} skips their next untap step.`); } return;
      case 'phaseOut': if (e.allYours) { for (const q of [...pl.battlefield]) if (!q.attachedTo || q.attachedTo.controller !== pl) await this.phaseOut(q); return; } for (const q of perms) await this.phaseOut(q); return; // v1.151: Teferi's Protection — all of yours (attached ones go with their host)
      case 'lifeLockNext': pl.lifeLock = { turn: this.turn }; this.log(`${pl.name}'s life total can't change until their next turn.`); return; // v1.151
      case 'bounceSharedType': {
        const sj = ctx.subject; if (!sj) return;
        const PT = ['artifact', 'creature', 'enchantment', 'land', 'planeswalker', 'battle'];
        const ty = PT.filter((k) => (k === 'creature' ? this.isCreature(sj) : this.isType(sj, k)));
        const cands = pl.battlefield.filter((q) => q !== sj && q !== source && ty.some((k) => (k === 'creature' ? this.isCreature(q) : this.isType(q, k))));
        if (!cands.length) return;
        let c;
        if (pl.isAI) c = cands.filter((q) => !q.isToken && !this.isLand(q) && q.def.triggers.some((t) => t.on?.some((o) => o.event === 'etb' && o.self))).sort((a, b) => a.def.cmc - b.def.cmc)[0];
        else [c] = await pl.ctrl.chooseCards(this, pl, { title: `Return another ${ty.join('/')} you control to your hand? (optional)`, cards: cands, min: 0, max: 1, purpose: 'bounce' });
        if (c) { this.log(`${c.def.name} returns to ${c.owner.name}'s hand.`); await this.moveCard(c, 'hand'); }
        return;
      }
      case 'eotSubtype': { const p = source; if (p?.zone === 'battlefield') { (p.flags.eotSubtypes ||= {})[e.sub] = this.turn; this.log(`${p.def.name} becomes a ${e.sub[0].toUpperCase() + e.sub.slice(1)} until end of turn.`); } return; }
      case 'hofriCopy': {
        // Hofri Ghostforge: a Spirit token copy of the creature exiled by the sentence before.
        const c = ctx.subject;
        if (c?.zone === 'graveyard') { await this.moveCard(c, 'exile'); this.log(`${c.def.name} is exiled.`); }
        if (!c?.def?.sf || c.zone !== 'exile') return;
        const sf = { ...c.def.sf, type_line: /—/.test(c.def.sf.type_line || '') ? `${c.def.sf.type_line} ${e.sub[0].toUpperCase() + e.sub.slice(1)}` : `${c.def.sf.type_line} — ${e.sub[0].toUpperCase() + e.sub.slice(1)}` };
        const tok = await this.createTokenFromSf(pl, sf, null);
        if (tok) { tok.linkedExileGy = c; this.log(`${pl.name} creates a Spirit token copy of ${c.def.name}.`); }
        return;
      }
      case 'exileOnDies': { const c = ctx.subject; if (c) { c.exileOnDiesNext = true; this.log(`${c.def.name} gains "When this creature dies, exile it."`); } return; }
      case 'exileReturnTransformed': {
        const c = source; if (!c || c.zone !== 'battlefield') return;
        const back = this.backFaceDef(c);
        await this.moveCard(c, 'exile', { returnsAtOnce: !!back });
        if (!back || c.zone !== 'exile') { this.log(`${c.def.name} is exiled.`); return; }
        const front = c.def; c.def = back; c.frontDef = front;
        this.log(`${front.name} returns transformed as ${back.name}.`, 'big');
        await this.moveCard(c, 'battlefield', { controller: e.owner ? c.owner : pl });
        return;
      }
      case 'okagachi': {
        const att = source; const def = this.combat?.attackers.find((a) => a.attacker === att)?.defender || this.opponents(pl)[0];
        const cands = pl.graveyard.filter((c) => !c.def.isLand);
        if (!cands.length || !def) return;
        let c;
        if (def.isAI) c = [...cands].sort((a, b) => a.def.cmc - b.def.cmc)[0];
        else [c] = await def.ctrl.chooseCards(this, def, { title: `Choose a nonland card in ${pl.name}'s graveyard (it returns to their hand)`, cards: cands, min: 1, max: 1, purpose: 'choose' });
        if (!c) return;
        this.remove(c); this.put(c, pl, 'hand');
        if (att?.zone === 'battlefield') att.temp.push({ p: c.def.cmc || 0, t: 0 });
        this.log(`${def.name} chooses ${c.def.name}: it returns to ${pl.name}'s hand and ${att?.def?.name || 'O-Kagachi'} gets +${c.def.cmc || 0}/+0.`);
        return;
      }
      case 'poison': {
        const who = e.who === 'that' ? [ctx.that].filter(Boolean) : e.who === 'eachOpponent' ? this.opponents(pl) : ['prevPlayer', 'each', 'defending'].includes(e.who) ? this.whoList(e, ctx, pl, players, source) : players;
        for (const p of who) if (p && !p.lost) { p.poison = (p.poison || 0) + n; this.log(`${p.name} gets ${n} poison (${p.poison}).`); }
        return;
      }
      case 'loseHalf': { const vs = e.who === 'eachOpponent' ? this.opponents(pl) : e.who === 'each' ? [...this.alive] : [e.who === 'that' ? ctx.that : pl]; const dv = e.div || 2; for (const v of vs) if (v && !v.lost) this.loseLife(v, e.down ? Math.floor(v.life / dv) : Math.ceil(v.life / dv), source); return; }
      case 'discardUpTo': { // v1.113: "Discard up to two cards, then draw that many cards"
        const k = Math.min(n, pl.hand.length); if (ctx.memo) ctx.memo.discarded = 0; if (!k) return;
        const cards = await pl.ctrl.chooseCards(this, pl, { title: `Discard up to ${k} card(s)`, cards: pl.hand, min: 0, max: k, purpose: 'discard' });
        for (const c of cards || []) await this.moveCard(c, 'graveyard');
        if (ctx.memo) ctx.memo.discarded = (cards || []).length; this.log(`${pl.name} discards ${(cards || []).length}.`);
        return;
      }
      case 'experience': pl.experience = (pl.experience || 0) + n; this.log(`${pl.name} gets ${n} experience counter${n === 1 ? '' : 's'} (${pl.experience}).`); return; // v1.113
      case 'attachSelfToCreated': { const tk = (ctx.memo?.created || []).filter((c) => c.zone === 'battlefield').pop(); if (tk && source.zone === 'battlefield') { source.attachedTo = tk; this.log(`${source.def.name} is attached to ${tk.def.name}.`); } return; }
      case 'kwCounter': for (const p of perms) { this.addCounters(p, 'kw:' + e.kw, 1); this.log(`${p.def.name} gets a ${e.kw} counter.`); } return;
      case 'setBase': { const list = e.who === 'self' ? [source].filter((p) => p?.zone === 'battlefield') : (ctx.memo?.prev || []).map((z) => z.perm).filter((p) => p?.zone === 'battlefield'); for (const p of (list.length ? list : perms)) { p.temp.push({ p: 0, t: 0, base: [e.p, e.t] }); this.log(`${p.def.name} has base power and toughness ${e.p}/${e.t} until end of turn.`); } return; }
      case 'eotTrigger': if (source) { (source.flags.eotTrigs ||= []).push({ turn: this.turn, t: e.trigger }); this.log(`${source.def.name}: until end of turn, ${e.trigger.text || 'an extra trigger is active'}.`); } return;
      case 'returnOnDeath': for (const p of perms) { p.flags.returnOnDeath = this.turn; this.log(`If ${p.def.name} dies this turn, it returns to its owner's hand.`); } return;
      // v1.115: Fell Shepherd — every card of that type put into your graveyard from the battlefield this turn goes to your hand.
      case 'returnFromBfTurn': { const list = pl.graveyard.filter((c) => c.diedTurn === this.turn && this.cardMatchesText(c.def, e.what)); for (const c of list) await this.moveCard(c, 'hand'); if (list.length) this.log(`${list.map((c) => c.def.name).join(', ')} return${list.length === 1 ? 's' : ''} to ${pl.name}'s hand.`); return; }
      // v1.115: Oran-Rief, Shaile — +1/+1 counters on each (green) creature that entered this turn (under your control).
      case 'countersEntered': { const k = typeof n === 'number' && n > 0 ? n : 1; const list = (e.mine ? pl.battlefield : this.allPerms()).filter((p) => this.isCreature(p) && p.flags.enteredTurn === this.turn && (!e.what || this.cardMatchesText({ ...p.def, colors: this.colorsOf(p) }, e.what))); for (const p of list) this.addCounters(p, 'p1p1', k); return; }
      case 'reviveDiedThisTurn': {
        const cands = pl.graveyard.filter((c) => c.def.isCreature && c.diedTurn === this.turn); // (card.diedTurn: this object was put here from the battlefield this turn)
        const pick = cands.length ? await pl.ctrl.chooseCards(this, pl, { title: `Return up to ${e.n} creature cards that died this turn`, cards: cands, min: 0, max: Math.min(e.n, cands.length), purpose: 'return' }) : [];
        for (const c of pick) await this.moveCard(c, 'battlefield', { controller: pl });
        if (pick.length) this.log(`${pick.map((c) => c.def.name).join(', ')} return${pick.length === 1 ? 's' : ''} to the battlefield.`);
        return;
      }
      case 'perOppCreature': {
        const chosen = [];
        for (const o of this.opponents(pl)) {
          const tys = e.types || ['creature'];
          const cands = o.battlefield.filter((p) => tys.some((ty) => (ty === 'creature' ? this.isCreature(p) : ty === 'permanent' ? true : ty === 'nonland permanent' ? !this.isLand(p) : p.def.types.includes(ty))) && !this.hasKw(p, 'hexproof') && !this.hasKw(p, 'shroud') && !this.protFrom(p, source));
          if (!cands.length) continue;
          const [c] = await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: choose up to one ${tys.join(' or ')} ${o.name} controls`, cards: cands, min: 0, max: 1, purpose: 'target', negative: true });
          if (c) chosen.push(c);
        }
        ctx.memo.chosenPerms = chosen; return;
      }
      case 'destroyChosen': for (const p of ctx.memo?.chosenPerms || []) if (p.zone === 'battlefield') await this.destroy(p); return;
      case 'damageChosen': { let k = 0; for (const p of ctx.memo?.chosenPerms || []) if (p.zone === 'battlefield' && this.dealDamage(source, { kind: 'perm', perm: p }, n) > 0) { k++; this.log(`${source.def.name} deals ${n} to ${p.def.name}.`); } ctx.memo.damagedCount = k; return; }
      case 'tokenPerOpp': {
        for (const o of this.opponents(pl)) {
          const tk = await this.createToken(pl, { ...e, type: 'token', attacking: false, tapped: true }, x, source);
          if (tk && this.combat && this.combat.attacker === pl) this.combat.attackers.push({ attacker: tk, defender: o, pw: null, blockers: [] });
          if (ctx.memo && tk) (ctx.memo.created ||= []).push(tk);
        }
        this.log(`${pl.name} creates ${this.opponents(pl).length} ${e.name || 'token'}(s) attacking each opponent.`);
        await this.extraMutagen(pl);
        return;
      }
      case 'shredderCopies': {
        const at = this.combat?.attackers.find((a) => a.attacker === source);
        if (!at || !source.def.sf) return;
        const sf = { ...source.def.sf, type_line: String(source.def.sf.type_line || '').replace(/Legendary\s+/, '') };
        for (const o of this.opponents(pl)) {
          if (o === at.defender) continue;
          const c = await this.createTokenFromSf(pl, sf);
          c.tapped = true; c.flags.sacEndCombat = true;
          if (this.combat) this.combat.attackers.push({ attacker: c, defender: o, pw: null, blockers: [] });
        }
        await this.extraMutagen(pl);
        return;
      }
      case 'sacSubject': case 'sacSubjectDraw': {
        const it = ctx.subject; this.lastDid = false;
        if (!it || it.zone !== 'battlefield') return;
        if (!(await pl.ctrl.yesNo(this, pl, `${source.def.name}: sacrifice ${it.def.name}${e.type === 'sacSubjectDraw' ? ` to draw ${this.power(it)}` : ''}?`, source))) return;
        const pw = this.power(it); this.memoSac(ctx.memo, it); ctx.memo.sacPower = pw; await this.sacrifice(it); this.lastDid = true;
        if (e.type === 'sacSubjectDraw') { await this.draw(pl, pw); this.log(`${pl.name} draws ${pw}.`); }
        return;
      }
      case 'milledToBattlefield': {
        const cands = (ctx.memo?.milled || []).filter((c) => c.zone === 'graveyard' && c.def.isPermanentCard && !c.def.isLand || (c.zone === 'graveyard' && c.def.isLand && e.what === 'permanent'));
        if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: put a permanent card onto the battlefield? (optional)`, cards: cands, min: 0, max: 1, purpose: 'return' });
        if (c) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${c.def.name} enters the battlefield.`); }
        return;
      }
      case 'countersOnDealers': {
        const ons = ctx.trigOn || [];
        const list = (ctx.dealers || []).filter((q) => q.zone === 'battlefield' && q.controller === pl && (!ons.length || ons.some((on) => !on.subtype || this.hasSubtype(q, on.subtype))));
        for (const q of list) this.addCounters(q, 'p1p1', 1);
        if (list.length) this.log(`${list.map((q) => q.def.name).join(', ')} get${list.length === 1 ? 's' : ''} a +1/+1 counter.`);
        return;
      }
      // Jocasta: from the graveyard onto the battlefield tapped and attacking (with the commander's defender).
      // Scarlet Witch: exile the top N face down (linked to her), then cast a matching spell from among them for free.
      case 'scarletWitch': {
        const top = pl.library.slice(-this.num(e.n, 2)).reverse();
        for (const c of top) { await this.moveCard(c, 'exile'); c.flags.faceDown = true; c.flags.exiledWith = source?.id; }
        if (top.length) this.log(`${source?.def?.name || pl.name} exiles the top ${top.length} cards of ${pl.name}'s library face down.`);
        const pool = pl.exile.filter((c) => c.flags.exiledWith && c.flags.exiledWith === source?.id && !c.def.isLand && this.cardMatchesText(c.def, e.filter));
        if (!pool.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Cast a ${e.filter} spell exiled with ${source.def.name} for free?`, cards: pool, min: 0, max: 1, purpose: 'tutor', source });
        if (c) { delete c.flags.faceDown; delete c.flags.exiledWith; this.log(`${pl.name} casts ${c.def.name} for free.`); await this.castSpell(pl, c, { free: true }); }
        return;
      }
      // Gift of Immortality: the creature that died comes back now; the Aura comes back attached to it at the next end step.
      case 'returnDiedToHand': { const c = ctx.subject; if (c && c.zone === 'graveyard' && !c.isToken) { this.log(`${c.def.name} returns to its owner's hand.`); await this.moveCard(c, 'hand'); } return; } // v1.135
      case 'returnDiedToBf': { const c = ctx.subject; if (c && c.zone === 'graveyard' && !c.isToken) { this.log(`${c.def.name} returns to the battlefield.`); await this.moveCard(c, 'battlefield', { controller: c.owner }); (ctx.memo ||= {}).returned = c; } return; }
      case 'auraBackAtEnd': { const back = ctx.memo?.returned; if (source && back?.zone === 'battlefield') { (this.endReturns ||= []).push({ aura: source.id, to: back.id }); this.log(`${source.def.name} will return attached to ${back.def.name} at the next end step.`); } return; }
      // Heroic Sacrifice: until end of turn, damage to you and your creatures is dealt to the chosen creature instead.
      case 'heroicSacrifice': { const p = perms[0]; if (!p || p.zone !== 'battlefield') return; pl.redirectDmg = { turn: this.turn, id: p.id }; p.flags.heroicSac = this.turn; this.log(`Until end of turn, damage to ${pl.name} and their creatures is dealt to ${p.def.name} instead.`); return; }
      case 'returnSelfAttacking': {
        if (!source || source.zone !== 'graveyard') return;
        await this.moveCard(source, 'battlefield', { controller: pl, tapped: true });
        if (source.zone === 'battlefield' && this.combat && this.combat.attacker === pl && this.isCreature(source)) {
          const with_ = this.combat.attackers.find((a) => a.attacker === ctx.subject) || this.combat.attackers[0];
          const d = with_?.defender || this.opponents(pl)[0];
          if (d) { this.combat.attackers.push({ attacker: source, defender: d, pw: with_?.pw || null, blockers: [] }); this.log(`${source.def.name} returns tapped and attacking.`); }
        }
        return;
      }
      // Captain Marvel: the same number and kind of counters on itself.
      case 'copyCountersToSelf': if (source?.zone === 'battlefield' && ctx.kind && ctx.amount > 0) this.addCounters(source, ctx.kind, ctx.amount, { by: pl }); return;
      case 'irmaCopy': {
        const [tg] = perms; if (!source || source.zone !== 'battlefield') return;
        if (tg && tg !== source && tg.zone === 'battlefield') {
          const orig = source.origDef || source.def;
          source.origDef = orig;
          source.def = { ...tg.def, name: orig.name, frontName: orig.name, triggers: [...tg.def.triggers, ...orig.triggers], isLegendary: tg.def.isLegendary, image: tg.def.image };
          this.log(`${orig.name} becomes a copy of ${tg.def.name}.`);
        }
        return; // the "Then put a +1/+1 counter on her" sentence adds the counter (v1.110)
      }
      case 'abilityCostLess': return;
      case 'encore': {
        const c = source; if (!c || c.zone !== 'graveyard') return;
        this.remove(c); this.put(c, pl, 'exile');
        for (const o of this.opponents(pl)) {
          const tk = await this.createTokenFromSf(pl, c.def.sf, c.def);
          tk.temp.push({ p: 0, t: 0, keywords: ['haste'] }); tk.flags.atEnd = 'sacrifice'; tk.flags.mustAttack = o.index;
        }
        this.log(`${pl.name} encores ${c.def.name}: a hasty copy for each opponent, sacrificed at the next end step.`);
        await this.extraMutagen(pl);
        return;
      }
      case 'manual': return this.assist(pl, source, e.texts);
      // ---- The Ur-Dragon (Draconic Domination) review (v36) ----
      case 'putFromHand': {
        if (e.perm) { // v1.168: "a Goblin permanent card from your hand" (Goblin Lackey), "from your hand or graveyard" (Unification)
          const cs = [...pl.hand, ...(e.orGy ? pl.graveyard : [])].filter((c) => (c.def.isPermanentCard || c.def.isLand) && this.defHasSubtype(c.def, e.filter, pl)); if (!cs.length) return; const [c] = pl.isAI ? [[...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'Put'}: put a ${e.filter} card onto the battlefield?`, cards: cs, min: 0, max: 1, purpose: 'tutor', source });
          if (c) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); } return; }
        const typed = e.filter && e.filter !== 'permanent'; // "a creature", "a Hero creature" (Avengers Quinjet)…
        const cands = pl.hand.filter((c) => (typed ? (e.filter === 'creature' ? c.def.isCreature : this.cardMatchesText(c.def, e.filter)) : c.def.isPermanentCard && !c.def.isLand));
        if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `You may put ${typed ? (e.filter === 'creature' ? 'a' : 'an') + ' ' + e.filter : 'a permanent'} card from your hand onto the battlefield`, cards: cands, min: 0, max: 1, purpose: 'reanimate', source });
        if (c) {
          this.lastAffected = c; this.log(`${pl.name} puts ${c.def.name} onto the battlefield${e.attacking ? ' tapped and attacking' : ''}.`); await this.moveCard(c, 'battlefield', { controller: pl, ...this.enterBonusFor(e, c) });
          // v1.140: "…tapped and attacking" (Dragon Dagger, Preeminent Captain): joins the attack beside the creature that triggered it.
          if (e.attacking && c.zone === 'battlefield') {
            c.tapped = true;
            if (this.combat && this.combat.attacker === pl && this.isCreature(c)) {
              const with_ = this.combat.attackers.find((a) => a.attacker === source || a.attacker === source?.attachedTo);
              const d2 = with_?.defender || this.combat.attackers[0]?.defender || this.opponents(pl)[0];
              if (d2) this.combat.attackers.push({ attacker: c, defender: d2, pw: with_?.pw || null, blockers: [] });
            }
          }
        }
        return;
      }
      // v1.125: Level up — a level counter, then the card has the abilities and power/toughness of its LEVEL band.
      case 'levelCounter': {
        if (!source || source.zone !== 'battlefield') return;
        source.counters.level = (source.counters.level || 0) + 1;
        this.applyLevel(source);
        this.log(`${source.def.name} levels up (level ${source.counters.level}).`);
        return;
      }
      // v1.125: exile (or reveal) from the top until a matching card, which may be cast for free (Apex of Power-likes, Mind Unbound).
      case 'exileUntilCast': {
        const owner = e.who === 'target' ? players[0] : e.who === 'that' ? ctx.that : pl; if (!owner || owner.lost) return;
        const lim = e.maxMv === '@lesser' ? (source?.def?.cmc || 0) - 1 : e.maxMv;
        const exiled = []; let hit = null;
        while (owner.library.length) { const c = owner.library.pop(); exiled.push(c); c.zone = 'exile'; c.zoneOwner = owner; if (this.cardMatchesText(c.def, e.filter) && (lim == null || (c.def.cmc || 0) <= lim)) { hit = c; break; } }
        this.log(`${owner.name} exiles ${exiled.length} card${exiled.length === 1 ? '' : 's'} from the top of their library${hit ? `, hitting ${hit.def.name}` : ''}.`);
        if (hit && (e.castMax == null || (hit.def.cmc || 0) <= e.castMax) && (!hit.def.spell || this.castHasTargets(pl, hit)) && !hit.def.isLand && (await pl.ctrl.yesNo(this, pl, `Cast ${hit.def.name} without paying its mana cost?`, hit))) {
          exiled.splice(exiled.indexOf(hit), 1); owner.exile.push(hit);
          const cast = await this.castSpell(pl, hit, { free: true });
          if (!cast && hit.zone === 'exile') { this.remove(hit); exiled.push(hit); }
        }
        if (e.elseHand && hit && exiled.includes(hit)) { exiled.splice(exiled.indexOf(hit), 1); hit.zone = null; this.put(hit, owner, 'hand'); this.log(`${owner.name} puts ${hit.def.name} into their hand.`); } // v1.162
        if (e.bottom) { shuffle(exiled, this.rng); for (const c of exiled) { c.zone = 'library'; owner.library.unshift(c); } }
        else for (const c of exiled) owner.exile.push(c);
        return;
      }
      case 'tuck': for (const p of perms) {
        // v1.130: Run Behind — the owner chooses top or bottom (the AI keeps its own creature on top to draw it again, an opponent's goes to the bottom).
        let top = !!e.top; if (e.ownerChoice) top = p.owner.isAI ? true : !!(await p.owner.ctrl.yesNo(this, p.owner, `Put ${p.def.name} on top of your library? (No puts it on the bottom)`, p));
        this.log(`${p.def.name} is put ${e.nth ? `into ${p.owner.name}'s library ${e.nth === 3 ? 'third' : 'second'} from the top` : `on ${top ? 'top' : 'the bottom'} of ${p.owner.name}'s library`}.`); await this.moveCard(p, 'library', { top });
        if (e.shuffle && p.zone === 'library') { this.shuffleLibrary(p.owner); this.log(`${p.owner.name} shuffles their library.`); } if (e.shuffle && e.ownerDraws) await this.draw(p.owner, e.ownerDraws); // v1.165: Oblation
        if (e.nthX && p.zone === 'library') { const lib = p.owner.library; const i = lib.indexOf(p); if (i >= 0) { lib.splice(i, 1); lib.splice(Math.max(0, lib.length - Math.max(0, x || 0)), 0, p); } } // v1.165: Unexpectedly Absent — just beneath the top X cards
        if (e.nth) { const lib = p.owner.library; const i = lib.indexOf(p); if (i >= 0 && i === lib.length - 1) { lib.splice(i, 1); lib.splice(Math.max(0, lib.length - (e.nth - 1)), 0, p); } } // v1.130: Oust
      } return;
      case 'gyToLibrary': {
        const pool = (e.opp ? this.opponents(pl) : e.own ? [pl] : this.players).flatMap((q) => q.graveyard).filter((c) => !e.filter || this.cardMatchesText(c.def, e.filter));
        if (!pool.length) return;
        const pick = pl.isAI ? [...pool].sort((a2, b2) => (b2.owner !== pl) - (a2.owner !== pl) || b2.def.cmc - a2.def.cmc).slice(0, e.n)
          : await pl.ctrl.chooseCards(this, pl, { title: `Put ${e.upTo ? 'up to ' : ''}${e.n} card${e.n > 1 ? 's' : ''} from a graveyard on ${e.top ? 'top' : 'the bottom'} of its owner's library`, cards: pool, min: e.upTo ? 0 : Math.min(e.n, pool.length), max: Math.min(e.n, pool.length), purpose: 'target', source });
        for (const c of pick || []) { this.remove(c); this.put(c, c.owner, 'library', !!e.top); this.log(`${c.def.name} is put on ${e.top ? 'top' : 'the bottom'} of ${c.owner.name}'s library.`); }
        return;
      }
      case 'exileDamagedThisWay': {
        const ids = new Set(this.th.damage.filter((r) => r.src === source?.id && r.toC != null).map((r) => r.toC));
        for (const p of this.allPerms()) if (ids.has(p.id)) p.flags.exileIfDiesTurn = this.turn;
        return;
      }
      case 'prepare': if (source?.zone === 'battlefield' && source.def.preparedSpell && !source.flags.prepared) { source.flags.prepared = true; this.log(`${source.def.name} becomes prepared.`); } return;
      case 'empowerJace': {
        let j = pl.battlefield.find((q) => q.isToken && q.def.types.includes('planeswalker') && q.def.subtypes.includes('jace'));
        if (!j) { j = await this.createToken(pl, { name: 'Jace', sf: { name: 'Jace', type_line: 'Token Planeswalker — Jace', oracle_text: '[−1]: Surveil 1.\n[−3]: Draw a card.', colors: ['U'], loyalty: '0', mana_cost: '' } }, 0, source); if (j) this.log(`${pl.name} creates a Jace planeswalker token.`); }
        if (!j) return;
        j.counters.loyalty = (j.counters.loyalty || 0) + n; this.log(`${pl.name} empowers Jace (+${n} loyalty, now ${j.counters.loyalty}).`);
        return;
      }
      case 'awaken': { // v1.131: Awaken N — the land becomes a 0/0 Elemental creature with haste (still a land) with N +1/+1 counters
        for (const p of perms) {
          if (p.zone !== 'battlefield') continue;
          if (!this.isCreature(p)) { p.flags.animated = true; p.flags.basePTFixed = [0, 0]; }
          p.temp.push({ p: 0, t: 0, keywords: ['haste'], until: 'perm' });
          this.addCounters(p, 'p1p1', n);
          this.log(`${pl.name} awakens ${p.def.name}: it's a 0/0 Elemental creature with haste and ${n} +1/+1 counter${n === 1 ? '' : 's'}.`);
        }
        return;
      }
      case 'earthbend': {
        for (const p of perms) {
          if (p.zone !== 'battlefield') continue;
          if (!this.isCreature(p)) { p.flags.animated = true; p.flags.basePTFixed = [0, 0]; }
          p.temp.push({ p: 0, t: 0, keywords: ['haste'], until: 'perm' });
          p.flags.earthbent = true; this.lastDid = true;
          this.addCounters(p, 'p1p1', n);
          this.log(`${pl.name} earthbends ${p.def.name}: it's a 0/0 creature with haste and ${n} +1/+1 counter${n === 1 ? '' : 's'}.`);
        }
        return;
      }
      // v1.125: search another player's library (Bribery, Acquire, Jester's Cap): you choose, they shuffle.
      case 'searchOppLib': {
        const who = e.who === 'that' ? [ctx.that || (ctx.memo?.prev || [])[0]?.controller].filter((q) => q && !q.lost) : players;
        for (const p of who) {
          const k = Math.min(n || 1, p.library.length);
          const cands = p.library.filter((c) => this.cardMatchesText(c.def, e.filter));
          const picks = pl.isAI || !pl.ctrl.chooseCards ? [...cands].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)).slice(0, k)
            : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'An effect'}: search ${p.name}'s library${e.filter ? ' for ' + e.filter + ' cards' : ''} (${e.upTo ? 'up to ' : ''}${k})`, cards: cands, min: e.upTo ? 0 : Math.min(k, cands.length), max: Math.min(k, cands.length), purpose: 'tutor', source });
          for (const c of picks || []) {
            if (e.dest === 'steal') { this.log(`${pl.name} puts ${c.def.name} from ${p.name}'s library onto the battlefield.`); await this.moveCard(c, 'battlefield', { controller: pl }); if (ctx.memo && c.zone === 'battlefield') (ctx.memo.reanimated ||= []).push(c); }
            else { this.log(`${pl.name} exiles ${c.def.name} from ${p.name}'s library.`); await this.moveCard(c, 'exile'); if (ctx.memo && c.zone === 'exile') (ctx.memo.exiled ||= []).push(c); }
          }
          this.shuffleLibrary(p); ctx.that = p; if (ctx.memo) ctx.memo.that = p;
        }
        return;
      }
      case 'shuffleThat': {
        const p = ctx.that || (ctx.targets || []).flat().find((z) => z?.kind === 'player')?.player || (ctx.memo?.prev || [])[0]?.perm?.owner;
        if (p && !p.lost) this.shuffleLibrary(p);
        return;
      }
      case 'exileSameName': {
        const z = (ctx.targets || []).flat().find((q) => q?.kind === 'perm' || q?.kind === 'spell');
        const c0 = z?.kind === 'spell' ? z.item?.card : z?.perm || ctx.memo?.handPicked;
        if (!c0) return;
        const p = z?.kind === 'spell' ? z.item.controller : c0.owner || c0.controller; const nm = c0.def.name;
        const gone = [...p.graveyard, ...p.hand, ...p.library].filter((c) => c.def.name === nm);
        for (const c of gone) await this.moveCard(c, 'exile');
        this.shuffleLibrary(p);
        this.log(`${pl.name} searches ${p.name}'s graveyard, hand and library and exiles ${gone.length} card${gone.length === 1 ? '' : 's'} named ${nm}.`);
        return;
      }
      // v1.125: "Target opponent reveals their hand. You choose a nonland card from it. That player discards that card."
      // (Thoughtseize, Duress, Castigate …). e.reveal: they first reveal only that many cards of their choice.
      case 'handPick': {
        const who = e.who === 'that' ? [ctx.that].filter((q) => q && !q.lost) : e.who === 'eachOpponent' ? this.opponents(pl) : players;
        this.lastDid = false;
        for (const p of who) {
          let shown = [...p.hand];
          if (e.reveal != null) {
            const k = Math.min(shown.length, this.num(e.reveal, x));
            shown = p.isAI || !p.ctrl.chooseCards ? [...shown].sort((a2, b2) => (a2.def.isLand ? -1 : a2.def.cmc) - (b2.def.isLand ? -1 : b2.def.cmc)).slice(0, k)
              : await p.ctrl.chooseCards(this, p, { title: `${source?.def?.name || 'An effect'}: reveal ${k} card${k === 1 ? '' : 's'} from your hand`, cards: shown, min: k, max: k, purpose: 'reveal', source });
          }
          this.log(`${p.name} reveals ${e.reveal != null ? '' : 'their hand'}${shown.length ? (e.reveal != null ? '' : ': ') + shown.map((c) => c.def.name).join(', ') : (e.reveal != null ? 'nothing' : ' (empty)')}.`);
          const ok = (c) => this.cardMatchesText(c.def, e.filter) && (!e.mv || (e.mv === '<=' ? (c.def.cmc || 0) <= e.mvN : (c.def.cmc || 0) >= e.mvN));
          const cands = [...shown.filter(ok), ...(e.gy ? p.graveyard.filter(ok) : [])];
          if (!cands.length) continue;
          let pick;
          if (pl.isAI || !pl.ctrl.chooseCards) pick = e.may && p === pl ? null : [...cands].sort((a2, b2) => (b2.zone === 'hand') - (a2.zone === 'hand') || (b2.def.isLand ? -1 : b2.def.cmc) - (a2.def.isLand ? -1 : a2.def.cmc))[0];
          else [pick] = await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'An effect'}: choose a card from ${p.name}'s ${e.gy ? 'hand or graveyard' : 'hand'}${e.dest === 'exile' ? ' to exile' : ' to be discarded'}`, cards: cands, min: e.may ? 0 : 1, max: 1, purpose: 'handPick', source });
          if (!pick) continue;
          this.lastDid = true;
          if (ctx.memo) { ctx.memo.handPicked = pick; if (e.dest === 'graveyard') ctx.memo.discarded = (ctx.memo.discarded || 0) + 1; }
          this.log(`${p.name} ${e.dest === 'exile' ? 'has ' + pick.def.name + ' exiled' : 'discards ' + pick.def.name}.`);
          await this.moveCard(pick, e.dest === 'exile' ? 'exile' : 'graveyard'); if (e.dest === 'exile' && pick.zone === 'exile' && source?.zone === 'battlefield') pick.flags.exiledWith = source.id; // v1.154: Tidehollow Sculler gives it back
        }
        return;
      }
      case 'discardColor': {
        const who = ctx.that; if (!who || who.lost) return;
        const COLS = ['W', 'U', 'B', 'R', 'G'];
        const col = pl.isAI ? maxBy(COLS, (k) => who.hand.filter((c) => c.def.colors.includes(k)).length) : await pl.ctrl.chooseColor(this, pl, COLS);
        const gone = who.hand.filter((c) => c.def.colors.includes(col));
        this.log(`${who.name} reveals their hand and discards ${gone.length} ${({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[col]} card${gone.length === 1 ? '' : 's'}${gone.length ? `: ${gone.map((c) => c.def.name).join(', ')}` : ''}.`);
        for (const c of gone) await this.moveCard(c, 'graveyard');
        return;
      }
      case 'untapAll': {
        const who = e.who === 'attacker' ? (ctx.ctxPlayer && ctx.ctxPlayer !== pl && this.opponents(pl).includes(ctx.ctxPlayer) ? ctx.ctxPlayer : null) : pl;
        if (!who) return;
        if (e.types) { const t = e.types.replace(/s$/, ''); for (const q of who.battlefield) if (t === 'permanent' || (t === 'land' ? this.isLand(q) : t === 'creature' ? this.isCreature(q) : this.cardMatchesText(q.def, t))) q.tapped = false; this.log(`${who.name} untaps all ${t}s.`); return; }
        for (const q of who.battlefield) if (!e.nonland || !this.isLand(q)) q.tapped = false;
        this.log(`${who.name} untaps all ${e.nonland ? 'nonland ' : ''}permanents they control.`);
        return;
      }
      case 'fortunateFew': {
        const keep = new Set();
        const value = (q) => q.def.cmc + (q.isCommander ? 6 : 0) + (this.isCreature(q) ? this.power(q) : 0);
        for (const q of this.turnOrderFrom(pl).filter((z) => !z.lost)) {
          const cands = this.allPerms().filter((c) => !this.isLand(c) && c.controller !== q && !keep.has(c));
          if (!cands.length) continue;
          let pick;
          if (q.isAI) { const weakest = minBy(this.opponents(q).filter((o) => o.battlefield.some((c) => cands.includes(c))), (o) => o.life); pick = maxBy(cands.filter((c) => !weakest || c.controller === weakest), value) || maxBy(cands, value); }
          else [pick] = await q.ctrl.chooseCards(this, q, { title: `${source?.def?.name || 'Fortunate Few'}: choose a nonland permanent you don't control to save`, cards: cands, min: 1, max: 1, purpose: 'choose', source });
          if (pick) { keep.add(pick); this.log(`${q.name} chooses ${pick.def.name}.`); }
        }
        const doomed = this.allPerms().filter((c) => !this.isLand(c) && !keep.has(c));
        this.log(`Destroying ${doomed.length} other nonland permanent(s).`, 'big');
        for (const c of doomed) await this.destroy(c);
        return;
      }
      case 'copyForOthers': {
        const prev = ctx.memo?.prev?.[0]; if (!prev) return;
        const d = prev.perm.origDefTemp || prev.perm.origDef || prev.perm.def;
        for (const q of this.alive) if (q !== prev.controller) { const tk = await this.createTokenFromSf(q, d.sf, d); this.log(`${q.name} gets a token copy of ${tk.def.name}.`); }
        return;
      }
      case 'untapAttackers': for (const a of this.combat?.attackers || []) a.attacker.tapped = false; this.log('All attacking creatures untap.'); return;
      case 'extraCombat': this.extraCombats = (this.extraCombats || 0) + 1; if (e.untapAll) this.extraUntaps = (this.extraUntaps || 0) + 1; if (e.main) this.extraMain = true; this.log('There will be an additional combat phase after this one.', 'big'); return;
      case 'intetExile': {
        const c = pl.library.pop(); if (!c) return;
        c.zone = null; this.put(c, pl, 'exile');
        Object.assign(c.flags, { playBy: pl, playUntil: 1e9, freeWhile: source?.id, faceDown: true });
        this.log(`${pl.name} exiles the top card of their library face down. They may play it free while ${source?.def?.name || 'it'} stays on the battlefield.`);
        return;
      }
      case 'tempCopy': {
        if (!source || source.zone !== 'battlefield') return;
        const tg = e.fromFound ? this.lastFound : e.who === 'subject' ? ctx.subject : perms[0];
        if (!tg || tg === source || (e.who === 'subject' && tg.zone !== 'battlefield')) return;
        const d = tg.origDefTemp || tg.origDef || tg.def;
        const keep = source.origDefTemp || source.def;
        const types = e.addType ? [...new Set([...d.types, e.addType])] : d.types;
        source.def = { ...d, types, isCreature: types.includes('creature'), isPermanentCard: true, typeLine: e.addType && !d.types.includes(e.addType) ? `${d.typeLine} (and ${e.addType})` : d.typeLine };
        // Sarkhan, Soul Aflame: keeps its own name and is legendary in addition to the copied types.
        if (e.keepName) Object.assign(source.def, { name: keep.name, frontName: keep.name });
        if (e.legendary && !source.def.isLegendary) Object.assign(source.def, { isLegendary: true, supertypes: [...new Set([...(d.supertypes || []), 'legendary'])], typeLine: `Legendary ${source.def.typeLine}` });
        source.origDefTemp = keep;
        this.log(`${keep.name} becomes a copy of ${d.name} until end of turn.`);
        return;
      }
      case 'skipNextUntap': for (const pv of e.target ? perms.map((q) => ({ perm: q })) : ctx.memo?.prev?.length ? ctx.memo.prev : [{ perm: ctx.that?.def ? ctx.that : null }]) if (pv.perm?.zone === 'battlefield') { // v1.112: or the creature it blocked (Cleric of Chill Depths)
        pv.perm.flags.skipUntap = true; this.log(`${pv.perm.def.name} doesn't untap during its controller's next untap step.`); } return;
      case 'searchToGy': {
        const ws = String(e.filter || '').toLowerCase().split(/\s+/).filter(Boolean);
        const cands = pl.library.filter((c) => ws.every((w) => (w === 'permanent' ? c.def.isPermanentCard : this.cardMatchesText(c.def, w) || this.defHasSubtype(c.def, w, pl))));
        this.lastDid = false; this.lastFound = null;
        const up = Math.min(cands.length, this.num(e.upTo || 1, x));
        const got = up ? await pl.ctrl.chooseCards(this, pl, { title: `Search for ${up > 1 ? `up to ${up}` : 'a'} ${e.filter ? e.filter + ' ' : ''}card${up > 1 ? 's' : ''} (${up > 1 ? 'they go' : 'it goes'} to your graveyard)`, cards: cands, min: pl.isAI ? up : 0, max: up, purpose: 'tutor', source }) : [];
        for (const c of got) { this.remove(c); this.put(c, pl, 'graveyard'); this.lastFound = c; this.lastDid = true; this.log(`${pl.name} puts ${c.def.name} from their library into their graveyard.`); }
        this.shuffleLibrary(pl);
        return;
      }
      case 'pumpDefending': {
        const d = ctx.that || this.combat?.attackers.find((a) => a.attacker === ctx.subject)?.defender;
        if (!d || d.lost) return;
        for (const q of d.battlefield) if (this.isCreature(q)) q.temp.push({ p: this.signed(e.p, x), t: this.signed(e.t, x) });
        this.log(`Creatures ${d.name} controls get ${e.p}/${e.t} until end of turn.`);
        return;
      }
      case 'giveRebound': { const it = this.stack.find((si) => si.card === ctx.subject && !si.isCopy); if (it) { it.rebound = true; this.log(`${it.card.def.name} gains rebound.`); } return; }
      case 'territorial': {
        if (!source || source.zone !== 'battlefield') return;
        const prevId = source.flags.lastAttackedId;
        const cands = this.opponents(pl).filter((o) => o.id !== prevId);
        if (!cands.length) { source.tapped = true; this.log(`${source.def.name} has no new opponent to attack and becomes tapped.`); return; }
        const o = cands[Math.floor(this.rng() * cands.length)];
        source.flags.mustAttackOnce = o.index;
        this.log(`${source.def.name} must attack ${o.name} this combat.`);
        return;
      }

      case 'ringTempts': await this.ringTempt(pl, source); return;
      // ---- v1.73: Mutagen Man deck (#40) ----
      // Castle Garenbrig: the mana just added can only be spent on creature spells.
      case 'restrictLastMana': {
        const k = ctx.memo?.lastMana || 0;
        for (let i = 0; i < k && pl.pool.length; i++) (pl.poolR ||= []).push({ c: pl.pool.pop(), only: e.only, keep: null });
        if (k) this.log(`(${k} of that mana can only be spent on ${e.only} spells.)`);
        return;
      }
      case 'villainousWealth': {
        const opp = players.find((q) => q && !q.lost) || this.opponents(pl)[0]; if (!opp) return;
        const top = opp.library.slice(-x).reverse();
        for (const c of top) await this.moveCard(c, 'exile');
        this.log(`${opp.name} exiles the top ${top.length} cards of their library.`);
        const pool = top.filter((c) => c.zone === 'exile' && !c.def.isLand && c.def.cmc <= x);
        if (!pool.length) return;
        const picks = pl.isAI ? [...pool].sort((a2, b2) => b2.def.cmc - a2.def.cmc)
          : await pl.ctrl.chooseCards(this, pl, { title: `Cast any of these for free (mana value ${x} or less)`, cards: pool, min: 0, max: pool.length, purpose: 'tutor', source });
        for (const c of picks || []) {
          if (this.over || c.zone !== 'exile') continue;
          if (!this.castHasTargets(pl, c)) { this.log(`${c.def.name} has no legal targets right now.`); continue; }
          this.log(`${pl.name} casts ${c.def.name} for free.`);
          await this.castSpell(pl, c, { free: true });
        }
        return;
      }
      // Hideaway: play the card exiled with this land for free.
      case 'playHideaway': {
        const hid = this.exiledWith(source); const [c] = e.pick && hid.length ? (pl.isAI ? [...hid].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)) : await pl.ctrl.chooseCards(this, pl, { title: 'Play one of these without paying its mana cost?', cards: hid, min: 0, max: 1, purpose: 'tutor', source }) || []) : hid; if (e.pick && !c) return; if (!c) { this.log(`${source?.def?.name || 'Hideaway'}: nothing exiled with it.`); return; }
        delete c.flags.faceDown;
        if (c.def.isLand) { if (pl.landsPlayed < this.landCap(pl)) { pl.landsPlayed++; this.log(`${pl.name} plays ${c.def.name} from exile.`); await this.moveCard(c, 'battlefield', { controller: pl }); } return; }
        if (!this.castHasTargets(pl, c)) { this.log(`${c.def.name} has no legal targets right now.`); return; }
        this.log(`${pl.name} plays ${c.def.name} without paying its mana cost (hideaway).`);
        await this.castSpell(pl, c, { free: true });
        return;
      }
      // The Ozolith: "put those counters on ~" (the counters the creature that left had).
      case 'subjectCountersToSelf': {
        const from = ctx.subject?.lastCounters || {}; if (!source || source.zone !== 'battlefield') return;
        const got = Object.entries(from).filter(([, v]) => v > 0);
        for (const [k, v] of got) this.addCounters(source, k, v, { quiet: true });
        if (got.length) this.log(`${source.def.name} gets ${got.map(([k, v]) => `${v} ${k === 'p1p1' ? '+1/+1' : k === 'm1m1' ? '-1/-1' : k}`).join(', ')} counter${got.length > 1 || got[0][1] > 1 ? 's' : ''}.`);
        return;
      }
      case 'moveOneCounterFromSelf': { // v1.144 (nightly): Explorer's Cache — "Move a +1/+1 counter from ~ onto target creature."
        const p = perms[0]; if (!source || !p || p === source || !(source.counters[e.kind] > 0)) return;
        source.counters[e.kind]--; this.addCounters(p, e.kind, 1); this.log(`${pl.name} moves a counter from ${source.def.name} onto ${p.def.name}.`); return;
      }
      case 'moveCountersFromSelf': {
        if (!source || source.zone !== 'battlefield') return;
        for (const p of perms) {
          const got = Object.entries(source.counters).filter(([, v]) => v > 0); if (!got.length) return;
          for (const [k, v] of got) { p.counters[k] = (p.counters[k] || 0) + v; source.counters[k] = 0; }
          const moved = got.find(([k]) => k === 'p1p1')?.[1] || 0;
          if (moved && this.isCreature(p)) this.queueEvent('countersPut', { subject: p, player: p.controller, amount: moved });
          this.log(`${pl.name} moves all counters from ${source.def.name} onto ${p.def.name}.`);
        }
        return;
      }
      // Second Harvest: one copy of each token you control.
      case 'copyEachTokenAll': {
        const toks = pl.battlefield.filter((c) => c.isToken && c.def.sf);
        for (const tk of toks) await this.runEffect({ type: 'copyToken' }, { ...ctx, t: [{ kind: 'perm', perm: tk }] });
        if (toks.length) this.log(`${pl.name} copies ${toks.length} token${toks.length > 1 ? 's' : ''}.`);
        return;
      }
      // ---- v1.71: Acererak deck (#39) ----
      case 'venture': await this.venture(pl, source); return;
      // Tomb of Annihilation rooms: "Each player loses N life unless they discard a card / sacrifice an artifact, a creature, or a land."
      case 'punishEach': {
        for (const q of this.apnap(pl)) {
          const cands = e.pay === 'discard' ? q.hand : q.battlefield.filter((c) => this.isCreature(c) || this.isLand(c) || c.def.types.includes('artifact'));
          let pays = false;
          if (cands.length) pays = q.isAI ? q.life <= e.n * 3 || (e.pay === 'discard' ? q.hand.length >= 4 : cands.some((c) => c.isToken)) : await q.ctrl.yesNo(this, q, `${source?.def?.name || 'Dungeon'}: ${e.pay === 'discard' ? 'discard a card' : 'sacrifice an artifact, a creature, or a land'}? (No = lose ${e.n} life)`, source);
          if (!pays) { this.loseLife(q, e.n, source); continue; }
          const [c] = await q.ctrl.chooseCards(this, q, { title: e.pay === 'discard' ? 'Discard a card' : 'Sacrifice an artifact, a creature, or a land', cards: cands, min: 1, max: 1, purpose: e.pay === 'discard' ? 'discard' : 'sacrifice' });
          if (!c) { this.loseLife(q, e.n, source); continue; }
          if (e.pay === 'discard') { await this.moveCard(c, 'graveyard'); this.log(`${q.name} discards ${c.def.name}.`); } else { this.log(`${q.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); }
        }
        return;
      }
      // Oubliette: "Discard a card and sacrifice an artifact, a creature, and a land."
      case 'oubliette': {
        if (pl.hand.length) { const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Discard a card', cards: pl.hand, min: 1, max: 1, purpose: 'discard' }); if (c) { await this.moveCard(c, 'graveyard'); this.log(`${pl.name} discards ${c.def.name}.`); } }
        const done = new Set();
        for (const [what, ok] of [['artifact', (c) => c.def.types.includes('artifact')], ['creature', (c) => this.isCreature(c)], ['land', (c) => this.isLand(c)]]) {
          const cands = pl.battlefield.filter((c) => ok(c) && !done.has(c)); if (!cands.length) continue;
          const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice a${what === 'artifact' ? 'n' : ''} ${what}`, cards: cands, min: 1, max: 1, purpose: 'sacrifice' });
          if (c) { done.add(c); this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); }
        }
        return;
      }
      // Mad Wizard's Lair: "Draw three cards and reveal them. You may cast one of them without paying its mana cost."
      case 'madWizard': {
        const before = new Set(pl.hand); await this.draw(pl, 3);
        const drawn = pl.hand.filter((c) => !before.has(c));
        if (drawn.length) this.log(`${pl.name} reveals ${drawn.map((c) => c.def.name).join(', ')}.`);
        const castable = drawn.filter((c) => !c.def.isLand && this.castHasTargets(pl, c));
        if (!castable.length) return;
        const pick = pl.isAI ? [...castable].sort((a2, b2) => b2.def.cmc - a2.def.cmc)[0] : (await pl.ctrl.chooseCards(this, pl, { title: 'Cast one of them without paying its mana cost? (choose none to skip)', cards: castable, min: 0, max: 1, purpose: 'cast' }))[0];
        if (pick) await this.castSpell(pl, pick, { free: true });
        return;
      }
      // Acererak: for each opponent, create a token unless that player sacrifices a creature.
      case 'tokenUnlessSac': {
        for (const o of this.opponents(pl)) {
          const cands = o.battlefield.filter((c) => this.isCreature(c) && (e.filter === 'creature' || this.sacMatches(c, e.filter)));
          let sac = false;
          if (cands.length) sac = o.isAI ? cands.some((c) => c.isToken || ((c.def.cmc || 0) <= 2 && this.power(c) <= 2)) : await o.ctrl.yesNo(this, o, `${source?.def?.name || 'Effect'}: sacrifice a ${e.filter}? (No = ${pl.name} creates a ${e.token.p}/${e.token.t} ${e.token.name})`, source);
          if (sac) {
            const pool = o.isAI ? [...cands].sort((a2, b2) => (b2.isToken - a2.isToken) || (a2.def.cmc || 0) - (b2.def.cmc || 0) || this.power(a2) - this.power(b2)) : cands;
            const [c] = await o.ctrl.chooseCards(this, o, { title: `Sacrifice a ${e.filter}`, cards: pool, min: 1, max: 1, purpose: 'sacrifice' });
            if (c) { this.log(`${o.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); continue; }
          }
          await this.runEffect({ ...e.token, n: 1 }, ctx);
        }
        return;
      }
      // Hand of Vecna: "equipped creature or a creature you control named Vecna gets +X/+X until end of turn".
      case 'pumpEquippedOrNamed': {
        // On Vecna itself the card reads "named ~" (its own name).
        const nm = (e.name === '~' ? source?.def?.name || '' : e.name).toLowerCase();
        const cands = [...new Set([source?.zone === 'battlefield' && source.attachedTo, ...pl.battlefield.filter((c) => c.def.name.toLowerCase() === nm)])].filter((c) => c && c.zone === 'battlefield' && this.isCreature(c));
        if (!cands.length) return;
        const p = cands.length === 1 ? cands[0] : pl.isAI ? [...cands].sort((a2, b2) => this.power(b2) - this.power(a2))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'Effect'}: which creature gets +${x}/+${x}?`, cards: cands, min: 1, max: 1, purpose: 'pump' }))[0];
        if (!p) return;
        p.temp.push({ p: this.signed(e.p, x), t: this.signed(e.t, x), keywords: [] });
        this.log(`${p.def.name} gets ${e.p.replace(/x/, x)}/${e.t.replace(/x/, x)} until end of turn.`);
        return;
      }
      // Murderous Rider: "put it on the bottom of its owner's library" (it died; it's in the graveyard).
      case 'selfToBottom': {
        const c = [ctx.subject, source].find((z) => z?.def && z.zone === 'graveyard' && z.def.name === source?.def?.name);
        if (!c) return;
        this.remove(c); this.put(c, c.owner, 'library', false);
        this.log(`${c.def.name} is put on the bottom of ${c.owner.name}'s library.`);
        return;
      }
      // Imp's Mischief: "Change the target of target spell with a single target."
      case 'redirect': {
        const it = (t || []).find((z) => z?.kind === 'spell')?.item;
        if (!it || !this.stack.includes(it)) return;
        if (ctx.memo) ctx.memo.spellMv = it.card.def.cmc || 0;
        const st = this.singleTargetOf(it); const choices = this.redirectChoices(it);
        if (!st || !choices.length) { this.log(`${it.card.def.name}'s target can't be changed.`); return; }
        const [pick] = (await pl.ctrl.chooseTargets(this, pl, { ...st.eff.target, count: 1, upTo: false }, choices, st.eff, it.card)) || [];
        if (!pick) return;
        it.chosen.targets[st.idx] = [pick];
        this.log(`${it.card.def.name} now targets ${pick.perm ? pick.perm.def.name : pick.player?.name}.`);
        return;
      }
      // Bubbling Muck: until end of turn, each Swamp tapped for mana adds an additional {B} (for every player).
      case 'extraLandManaEot': {
        for (const q of this.alive) q.extraManaEot = [...(q.extraManaEot || []).filter((z) => z.turn === this.turn), { turn: this.turn, sub: e.sub, color: e.color }];
        this.log(`Until end of turn, each ${e.sub[0].toUpperCase() + e.sub.slice(1)} tapped for mana adds an additional {${e.color}}.`);
        return;
      }
      // The Darkness Crystal: a creature card it exiled comes back under your control.
      case 'returnOwnedExile': { // v1.147: Ultrazord — every card of that type you own in exile comes back (tokens don't exist there)
        const back = pl.exile.filter((c) => !c.isToken && (!c.owner || c.owner === pl) && c.def.isPermanentCard && this.cardMatchesText(c.def, e.filter));
        if (!back.length) return;
        this.log(`${pl.name} returns ${back.map((c) => c.def.name).join(', ')} from exile to the battlefield.`);
        for (const c of back) { await this.moveCard(c, 'battlefield', { controller: pl }); if (e.tapped && c.zone === 'battlefield') c.tapped = true; }
        return;
      }
      case 'returnExiledWith': {
        const cands = this.exiledWith(source).filter((c) => !e.filter || this.cardMatchesText(c.def, e.filter));
        if (!cands.length) return;
        const [c] = pl.isAI ? [...cands].sort((a2, b2) => b2.def.cmc - a2.def.cmc) : await pl.ctrl.chooseCards(this, pl, { title: `Put a card exiled with ${source.def.name} onto the battlefield`, cards: cands, min: 1, max: 1, purpose: 'reanimate' });
        if (!c) return;
        await this.moveCard(c, 'battlefield', { controller: pl, tapped: e.tapped });
        if (e.counters && c.zone === 'battlefield') this.addCounters(c, 'p1p1', e.counters);
        this.log(`${pl.name} puts ${c.def.name} onto the battlefield${e.tapped ? ' tapped' : ''}${e.counters ? ` with ${e.counters} additional +1/+1 counters` : ''}.`);
        return;
      }
      // Imprint (Semblance Anvil): exile a card from your hand; the permanent remembers it.
      case 'imprintHand': {
        const cands = pl.hand.filter((c) => (e.minMv == null || (c.def.cmc || 0) >= e.minMv) && (e.filter !== 'nonland' || !c.def.isLand) && (!e.filter || e.filter === 'nonland' || this.cardMatchesText(c.def, e.filter)));
        if (!cands.length || source?.zone !== 'battlefield') return;
        let c;
        if (pl.isAI) {
          // Pick the card whose types the most other cards in hand and library share (the cheapest such card).
          const rest = [...pl.hand, ...pl.library].filter((z) => !z.def.isLand);
          const share = (d) => rest.filter((z) => z.def.types.some((ty) => d.types.includes(ty))).length;
          c = [...cands].sort((a2, b2) => share(b2.def) - share(a2.def) || a2.def.cmc - b2.def.cmc)[0];
        } else c = (await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: exile a card from your hand? (choose none to skip)`, cards: cands, min: 0, max: 1, purpose: 'exile' }))[0];
        if (!c) return;
        await this.moveCard(c, 'exile'); c.flags.exiledWith = source.id;
        source.flags.imprintTypes = c.def.types.filter((ty) => ty !== 'tribal' && ty !== 'kindred'); source.flags.imprintName = c.def.name;
        this.log(`${pl.name} exiles ${c.def.name} with ${source.def.name}.`);
        return;
      }
      // Liliana of the Dark Realms −3: +X/+X or -X/-X — the AI helps its own creature and shrinks others.
      case 'pumpOrShrink': {
        for (const p of perms) {
          let up = p.controller === pl;
          if (!pl.isAI) { const pick = await pl.ctrl.chooseModes(this, pl, [{ text: `${p.def.name} gets +${x}/+${x}`, effects: [], up: true }, { text: `${p.def.name} gets -${x}/-${x}`, effects: [], up: false }], 1, source); up = pick?.[0]?.up ?? up; }
          p.temp.push({ p: up ? x : -x, t: up ? x : -x, keywords: [] });
          this.log(`${p.def.name} gets ${up ? '+' : '-'}${x}/${up ? '+' : '-'}${x} until end of turn.`);
        }
        return;
      }
      case 'emblem': {
        if (e.target) { const q = players[0]; if (!q || q.lost) return; return this.runEffect({ ...e, target: null }, { ...ctx, controller: q, targets: [] }); } // v1.166: Ob Nixilis
        (pl.emblems ||= []).push({ kind: e.emblem, sub: e.sub, symbols: e.symbols, ...(e.emblem === 'anthem' ? { p: e.p, t: e.t, keywords: e.keywords } : {}), text: e.text, from: source?.def?.name || '' });
        this.log(`${pl.name} gets an emblem: ${e.text}`, 'big');
        return;
      }
      // The Book of Vile Darkness: one token with all the triggered abilities of the cards exiled to pay the cost.
      case 'mergeToken': {
        const ex = ctx.exiledCost || [];
        const trig = ex.flatMap((c) => String(c.def.sf?.oracle_text || c.def.oracle || '').split('\n').filter((l) => /^(when|whenever|at) /i.test(l.trim())).map((l) => l.split(c.def.name).join(e.name)));
        const kw = (e.keywords || []).map((k) => k[0].toUpperCase() + k.slice(1)).join(', ');
        const sf = { name: e.name, type_line: `Legendary Token Creature — ${e.subtypes.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')}`, oracle_text: [kw, ...trig].filter(Boolean).join('\n'), power: e.p, toughness: e.t, colors: e.colors };
        await this.createToken(pl, { name: e.name, sf }, 0, null);
        this.log(`${pl.name} creates ${e.name}, a legendary ${e.p}/${e.t}${trig.length ? ` with ${trig.length} triggered abilit${trig.length > 1 ? 'ies' : 'y'} from ${ex.map((c) => c.def.name).join(', ')}` : ''}.`, 'big');
        return;
      }
      case 'draw': {
        const who = e.who === 'prev' ? (ctx.memo?.prev || []).map((q) => q.controller) : this.whoList(e, ctx, pl, players, source);
        if (e.discardFirst) for (const p of who) { const k = p.hand.length; for (const c of [...p.hand]) await this.moveCard(c, 'graveyard'); this.log(`${p.name} discards their hand (${k}).`); } // v1.170: Wheel of Fortune
        for (const p of who) { if (e.theyMay && !p.isAI && !(await p.ctrl.yesNo(this, p, `Draw ${n === 1 ? 'a card' : n + ' cards'} (${source?.def?.name || 'an effect'})?`, source))) continue; await this.draw(p, n); this.log(`${p.name} draws ${n}.`); } // v1.135: theyMay — "Target opponent may draw a card"
        return;
      }
      case 'damage': {
        if (e.who === 'eachOpponent') for (const o of this.opponents(pl)) this.dealDamage(source, { kind: 'player', player: o }, e.perOppType ? o.battlefield.filter((q) => this.isType(q, e.perOppType)).length : n); // v1.165: perOppType — Treacherous Terrain
        else if (e.who === 'eachPlayer') for (const o of this.alive) this.dealDamage(source, { kind: 'player', player: o }, n);
        else if (e.who === 'eachOtherOpponent') { for (const o of this.opponents(pl)) if (o !== ctx.that) this.dealDamage(source, { kind: 'player', player: o }, n); }
        else if (e.who === 'you') this.dealDamage(source, { kind: 'player', player: pl }, n);
        else if (e.who === 'chosenPlayer') { const q = this.players.find((z) => z.id === source?.flags?.chosenPlayer); if (q && !q.lost) this.dealDamage(source, { kind: 'player', player: q }, n); } // v1.168: Stuffy Doll
        else if (e.who === 'defending') { for (const d of this.whoList(e, ctx, pl, players, source)) this.dealDamage(source, { kind: 'player', player: d }, n); } // v1.114 (Barret Wallace)
        else if (e.who === 'defendingCreatures') { for (const d of this.whoList({ who: 'defending' }, ctx, pl, players, source)) for (const p of d.battlefield.filter((q) => this.isCreature(q))) this.dealDamage(source, { kind: 'perm', perm: p }, n); } // v1.153 Serpentera
        else if (e.who === 'that') { if (ctx.that && !ctx.that.lost) this.dealDamage(source, { kind: 'player', player: ctx.that }, n); }
        else if (e.who === 'counteredCtl') { const c = ctx.memo?.counteredCtl; if (c && !c.lost) this.dealDamage(source, { kind: 'player', player: c }, n); } // v1.131: Ionize
        else if (e.who === 'prevController') { for (const c of this.whoList(e, ctx, pl, players, source)) this.dealDamage(source, { kind: 'player', player: c }, n); } // v1.131: Chandra's Outrage
        else if (e.who === 'subjectController') { const c = ctx.subject?.controller; if (c && !c.lost) this.dealDamage(source, { kind: 'player', player: c }, n); }
        else if (e.who === 'thatPerm') { if (ctx.that?.def && ctx.that.zone === 'battlefield') this.dealDamage(source, { kind: 'perm', perm: ctx.that }, n); } // v1.129: Ashmouth Hound
        else if (e.who === 'subject') { if (ctx.subject?.zone === 'battlefield') this.dealDamage(source, { kind: 'perm', perm: ctx.subject }, n); }
        else if (e.who === 'all') { for (const p of this.allPerms().filter((p) => this.matchesFilter(p, e.filter, pl, source))) this.dealDamage(source, { kind: 'perm', perm: p }, n); if (e.players) for (const o of this.alive) this.dealDamage(source, { kind: 'player', player: o }, n); }
        else if (e.divided) { const legal = t.filter((z) => this.targetStillLegal(z)); const split = this.divideDamage(legal, n); legal.forEach((z, i) => { if (split[i] > 0) this.dealDamage(source, z, split[i]); }); this.log(`${source?.def?.name || 'It'} divides ${n} damage: ${legal.map((z, i) => `${split[i]} to ${z.kind === 'perm' ? z.perm.def.name : z.player.name}`).join(', ')}.`); }
        else if (e.excessToCtl) { for (const z of t) if (this.targetStillLegal(z)) { // v1.132: Flame Spill — excess damage goes to the creature's controller
          if (z.kind !== 'perm') { this.dealDamage(source, z, n); continue; } const ctl = z.perm.controller; const left = source?.zone === 'battlefield' && this.hasKw(source, 'deathtouch') ? 1 : Math.max(0, this.toughness(z.perm) - (z.perm.damage || 0));
          const k = Math.min(n, left); if (k > 0) this.dealDamage(source, z, k); if (n - k > 0 && ctl && !ctl.lost) this.dealDamage(source, { kind: 'player', player: ctl }, n - k); } }
        else for (const z of t) if (this.targetStillLegal(z)) { await this.io.fx?.('zap', { source, target: z }); this.dealDamage(source, z, n); if (z.kind === 'perm') this.log(`${source.def.name} deals ${n} to ${z.perm.def.name}.`); }
        return;
      }
      case 'destroy': for (const p of perms) { this.lastAffected = p; this.log(`${p.def.name} is destroyed.`); const was = { controller: p.controller, creature: this.isCreature(p), tough: this.isCreature(p) ? this.toughness(p) : 0 }; await this.destroy(p); if (ctx.memo && p.zone !== 'battlefield') (ctx.memo.died ||= []).push(was); } return;
      case 'destroyAll': {
        if (e.pickColor) e = await this.withColor(e, pl); if (e.target && !e.of) { if (!perms[0]) return; this.limPow = this.power(perms[0]); }
        const flt = e.filter.maxCmc === 'x' ? { ...e.filter, maxCmc: x } : e.filter.maxCmc === '@revealedLess' ? { ...e.filter, maxCmc: (ctx.item?.revealedMv ?? 0) - 1 } : e.filter;
        const own = this.groupOwner(e, ctx, players); const list = this.allPerms().filter((p) => (own == null || p.controller === own) && this.matchesFilter(p, flt, pl, source));
        this.log(`Destroying ${list.length} permanent(s).`);
        // v1.154: only what was really destroyed counts (an indestructible creature stays).
        const was = list.map((p) => ({ p, controller: p.controller, creature: this.isCreature(p), tough: this.isCreature(p) ? this.toughness(p) : 0 }));
        for (const p of list) await this.destroy(p);
        if (ctx.memo) { const gone = was.filter((w) => w.p.zone !== 'battlefield'); (ctx.memo.died ||= []).push(...gone); ctx.memo.destroyed = (ctx.memo.destroyed || 0) + gone.filter((w) => w.creature).length; }
        return;
      }
      case 'exile': if (e.target?.playersOnly) { for (const q of players) { const n2 = q.graveyard.length; for (const c of [...q.graveyard]) await this.moveCard(c, 'exile'); this.log(`${q.name}'s graveyard is exiled (${n2} card${n2 === 1 ? '' : 's'}).`); } return; }
        for (const p of perms) { if (source?.def?.statics?.some((st) => st.kind === 'duplicant') && source.zone === 'battlefield' && p.def.isCreature) source.flags.imprinted = p.def; this.lastAffected = p; this.log(`${p.def.name} is exiled.`); await this.moveCard(p, 'exile'); if (p.zone === 'exile' && source?.id && source.def) { p.flags.exiledWith = source.id; if (e.untilMonarch) p.flags.monarchExile = pl.index; if (e.untilLeaves) { if (source.zone === 'battlefield') p.flags.exiledUntil = source.id; else { delete p.flags.exiledWith; await this.moveCard(p, 'battlefield', { controller: p.owner }); this.log(`${p.def.name} returns at once (${source.def.name} already left).`); } } } if (ctx.memo) ctx.memo.exiled.push(p); } return;
      // Karoo lands, Quickling (v1.110): "Sacrifice it unless you return an untapped Plains you control to its owner's hand."
      case 'sacUnlessBounce': {
        if (!source || source.zone !== 'battlefield') return;
        const cands = pl.battlefield.filter((p) => p !== source && this.matchesFilter(p, e.filter, pl, source) && (e.filter.types.includes('creature') ? this.isCreature(p) : true));
        const pick = !cands.length ? null : pl.isAI ? [...cands].sort((a, b) => (a.def.cmc || 0) - (b.def.cmc || 0) || (this.isLand(a) ? a.def.mana?.length || 0 : 0) - (this.isLand(b) ? b.def.mana?.length || 0 : 0))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: return ${e.what} you control to its owner's hand (or ${source.def.name} is sacrificed)`, cards: cands, min: 0, max: 1, purpose: 'bounce', source }))?.[0];
        if (!pick) { this.log(`${pl.name} sacrifices ${source.def.name}.`); await this.sacrifice(source); return; }
        this.log(`${pl.name} returns ${pick.def.name} to hand for ${source.def.name}.`); await this.moveCard(pick, 'hand'); return;
      }
      case 'champion': {
        if (!source || source.zone !== 'battlefield') return;
        const cands = pl.battlefield.filter((p) => p !== source && this.cardMatchesText(p.def, e.filter));
        const pick = !cands.length ? null : pl.isAI ? [...cands].sort((a, b) => (a.def.cmc || 0) - (b.def.cmc || 0))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `Champion: exile another ${e.filter} you control (or ${source.def.name} is sacrificed)`, cards: cands, min: 0, max: 1, purpose: 'exile' }))[0];
        if (!pick) { this.log(`${pl.name} sacrifices ${source.def.name} (nothing to champion).`); await this.sacrifice(source); return; }
        (this.championed ||= {})[source.id] = pick.id; await this.moveCard(pick, 'exile'); if (ctx.memo) (ctx.memo.exiled ||= []).push(pick);
        this.log(`${source.def.name} champions ${pick.def.name}.`); return;
      }
      case 'returnExiled': if (this.championed?.[source?.id]) { const cid = this.championed[source.id]; delete this.championed[source.id]; const ch = this.players.flatMap((q) => q.exile).find((c) => c.id === cid); if (ch) { await this.moveCard(ch, 'battlefield', { controller: ch.owner }); this.log(`${ch.def.name} returns to the battlefield.`); } return; }
        { // v1.112: "When ~ leaves the battlefield, return the exiled card …" (Oblivion Ring, Fiend Hunter): the card it exiled earlier.
          const now = (ctx.memo?.exiled || []).filter((c) => c.zone === 'exile' && !c.isToken);
          const back = now.length ? now : source?.id && source.zone !== 'battlefield' ? this.exiledWith(source).filter((c) => !c.isToken) : [];
          for (const c of back) { delete c.flags.exiledWith; await this.moveCard(c, 'battlefield', { controller: c.owner }); this.log(`${c.def.name} returns to the battlefield.`); } }
        return;
      case 'sacSelfNow': if (source?.zone === 'battlefield') { this.log(`${pl.name} sacrifices ${source.def.name}.`); await this.sacrifice(source); } return;
      case 'exileSelfNow': if (ctx.item?.kind === 'spell' && ctx.item.card === source) { ctx.item.toExile = true; return; } // v1.151: "Exile ~." on an instant or sorcery (Teferi's Protection, Expropriate) — exiled instead of going to the graveyard
        if (source?.zone === 'battlefield') { this.log(`${source.def.name} is exiled.`); await this.moveCard(source, 'exile'); if (ctx.memo && source.zone === 'exile') ctx.memo.exiled.push(source); } return;
      // v1.112: "Return it to its owner's hand at the beginning of the next end step" (The Scorpion God, Rienne),
      // "… return it to the battlefield tapped under its owner's control" (Mystifying Maze, Flickerwisp), "… under your control"
      // (Marchesa). "It" is the card exiled or returned just before, else the trigger's subject, else this card.
      case 'delayedEnd': {
        const ex = (ctx.memo?.exiled || []).filter((c) => !c.isToken && c.zone === 'exile');
        const pv = (ctx.memo?.prev || []).map((z) => z.perm).filter((q) => q?.zone === 'battlefield');
        const cards = e.self ? [source].filter((q) => q?.def) : ex.length ? ex : ctx.memo?.reanimated?.length ? ctx.memo.reanimated : pv.length ? pv : ctx.subject ? [ctx.subject] : source?.def ? [source] : [];
        for (const c of cards) if (c?.zone) (this.endActs ||= []).push({ card: c, zone: c.zone, act: e.act, tapped: !!e.tapped, ctl: e.yours ? pl : null });
        if (cards.length) this.log(`${cards.map((c) => c.def.name).join(', ')}: ${e.act === 'hand' ? 'returns to hand' : e.act === 'battlefield' ? 'returns to the battlefield' : e.act === 'sacrifice' ? 'is sacrificed' : 'is exiled'} at the beginning of the next end step.`);
        return;
      }
      case 'atEnd': for (const p of perms) { p.flags.atEnd = e.act; if (e.unlessPay) p.flags.atEndPay = e.unlessPay; if (e.yours) p.flags.atEndOf = pl.index; } if (perms.length) this.log(`${perms.map((p) => p.def.name).join(', ')} will be ${e.act === 'exile' ? 'exiled' : 'sacrificed'} at the next end step.`); return;
      case 'exileAll': { if (e.pickColor) e = await this.withColor(e, pl); if (e.target && !e.of) { if (!perms[0]) return; this.limPow = this.power(perms[0]); } const flt = e.filter.maxCmc === '@revealedLess' ? { ...e.filter, maxCmc: (ctx.item?.revealedMv ?? 0) - 1 } : e.filter; const own = this.groupOwner(e, ctx, players); const list = this.allPerms().filter((p) => (own == null || p.controller === own) && this.matchesFilter(p, flt, pl, source)); if (e.untilLeaves && source?.zone !== 'battlefield') return; for (const p of list) { await this.moveCard(p, 'exile'); if (e.untilLeaves && p.zone === 'exile') { p.flags.exiledWith = source.id; p.flags.exiledUntil = source.id; } if (ctx.memo && p.zone === 'exile') ctx.memo.exiled.push(p); } this.log(`Exiled ${list.length} permanent(s).`); return; }
      case 'bounce': for (const p of perms) { this.lastAffected = p; this.lastBounced = { ctl: p.controller }; this.log(`${p.def.name} returns to hand.`); await this.moveCard(p, 'hand'); if (ctx.memo && p.zone !== 'battlefield') ctx.memo.bounced = (ctx.memo.bounced || 0) + 1; } return;
      // ---- v1.162 (Dec 24) ----
      case 'predation': { // Ezuri's Predation
        const foes = this.opponents(pl).flatMap((o) => o.battlefield.filter((p) => this.isCreature(p))); if (!foes.length) return; const had = new Set(pl.battlefield);
        await this.runEffect({ type: 'token', n: foes.length, p: '4', t: '4', colors: ['G'], name: 'Phyrexian Beast', subtypes: ['phyrexian', 'beast'], keywords: [], text: '' }, ctx);
        const beasts = pl.battlefield.filter((p) => !had.has(p) && this.hasSubtype(p, 'beast')); // with a token doubler there are more Beasts than creatures
        foes.forEach((f, i) => { const b = beasts[i]; if (!b || f.zone !== 'battlefield' || b.zone !== 'battlefield') return; const [pb, pf] = [this.power(b), this.power(f)]; this.log(`A Beast fights ${f.def.name}.`); this.dealDamage(b, { kind: 'perm', perm: f }, pb); this.dealDamage(f, { kind: 'perm', perm: b }, pf); }); return;
      }
      case 'payRedDamage': { // Leyline Tyrant
        let k = 0; while (k < 30 && planPayment(this, pl, parseCost('{R}'.repeat(k + 1)))) k++; if (!k || !(t || []).length) return;
        if (!pl.isAI) k = Math.max(0, Math.min(k, (await pl.ctrl.chooseX(this, pl, source, k)) ?? 0)); if (!k) return;
        await executePayment(this, pl, planPayment(this, pl, parseCost('{R}'.repeat(k)))); this.log(`${pl.name} pays ${k} red mana.`); for (const z of t) if (this.targetStillLegal(z)) this.dealDamage(source, z, k); return;
      }
      case 'dragonhawk': { const got = []; for (let i = 0; i < n && pl.library.length; i++) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'exile'); if (c.zone !== 'exile') continue; got.push(c); }
        const now = this.activePlayer() === pl && !['end', 'cleanup'].includes(this.phase); for (const c of got) { c.flags.playBy = pl; c.flags.playUntil = (pl.turnsTaken || 0) + (now ? 0 : 1); }
        if (got.length) { (pl.hawkEnd ||= []).push({ ids: got.map((c) => c.id), src: source.id, name: source.def.name }); this.log(`${pl.name} exiles ${got.map((c) => c.def.name).join(', ')} and may play them until their next end step.`); } return; }
      case 'exileUntilPut': { const got = []; const rest = []; const want = Math.max(0, this.num(e.n, x)); while (got.length < want && pl.library.length) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'exile'); if (c.zone !== 'exile') continue; const perm = !c.def.types.some((ty) => ty === 'instant' || ty === 'sorcery'); (perm && (e.filter === 'permanent' || !c.def.isLand) ? got : rest).push(c); }
        this.log(`${pl.name} exiles ${got.length + rest.length} cards${got.length ? `, finding ${got.map((c) => c.def.name).join(', ')}` : ''}.`);
        for (const c of got) { const toBf = !e.orHand || pl.isAI || await pl.ctrl.yesNo(this, pl, `Put ${c.def.name} onto the battlefield? (No: into your hand)`, c); await this.moveCard(c, toBf ? 'battlefield' : 'hand', toBf ? { controller: pl } : {}); } return; }
      case 'exileTopEachPlay': for (const o of this.opponents(pl)) { const c = o.library[o.library.length - 1]; if (!c) continue; await this.moveCard(c, 'exile'); if (c.zone === 'exile') { Object.assign(c.flags, { playBy: pl, playUntil: 1e9, faceDown: true }); this.log(`${pl.name} exiles the top card of ${o.name}'s library face down and may play it.`); } } return; // Mindleecher
      case 'reanimateTotalPower': { const pw = (c) => Math.max(0, parseInt(c.def.power, 10) || 0); const cs = pl.graveyard.filter((c) => c.def.isCreature); if (!cs.length) return; let left = e.max; // Nethroi
        const picks = pl.isAI ? [...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)).filter((c) => pw(c) <= left && ((left -= pw(c)), true)) : (await pl.ctrl.chooseCards(this, pl, { title: `Return creature cards with total power ${e.max} or less`, cards: cs, min: 0, max: cs.length, purpose: 'reanimate' }) || []).filter((c) => pw(c) <= left && ((left -= pw(c)), true));
        for (const c of picks) await this.moveCard(c, 'battlefield', { controller: pl }); if (picks.length) this.log(`${pl.name} returns ${picks.map((c) => c.def.name).join(', ')} to the battlefield.`); return; }
      case 'castGyFree': { const cs = pl.graveyard.filter((c) => !c.def.isLand && !c.def.isCreature && (c.def.cmc || 0) <= e.maxCmc && this.castHasTargets(pl, c)); if (!cs.length) return; // Vadrok
        const [c] = pl.isAI ? [[...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Cast a noncreature card from your graveyard for free?', cards: cs, min: 0, max: 1, purpose: 'cast' }) || []; if (c) { this.log(`${pl.name} casts ${c.def.name} from their graveyard for free.`); await this.castSpell(pl, c, { free: true }); } return; }
      case 'regrowBalemurk': { const cs = pl.graveyard.filter((c) => (c.def.isCreature && !c.def.subtypes.includes('avatar')) || c.def.types.includes('planeswalker')); if (!cs.length) return; const [c] = pl.isAI ? [[...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Return a non-Avatar creature or a planeswalker card to your hand?', cards: cs, min: 0, max: 1, purpose: 'tutor' }) || []; if (c) { await this.moveCard(c, 'hand'); this.log(`${pl.name} returns ${c.def.name} to their hand.`); } return; }
      case 'everywhereToken': { for (let i = 0; i < this.tokenCount(pl, {}, 1); i++) { const tk = await this.createTokenFromSf(pl, { name: 'Everywhere', type_line: 'Token Land — Plains Island Swamp Mountain Forest', oracle_text: '{T}: Add one mana of any color.', mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], legalities: {}, oracle_id: 'everywhere' }); if (tk) tk.tapped = true; } return; }
      case 'featherToken': for (let i = 0; i < this.tokenCount(pl, {}, 1); i++) await this.createTokenFromSf(pl, { name: 'Feather', type_line: 'Token Artifact', oracle_text: '{1}, Sacrifice Feather: Return target Phoenix card from your graveyard to the battlefield tapped.', mana_cost: '', cmc: 0, colors: ['R'], color_identity: [], keywords: [], legalities: {}, oracle_id: 'feather-phoenix' }); return;
      // ---- v1.161 (Dec 24) ----
      case 'copyAllMine': { // Ulalek, Fused Atrocity
        const w = this.trigWait; // the abilities still waiting to resolve
        for (const it of this.stack.filter((s) => s.kind === 'spell' && s.controller === pl)) {
          const cc = { ...it.card, id: uid('c'), isCopy: true, flags: {} }; const ch = it.card.def.spell && !it.card.def.isPermanentCard ? await this.chooseForEffects(pl, it.chosen.effects, cc, it.x) : it.chosen; if (!ch) continue;
          this.stack.push({ id: uid('s'), kind: 'spell', card: cc, controller: pl, x: it.x, chosen: ch, attachTo: it.attachTo, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: cc }); this.log(`${pl.name} copies ${it.card.def.name}.`);
        }
        if (w) for (let i = w.list.length - 1; i > w.li; i--) if (w.list[i][2] === pl && !(w.list[i][1].effects || []).some((q) => q.type === 'copyAllMine')) { w.list.splice(i, 0, w.list[i]); this.log(`${pl.name} copies ${w.list[i][0].def.name}'s ability.`); }
        return;
      }
      case 'benthicToken': { // Benthic Anomaly
        const picks = []; for (const o of this.opponents(pl)) { const cs = o.battlefield.filter((p) => this.isCreature(p)); if (!cs.length) continue; const [c] = pl.isAI || cs.length === 1 ? [[...cs].sort((a2, b2) => (this.power(b2) + this.toughness(b2)) - (this.power(a2) + this.toughness(a2)))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source.def.name}: choose a creature ${o.name} controls`, cards: cs, min: 1, max: 1, purpose: 'copy' }); if (c) picks.push(c); }
        if (!picks.length) return; const can = picks.filter((c) => c.def.sf);
        const [m] = pl.isAI || can.length < 2 ? [[...can].sort((a2, b2) => (b2.def.triggers.length + b2.def.statics.length + (b2.def.keywords?.size || 0)) - (a2.def.triggers.length + a2.def.statics.length + (a2.def.keywords?.size || 0)))[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Copy which one? (its size is the total of them all)', cards: can, min: 1, max: 1, purpose: 'copy' }); if (!m) return;
        const pw = picks.reduce((s2, c) => s2 + this.power(c), 0); const tg = picks.reduce((s2, c) => s2 + this.toughness(c), 0); const b = m.def.sf.card_faces?.length && m.def.frontName !== m.def.name ? { ...m.def.sf, ...m.def.sf.card_faces[0], layout: 'normal', card_faces: undefined } : m.def.sf;
        const sf = { ...b, power: String(pw), toughness: String(tg), colors: [], type_line: `${m.def.isLegendary ? 'Legendary ' : ''}Creature — Eldrazi`, oracle_id: `${m.def.sf.oracle_id || m.def.name}:benthic:${pw}/${tg}` };
        for (let i = 0; i < this.tokenCount(pl, {}, 1); i++) { const tk = await this.createTokenFromSf(pl, sf); if (ctx.memo && tk) (ctx.memo.created ||= []).push(tk); } return;
      }
      case 'exileCastForLife': { // Bismuth Mindrender
        const q = ctx.that; if (!q?.library || q.lost) return; let c = null;
        while (q.library.length) { const top = q.library[q.library.length - 1]; await this.moveCard(top, 'exile'); this.log(`${q.name} exiles ${top.def.name}.`); if (!top.def.isLand) { c = top; break; } }
        if (!c || c.zone !== 'exile') return; const mv = c.def.cmc || 0; if (pl.life < mv || !this.castHasTargets(pl, c, 'citadel')) return;
        if (pl.isAI ? pl.life - mv < 10 : !(await pl.ctrl.yesNo(this, pl, `Pay ${mv} life to cast ${c.def.name}?`, c))) return;
        await this.castSpell(pl, c, { flashback: 'citadel' }); return;
      }
      case 'makeKaldra': { // Helm of Kaldra
        const eq = ['helm of kaldra', 'sword of kaldra', 'shield of kaldra'].map((nm) => pl.battlefield.find((p) => p.def.subtypes.includes('equipment') && p.def.name.toLowerCase() === nm)); if (eq.some((p) => !p)) return;
        const tk = await this.createToken(pl, { name: 'Kaldra', legendary: true, subtypes: ['avatar'], p: '4', t: '4', colors: [], keywords: [] }, 0, null); if (!tk) return;
        for (const p of eq) p.attachedTo = tk; this.log(`${pl.name} creates Kaldra and attaches the Helm, Sword and Shield to it.`, 'big'); return;
      }
      case 'manifestHands': { // Kozilek, the Broken Reality
        let k = 0; for (const q of players) { const m = Math.min(e.n, q.hand.length); if (!m) continue;
          const picks = q.isAI ? [...q.hand].sort((a2, b2) => (b2.def.isLand - a2.def.isLand) || (a2.def.cmc || 0) - (b2.def.cmc || 0)).slice(0, m) : await q.ctrl.chooseCards(this, q, { title: `Manifest ${m} card${m > 1 ? 's' : ''} from your hand (face-down 2/2 creatures)`, cards: q.hand, min: m, max: m, purpose: 'manifest' });
          for (const c of picks || []) if (await this.manifestCard(q, c)) k++; this.log(`${q.name} manifests ${(picks || []).length} card${m > 1 ? 's' : ''} from their hand.`); }
        if (k) { await this.draw(pl, k); this.log(`${pl.name} draws ${k}.`); } return;
      }
      case 'exileHandDraw': { if (pl.isAI ? pl.hand.length > 2 : !(await pl.ctrl.yesNo(this, pl, `Exile your hand (${pl.hand.length}) and draw ${e.n} cards?`, source))) return; for (const c of [...pl.hand]) await this.moveCard(c, 'exile'); this.log(`${pl.name} exiles their hand.`); await this.draw(pl, e.n); return; }
      case 'mindbend': for (const q of players) { this.log(`${q.name} reveals their hand: ${q.hand.map((c) => c.def.name).join(', ') || 'no cards'}.`); // Distended Mindbender
        const out = []; for (const [cs, w] of [[q.hand.filter((c) => !c.def.isLand && (c.def.cmc || 0) <= 3), 'nonland card with mana value 3 or less'], [q.hand.filter((c) => (c.def.cmc || 0) >= 4), 'card with mana value 4 or greater']]) if (cs.length) { const [c] = pl.isAI ? [[...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${q.name} discards which ${w}?`, cards: cs, min: 1, max: 1, purpose: 'oppDiscard' }); if (c) out.push(c); }
        for (const c of out) await this.moveCard(c, 'graveyard'); if (out.length) this.log(`${q.name} discards ${out.map((c) => c.def.name).join(' and ')}.`); } return;
      case 'gyCastCreatures': { const cs = pl.graveyard.filter((c) => c.def.isCreature); for (const c of cs) c.flags.castFromGyTurn = this.turn; this.log(`${pl.name} may cast creature cards from their graveyard this turn (${cs.length}).`); return; }
      case 'blitzGrant': for (const p of perms) p.flags.blitzed = true; return;
      // ---- v1.160 (Dec 24) ----
      case 'returnAllExiledWith': { // Parallax Wave, Tide, Nexus
        const cs = this.exiledWith(source).filter((c) => !c.isToken); if (!cs.length) return;
        for (const c of cs) { delete c.flags.exiledWith; if (e.dest === 'hand') await this.moveCard(c, 'hand'); else await this.moveCard(c, 'battlefield', { controller: c.owner }); }
        this.log(`${cs.map((c) => c.def.name).join(', ')} return${cs.length === 1 ? 's' : ''} to ${e.dest === 'hand' ? 'their owners\' hands' : 'the battlefield'}.`); return;
      }
      case 'fadeAll': for (const p of pl.battlefield) if (p.def.kw?.fading) { p.counters.fade = (p.counters.fade || 0) + 1; this.log(`${p.def.name} gets a fade counter (${p.counters.fade}).`); } return;
      case 'tapTheirs': { // Tangle Wire
        const q = ctx.that; if (!q?.battlefield || q.lost) return;
        const cands = q.battlefield.filter((p) => !p.tapped && (this.isCreature(p) || p.def.types.includes('artifact') || this.isLand(p))); const k = Math.min(n, cands.length); if (!k) return;
        const cost = (p) => (p === source ? -5 : 0) + (this.isCreature(p) && p.sick ? -2 : 0) + (this.isLand(p) || p.def.mana?.length ? 3 : 0) + (this.isCreature(p) ? this.power(p) * 0.5 : 0); // the AI taps what it needs least
        const picks = q.isAI ? [...cands].sort((a2, b2) => cost(a2) - cost(b2)).slice(0, k) : await q.ctrl.chooseCards(this, q, { title: `${source?.def?.name || 'Tap'}: tap ${k} artifact${k > 1 ? 's' : ''}, creature${k > 1 ? 's' : ''} or land${k > 1 ? 's' : ''} you control`, cards: cands, min: k, max: k, purpose: 'tap' });
        for (const p of picks || []) { p.tapped = true; this.queueEvent('tapped', { subject: p, player: q }); } if (picks?.length) this.log(`${q.name} taps ${picks.map((p) => p.def.name).join(', ')} (${source?.def?.name}).`); return;
      }
      case 'burstToken': { // Saproling Burst: the token's size is the number of fade counters on the enchantment that made it
        const tk = await this.createTokenFromSf(pl, { name: 'Saproling', type_line: 'Token Creature — Saproling', oracle_text: '', mana_cost: '', cmc: 0, colors: ['G'], color_identity: [], keywords: [], power: '*', toughness: '*', legalities: {}, oracle_id: 'saproling-burst' }, null, { madeBy: source.id }); if (tk && ctx.memo) (ctx.memo.created ||= []).push(tk); return;
      }
      case 'destroyMade': for (const p of this.allPerms().filter((q) => q.isToken && q.flags.madeBy === source?.id)) { this.log(`${p.def.name} is destroyed.`); await this.destroy(p); } return;
      case 'millHalf': for (const q of this.whoList(e, ctx, pl, players, source)) { const k = e.up ? Math.ceil(q.library.length / 2) : Math.floor(q.library.length / 2); for (let i = 0; i < k; i++) { const c = q.library.pop(); this.put(c, q, 'graveyard'); if (ctx.memo) (ctx.memo.milled ||= []).push(c); } this.log(`${q.name} mills half their library (${k}).`); } return;
      case 'dmgDefending': { const d = (this.combat?.attackers || []).find((a) => a.attacker === (ctx.subject || source))?.defender; if (d && !d.lost && d.battlefield) this.dealDamage(ctx.subject || source, { kind: 'player', player: d }, e.n); return; }
      case 'exileOwnUntil': { // Abdel Adrian
        const cands = pl.battlefield.filter((p) => p !== source && !this.isLand(p));
        // The AI only exiles what does something again when it comes back, or a token about to be worth less than a 1/1 Soldier.
        const picks = pl.isAI ? cands.filter((p) => !p.isCommander && !p.attachedTo && (p.isToken ? !this.isCreature(p) : p.def.triggers.some((t2) => [t2.on].flat().some((o) => o?.event === 'etb' && o.self)))) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: exile any number of other nonland permanents until it leaves`, cards: cands, min: 0, max: cands.length, purpose: 'blink' });
        if (source?.zone !== 'battlefield') return;
        for (const p of picks || []) { await this.moveCard(p, 'exile'); if (p.zone === 'exile') { p.flags.exiledWith = source.id; p.flags.exiledUntil = source.id; } if (ctx.memo && p.zone !== 'battlefield') ctx.memo.exiled.push(p); } if (picks?.length) this.log(`${picks.map((p) => p.def.name).join(', ')} exiled until ${source.def.name} leaves.`); return;
      }
      case 'tapOwnAny': { const cands = pl.battlefield.filter((p) => this.isCreature(p) && !p.tapped); const picks = pl.isAI ? (source?.zone === 'battlefield' ? [...cands].sort((a2, b2) => this.power(a2) - this.power(b2)).slice(0, -2) : cands) /* an attack trigger: keep two blockers */ : await pl.ctrl.chooseCards(this, pl, { title: 'Tap any number of untapped creatures you control', cards: cands, min: 0, max: cands.length, purpose: 'tap' });
        for (const p of picks || []) { p.tapped = true; this.queueEvent('tapped', { subject: p, player: pl }); } if (ctx.memo) ctx.memo.tappedN = (picks || []).length; this.log(`${pl.name} taps ${(picks || []).length} creature(s).`); return; }
      case 'zadaCopy': { // one copy for each other creature you control the spell could target
        const it = this.stack.find((s) => s.kind === 'spell' && s.card === ctx.subject); const i = it ? it.chosen.targets.findIndex((ts) => (ts || []).some((z) => z?.perm === source)) : -1; if (i < 0) return;
        const spec = it.chosen.effects[i]?.target; const list = spec ? this.legalTargets(spec, it.controller, it.card).filter((z) => z.perm && z.perm !== source && z.perm.controller === pl && this.isCreature(z.perm)) : [];
        for (const z of list) { const cc = { ...it.card, id: uid('c'), isCopy: true, flags: {} }; this.stack.push({ id: uid('s'), kind: 'spell', card: cc, controller: pl, x: it.x, chosen: { ...it.chosen, targets: it.chosen.targets.map((ts) => (ts || []).map((q) => (q?.perm === source ? z : q))) }, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: cc }); }
        if (list.length) this.log(`${pl.name} copies ${it.card.def.name} for ${list.map((z) => z.perm.def.name).join(', ')}.`); return;
      }
      case 'grislySigil': for (const p of perms) { const hurt = this.histList('damage', { toC: p.id, combat: false }).length > 0; const k = hurt ? 3 : 1; this.dealDamage(source, { kind: 'perm', perm: p }, k); this.gainLife(pl, k); } return;
      case 'bounceAll': { if (e.pickColor) e = await this.withColor(e, pl); const own = this.groupOwner(e, ctx, players); const list = this.allPerms().filter((p) => (own == null || p.controller === own) && this.matchesFilter(p, e.filter, pl, source)); for (const p of list) await this.moveCard(p, 'hand'); return; }
      case 'counter': {
        for (const z of t) if (z?.kind === 'ability' && z.ab && !z.ab.countered) { z.ab.countered = true; this.log(`${z.ab.source?.def?.name || 'An'} ability is countered.`, 'big'); }
        for (const z of t) if (z?.kind === 'spell' && this.stack.includes(z.item)) {
          const it = z.item;
          // v1.126: Reprieve — "Return target spell to its owner's hand." Not a counter: works on spells that can't be countered.
          if (e.toHand) { this.stack.splice(this.stack.indexOf(it), 1); it.card.zone = null; if (it.isCopy || it.card.isCopy) { this.log(`The copy of ${it.card.def.name} ceases to exist.`); continue; } this.put(it.card, it.card.owner, 'hand'); this.log(`${it.card.def.name} returns to ${it.card.owner.name}'s hand.`, 'big'); continue; }
          if (this.uncounterable(it)) { this.log(`${it.card.def.name} can't be countered.`); continue; }
          // v1.121: the amount can be X, twice X, or the greatest power among the caster's creatures (Repulsive Mutation).
          const due = e.unlessPay === 'x' ? x : e.unlessPay === '2x' ? 2 * x : e.unlessPay === '@greatestPower' ? Math.max(0, ...pl.battlefield.filter((q) => this.isCreature(q)).map((q) => this.power(q))) : e.unlessPay;
          if (e.unlessPay && due > 0) { const who = it.controller; const cost = parseCost(`{${due}}`); const plan = planPayment(this, who, cost, 0, 0);
            if (plan && (who.isAI || await who.ctrl.yesNo(this, who, `Pay {${due}} so ${it.card.def.name} isn't countered?`, it.card))) { await executePayment(this, who, plan); this.log(`${who.name} pays {${due}}; ${it.card.def.name} isn't countered.`); continue; } }
          this.stack.splice(this.stack.indexOf(it), 1); it.countered = true; if (ctx.memo) ctx.memo.counteredCtl = it.controller;
          this.log(`${it.card.def.name} is countered.`, 'big');
          // Syncopate (v1.121): "If that spell is countered this way, exile it instead".
          const exileIt = ctx.memo?.all?.some((f) => f.type === 'counterExileMark');
          if (e.unlessPay && ctx.memo?.all?.some((f) => f.type === 'powerSinkMark')) { const q = it.controller; for (const l of q.battlefield) if (this.isLand(l) && l.def.mana?.length) l.tapped = true; q.pool = []; q.poolR = []; this.log(`${q.name} taps all their mana lands and loses all unspent mana.`); } // Power Sink (v1.122)
          it.card.zone = null; if (e.toBottom && !it.isCopy && !it.card.isCopy) { this.put(it.card, it.card.owner, 'library', false); this.log(`${it.card.def.name} goes to the bottom of ${it.card.owner.name}'s library.`); } else this.put(it.card, it.card.owner, exileIt ? 'exile' : 'graveyard'); // v1.166: Spell Crumple
          if (exileIt) { this.log(`${it.card.def.name} is exiled.`); if (ctx.memo) ctx.memo.counteredCard = it.card; }
          if (it.card.isCommander) await this.moveCard(it.card, 'command');
        }
        return;
      }
      case 'counterExileMark': return;
      case 'powerSinkMark': return;
      case 'basilisk': { const ent = this.combat?.attackers.find((a) => a.attacker === source); const list = ctx.that?.def ? [ctx.that] : ent ? ent.blockers : []; /* v1.153: when it becomes blocked, "that" is the defending player, so use its blockers */ const COL = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }; for (const p of list) if (p && (e.except ? (e.except === 'artifact' ? !p.def.types.includes('artifact') : !this.colorsOf(p).includes(COL[e.except])) : !this.hasSubtype(p, 'wall'))) { p.flags.destroyEOC = true; this.log(`${p.def.name} will be destroyed at end of combat.`); } return; }
      case 'gainLife': if (/^@subject/.test(e.n) && !ctx.subject) { const pv = (ctx.memo?.prev || [])[0]; if (pv) { const alive = pv.perm.zone === 'battlefield'; this.gainLife(pl, Math.max(0, e.n === '@subjectToughness' ? (alive ? this.toughness(pv.perm) : pv.toughness || 0) : alive ? this.power(pv.perm) : pv.power || 0)); } return; } // v1.158: the creature this spell was about
        if (/^@subject/.test(e.n)) { const sj = ctx.subject; const v = sj ? (e.n === '@subjectToughness' ? this.toughness(sj) : this.power(sj)) : 0; this.gainLife(pl, v); return; }
        if (e.who === 'each') { for (const q of this.alive) { this.gainLife(q, n); } return; }
        // v1.112: "target player gains 3 life" goes to that player (it used to go to you), and other players by word.
        if (['target', 'prevPlayer', 'that', 'eachOpponent', 'defending', 'prevController', 'prevOwner'].includes(e.who)) { for (const q of this.whoList(e, ctx, pl, players, source)) this.gainLife(q, n); return; }
        this.gainLife(pl, e.perOpponent ? n * this.opponents(pl).length : n);
        if (e.alsoThat && ctx.that && ctx.that !== pl && !ctx.that.lost) { this.gainLife(ctx.that, n); }
        return;
      case 'loseLife': if (e.who === 'prevController') { if (!(ctx.memo?.prev || []).length) { for (const q of this.whoList(e, ctx, pl, players, source)) this.loseLife(q, n, source); return; } for (const z of ctx.memo?.prev || []) if (!z.controller.lost) this.loseLife(z.controller, n, source); return; }
        if (e.who === 'defending') { const d = this.combat?.attackers.find((a) => a.attacker === source)?.defender; if (d && !d.lost) this.loseLife(d, n, source); return; }
      {
        let who = e.who === 'prevPlayer' || e.who === 'thatPermCtl' || e.who === 'attachedCtl' || e.who === 'that' ? this.whoList(e, ctx, pl, players, source) : e.who === 'eachOpponent' ? this.opponents(pl) : e.who === 'each' ? [...this.alive] : e.who === 'target' ? players : [pl];
        if (e.thenSac) { for (const p of who) this.loseLife(p, n, source); return this.runEffect({ type: 'edict', who: 'target', n: 1, filter: { types: ['creature'] } }, ctx); } // v1.167: Priest of Forgotten Gods
        if (e.whoIf === 'combatDmgByName') who = who.filter((p) => this.ghist.combatDmg.includes(`${source?.def?.name}|${p.index}`)); // v1.115: Gollum (game record)
        for (const p of who) { if (e.unlessPay && await this.payToAvoid(p, e.unlessPay, source, `you lose ${n} life`)) continue; if (e.unlessDiscard && await this.discardToAvoid(p, n, source)) continue; const before = p.life; this.loseLife(p, n, source); if (ctx.memo) ctx.memo.lifeLost = (ctx.memo.lifeLost || 0) + Math.max(0, before - p.life); }
        return;
      }
      case 'ramp': {
        const under = e.target ? players[0] : null; if (e.target && (!under || under.lost)) return; // v1.166: Yavimaya Dryad
        const want = (d) => (e.orSub && d.subtypes.includes(e.orSub)) || d.isLand && (/basic/.test(e.filter) ? d.supertypes.includes('basic') : true) && (/(forest|plains|island|swamp|mountain)/.test(e.filter) && !/basic plains, island/.test(e.filter) ? d.subtypes.includes(/(forest|plains|island|swamp|mountain)/.exec(e.filter)[1]) : true);
        const cands = pl.library.filter((c) => want(c.def));
        const count = Math.min(n, cands.length);
        if (!count) { this.log(`${pl.name} finds no matching land.`); this.shuffleLibrary(pl); return; }
        const picked = await pl.ctrl.chooseCards(this, pl, { title: `Choose up to ${count} land(s)`, cards: cands, min: 0, max: count, purpose: 'ramp' });
        let first = true;
        for (const c of picked) {
          const dest = e.splitHand && !first ? 'hand' : e.dest;
          if (dest === 'battlefield') { await this.moveCard(c, 'battlefield', { controller: under || pl, tapped: e.tapped }); if (ctx.memo && c.zone === 'battlefield') { ctx.memo.reanimated = [c]; (ctx.memo.ramped ||= []).push(c); } }
          else { this.remove(c); this.put(c, pl, 'hand'); }
          first = false;
        }
        this.log(`${pl.name} searches for ${picked.map((c) => c.def.name).join(', ') || 'nothing'}.`);
        this.shuffleLibrary(pl);
        return;
      }
      case 'tutor': {
        if (e.forTarget && players[0] && players[0] !== pl) return this.runEffect({ ...e, forTarget: false }, { ...ctx, controller: players[0], targets: [] });
        // Boseiju: "That player may search their library …" — the controller of what the earlier part destroyed.
        if (e.forPrevCtl) { const who = (ctx.memo?.prev || [])[0]?.controller; if (!who || who.lost) return; return this.runEffect({ ...e, forPrevCtl: false }, { ...ctx, controller: who, targets: [] }); }
        const cands = pl.library.filter((c) => (!e.named || c.def.name === source?.def?.name) && this.cardMatchesText(c.def, e.filter) && this.limitOk(e, c.def, ctx) && (e.minMv == null || (c.def.cmc || 0) >= e.minMv) && (e.maxMv == null || ((c.def.cmc || 0) <= e.maxMv && !/\{X\}/.test(c.def.sf?.mana_cost || '')))); // v1.122: Urza's Saga — mana cost {0} or {1}
        if (!cands.length) { this.shuffleLibrary(pl); return; }
        if (e.anyNumber) { // v1.133: "any number of cards named ~" (Battalion Foot Soldier)
          const got = pl.isAI ? [...cands] : await pl.ctrl.chooseCards(this, pl, { title: 'Search your library', cards: cands, min: 0, max: cands.length, purpose: 'tutor' });
          for (const g of got) { this.remove(g); this.put(g, pl, 'hand'); }
          this.shuffleLibrary(pl); this.log(`${pl.name} puts ${got.length} card${got.length === 1 ? '' : 's'} named ${source?.def?.name} into their hand.`); return;
        }
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Search your library', cards: cands, min: 0, max: 1, purpose: 'tutor' });
        this.shuffleLibrary(pl);
        if (!c) return;
        this.log(`${pl.name} searches their library${e.dest === 'hand' ? ' for a card' : ''}.`);
        if (e.dest === 'battlefield' || (e.toBattlefieldIf && this.cardMatchesText(c.def, e.toBattlefieldIf))) { await this.moveCard(c, 'battlefield', { controller: pl, tapped: !!e.tapped }); if (ctx.memo && c.zone === 'battlefield') ctx.memo.reanimated = [c]; }
        else if (e.dest === 'top') { this.remove(c); this.put(c, pl, 'library'); }
        else { this.remove(c); this.put(c, pl, 'hand'); }
        return;
      }
      case 'token': {
        if (/^~/.test(e.name || '')) e = { ...e, name: `${String(source?.def?.name || '').split(/,| /)[0]}${e.name.slice(1).replace(/^'S/, "'s")}` }; // v1.154: "named Ajani's Pridemate"
        const owners = e.forPrev ? ((ctx.memo?.prev || []).length || !ctx.subject?.controller ? ctx.memo?.prev || [] : [{ controller: ctx.subject.controller }] /* v1.154: Genesis Chamber */).map((q) => q.controller).filter((q) => !q.lost) : e.forWho === 'target' ? players : e.forWho === 'eachOpponent' ? this.opponents(pl) : e.forWho === 'that' ? [ctx.that || ctx.player].filter((q) => q && !q.lost) : [pl];
        for (const owner of owners) {
          const manu = ['clue', 'food', 'treasure'].includes(e.kind) && owner.battlefield.some((c) => c.def.statics.some((s) => s.kind === 'manufactor'));
          for (const kind of manu ? ['clue', 'food', 'treasure'] : [e.kind]) {
            const e2 = { ...e, forPrev: false, kind, name: kind ? kind[0].toUpperCase() + kind.slice(1) : e.name };
            const k = this.tokenCount(owner, e2, n);
            for (let i = 0; i < k; i++) { const tk = await this.createToken(owner, e2, x, e.forPrev ? null : source); if (ctx.memo && tk) (ctx.memo.created ||= []).push(tk); }
            if (k) this.log(`${owner.name} creates ${k} ${e2.name}${k > 1 ? ' tokens' : ' token'}${k > n ? ' (doubled)' : ''}.`);
          }
          if (n > 0) await this.extraMutagen(owner, n);
        }
        return;
      }
      case 'exileNamed': {
        // v1.136 (Time for the Megazord, Titanus): exile this permanent (self) and one permanent you control with each name.
        // needAll: only if every name is there ("If you control A, B and C, you may exile them"). Sets "if you do".
        this.lastDid = false;
        const picked = []; if (e.self && source?.zone === 'battlefield' && source.controller === pl) picked.push(source);
        let missing = false;
        for (const n of e.names) { const q = pl.battlefield.find((x) => !picked.includes(x) && x.def.name.toLowerCase() === n); if (q) picked.push(q); else missing = true; }
        if ((e.needAll && missing) || !picked.length) return;
        if (e.may && !pl.isAI && !(await pl.ctrl.yesNo(this, pl, `${source?.def?.name || 'Effect'}: exile ${picked.map((q) => q.def.name).join(', ')}?`, source))) return;
        for (const q of picked) await this.moveCard(q, 'exile');
        if (ctx.memo) ctx.memo.exiledN = (ctx.memo.exiledN || 0) + picked.length;
        this.log(`${pl.name} exiles ${picked.map((q) => q.def.name).join(', ')}.`);
        this.lastDid = true;
        return;
      }
      case 'tokenChoice': {
        let kind = e.kinds[e.kinds.length - 1];
        if (pl.isAI) kind = e.kinds.includes('treasure') ? 'treasure' : e.kinds[0];
        else for (const k of e.kinds.slice(0, -1)) if (await pl.ctrl.yesNo(this, pl, `${source?.def?.name || 'Effect'}: create a ${k[0].toUpperCase() + k.slice(1)} token? (No = choose another)`, source)) { kind = k; break; }
        return this.runEffect({ type: 'token', n: 1, kind, name: kind[0].toUpperCase() + kind.slice(1) }, ctx);
      }
      case 'role': {
        const list = (e.who === 'self' ? [source] : e.who === 'subject' ? [ctx.subject] : perms).filter((p) => p?.zone === 'battlefield' && this.isCreature(p));
        for (const p of list) {
          // A creature can have only one Role from each player; the older one goes away.
          for (const r of this.allPerms().filter((a) => a.attachedTo === p && a.controller === pl && a.def.subtypes.includes('role'))) await this.moveCard(r, 'graveyard');
          const sf = ROLES[e.role];
          await this.createToken(pl, { sf, name: sf.name }, x, source, { attachTo: p });
          this.log(`${pl.name} puts a ${sf.name} on ${p.def.name}.`);
        }
        return;
      }
      case 'incubate': {
        const k = this.tokenCount(pl, { kind: 'incubator' }, 1);
        for (let i = 0; i < k; i++) { const c = await this.createToken(pl, { kind: 'incubator', name: 'Incubator' }, x, source); this.addCounters(c, 'p1p1', n); }
        this.log(`${pl.name} incubates ${n}.`);
        return;
      }
      case 'shuffleGyIntoLib': {
        if (e.owner && source?.owner && source.owner !== pl) return this.runEffect({ ...e, owner: false }, { ...ctx, controller: source.owner }); // v1.133: Emrakul — its owner
        const cards = [...pl.graveyard]; for (const c of cards) await this.moveCard(c, 'library');
        this.shuffleLibrary(pl); this.log(`${pl.name} shuffles their graveyard (${cards.length} cards) into their library.`); return;
      }
      case 'reanimateTotalMv': {
        // Ancient Brass Dragon (v1.122): any number of creature cards from all graveyards, total mana value at most the roll.
        const cap = ctx.memo?.dieRoll ?? this.lastRoll?.result ?? 0;
        const pool = this.alive.flatMap((q) => q.graveyard).filter((c) => c.def.isCreature && (c.def.cmc || 0) <= cap);
        if (!pool.length) return;
        let picks;
        if (pl.isAI) { picks = []; let left = cap; for (const c of [...pool].sort((a2, b2) => b2.def.cmc - a2.def.cmc)) if ((c.def.cmc || 0) <= left) { picks.push(c); left -= c.def.cmc || 0; } }
        else { picks = await pl.ctrl.chooseCards(this, pl, { title: `Return creature cards with total mana value ${cap} or less`, cards: pool, min: 0, max: pool.length, purpose: 'tutor', source }) || [];
          let tot = 0; picks = picks.filter((c) => (tot += c.def.cmc || 0) <= cap); }
        for (const c of picks) { this.log(`${c.def.name} returns to the battlefield under ${pl.name}'s control.`); await this.moveCard(c, 'battlefield', { controller: pl }); }
        return;
      }
      case 'flashThisTurn': pl.flashTurn = { turn: this.turn, creature: !!e.creature && !(pl.flashTurn?.turn === this.turn && !pl.flashTurn.creature) }; this.log(`${pl.name} may cast ${e.creature ? 'creature ' : ''}spells as though they had flash this turn.`); return;
      case 'discardHandAll': for (const q of this.alive) { const k = q.hand.length; for (const c of [...q.hand]) await this.moveCard(c, 'graveyard'); this.log(`${q.name} discards their hand (${k}).`); } return;
      case 'selfToTop': { if (!source || !['battlefield', 'hand', 'graveyard'].includes(source.zone)) return; await this.moveCard(source, 'library'); const lib = source.owner.library; const i = lib.indexOf(source); if (i >= 0 && i !== lib.length - 1) { lib.splice(i, 1); lib.push(source); } this.log(`${source.def.name} is put on top of its owner's library.`); return; }
      case 'spoilAll': for (const q of players) for (const p of q.battlefield.filter((c) => this.isCreature(c))) p.temp.push({ p: 0, t: 0, base: [e.p, e.t], keywords: ['noabilities'] }); if (players.length) this.log(`Creatures ${players[0].name} controls lose all abilities and are ${e.p}/${e.t} until end of turn.`); return;
      case 'peerAbyss': for (const q of players) { const d = Math.ceil(q.library.length / 2); const l = Math.ceil(Math.max(0, q.life) / 2); await this.draw(q, d); this.loseLife(q, l, source); this.log(`${q.name} draws ${d} and loses ${l} life.`); } return;
      case 'finalParting': {
        const pool = [...pl.library]; if (!pool.length) return;
        const pick = pl.isAI ? [...pool].sort((a2, b2) => (a2.def.isLand - b2.def.isLand) || b2.def.cmc - a2.def.cmc).slice(0, 2)
          : await pl.ctrl.chooseCards(this, pl, { title: 'Final Parting: choose two cards (the first goes to your hand, the second to your graveyard)', cards: pool, min: Math.min(2, pool.length), max: 2, purpose: 'tutor', source });
        if (pick[0]) { await this.moveCard(pick[0], 'hand'); this.log(`${pl.name} puts a card into their hand.`); }
        if (pick[1]) { await this.moveCard(pick[1], 'graveyard'); this.log(`${pl.name} puts ${pick[1].def.name} into their graveyard.`); }
        this.shuffleLibrary(pl); return;
      }
      case 'lookExileTop': {
        const q = players[0] || pl; const top = q.library.slice(-e.n).reverse(); if (!top.length) return;
        const pick = pl.isAI ? (q === pl ? top.filter((c) => c.def.isLand && pl.battlefield.filter((p) => this.isLand(p)).length >= 6) : top.filter((c) => !c.def.isLand))
          : await pl.ctrl.chooseCards(this, pl, { title: `Top ${top.length} of ${q.name}'s library: choose any to exile`, cards: top, min: 0, max: top.length, purpose: 'look', source });
        for (const c of pick) await this.moveCard(c, 'exile');
        this.log(`${pl.name} looks at the top ${top.length} cards of ${q.name}'s library and exiles ${pick.length}.`); return;
      }
      case 'sawInHalf': {
        // Saw in Half (v1.122): if it died, its controller gets two copies with half its power and toughness (rounded up) as base.
        for (const z of ctx.memo?.prev || []) {
          const c = z.perm; if (!c || c.zone === 'battlefield' || !c.def.sf) continue;
          if (!c.isToken && c.zone !== 'graveyard') continue; // it didn't die (exiled instead, indestructible…)
          const sf = { ...c.def.sf, power: String(Math.ceil((z.power || 0) / 2)), toughness: String(Math.ceil((z.toughness || 0) / 2)) };
          if (sf.card_faces) sf.card_faces = sf.card_faces.map((f, i) => (i === 0 ? { ...f, power: sf.power, toughness: sf.toughness } : f));
          for (let i = 0; i < 2; i++) await this.createTokenFromSf(z.controller, sf, null);
          this.log(`${z.controller.name} creates two ${sf.power}/${sf.toughness} copies of ${c.def.name}.`);
        }
        return;
      }
      case 'counterSubjectSpell': {
        const it = this.stack.find((q) => q.kind === 'spell' && q.card === ctx.subject); if (!it) return;
        if (this.uncounterable(it)) { this.log(`${it.card.def.name} can't be countered.`); return; }
        this.stack.splice(this.stack.indexOf(it), 1); it.countered = true; this.log(`${source?.def?.name || 'An ability'} counters ${it.card.def.name}.`, 'big');
        if (!it.isCopy) { it.card.zone = null; this.put(it.card, it.card.owner, 'graveyard'); if (it.card.isCommander) await this.moveCard(it.card, 'command'); }
        return;
      }
      case 'protEverything': if (e.ifCast && !source?.flags?.wasCast) return; pl.protEverything = { turn: this.turn }; this.log(`${pl.name} has protection from everything until their next turn.`, 'big'); return;
      case 'giveSelfToOpponent': {
        if (!source || source.zone !== 'battlefield') return;
        const opps = this.opponents(pl); if (!opps.length) return;
        if (e.target) { const tp = players.find((q) => q !== pl); if (tp) { this.changeControl(source, tp); this.log(`${tp.name} gains control of ${source.def.name}.`); } return; } // v1.132: "Target opponent gains control of ~."
        const to = pl.isAI ? [...opps].sort((x1, x2) => x1.life - x2.life)[0] : (opps.length > 1 && await pl.ctrl.pickPlayer?.(`Which opponent gains control of ${source.def.name}?`, opps)) || opps[0];
        this.changeControl(source, to); this.log(`${to.name} gains control of ${source.def.name}.`); return;
      }
      case 'dauthiPlay': {
        // Dauthi Voidwalker (v1.122): an opponent's exiled card with a void counter — play it this turn for free.
        const pool = this.opponents(pl).flatMap((q) => q.exile).filter((c) => c.flags.voidCounter); if (!pool.length) return;
        const [c] = pl.isAI ? [[...pool].sort((x1, x2) => x2.def.cmc - x1.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Choose an exiled card with a void counter to play this turn for free', cards: pool, min: 1, max: 1, purpose: 'tutor', source });
        if (!c) return;
        Object.assign(c.flags, { playBy: pl, playUntil: 1e9, playOnlyTurn: this.turn, playFree: true }); this.log(`${pl.name} may play ${c.def.name} this turn without paying its mana cost.`); return;
      }
      case 'payLifeDraw': {
        // Necrodominance (v1.122): pay any amount of life, draw that many.
        const mx = Math.max(0, pl.life - 1);
        const k = pl.isAI ? Math.max(0, Math.min(mx, pl.life - 20, 7 - pl.hand.length + 2)) : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, source, mx)) ?? 0));
        if (!k) return; this.loseLife(pl, k, source, true); await this.draw(pl, k); this.log(`${pl.name} pays ${k} life and draws ${k}.`); return;
      }
      case 'yawgWill': pl.yawgTurn = this.turn; this.log(`Until end of turn, ${pl.name} may play lands and cast spells from their graveyard, and cards going there are exiled instead.`, 'big'); return;
      case 'tutorExilePlay': {
        // Praetor's Grasp (an opponent's library) / Hoarding Broodlord (yours) (v1.122): exile a card face down; you may play it while it stays exiled.
        const from = e.opp ? (players[0] || this.opponents(pl)[0]) : pl; if (!from) return;
        const pool = [...from.library]; if (!pool.length) return;
        const [c] = pl.isAI ? [[...pool].sort((x1, x2) => (x1.def.isLand - x2.def.isLand) || x2.def.cmc - x1.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Search ${from === pl ? 'your' : from.name + "'s"} library for a card to exile (you may play it)`, cards: pool, min: 0, max: 1, purpose: 'tutor', source });
        if (c) { await this.moveCard(c, 'exile'); Object.assign(c.flags, { playBy: pl, playUntil: 1e9, faceDown: true }); this.log(`${pl.name} exiles a card face down from ${from === pl ? 'their' : from.name + "'s"} library; they may play it.`); }
        this.shuffleLibrary(from); return;
      }
      case 'beseech': {
        // Beseech the Mirror (v1.122): tutor face down; if bargained, cast it free (mana value 4 or less), otherwise to hand.
        const pool = [...pl.library]; if (!pool.length) return;
        const [c] = pl.isAI ? [[...pool].filter((q) => !q.def.isLand).sort((x1, x2) => (ctx.item?.bargained ? ((x2.def.cmc <= e.mv) - (x1.def.cmc <= e.mv)) : 0) || x2.def.cmc - x1.def.cmc)[0] || pool[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Search your library for a card', cards: pool, min: 1, max: 1, purpose: 'tutor', source });
        if (!c) return; await this.moveCard(c, 'exile'); this.shuffleLibrary(pl);
        if (ctx.item?.bargained && !c.def.isLand && (c.def.cmc || 0) <= e.mv && this.castHasTargets(pl, c) && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Cast ${c.def.name} without paying its mana cost?`, c))) { this.log(`${pl.name} casts ${c.def.name} for free.`); await this.castSpell(pl, c, { free: true }); }
        if (c.zone === 'exile') { await this.moveCard(c, 'hand'); this.log(`${pl.name} puts the exiled card into their hand.`); }
        return;
      }
      case 'imprintFromHand': {
        // Chrome Mox (v1.122): exile a card from your hand, linked to this permanent.
        const ok = (c) => !c.def.isLand && (!/nonartifact/.test(e.filter) || !c.def.types.includes('artifact')) && (!/^[a-z]+$/.test(e.filter) || /^non/.test(e.filter) || this.cardMatchesText(c.def, e.filter));
        const pool = pl.hand.filter((c) => c !== source && ok(c)); if (!pool.length) return;
        const [c] = pl.isAI ? [[...pool].filter((q) => (q.def.colors || []).length).sort((x1, x2) => x2.def.cmc - x1.def.cmc)[0]].filter(Boolean) : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'Imprint'}: exile a card from your hand?`, cards: pool, min: 0, max: 1, purpose: 'exile', source });
        if (!c) return; await this.moveCard(c, 'exile'); c.flags.exiledWith = source?.id; if (source) source.flags.imprinted = c.def; this.log(`${pl.name} exiles ${c.def.name} with ${source?.def?.name || 'imprint'}.`); return;
      }
      case 'selfGainsText': {
        // Urza's Saga (v1.122): "~ gains "<ability>"" — the card is read again with the new ability added (it keeps it).
        if (!source || source.zone !== 'battlefield' || !source.def.sf) return;
        const sf = { ...source.def.sf, oracle_text: `${source.def.sf.oracle_text || ''}\n${e.text}` };
        const nd = makeDef(sf); nd.isTokenDef = source.def.isTokenDef; source.def = nd;
        this.log(`${source.def.name} gains "${e.text}".`); return;
      }
      case 'rainOfFilth': pl.rainTurn = this.turn; this.log(`Until end of turn, ${pl.name}'s lands can be sacrificed for {B}.`); return;
      case 'braids': {
        const TYPES = ['artifact', 'creature', 'enchantment', 'land', 'planeswalker'];
        const typesOf = (q) => TYPES.filter((ty) => q.def.types.includes(ty) || (ty === 'creature' && this.isCreature(q)));
        const mine = pl.battlefield.filter((q) => typesOf(q).length && q !== source);
        if (!mine.length) return;
        const lands = pl.battlefield.filter((q) => this.isLand(q)).length;
        const pick = pl.isAI ? ([...mine].filter((q) => q.isToken || (this.isLand(q) && lands >= 7)).sort((x1, x2) => (x2.isToken - x1.isToken) || (x1.def.cmc || 0) - (x2.def.cmc || 0))[0] || null)
          : (await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name || 'Braids'}: you may sacrifice a permanent`, cards: mine, min: 0, max: 1, purpose: 'sacrifice', source }))[0];
        if (!pick) return;
        const tys = typesOf(pick); await this.sacrifice(pick); this.log(`${pl.name} sacrifices ${pick.def.name}.`);
        for (const o of this.opponents(pl)) {
          const opts = o.battlefield.filter((q) => typesOf(q).some((ty) => tys.includes(ty)));
          const give = !opts.length ? null : o.isAI ? (o.life <= e.life * 2 ? [...opts].sort((x1, x2) => (x2.isToken - x1.isToken) || (x1.def.cmc || 0) - (x2.def.cmc || 0))[0] : opts.find((q) => q.isToken) || null)
            : (await o.ctrl.yesNo(this, o, `Sacrifice a ${tys.join('/')} to avoid losing ${e.life} life (and ${pl.name} drawing)?`, source)) ? (await o.ctrl.chooseCards(this, o, { title: 'Sacrifice a permanent', cards: opts, min: 1, max: 1, purpose: 'sacrifice' }))[0] : null;
          if (give) { await this.sacrifice(give); this.log(`${o.name} sacrifices ${give.def.name}.`); }
          else { this.loseLife(o, e.life, source); await this.draw(pl, 1); this.log(`${o.name} loses ${e.life} life and ${pl.name} draws a card.`); }
        }
        return;
      }
      case 'animateMv': for (const p of perms) { if (p.zone !== 'battlefield') continue; const mv = p.def.cmc || 0; p.flags.animated = true; p.flags.basePTFixed = [mv, mv]; p.flags.animUntil = pl.id; this.log(`${p.def.name} becomes a ${mv}/${mv} artifact creature until ${pl.name}'s next turn.`); } return;
      case 'karnWish': {
        const pool = pl.exile.filter((c) => c.owner === pl && c.def.types.includes('artifact') && !c.flags.faceDown);
        if (!pool.length) { this.log('No face-up artifact cards in exile (there are no cards outside the game here).'); return; }
        const [c] = pl.isAI ? [[...pool].sort((x1, x2) => x2.def.cmc - x1.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Put an artifact card from exile into your hand', cards: pool, min: 0, max: 1, purpose: 'tutor', source });
        if (c) { await this.moveCard(c, 'hand'); this.log(`${pl.name} puts ${c.def.name} into their hand from exile.`); } return;
      }
      case 'outsideGame': this.log('There are no cards outside the game in Commander Realms, so nothing happens.'); return;
      case 'counterIfArtCreature': for (const z of ctx.memo?.prev || []) { const p = z.perm; if (p?.zone === 'battlefield' && p.def.types.includes('artifact') && this.isCreature(p)) { this.addCounters(p, 'p1p1', 1); this.log(`${p.def.name} gets a +1/+1 counter.`); } } return;
      // v1.132: "Mill three cards. You may put a permanent card from among them into your hand." (Something Worth Saving)
      case 'milledToHand': {
        const cands = (ctx.memo?.milled || []).filter((c) => c.zone === 'graveyard' && c.owner === pl && (e.filter === 'permanent' ? (c.def.isPermanentCard || c.def.isLand) : !e.filter || this.cardMatchesText(c.def, e.filter)));
        if (!cands.length) return;
        const [c] = pl.isAI ? [[...cands].sort((x1, x2) => (x2.def.cmc || 0) - (x1.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `You may put a ${e.filter || ''} card from among them into your hand`, cards: cands, min: 0, max: 1, purpose: 'regrow', source });
        if (c) { await this.moveCard(c, 'hand'); this.log(`${pl.name} puts ${c.def.name} into their hand.`); } return; }
      // v1.132: Clash with an opponent — each reveals their top card and keeps it on top or puts it on the bottom; you win with the higher mana value.
      case 'clash': {
        this.lastClashWon = false;
        const opps = this.opponents(pl).filter((q) => !q.lost); if (!opps.length) return;
        const opp = pl.isAI ? opps[Math.floor(this.rng() * opps.length)] : (opps.length > 1 && await pl.ctrl.pickPlayer?.('Clash with which opponent?', opps)) || opps[0];
        const mine = pl.library[pl.library.length - 1]; const theirs = opp.library[opp.library.length - 1];
        const mv = (c) => (c && !c.def.isLand ? c.def.cmc || 0 : 0);
        this.lastClashWon = !!mine && mv(mine) > mv(theirs); this.queueEvent('clashed', { player: pl });
        this.log(`${pl.name} clashes with ${opp.name}: ${mine ? mine.def.name + ` (${mv(mine)})` : 'no card'} vs ${theirs ? theirs.def.name + ` (${mv(theirs)})` : 'no card'} — ${this.lastClashWon ? `${pl.name} wins` : `${pl.name} doesn't win`}.`);
        for (const [q, c] of [[pl, mine], [opp, theirs]]) {
          if (!c) continue;
          const lands = q.battlefield.filter((z) => this.isLand(z)).length;
          const keep = q.isAI ? (c.def.isLand ? lands < 6 : (c.def.cmc || 0) <= Math.max(3, lands)) : await q.ctrl.yesNo(this, q, `Clash: keep ${c.def.name} on top of your library? (No puts it on the bottom)`, c);
          if (!keep) { const i = q.library.indexOf(c); if (i >= 0) { q.library.splice(i, 1); q.library.unshift(c); this.log(`${q.name} puts the revealed card on the bottom.`); } }
        }
        return; }
      // v1.132: Forage — exile three cards from your graveyard or sacrifice a Food.
      case 'forage': {
        this.lastDid = false;
        const foods = pl.battlefield.filter((q) => this.hasSubtype(q, 'food')); const canGy = pl.graveyard.length >= 3;
        if (!foods.length && !canGy) return;
        let useFood = foods.length && !canGy;
        if (foods.length && canGy) useFood = pl.isAI ? false : !(await pl.ctrl.yesNo(this, pl, 'Forage by exiling three cards from your graveyard? (No: sacrifice a Food)', source));
        else if (e.may && !pl.isAI && !(await pl.ctrl.yesNo(this, pl, `Forage (${useFood ? 'sacrifice a Food' : 'exile three cards from your graveyard'})?`, source))) return;
        if (useFood) { const [f] = foods.length > 1 ? await pl.ctrl.chooseCards(this, pl, { title: 'Sacrifice a Food', cards: foods, min: 1, max: 1, purpose: 'sacrifice' }) : foods; if (!f) return; await this.sacrifice(f); }
        else { const picks = await pl.ctrl.chooseCards(this, pl, { title: 'Exile three cards from your graveyard', cards: [...pl.graveyard], min: 3, max: 3, purpose: 'exileGy', source }); if (!picks || picks.length < 3) return; for (const c of picks) await this.moveCard(c, 'exile'); }
        this.log(`${pl.name} forages.`); this.lastDid = true; return; }
      // v1.132: "Lands you control don't untap during your next untap step." (Bontu's Last Reckoning)
      case 'landsNoUntapNext': for (const p of pl.battlefield) if (this.isLand(p)) p.flags.skipUntap = true; this.log(`${pl.name}'s lands don't untap during their next untap step.`); return;
      // v1.132: "~ becomes colorless / blue / the color of your choice until end of turn."
      case 'colorEOT': for (const p of perms) {
        let col = e.color;
        if (col === 'choice') col = await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']);
        p.flags.colorEOT = { turn: this.turn, colors: col ? [col] : [] };
        this.log(`${p.def.name} becomes ${col ? ({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[col] : 'colorless'} until end of turn.`);
      } return;
      case 'setColor': for (const p of perms) { p.flags.colorSet = [e.color]; this.log(`${p.def.name} becomes ${({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[e.color]}.`); } return;
      case 'dmgSubjectCtl': { const sj = ctx.subject; const who = sj?.controller || sj?.owner; if (!who || who.lost) return; const k = e.n === '@subjToughness' ? Math.max(0, sj.zone === 'battlefield' ? this.toughness(sj) : (parseInt(sj.def.toughness, 10) || 0) + (sj.lastCounters?.p1p1 || 0)) : +e.n; if (k > 0) this.dealDamage(source, { kind: 'player', player: who }, k); return; }
      case 'dmgThatPlayerCount': { const who = ctx.player || pl; const k = who.battlefield.filter((p) => this.hasSubtype(p, e.what)).length; if (k > 0) this.dealDamage(source, { kind: 'player', player: who }, k); return; }
      case 'unlessPayDmg': { const cost = parseCost(e.cost); const plan = planPayment(this, pl, cost); if (plan && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Pay ${e.cost.toUpperCase()}? (otherwise ${source?.def?.name} deals ${e.n} damage to you)`, source))) { await executePayment(this, pl, plan); this.log(`${pl.name} pays ${e.cost.toUpperCase()}.`); return; } this.dealDamage(source, { kind: 'player', player: pl }, e.n); return; }
      case 'unlessPayHordes': { const cost = parseCost(e.cost); const plan = planPayment(this, pl, cost); if (plan && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Pay ${e.cost.toUpperCase()} for ${source?.def?.name}?`, source))) { await executePayment(this, pl, plan); return; }
        if (source?.zone === 'battlefield') source.tapped = true; const lands = pl.battlefield.filter((p) => this.isLand(p)); if (!lands.length) return; const opp = this.opponents(pl)[0];
        const [l] = !opp || opp.isAI ? [[...lands].sort((x1, x2) => (x2.def.mana?.length || 0) - (x1.def.mana?.length || 0))[0]] : await opp.ctrl.chooseCards(this, opp, { title: `Choose a land ${pl.name} sacrifices`, cards: lands, min: 1, max: 1, purpose: 'sacrifice' });
        if (l) { this.log(`${pl.name} sacrifices ${l.def.name}.`); await this.sacrifice(l); } return; }
      case 'preventNextYou': pl.preventNext = { turn: this.turn, n: (pl.preventNext?.turn === this.turn ? pl.preventNext.n : 0) + e.n }; this.log(`The next ${e.n} damage to ${pl.name} this turn will be prevented.`); return;
      case 'copShield': (pl.copShields ||= []).push({ turn: this.turn, color: e.color, n: 1 }); if (e.color === 'any') { this.log(`The next damage to ${pl.name} this turn will be prevented.`); return; } this.log(`The next damage from a ${({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[e.color]} source to ${pl.name} this turn will be prevented.`); return;
      case 'lookHand': for (const q of players) this.log(`${pl.name} looks at ${q.name}'s hand: ${q.hand.map((c) => c.def.name).join(', ') || 'empty'}.`); return;
      case 'manaShort': for (const q of players) { for (const p of q.battlefield) if (this.isLand(p)) p.tapped = true; q.pool = []; q.poolR = []; this.log(`${q.name} taps all their lands and loses all unspent mana.`); } return;
      case 'channel': pl.channelTurn = this.turn; this.log(`Until end of turn, ${pl.name} may pay 1 life for {C} any time.`); return;
      case 'animateSelfEOC': if (!source || source.zone !== 'battlefield') return; source.flags.animated = true; source.flags.animatedEOT = true; source.flags.animatedEOC = true; source.temp.push({ base: [e.p, e.t], keywords: [], eoc: true }); this.log(`${source.def.name} becomes a ${e.p}/${e.t} creature until end of combat.`); return;
      case 'skullsporeToken': { const ds = ctx.subjects || (ctx.subject ? [ctx.subject] : []); const k = ds.reduce((t, c) => t + Math.max(0, c.lastPower ?? (parseInt(c.def.power, 10) || 0)), 0);
        await this.createTokenFromSf(pl, { name: 'Fungus Dinosaur', type_line: 'Token Creature — Fungus Dinosaur', colors: ['G'], color_identity: ['G'], power: String(k), toughness: String(k), oracle_text: '', cmc: 0 }); this.log(`${pl.name} creates a ${k}/${k} Fungus Dinosaur.`); return; }
      case 'ifExiledType': { const ex = ctx.memo?.exiled || []; if (ex.some((c) => (e.land ? c.def.isLand : !c.def.isLand))) await this.runEffects(e.effects, { ...ctx, targets: [] }); return; }
      case 'exiledWithToGy': { const pool = this.players.flatMap((q) => q.exile).filter((c) => c.flags.exiledWith === source?.id && (c.def.cmc || 0) === x); if (!pool.length) return;
        const [c] = pl.isAI ? [pool[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Put a card with mana value ${x} into its owner's graveyard`, cards: pool, min: 1, max: 1, purpose: 'target' });
        if (c) { await this.moveCard(c, 'graveyard'); this.log(`${c.def.name} is put into its owner's graveyard.`); } return; }
      case 'etali': { // Etali, Primal Conqueror / Primal Storm (v1.128)
        const got = [];
        for (const q of this.alive) { if (e.untilNonland) { while (q.library.length) { const c = q.library[q.library.length - 1]; await this.moveCard(c, 'exile'); if (!c.def.isLand) { got.push(c); break; } } } else if (q.library.length) { const c = q.library[q.library.length - 1]; await this.moveCard(c, 'exile'); if (!c.def.isLand) got.push(c); } }
        this.log(`Etali exiles ${got.map((c) => c.def.name).join(', ') || 'no nonland cards'}.`);
        const picks = pl.isAI ? [...got].sort((x1, x2) => x2.def.cmc - x1.def.cmc) : await pl.ctrl.chooseCards(this, pl, { title: 'Cast any of these for free', cards: got, min: 0, max: got.length, purpose: 'tutor', source });
        for (const c of picks || []) { if (this.over || c.zone !== 'exile') continue; if (!this.castHasTargets(pl, c)) continue; this.log(`${pl.name} casts ${c.def.name} for free.`); await this.castSpell(pl, c, { free: true }); }
        return; }
      case 'poisonThat': { const who = ctx.that?.lost === false || ctx.that?.battlefield ? ctx.that : null; const k = ctx.amount || 0; if (who && k > 0) { who.poison = (who.poison || 0) + k; this.log(`${who.name} gets ${k} poison (${who.poison}).`); } return; }
      case 'ghaltaToken': { const atk = (this.combat?.attackers || []).filter((a) => a.attacker !== source && a.attacker.controller === pl); const k = Math.max(0, ...atk.map((a) => this.power(a.attacker)));
        const t = await this.createTokenFromSf(pl, { name: 'Dinosaur', type_line: 'Token Creature — Dinosaur', colors: ['G'], color_identity: ['G'], power: String(k), toughness: String(k), oracle_text: 'Trample', keywords: ['Trample'], cmc: 0 });
        const tok = t || pl.battlefield[pl.battlefield.length - 1]; if (tok && this.combat) { tok.tapped = true; this.combat.attackers.push({ attacker: tok, defender: atk[0]?.defender || this.opponents(pl)[0], pw: null, blockers: [] }); }
        this.log(`${pl.name} creates a tapped and attacking ${k}/${k} Dinosaur with trample.`); return; }
      case 'putFromHandAny': { const pool = pl.hand.filter((c) => this.cardMatchesText(c.def, e.filter)); if (!pool.length) return;
        const picks = pl.isAI ? pool : await pl.ctrl.chooseCards(this, pl, { title: `Put any number of ${e.filter} cards onto the battlefield`, cards: pool, min: 0, max: pool.length, purpose: 'tutor', source });
        for (const c of picks || []) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); } return; }
      case 'dmgSubject': { const sj = ctx.subject; if (!sj || sj.zone !== 'battlefield') return; const d = this.dealDamage(source, { kind: 'perm', perm: sj }, e.n); if (ctx.memo) ctx.memo.dealtTo = d > 0 ? sj : null; return; }
      case 'pumpIfSubjectSub': { const sj = ctx.memo?.dealtTo; if (sj && this.hasSubtype(sj, e.sub) && source?.zone === 'battlefield') { source.temp.push({ p: +e.p, t: +e.t }); this.log(`${source.def.name} gets ${e.p}/${e.t} until end of turn.`); } return; }
      case 'becomeCopyKeep': { const t = perms[0]; if (!t || !source || source.zone !== 'battlefield' || !t.def.sf) return; const keep = source.def; const own = (keep.triggers || []).filter((tr) => tr.on?.some((o) => o.event === 'attacks' && o.self));
        const nd = makeDef({ ...t.def.sf }); nd.name = keep.name; nd.triggers = [...nd.triggers, ...own]; source.def = nd; this.log(`${keep.name} becomes a copy of ${t.def.name} (keeping its name and this ability).`); return; }
      case 'tokenCopySelfArtifact': { if (!source || source.isToken || !source.def.sf) return; const sf = { ...source.def.sf, type_line: /artifact/i.test(source.def.sf.type_line || '') ? source.def.sf.type_line : 'Artifact ' + (source.def.sf.type_line || '') }; await this.createTokenFromSf(pl, sf); this.log(`${pl.name} creates a token copy of ${source.def.name} (an artifact too).`); return; }
      case 'ifCastFromHand': if (source?.flags?.castFromHand) await this.runEffects(e.effects, { ...ctx, targets: [] }); return;
      case 'subjectDealsAmount': { const sj = ctx.subject; const k = ctx.amount || 0; if (!sj || k <= 0) return; for (const t of perms) if (!this.hasSubtype(t, e.notSub)) this.dealDamage(sj, { kind: 'perm', perm: t }, k); for (const q of players) this.dealDamage(sj, { kind: 'player', player: q }, k); return; }
      case 'rubble': { const sub = source?.flags?.chosenType; const pool = pl.graveyard.filter((c) => c.def.isCreature && (!sub || (c.def.subtypes || []).includes(sub))); if (!pool.length) return;
        const [c] = pl.isAI ? [[...pool].sort((x1, x2) => x2.def.cmc - x1.def.cmc)[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Return a creature card with a finality counter', cards: pool, min: 1, max: 1, purpose: 'tutor', source });
        if (c) { await this.moveCard(c, 'battlefield', { controller: pl }); c.counters.finality = 1; this.log(`${c.def.name} returns with a finality counter.`); } return; }
      case 'wallify': for (const o of this.opponents(pl)) { const opts = o.battlefield.filter((q) => q.def.types.includes('artifact') && !this.isCreature(q)); if (!opts.length) continue;
          const [t] = pl.isAI ? [[...opts].sort((x1, x2) => (x2.def.cmc || 0) - (x1.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Up to one noncreature artifact ${o.name} controls becomes a 0/4 Wall`, cards: opts, min: 0, max: 1, purpose: 'target' });
          if (t) { t.flags.animated = true; t.flags.basePTFixed = [0, 4]; (t.flags.addSubtypes ||= []).push('wall'); t.flags.wallWhile = { src: source.id, ctl: pl }; this.log(`${t.def.name} becomes a 0/4 Wall with defender.`); } } return;
      case 'ignition': { const c = perms[0]; if (!c || c.zone !== 'battlefield') return; const k = this.power(c); if (k <= 0) return; for (const q of this.allPerms().filter((z) => z !== c && this.isCreature(z))) this.dealDamage(c, { kind: 'perm', perm: q }, k); for (const o of this.opponents(pl)) this.dealDamage(c, { kind: 'player', player: o }, k); return; }
      case 'dmgCtxPlayer': { const who = ctx.player || pl; if (!who.lost) this.dealDamage(source, { kind: 'player', player: who }, e.n); return; }
      case 'timetwister': if (e.who === 'you') { for (const c of [...pl.hand, ...pl.graveyard]) await this.moveCard(c, 'library'); this.shuffleLibrary(pl); this.log(`${pl.name} shuffles their hand and graveyard into their library and draws ${n}.`); await this.draw(pl, n); return; } // v1.163: Midnight Clock
        for (const q of this.alive) { for (const c of [...q.hand, ...q.graveyard]) await this.moveCard(c, 'library'); this.shuffleLibrary(q); await this.draw(q, 7); } this.log('Each player shuffles their hand and graveyard into their library and draws seven cards.', 'big'); return;
      case 'lordPit': { const opts = pl.battlefield.filter((q) => this.isCreature(q) && q !== source); if (!opts.length) { this.dealDamage(source, { kind: 'player', player: pl }, e.n); return; }
        const [c] = pl.isAI ? [[...opts].sort((x1, x2) => (x2.isToken - x1.isToken) || this.power(x1) - this.power(x2))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `${source?.def?.name}: sacrifice a creature`, cards: opts, min: 1, max: 1, purpose: 'sacrifice' });
        if (c) await this.sacrifice(c); return; }
      case 'exileIfDiesTurn': for (const z of ctx.memo?.prev || []) if (z.perm?.zone === 'battlefield') z.perm.flags.exileIfDiesTurn = this.turn; return;
      case 'whelp': if (!source) return; source.flags.whelpN = source.flags.whelpTurn === this.turn ? (source.flags.whelpN || 0) + 1 : 1; source.flags.whelpTurn = this.turn; if (source.flags.whelpN >= 4 && source.zone === 'battlefield') { source.flags.atEnd = 'sacrifice'; this.log(`${source.def.name} will be sacrificed at the end step.`); } return;
      case 'powerSurge': { const who = ctx.player || pl; const k = who.untappedAtStart ?? 0; if (k > 0) this.dealDamage(source, { kind: 'player', player: who }, k); return; }
      case 'natSelect': { const q = players[0] || pl; const top = q.library.slice(-(e.n ? this.num(e.n, x) : 3)).reverse(); if (!top.length) return; // v1.132: any number, and without the shuffle option (Architects of Will)
        const good = (c) => (c.def.isLand ? 0 : 1) * 10 + (c.def.cmc || 0);
        if (pl.isAI) { if (!e.noShuffle && q !== pl && top.some((c) => !c.def.isLand)) { this.shuffleLibrary(q); this.log(`${pl.name} has ${q.name} shuffle.`); return; } const order = [...top].sort((x1, x2) => (q === pl ? good(x1) - good(x2) : good(x2) - good(x1))); q.library.splice(q.library.length - top.length, top.length, ...order); }
        else { const order = await pl.ctrl.chooseCards(this, pl, { title: `Top of ${q.name}'s library: pick the cards in order, top card first`, cards: top, min: top.length, max: top.length, purpose: 'look' }); q.library.splice(q.library.length - top.length, top.length, ...[...order].reverse()); }
        this.log(`${pl.name} looks at the top three cards of ${q.name}'s library and puts them back.`); return; }
      case 'forcefield': pl.forcefield = { turn: this.turn, n: (pl.forcefield?.turn === this.turn ? pl.forcefield.n : 0) + 1 }; this.log(`The next combat damage to ${pl.name} from an unblocked creature this turn is reduced to 1.`); return;
      case 'earthbind': { const c = source?.attachedTo; if (!c || c.zone !== 'battlefield' || !this.hasKw(c, 'flying')) return; this.dealDamage(source, { kind: 'perm', perm: c }, 2); if (c.zone === 'battlefield') { c.flags.losesFlyingFrom = source.id; this.log(`${c.def.name} loses flying.`); } return; }
      case 'kudzu': { const land = ctx.subject; if (!land || land.zone !== 'battlefield') return; const ctl = land.controller; await this.destroy(land);
        const others = this.allPerms().filter((q) => this.isLand(q) && q.zone === 'battlefield'); if (!others.length || !source || source.zone !== 'battlefield') return;
        const [to] = ctl.isAI ? [others.find((q) => !ctl.battlefield.includes(q)) || others[0]] : await ctl.ctrl.chooseCards(this, ctl, { title: 'Attach Kudzu to a land', cards: others, min: 1, max: 1, purpose: 'target' });
        if (to) { source.attachedTo = to; this.log(`Kudzu moves to ${to.def.name}.`); } return; }
      case 'pumpEither': {
        // Pemmin's Aura (v1.121): pick one of two boosts. The AI takes the first unless it would kill the creature.
        const cr = e.self ? source : source?.attachedTo; if (!cr || cr.zone !== 'battlefield') return; // v1.132: "~ gets +1/-1 or -1/+1" (Brightling)
        const okA = this.toughness(cr) + +e.a[1] - (cr.damage || 0) > 0;
        const first = pl.isAI ? okA : await pl.ctrl.yesNo(this, pl, `${cr.def.name}: ${e.a.join('/')}? (No gives ${e.b.join('/')})`, cr);
        const [p2, t2] = first ? e.a : e.b;
        return this.runEffect({ type: 'pump', p: p2, t: t2, keywords: [], who: e.self ? 'self' : 'attached' }, ctx);
      }
      case 'transformAll': {
        // Moonmist (v1.121): every double-faced permanent of that type turns over; other cards are left alone.
        const who = e.yours ? [pl] : this.alive;
        const list = who.flatMap((q) => q.battlefield.filter((p) => this.hasSubtype(p, e.subtype) && (p.frontDef || ['transform', 'double_faced_token'].includes(p.def.sf?.layout))));
        if (!list.length) { this.log(`No double-faced ${e.subtype}s to transform.`); return; }
        for (const p of list) await this.runEffects([{ type: 'transformSelf' }], { source: p, controller: p.controller, targets: [] });
        return;
      }
      case 'redirectNextSelf': { // v1.144 (nightly): en-Kor — the next N damage to this creature this turn goes to the target creature instead
        const to = perms[0]; if (!source || source.zone !== 'battlefield' || !to) return;
        (source.flags.redirNext ||= []).push({ turn: this.turn, n: e.n, id: to.id });
        this.log(`The next ${e.n} damage to ${source.def.name} this turn will be dealt to ${to.def.name} instead.`); return;
      }
      case 'sacOrDiscard': { // v1.144 (nightly): "You may sacrifice an artifact or discard a card." (Contract Hero)
        this.lastDid = false;
        const arts = pl.battlefield.filter((c) => (e.group ? this.matchesFilter(c, e.group, pl, source) : this.cardMatchesText(c.def, e.filter)));
        let pick = null;
        if (pl.isAI) pick = arts.find((c) => c.isToken) || (pl.hand.length >= 3 ? [...pl.hand].sort((a, b) => (b.def.types.includes('land') - a.def.types.includes('land')) || (a.def.cmc || 0) - (b.def.cmc || 0))[0] : null);
        else if (arts.length || pl.hand.length) pick = (await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice ${/^[aeiou]/.test(e.filter) ? 'an' : 'a'} ${e.filter} (on the battlefield) or discard a card (from your hand) — or choose nothing`, cards: [...arts, ...pl.hand], min: 0, max: 1, purpose: 'sacrifice' }))?.[0] || null;
        if (!pick) return;
        if (pick.zone === 'battlefield') { this.log(`${pl.name} sacrifices ${pick.def.name}.`); await this.sacrifice(pick); } else { this.log(`${pl.name} discards ${pick.def.name}.`); await this.moveCard(pick, 'graveyard'); }
        this.lastDid = true; return;
      }
      case 'exert': { // v1.144 (nightly): Exert — it won't untap during your next untap step ("When you do, …" follows)
        this.lastDid = false; const c = source; if (!c || c.zone !== 'battlefield') return;
        c.flags.skipUntap = true; c.flags.exertedTurn = this.turn; this.lastDid = true;
        if (ctx.memo) ctx.memo.prev = [{ perm: c, controller: c.controller, power: this.isCreature(c) ? this.power(c) : 0 }];
        this.log(`${pl.name} exerts ${c.def.name}.`); return;
      }
      case 'flipSelf': { // v1.144 (nightly): Kamigawa flip cards turn 180° once and stay flipped
        const c = source; if (!c || c.zone !== 'battlefield' || c.frontDef || (c.def.sf?.layout !== 'flip')) return;
        if (e.may && !(pl.isAI || await pl.ctrl.yesNo(this, pl, `Flip ${c.def.name}?`, c))) return;
        const back = this.backFaceDef(c); if (!back) return;
        const front = c.def; c.def = back; c.frontDef = front; this.log(`${front.name} flips into ${back.name}.`, 'big');
        return;
      }
      case 'transformSelf': {
        if (source?.def?.subtypes.includes('incubator') || source?.def?.name === 'Incubator') {
          const d = makeDef({ ...PHYREXIAN, oracle_id: 'token:phyrexian', cmc: 0, color_identity: [] }); d.isTokenDef = true;
          source.def = d; this.log(`The Incubator becomes a ${this.power(source)}/${this.toughness(source)} Phyrexian.`);
          return;
        }
        // A double-faced permanent turns over in place: same object, counters, damage, tapped state and attachments
        // stay; transforming the back face turns it front side up again.
        const c = source; if (!c || c.zone !== 'battlefield') return;
        if (c.frontDef) { const back = c.def; c.def = c.frontDef; delete c.frontDef; this.log(`${back.name} transforms into ${c.def.name}.`, 'big'); return; }
        const back = this.backFaceDef(c);
        if (!back) return this.assist(pl, source, ['Transform this card.']);
        const front = c.def; c.def = back; c.frontDef = front;
        this.log(`${front.name} transforms into ${back.name}.`, 'big');
        return;
      }
      case 'amass': {
        const sub = e.sub.replace(/s$/, '');
        let army = pl.battlefield.find((p) => p.def.subtypes.includes('army'));
        if (!army) army = await this.createToken(pl, { name: `${sub[0].toUpperCase() + sub.slice(1)} Army`, p: '0', t: '0', colors: ['B'], subtypes: [sub, 'army'], keywords: [] }, x, source);
        this.addCounters(army, 'p1p1', n);
        this.log(`${pl.name} amasses ${n} (${army.def.name} is ${this.power(army)}/${this.toughness(army)}).`);
        return;
      }
      case 'levelUp': {
        if (!source || source.zone !== 'battlefield' || !source.def.isClass) return;
        source.flags.level = e.to;
        source.def = this.classDef(source.def, e.to);
        this.log(`${source.def.name} reaches level ${e.to}.`);
        return;
      }
      case 'goad': {
        const list = e.ofThat ? (ctx.that?.battlefield || []).filter((p) => this.isCreature(p)) : e.all ? this.opponents(pl).flatMap((o) => o.battlefield.filter((p) => this.isCreature(p))) : perms;
        for (const p of list) { p.goadedBy = pl.id; this.log(`${p.def.name} is goaded: it must attack, and not ${pl.name}, if able.`); }
        return;
      }
      case 'copySpell': {
        let items = [];
        if (e.who === 'subject') items = this.stack.filter((s) => s.kind === 'spell' && s.card === ctx.subject);
        else {
          const cands = this.stack.filter((s) => s.kind === 'spell' && s !== ctx.item && !s.isCopy && (!e.mine || s.controller === pl) && (e.maxCmc == null || (s.card.def.cmc || 0) <= e.maxCmc) && (s.card.def.isInstant || s.card.def.isSorcery || /instant|sorcery/.test(s.card.def.typeLine || '')) && (!e.filter || e.filter.split(' or ').some((f) => (s.card.def.typeLine || '').toLowerCase().includes(f))));
          if (!cands.length) return;
          const pick = pl.isAI ? cands.find((s) => s.controller === pl) || cands[0] : (await pl.ctrl.chooseCards(this, pl, { title: 'Copy which spell?', cards: cands.map((s) => s.card), min: 1, max: 1 }))[0];
          items = cands.filter((s) => s.card === pick);
        }
        if (e.xCount && !n) return; // v1.160: Thousand-Year Storm — no other spells yet, no copies
        for (const it of items) for (let i = 0; i < Math.max(1, n || 1); i++) {
          const copyCard = { ...it.card, id: uid('c'), isCopy: true };
          const tk = e.atToken ? (ctx.memo?.created || []).filter((q) => q.zone === 'battlefield').pop() : null; if (e.atToken && !tk) continue; // v1.168: Frontline Heroism
          const chosen = tk ? { ...it.chosen, targets: it.chosen.targets.map((ts) => (ts || []).map((z) => (z?.kind === 'perm' ? { kind: 'perm', perm: tk } : z))) } : await this.chooseForEffects(pl, it.chosen.effects, copyCard, it.x);
          if (!chosen) continue;
          this.stack.push({ id: uid('s'), kind: 'spell', card: copyCard, controller: pl, x: it.x, chosen, isCopy: true }); this.queueEvent('copySpell', { player: pl, subject: copyCard });
          this.log(`${pl.name} copies ${it.card.def.name}.`);
        }
        return;
      }
      case 'shuffleSelf': if (ctx.item) ctx.item.shuffleBack = true; return;
      case 'returnSelfGy': {
        if (source?.zone !== 'graveyard') return;
        if (e.dest === 'hand') { this.remove(source); this.put(source, source.owner, 'hand'); this.log(`${source.def.name} returns to ${source.owner.name}'s hand.`); }
        else { await this.moveCard(source, 'battlefield', { controller: source.owner, tapped: e.tapped }); if (e.tapped) source.tapped = true; if (e.p1p1) this.addCounters(source, 'p1p1', e.p1p1); this.log(`${source.def.name} returns to the battlefield.`); }
        return;
      }
      case 'freeCast': {
        const max = e.max === 'x' ? x : e.max === '@amount' ? ctx.amount || 0 /* v1.154: Buster Sword */ : +e.max;
        const cands = pl.hand.filter((c) => !c.def.isLand && c.def.cmc <= max && (!e.filter || this.cardMatchesText(c.def, e.filter)));
        if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: max >= 99 ? `Cast ${e.filter ? `a ${e.filter}` : 'a'} spell for free` : `Cast a spell with mana value ${max} or less for free`, cards: cands, min: 0, max: 1, purpose: 'tutor' });
        if (c) { this.log(`${pl.name} casts ${c.def.name} for free.`); await this.castSpell(pl, c, { free: true }); }
        return;
      }
      case 'sacThenReanimate': {
        const k = this.num(e.n, x);
        const gy = pl.graveyard.filter((c) => c.def.isCreature);
        const picked = gy.length ? await pl.ctrl.chooseCards(this, pl, { title: `Choose up to ${k} creature cards in your graveyard`, cards: gy, min: Math.min(k, gy.length), max: Math.min(k, gy.length), purpose: 'reanimate' }) : [];
        const mine = pl.battlefield.filter((p) => this.isCreature(p));
        if (!mine.length) { this.log(`${pl.name} has no creature to sacrifice.`); return; }
        const [sac] = await pl.ctrl.chooseCards(this, pl, { title: 'Sacrifice a creature', cards: mine, min: 1, max: 1, purpose: 'sacrifice' });
        if (!sac) return;
        await this.sacrifice(sac);
        for (const c of picked || []) if (c.zone === 'graveyard') { await this.moveCard(c, 'battlefield', { controller: pl, tapped: e.tapped }); if (e.tapped && c.zone === 'battlefield') c.tapped = true; }
        if (picked?.length) this.log(`${pl.name} returns ${picked.map((c) => c.def.name).join(' and ')} to the battlefield${e.tapped ? ' tapped' : ''}.`);
        return;
      }
      case 'revealCastShared': {
        const c = pl.library[pl.library.length - 1]; if (!c) return;
        this.log(`${pl.name} reveals ${c.def.name} (${source?.def?.name || 'top card'}).`);
        const ok = c.def.isCreature && pl.battlefield.some((q) => this.isCreature(q) && this.sharesCreatureType(c, q));
        pl.library.pop();
        if (ok && (!c.def.spell || this.castHasTargets(pl, c)) && (await pl.ctrl.yesNo(this, pl, `${source?.def?.name || 'Reveal'}: cast ${c.def.name} without paying its mana cost?`, c))) {
          c.zone = 'exile'; c.zoneOwner = pl; pl.exile.push(c);
          if (await this.castSpell(pl, c, { free: true })) return;
          if (c.zone === 'exile') this.remove(c);
        }
        c.zone = 'library'; pl.library.unshift(c); this.log(`${c.def.name} goes to the bottom of ${pl.name}'s library.`);
        return;
      }
      case 'noMaxHandGame': pl.noMaxHand = true; this.log(`${pl.name} has no maximum hand size for the rest of the game.`); return;
      case 'fog': if (e.except?.length) { this.fogExcept = { turn: this.turn, subtypes: e.except }; this.log(`Combat damage from creatures other than ${e.except.map((x) => x[0].toUpperCase() + x.slice(1) + 's').join(' and ')} will be prevented this turn.`); return; }
        if (e.creatures) { this.fogCreaturesTurn = this.turn; this.log('All damage creatures would deal this turn will be prevented.'); } this.fogTurn = this.turn; if (!e.creatures) this.log('All combat damage this turn will be prevented.'); return;
      case 'pumpOpp': for (const o of this.opponents(pl)) for (const p of o.battlefield) if (this.isCreature(p)) p.temp.push({ p: this.signed(e.p, x), t: this.signed(e.t, x) }); return;
      case 'bolster': {
        const mine = pl.battlefield.filter((p) => this.isCreature(p)); if (!mine.length) return;
        const low = Math.min(...mine.map((p) => this.toughness(p))); const c = mine.find((p) => this.toughness(p) === low);
        this.addCounters(c, 'p1p1', this.num(e.n, x)); this.log(`${pl.name} bolsters ${c.def.name}.`); return;
      }
      case 'connive': {
        const list = e.who === 'self' ? [source] : e.who === 'convoked' ? this.allPerms().filter((q) => (source?.flags?.convokedBy || []).includes(q.id)) : e.who === 'subject' ? [(ctx.memo?.prev || [])[0]?.perm || ctx.subject] : perms;
        for (const c of list.filter((p) => p?.zone === 'battlefield')) {
          await this.draw(c.controller, 1);
          const [d] = await c.controller.ctrl.chooseCards(this, c.controller, { title: 'Connive: discard a card', cards: c.controller.hand, min: Math.min(1, c.controller.hand.length), max: 1, purpose: 'discard' });
          if (d) { await this.moveCard(d, 'graveyard'); if (!d.def.isLand) this.addCounters(c, 'p1p1', 1); }
          this.log(`${c.def.name} connives.`); this.queueEvent('connived', { subject: c, player: c.controller });
        }
        return;
      }
      case 'discover': { const lim = this.num(e.n, x); const hit = await this.cascade(pl, source || { def: { name: 'Discover', cmc: 0 } }, lim, true); if (e.diffTreasure && hit && (hit.def.cmc || 0) < lim) await this.runEffect({ type: 'token', n: lim - (hit.def.cmc || 0), kind: 'treasure', name: 'Treasure', tapped: true }, ctx); return; } // v1.162: Hit the Mother Lode
      case 'multCounters': {
        const list = e.who === 'self' ? [source].filter((p) => p?.zone === 'battlefield') : e.who === 'allYours' ? pl.battlefield.filter((p) => this.isCreature(p)) : perms;
        for (const p of list) for (const k of Object.keys(p.counters)) {
          if (e.kind !== 'all' && k !== e.kind) continue;
          const add = (p.counters[k] || 0) * (e.mult - 1); if (add <= 0) continue;
          if (k === 'p1p1') this.addCounters(p, 'p1p1', add); else p.counters[k] += add;
        }
        return;
      }
      case 'sacOwn': {
        this.lastDid = false;
        let cands = e.group ? pl.battlefield.filter((c) => c !== (e.other ? source : null) && this.matchesFilter(c, e.group, pl, source) && (e.group.types.includes('creature') ? this.isCreature(c) : true)) : pl.battlefield.filter((c) => (e.filter === 'artifact or creature' ? (this.isCreature(c) || c.def.types.includes('artifact')) && !(e.other && c === source) : e.filter === 'creature or land' ? this.isCreature(c) || this.isLand(c) : e.filter === 'creature' ? this.isCreature(c) : e.filter === 'permanent' ? true : e.filter === 'nonland permanent' ? !this.isLand(c) : c.def.types.includes(e.filter)));
        if (e.other) cands = cands.filter((c) => c !== source);
        cands = cands.filter((c) => !this.cantSac(c));
        if (!cands.length) return;
        if (e.count > 1) { // v1.113: "Sacrifice two lands" (Lotus Field)
          const k = Math.min(e.count, cands.length);
          const picks = k === cands.length ? cands.slice() : await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice ${k} ${e.filter}s`, cards: cands, min: k, max: k, purpose: 'sacrifice' });
          for (const c of picks || []) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); }
          this.lastDid = (picks || []).length === e.count; return;
        }
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Sacrifice a ${e.filter}`, cards: cands, min: 1, max: 1, purpose: 'sacrifice' });
        if (c) { this.memoSac(ctx.memo, c); this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); this.lastDid = true; }
        return;
      }
      // "You may exile a creature card from your graveyard. If you do, …" (Masked Vandal): all N or nothing.
      case 'exileOwnGy': {
        this.lastDid = false;
        const k = Math.max(1, n);
        const cands = pl.graveyard.filter((c) => !e.filter || this.cardMatchesText(c.def, e.filter));
        if (cands.length < k) return;
        const picks = e.random ? shuffle([...cands], this.rng).slice(0, k) /* v1.164: "at random" */ : await pl.ctrl.chooseCards(this, pl, { title: `Exile ${k === 1 ? 'a' : k} ${e.filter ? e.filter + ' ' : ''}card${k === 1 ? '' : 's'} from your graveyard`, cards: cands, min: k, max: k, purpose: 'exileGy', source });
        if (!picks || picks.length < k) return;
        for (const c of picks) { await this.moveCard(c, 'exile'); if (ctx.memo && c.zone === 'exile') (ctx.memo.exiled ||= []).push(c); }
        this.log(`${pl.name} exiles ${picks.map((c) => c.def.name).join(', ')} from their graveyard.`);
        this.lastDid = true;
        return;
      }
      case 'manifest': {
        const owners = e.forPrev ? ((ctx.memo?.prev || []).length || !ctx.subject?.controller ? ctx.memo?.prev || [] : [{ controller: ctx.subject.controller }] /* v1.154: Genesis Chamber */).map((q) => q.controller).filter((q) => !q.lost) : e.forWho === 'target' ? players : e.forWho === 'eachOpponent' ? this.opponents(pl) : e.forWho === 'that' ? [ctx.that].filter((q) => q && !q.lost) : [pl];
        const times = e.n != null ? n : 1;
        for (const o of owners) for (let i = 0; i < times; i++) {
          const top = o.library.pop(); if (!top) continue;
          await this.manifestCard(o, top);
          this.log(`${o.name} manifests the top card of their library (a face-down 2/2).`);
        }
        return;
      }
      case 'topToHandIf': {
        const top = pl.library[pl.library.length - 1]; if (!top) return;
        const ok = this.cardMatchesText(top.def, e.filter) && (!e.chosen || (source?.flags?.chosenType && top.def.subtypes.includes(source.flags.chosenType)));
        this.log(`${pl.name} reveals ${top.def.name}${ok ? (e.toBattlefield ? ' and puts it onto the battlefield' : ' and puts it into their hand') : ''}.`);
        if (ok && e.toBattlefield) { await this.moveCard(top, 'battlefield', { controller: pl }); if (e.tapped) top.tapped = true; } else if (ok) { this.remove(top); this.put(top, pl, 'hand'); }
        else if (e.elseHand) { this.remove(top); this.put(top, pl, 'hand'); this.log(`${pl.name} puts ${top.def.name} into their hand.`); } // v1.150: Risen Reef
        else if (e.elseGy && (e.elseGy !== 'may' || pl.isAI || await pl.ctrl.yesNo(this, pl, `Put ${top.def.name} into your graveyard? (No: it stays on top of your library.)`, top))) { await this.moveCard(top, 'graveyard'); this.log(`${top.def.name} goes to ${pl.name}'s graveyard.`); } // v1.131
        return;
      }
      case 'chooseType': { ctx.memo.chosenType = await this.pickCreatureType(pl, source); if (source?.flags) source.flags.chosenType = ctx.memo.chosenType; this.log(`${pl.name} chooses ${ctx.memo.chosenType}.`); return; }
      case 'pumpChosen': { const ty = ctx.memo?.chosenType || this.favouriteType(pl); for (const p of (e.all ? this.allPerms() : pl.battlefield)) if (this.isCreature(p) && (this.hasSubtype(p, ty))) p.temp.push({ p: this.signed(e.p, x), t: this.signed(e.t, x), keywords: e.keywords }); return; }
      case 'populate': {
        const toks = pl.battlefield.filter((p) => p.isToken && this.isCreature(p) && p.def.sf);
        if (!toks.length) return;
        const [pick] = pl.isAI ? [maxBy(toks, (p) => this.power(p) + this.toughness(p))] : await pl.ctrl.chooseCards(this, pl, { title: 'Populate: choose a creature token to copy', cards: toks, min: 1, max: 1, purpose: 'copy' });
        if (!pick) return;
        const k = this.tokenCount(pl, {}, 1);
        for (let i = 0; i < k; i++) await this.createTokenFromSf(pl, pick.def.sf, pick.def);
        return;
      }
      case 'explore': {
        const list = (e.who === 'self' ? [source] : e.who === 'subject' ? [ctx.subject] : perms).filter((p) => p?.zone === 'battlefield');
        const twice = (p) => 2 ** p.controller.battlefield.filter((q) => q.def.statics.some((st) => st.kind === 'exploreTwice')).length; // v1.171: Topography Tracker
        for (const p of list.flatMap((q) => Array(twice(q)).fill(q))) {
          if (p.zone !== 'battlefield') continue;
          const top = pl.library[pl.library.length - 1]; this.queueEvent('explored', { subject: p, player: p.controller, land: !!top?.def.isLand, ...(top ? {} : { land: null }) }); // v1.158
          if (!top) { this.addCounters(p, 'p1p1', 1); continue; } // v1.171: nothing revealed — it still gets the counter (701.44a)
          if (top.def.isLand) { this.remove(top); this.put(top, pl, 'hand'); this.log(`${p.def.name} explores: reveals ${top.def.name} and puts it into ${pl.name}'s hand.`); continue; }
          this.addCounters(p, 'p1p1', 1);
          const lands = pl.battlefield.filter((c) => this.isLand(c)).length;
          const toGy = pl.isAI ? lands >= 6 && top.def.cmc <= 2 : await pl.ctrl.yesNo(this, pl, `${p.def.name} explores: you revealed ${top.def.name}. Put it into your graveyard? (No = keep it on top)`, top);
          if (toGy) { this.remove(top); this.put(top, pl, 'graveyard'); }
          this.log(`${p.def.name} explores: reveals ${top.def.name}${toGy ? ' (to graveyard)' : ''} and gets a +1/+1 counter.`);
        }
        return;
      }
      // v1.113: "Sacrifice ~ unless you pay {G}{G}" (Krosan Cloudscraper, Sunken City): pay if you can and want to, or sacrifice it.
      case 'sacUnlessPay': {
        if (source?.zone !== 'battlefield') return;
        const cost = parseCost(e.cost);
        const plan = planPayment(this, pl, cost, 0, 0, { artifact: true });
        if (plan && (await pl.ctrl.yesNo(this, pl, `${source.def.name}: pay ${e.cost}? If you don't, it's sacrificed.`, source))) { await executePayment(this, pl, plan); this.log(`${pl.name} pays ${e.cost} for ${source.def.name}.`); return; }
        this.log(`${pl.name} sacrifices ${source.def.name}.`); await this.sacrifice(source);
        return;
      }
      case 'payOrStop': {
        const cost = parseCost(e.cost);
        if (cost.X && !e.xCount) { // v1.162: "you may pay {X}. When you do, … X …" — X is chosen now (it was always 0)
          const mx = Math.min(maxX(this, pl, cost), e.xMax ? this.countFor(pl, e.xMax, source) : Infinity); if (!mx) return 'stop'; const k = pl.isAI ? mx : Math.max(0, Math.min(mx, (await pl.ctrl.chooseX(this, pl, source, mx)) ?? 0)); if (!k) return 'stop';
          await executePayment(this, pl, planPayment(this, pl, cost, k, 0, { artifact: true }), k); this.log(`${pl.name} pays X = ${k}${source?.def ? ` for ${source.def.name}` : ''}.`); if (ctx.memo) ctx.memo.paidX = k; return;
        }
        const plan = planPayment(this, pl, cost, 0, 0, { artifact: true });
        if (!plan || (e.life && pl.life <= e.life)) return 'stop';
        if (!(await pl.ctrl.yesNo(this, pl, `${source?.def?.name || 'Effect'}: pay ${e.cost}${e.life ? ` and ${e.life} life` : ''}?`, source))) return 'stop';
        if (e.life) this.loseLife(pl, e.life, source, true);
        await executePayment(this, pl, planPayment(this, pl, cost, 0, 0, { artifact: true }));
        return;
      }
      case 'monstrosity': {
        if (!source || source.flags.monstrous || source.zone !== 'battlefield') return;
        source.flags.monstrous = true; this.addCounters(source, 'p1p1', n); this.log(`${source.def.name} becomes monstrous.`); this.queueEvent('becameMonstrous', { subject: source, player: source.controller, amount: n, x: n });
        return;
      }
      case 'adapt': { if (source?.zone === 'battlefield' && !source.counters.p1p1) this.addCounters(source, 'p1p1', n); return; }
      case 'brainstorm': {
        await this.draw(pl, this.num(e.draw, x));
        const k = Math.min(this.num(e.put, x), pl.hand.length);
        const back = await pl.ctrl.chooseCards(this, pl, { title: `Put ${k} card${k > 1 ? 's' : ''} from your hand on top of your library`, cards: pl.hand, min: k, max: k, purpose: 'discard' });
        for (const c of back) { this.remove(c); this.put(c, pl, 'library', !e.bottom); }
        this.log(`${pl.name} puts ${back.length} card${back.length === 1 ? '' : 's'} ${e.bottom ? 'on the bottom' : 'back on top'}.`);
        return;
      }
      case 'counters': {
        // "Put a -1/-1 counter on each creature your opponents control" (group) / "… each creature target player controls".
        const inGrp = (p) => this.matchesFilter(p, e.filter, pl, source) && (e.filter.types.includes('creature') ? this.isCreature(p) : true);
        if (e.who === 'group' || e.who === 'targetPlayerGroup') {
          const pool = e.who === 'group' ? this.allPerms() : players.flatMap((q) => q.battlefield);
          const grp = pool.filter(inGrp);
          for (const p of grp) this.addCounters(p, e.kind || 'p1p1', n);
          if (ctx.memo && grp.length) ctx.memo.prev = grp.map((p) => ({ perm: p, controller: p.controller, power: this.isCreature(p) ? this.power(p) : 0 })); // "They gain trample"
          return;
        }
        const list = e.who === 'creatureOrVehicle' ? pl.battlefield.filter((p) => this.isCreature(p) || this.hasSubtype(p, 'vehicle')) : e.who === 'attached' ? [source?.attachedTo].filter((p) => p?.zone === 'battlefield') : e.who === 'self' ? [source].filter((p) => p.zone === 'battlefield') : e.who === 'subject' ? [ctx.subject].filter((p) => p?.zone === 'battlefield') : e.who === 'allYours' ? pl.battlefield.filter((p) => this.isCreature(p) && !(e.other && p === source) && (!e.subtype || this.hasSubtype(p, e.subtype)) && (!e.colorIs || this.permIs(p, { is: 'text', what: e.colorIs })) && (!e.withCounter || (p.counters[e.withCounter] || 0) > 0)) : perms;
        const kind = e.kind || 'p1p1';
        for (const p of list) this.addCounters(p, kind, n);
        return;
      }
      case 'pump': {
        const list = e.who === 'self' ? [source].filter((p) => p.zone === 'battlefield') : e.who === 'subject' ? [ctx.subject].filter((p) => p?.zone === 'battlefield') : e.who === 'allYours' ? pl.battlefield.filter((p) => this.isCreature(p) && (!e.subtype || this.hasSubtype(p, e.subtype)) && (e.minPower == null || this.power(p) >= e.minPower) && !(e.other && p === source)) : e.who === 'allPerms' ? [...pl.battlefield] : e.who === 'attacking' ? (this.combat?.attackers || []).map((a) => a.attacker).filter((p) => p.controller === pl && p.zone === 'battlefield') : perms;
        const grp = e.who === 'group' ? this.allPerms().filter((p) => this.matchesFilter(p, e.filter, pl, source) && (e.filter.types.includes('creature') ? this.isCreature(p) : true))
          : e.who === 'attached' ? [source?.attachedTo].filter((p) => p?.zone === 'battlefield') : null;
        const kws = [...(e.keywords || [])];
        if (e.kwSrc && source) kws.push(`${e.kwSrc}:${source.id}`); // v1.127: "blocks ~ this turn if able", "can't block ~ this turn"
        if (e.choice?.length) {
          const picked = await pl.ctrl.chooseModes(this, pl, e.choice.map((k) => ({ text: k[0].toUpperCase() + k.slice(1), effects: [{ type: 'pump', p: '+0', t: '+0', keywords: [k], who: 'self' }], k })), 1, source || { def: { name: 'Choose' } });
          if (picked?.[0]) kws.push(picked[0].k);
        }
        if (e.protChoice) { const c = await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']); if (c) kws.push('prot:' + (pl.isAI ? this.protColorFor(pl) || c : c)); }
        if (grp && ctx.memo && grp.length) ctx.memo.prev = grp.map((p) => ({ perm: p, controller: p.controller, power: this.isCreature(p) ? this.power(p) : 0 })); // v1.125: "untap those creatures"
        const pm = e.n === 'x' && e.xCount && !/x/i.test(`${e.p}${e.t}`) ? x : 1; // v1.150: "gets -1/-1 until end of turn for each …" (Drown in Filth) — once per count
        for (const p of grp || list) p.temp.push({ p: this.signed(e.p, x) * pm, t: this.signed(e.t, x) * pm, keywords: kws, ...(e.dur === 'next' ? { until: pl.id } : {}), ...(e.whileSrc && source ? { until: 'while', whileSrc: source.id, whileCtl: pl.id } : {}), ...(e.whileTapped && source ? { until: 'while', whileSrc: source.id, whileCtl: source.controller?.id ?? pl.id, whileTapped: true } : {}) });
        if (kws.length && (grp || list).length) this.log(`${(grp || list).length === 1 ? (grp || list)[0].def.name : `${(grp || list).length} ${(grp || list).every((p) => this.isCreature(p)) ? 'creatures' : 'permanents'}`} gain${(grp || list).length === 1 ? 's' : ''} ${kws.map((k) => k.replace(/^prot:/, 'protection from ').replace('cantblock', "can't block")).join(', ')}${e.dur === 'next' ? ' until your next turn' : ''}.`);
        return;
      }
      case 'reanimate': {
        if (e.threshBf) e = { ...e, threshBf: false, dest: pl.graveyard.length >= 7 ? 'battlefield' : e.dest }; // v1.166: Stitch Together
        if (e.forThat) { const q = ctx.that; if (!q?.graveyard || q.lost) return; return this.runEffect({ ...e, forThat: false }, { ...ctx, controller: q, targets: [] }); } // v1.163: Skullwinder
        if (e.plainsToBf && ctx.subject && this.hasSubtype(ctx.subject, 'plains') && (pl.isAI || await pl.ctrl.yesNo(this, pl, 'Put it onto the battlefield instead of into your hand?', source))) e = { ...e, dest: 'battlefield' }; // v1.162: Emeria Shepherd
        const pools = e.from === 'any' ? this.alive.flatMap((p) => p.graveyard) : e.from === 'opponents' ? this.opponents(pl).flatMap((p) => p.graveyard) /* v1.150: Ashen Powder */ : e.from === 'target' ? players.flatMap((p) => p.graveyard) : pl.graveyard; // v1.114: Tariel
        const maxMv = e.maxCmc === '@theirPower' ? (this.combat?.attackers || []).filter((a) => a.attacker.controller === pl && a.attacker.zone === 'battlefield' && (!e.powSub || this.hasSubtype(a.attacker, e.powSub))).reduce((s2, a) => s2 + Math.max(0, this.power(a.attacker)), 0) /* v1.154: Vulpine Harvester */ : e.maxCmc === '@selfPower' ? (source?.zone === 'battlefield' ? Math.max(0, this.power(source)) : 0) : e.maxCmc === 'x' ? x : e.maxCmc;
        const cands = pools.filter((c) => !(e.count === 'x' && ctx.sacLooks?.some((r) => r.id === c.id)) /* v1.169: targets come before costs */ && (!e.withMutate || typeof c.def.kw?.mutate === 'string') && this.cardMatchesText(c.def, e.filter.replace(/\bpermanent\b/, '').trim()) && (maxMv == null || c.def.cmc <= maxMv) && (e.exactCmc == null || (c.def.cmc || 0) === (e.exactCmc === 'x' ? x : e.exactCmc)) && (!/permanent/.test(e.filter) || c.def.isPermanentCard || c.def.isLand) && (!e.fromBfTurn || c.diedTurn === this.turn) && (e.maxPow == null || (+c.def.power || 0) <= e.maxPow) && (!e.parity || (c.def.cmc || 0) % 2 === (e.parity === 'odd' ? 1 : 0)) && !(e.other && c === source));
        if (!cands.length) return;
        // v1.110: "up to three target land cards" (e.count), "… onto the battlefield tapped" (e.tapped).
        const many = e.count ? Math.min(cands.length, this.num(e.count, x)) : 1;
        if (e.count && !many) return;
        const picks = await pl.ctrl.chooseCards(this, pl, { title: many > 1 ? `Choose up to ${many} cards from a graveyard` : 'Choose a card from a graveyard', cards: cands, min: e.count || e.may ? 0 : 1, max: many, purpose: many > 1 ? 'regrowMany' : e.dest === 'battlefield' ? 'reanimate' : 'regrow' });
        if (!picks?.length) return;
        for (const c of picks) {
          this.lastAffected = c;
          this.log(`${pl.name} returns ${c.def.name} to ${e.dest === 'hand' ? 'hand' : 'the battlefield'}.`);
          if (e.dest === 'battlefield') { await this.moveCard(c, 'battlefield', { controller: pl, ...this.enterBonusFor(e, c) }); if (e.tapped && c.zone === 'battlefield') c.tapped = true; if (e.withCounter && c.zone === 'battlefield') this.addCounters(c, e.withCounter, 1); } else { this.remove(c); this.put(c, c.owner, 'hand'); }
        }
        if (ctx.memo) { ctx.memo.gyPicked = picks; ctx.memo.returnedCount = picks.length; if (e.dest === 'battlefield') ctx.memo.reanimated = picks.filter((c) => c.zone === 'battlefield'); }
        if (e.dest === 'battlefield' && source?.flags && picks[0]?.zone === 'battlefield' && picks[0] !== source) { source.flags.putId = picks[0].id; picks[0].flags.putBy = source.id; } // v1.169: "the creature put onto the battlefield with ~"
        return;
      }
      case 'scry': {
        // v1.126: "Target player scries X, then draws a card" (Kozilek's Command): the targeted player scries and draws.
        if (e.who === 'target') { const tp = players[0]; if (!tp || tp.lost) return; await this.runEffect({ ...e, who: null, target: null }, { ...ctx, controller: tp }); return; } // the inner run scries and draws
        const top = pl.library.slice(-n).reverse();
        if (!top.length) { if (e.thenDraw) await this.draw(pl, e.thenDraw); return; }
        if (e.noBottom) { if (!pl.isAI) await pl.ctrl.chooseCards(this, pl, { title: `Top ${top.length} of your library (first = next draw)`, cards: top, min: 0, max: 0, purpose: 'look' }); this.log(`${pl.name} looks at the top ${top.length} cards.`); return; }
        const away = await pl.ctrl.chooseCards(this, pl, { title: e.surveil ? `Surveil ${n}: choose cards for the graveyard` : `Scry ${n}: choose cards for the bottom`, cards: top, min: 0, max: top.length, purpose: e.surveil ? 'surveil' : 'scry' });
        for (const c of away) { this.remove(c); if (e.surveil) this.put(c, pl, 'graveyard'); else this.put(c, pl, 'library', false); }
        this.log(`${pl.name} ${e.surveil ? 'surveils' : 'scries'} ${n}.`);
        this.queueEvent(e.surveil ? 'surveil' : 'scried', { player: pl, amount: n });
        if (e.thenDraw) { await this.draw(pl, e.thenDraw); this.log(`${pl.name} draws ${e.thenDraw}.`); }
        return;
      }
      case 'mill': {
        const who = this.whoList(e, ctx, pl, players, source);
        for (const p of who) { for (let i = 0; i < n && p.library.length; i++) { const c = p.library.pop(); this.put(c, p, 'graveyard'); if (ctx.memo) (ctx.memo.milled ||= []).push(c); } this.log(`${p.name} mills ${n}.`); }
        return;
      }
      case 'discard': {
        const who = ['prevPlayer', 'defending', 'prevController'].includes(e.who) ? this.whoList(e, ctx, pl, players, source) : e.who === 'eachOpponent' ? this.opponents(pl) : e.who === 'each' ? [...this.alive] : e.who === 'that' ? [ctx.that].filter(Boolean) : players;
        for (const p of who) {
          const k = Math.min(n, p.hand.length); if (!k) continue;
          const cards = await p.ctrl.chooseCards(this, p, { title: `Discard ${k} card(s)`, cards: p.hand, min: k, max: k, purpose: 'discard' });
          for (const c of cards) await this.moveCard(c, 'graveyard');
          if (ctx.memo) { ctx.memo.discarded = (ctx.memo.discarded || 0) + cards.length; (ctx.memo.discardedCards ||= []).push(...cards); }
          this.log(`${p.name} discards ${k}.`);
        }
        return;
      }
      case 'edict': {
        let who = e.who === 'player' ? this.alive : e.who === 'target' ? players : e.who === 'that' ? [ctx.that].filter((p) => p && !p.lost) : e.who === 'defending' ? [this.combat?.attackers.find((a) => a.attacker === source)?.defender].filter((p) => p && !p.lost && p.battlefield) : this.opponents(pl);
        if (e.whoIf === 'lostLifeTurn') who = who.filter((q) => (q.lifeLostTurn || 0) > 0); // v1.115: Papalymo
        this.lastDid = false;
        for (const p of who) {
          if (e.unlessPay && p.battlefield.length && await this.payToAvoid(p, e.unlessPay, source, 'you sacrifice a permanent')) continue; // v1.135: Rishadan Footpad, Aether Barrier
          let cands = p.battlefield.filter((c) => this.matchesFilter(c, { ...e.filter, controller: null }, p, null) && (e.exile || !this.cantSac(c)));
          if (e.greatest && cands.length) { const top = Math.max(...cands.map((c) => this.power(c))); cands = cands.filter((c) => this.power(c) === top); }
          if (cands.length) this.lastDid = true;
          if (!cands.length && e.orDiscard && p.hand.length) { (this._edictDiscard ||= []).push(p); } // v1.170: Plaguecrafter
          if (!cands.length) continue;
          const what = e.filter?.types?.[0] && e.filter.types[0] !== 'permanent' ? e.filter.types[0] : 'permanent';
          const k = Math.min(cands.length, Math.max(1, n));
          const picks = await p.ctrl.chooseCards(this, p, { title: `${source?.def?.name || 'An effect'} (${p === pl ? 'your card' : pl.name + "'s card"}): sacrifice ${k > 1 ? k + ' ' + what + 's' : 'a ' + what}`, cards: cands, min: k, max: k, purpose: 'sacrifice' });
          for (const c of picks) { if (e.exile) { this.log(`${p.name} exiles ${c.def.name}.`); await this.moveCard(c, 'exile'); } else { this.memoSac(ctx.memo, c); this.log(`${p.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); if (ctx.memo) (ctx.memo.sacrificed ||= []).push(c); } }
        }
        if (e.orDiscard) for (const p of this._edictDiscard?.splice(0) || []) await this.runEffect({ type: 'discard', n: 1, who: 'target' }, { ...ctx, targets: [], t: [{ kind: 'player', player: p }] });
        return;
      }
      // "Untap up to three lands" (Frantic Search, Cloud of Faeries): not targeted; the AI untaps its own.
      case 'untapUpTo': {
        const cands = this.allPerms().filter((p) => p.tapped && this.isType(p, e.what));
        const picks = pl.isAI ? cands.filter((p) => p.controller === pl).slice(0, n) : await pl.ctrl.chooseCards(this, pl, { title: `Untap up to ${n} ${e.what}s`, cards: cands, min: 0, max: Math.min(n, cands.length), purpose: 'untap', source });
        for (const p of picks || []) p.tapped = false;
        if (picks?.length) this.log(`${pl.name} untaps ${picks.map((p) => p.def.name).join(', ')}.`);
        return;
      }
      // "Tap or untap target permanent" (Tidal Force, Merrow Reejerey): a tapped one may be untapped, an untapped one tapped.
      case 'tapOrUntap': for (const p of perms) {
        const flip = pl.isAI ? (p.tapped ? p.controller === pl : p.controller !== pl) : await pl.ctrl.yesNo(this, pl, `${p.tapped ? 'Untap' : 'Tap'} ${p.def.name}?`, source);
        if (flip) { p.tapped = !p.tapped; this.log(`${p.def.name} is ${p.tapped ? 'tapped' : 'untapped'}.`); }
      } return;
      case 'tap': for (const p of (e.who === 'attached' ? [source?.attachedTo].filter((q) => q?.zone === 'battlefield') : perms)) p.tapped = true; return;
      case 'untap': { const list = e.who === 'self' ? [source] : e.who === 'each' ? pl.battlefield.filter((p) => (!e.filter || this.cardMatchesText(p.def, e.filter)) && (!e.withCounter || Object.values(p.counters || {}).some((n) => n > 0)) && (!e.enchanted || this.allPerms().some((a) => a.attachedTo === p && (a.def.subtypes || []).includes('aura')))) : perms; for (const p of list) { if (p?.tapped) this.noteUntap(p); p.tapped = false; } return; }
      case 'fight': case 'bite': {
        if (e.eachOpp) { if (source?.zone === 'battlefield') for (const o of this.opponents(pl)) this.dealDamage(source, { kind: 'player', player: o }, this.power(source)); return; }
        let mine = e.self ? source : e.who === 'subject' ? ctx.subject : e.prevMine ? (ctx.memo?.before || []).map((z) => z.perm).find((q) => q?.zone === 'battlefield' && this.isCreature(q)) || null : null;
        // "When ~ enters, it fights up to one target creature" (Apex Altisaur): with nothing targeted before, "it" is the source.
        if (e.prevMine && !mine && !(ctx.memo?.before || []).length && source?.zone === 'battlefield' && this.isCreature(source)) mine = source;
        // v1.140: on an Equipment or Aura, "it deals damage equal to its power" is the creature it's attached to (Megazord Sword).
        if (e.prevMine && !mine && !(ctx.memo?.before || []).length && source?.attachedTo?.zone === 'battlefield' && !this.isCreature(source) && this.isCreature(source.attachedTo)) mine = source.attachedTo;
        if (e.prevMine && !mine) return;
        if (!mine) {
          const c = this.legalTargets(e.mine || { types: ['creature'], controller: 'you', count: 1 }, pl, null).filter((z) => z.kind === 'perm');
          if (c.length) { const r = await pl.ctrl.chooseTargets(this, pl, { count: 1 }, c, { type: 'fightMine' }, source); mine = r?.[0]?.perm; }
        }
        const victim = (t || []).find((z) => this.targetStillLegal(z));
        if (!mine || mine.zone !== 'battlefield' || !this.isCreature(mine) || !victim) return;
        this.log(`${mine.def.name} ${e.type === 'fight' ? 'fights' : 'deals damage to'} ${victim.kind === 'player' ? victim.player.name : victim.perm.def.name}.`);
        if (e.trampleOver && victim.kind === 'perm' && this.hasKw(mine, 'trample') && this.isCreature(victim.perm)) { // v1.162: Ram Through
          const pw = this.power(mine); const need = Math.min(pw, this.hasKw(mine, 'deathtouch') ? 1 : Math.max(0, this.toughness(victim.perm) - (victim.perm.damage || 0))); const ctl = victim.perm.controller;
          if (need) this.dealDamage(mine, victim, need); if (pw > need) this.dealDamage(mine, { kind: 'player', player: ctl }, pw - need); if (ctx.memo) ctx.memo.biteMine = mine; return;
        }
        this.dealDamage(mine, victim, this.power(mine)); if (ctx.memo) ctx.memo.biteMine = mine;
        if (e.type === 'fight' && victim.kind === 'perm') { this.dealDamage(victim.perm, { kind: 'perm', perm: mine }, this.power(victim.perm)); for (const q of [mine, victim.perm]) this.queueEvent('fought', { subject: q, player: q.controller }); } // v1.170
        return;
      }
      case 'prevGainPower': for (const p of ctx.memo?.prev || []) this.gainLife(p.controller, p.power); return;
      case 'prevRamp':
        for (const p of ctx.memo?.prev || []) {
          const who = p.controller; if (who.lost) continue;
          const lands = who.library.filter((c) => c.def.isLand && c.def.supertypes.includes('basic'));
          if (lands.length && (await who.ctrl.yesNo(this, who, 'Search for a basic land (tapped)?', source))) {
            const [c] = await who.ctrl.chooseCards(this, who, { title: 'Choose a basic land', cards: lands, min: 1, max: 1, purpose: 'ramp' });
            if (c) await this.moveCard(c, 'battlefield', { controller: who, tapped: e.tapped !== false });
          }
          this.shuffleLibrary(who);
        }
        return;
      // ---- v1.43 (Ramos deck) ----
      case 'distributeSelfCounters': {
        // Vastwood Hydra (v1.121): its +1/+1 counters (as it last existed) spread over creatures you choose.
        const n = ((source?.zone === 'battlefield' ? source.counters : source?.lastCounters) || {}).p1p1 || 0;
        const mine = pl.battlefield.filter((p) => this.isCreature(p) && p !== source); if (!n || !mine.length) return;
        const list = pl.isAI ? [...mine].sort((a2, b2) => this.power(b2) - this.power(a2)).slice(0, Math.min(3, n))
          : await pl.ctrl.chooseCards(this, pl, { title: `Spread ${n} +1/+1 counters among creatures you control (evenly)`, cards: mine, min: 0, max: n }, source);
        if (!list?.length) return;
        const per = list.map(() => Math.floor(n / list.length)); for (let i = 0; i < n % list.length; i++) per[i]++;
        list.forEach((p, i) => { if (per[i]) this.addCounters(p, 'p1p1', per[i]); });
        this.log(`${source?.def?.name || 'An effect'} distributes ${n} +1/+1 counters: ${list.map((p, i) => `${per[i]} on ${p.def.name}`).join(', ')}.`); return;
      }
      case 'distribute': {
        const list = perms.filter((p) => p.zone === 'battlefield'); if (!list.length) return;
        if (e.n === 'x') e = { ...e, n: x }; if (!(e.n > 0)) return; // v1.167: Lathiel
        const per = list.map(() => Math.floor(e.n / list.length)); for (let i = 0; i < e.n % list.length; i++) per[i]++;
        list.forEach((p, i) => { if (per[i]) this.addCounters(p, 'p1p1', per[i]); });
        this.log(`${source?.def?.name || 'An effect'} distributes ${e.n} +1/+1 counters: ${list.map((p, i) => `${per[i]} on ${p.def.name}`).join(', ')}.`); return;
      }
      case 'tapAllOf': for (const o of players) { for (const p of o.battlefield) if (this.isCreature(p)) p.tapped = true; this.log(`All creatures ${o.name} controls are tapped.`); } return;
      case 'loseGame': for (const o of players) if (!o.lost) await this.eliminate(o, `${source?.def?.name || 'an effect'} made them lose the game`); await this.checkSBA(); return;
      case 'animateTarget': for (const q of perms) if (q.zone === 'battlefield') { const bp = e.p === 'mv' ? q.def.cmc || 0 : e.p; const bt = e.t === 'mv' ? q.def.cmc || 0 : e.t; q.flags.animated = true; q.flags.animatedEOT = true; q.temp.push({ base: [bp, bt], keywords: e.keywords || [] }); if (e.thenSac) q.flags.atEnd = 'sacrifice'; this.log(`${q.def.name} becomes a ${bp}/${bt} creature until end of turn.`); } return; // v1.135: Vivify
      case 'animateSelf': {
        if (!source || source.zone !== 'battlefield') return;
        source.flags.animated = true; source.flags.animatedEOT = true;
        source.temp.push({ base: [e.p, e.t], keywords: e.keywords || [] });
        for (const w of e.subtypes || []) (source.flags.eotSubtypes ||= {})[w] = this.turn; // v1.164: its creature types, colors and quoted abilities count too
        if (e.colors) source.flags.colorEOT = { turn: this.turn, colors: e.colors };
        if (e.gives) source.flags.eotGrants = [...(source.flags.eotGrants || []).filter((g) => g.turn === this.turn), { turn: this.turn, text: e.gives }];
        this.log(`${source.def.name} becomes a ${e.p}/${e.t} creature until end of turn.`); return;
      }
      case 'moveCountersFromSelf': {
        if (!source || source.zone !== 'battlefield' || !(source.counters.p1p1 > 0)) return;
        const others = pl.battlefield.filter((p) => p !== source && this.isCreature(p)); if (!others.length) return;
        // The AI keeps them; a person picks a creature and how many to move (repeat for more).
        if (pl.isAI) return;
        for (let guard = 0; guard < 10 && source.counters.p1p1 > 0; guard++) {
          const [to] = await pl.ctrl.chooseCards(this, pl, { title: `Move +1/+1 counters from ${source.def.name} onto… (skip to stop)`, cards: others, min: 0, max: 1, purpose: 'counters' });
          if (!to) break;
          const k = Math.max(0, Math.min(source.counters.p1p1, (await pl.ctrl.chooseX(this, pl, source, source.counters.p1p1)) ?? 1)); if (!k) break;
          source.counters.p1p1 -= k; this.addCounters(to, 'p1p1', k); this.log(`${pl.name} moves ${k} +1/+1 counter${k > 1 ? 's' : ''} from ${source.def.name} onto ${to.def.name}.`);
        }
        return;
      }
      case 'discardHandOpt': {
        this.lastDid = false;
        const cols = (ctx.subject?.def?.colors || []).length;
        const yes = e.must || (pl.isAI ? (cols > pl.hand.length && cols > 0) || (pl.hand.length <= 1 && !(e.asked && !pl.hand.length && !cols)) : pl.hand.length > 0 && await pl.ctrl.yesNo(this, pl, `Discard your hand (${pl.hand.length} card${pl.hand.length === 1 ? '' : 's'})?`, source));
        if (!yes) return e.asked ? 'stop' : undefined;
        if (ctx.memo) { ctx.memo.discarded = (ctx.memo.discarded || 0) + pl.hand.length; (ctx.memo.discardedCards ||= []).push(...pl.hand); }
        for (const c of [...pl.hand]) await this.moveCard(c, 'graveyard');
        this.log(`${pl.name} discards their hand.`); this.lastDid = true; return;
      }
      case 'counterPerColor': {
        // Pick a Dragon for each color, spreading over as many different Dragons as possible (fewest choices first).
        const pool = pl.battlefield.filter((p) => this.isCreature(p) && this.hasSubtype(p, e.subtype));
        const cols = ['W', 'U', 'B', 'R', 'G'].map((c) => [c, pool.filter((p) => this.colorsOf(p).includes(c))]).filter(([, l]) => l.length).sort((a, b) => a[1].length - b[1].length);
        const used = new Set(); const got = [];
        for (const [c, l] of cols) { const p = l.find((q) => !used.has(q)) || l[0]; used.add(p); got.push([c, p]); this.addCounters(p, 'p1p1', 1); }
        ctx.memo.colorDragons = used.size;
        if (got.length) this.log(`${source?.def?.name || 'An effect'}: +1/+1 counters on ${got.map(([c, p]) => `${p.def.name} (${c})`).join(', ')}.`);
        return;
      }
      case 'winIfFive': if ((ctx.memo?.colorDragons || 0) >= 5) await this.runEffects([{ type: 'winGame' }], { ...ctx, targets: [] }); return;
      case 'doublePT': {
        const list = e.who === 'yours' ? pl.battlefield.filter((q) => this.isCreature(q) && (!e.subtype || this.hasSubtype(q, e.subtype))) : e.who === 'self' ? [source].filter((q) => q?.zone === 'battlefield') : perms;
        for (const q of list) if (this.isCreature(q)) q.temp.push({ p: Math.max(0, this.power(q)), t: e.both ? Math.max(0, this.toughness(q)) : 0 });
        if (list.length) this.log(`${list.length === 1 ? list[0].def.name + "'s" : 'Creatures\' '} power${e.both ? ' and toughness' : ''} ${list.length === 1 ? 'is' : 'are'} doubled until end of turn.`);
        return;
      }
      case 'manaShortDrain': { const it = this.stack.find((si) => si.card === ctx.subject); const spent = it?.spent?.length ?? 0; const d = (ctx.subject?.def?.cmc || 0) - spent; if (it && d > 0) for (const o of players) { this.loseLife(o, d, source); this.log(`${o.name} loses ${d} life (${source?.def?.name}).`); } return; }
      case 'doubleCountersAll': for (const q of pl.battlefield) if (this.isCreature(q) && (q.counters.p1p1 || 0) > 0) this.addCounters(q, 'p1p1', q.counters.p1p1); return;
      case 'doubleCounters': for (const q of e.fromPrev ? (ctx.memo?.prev || []).map((z) => z.perm) : perms) if (q.zone === 'battlefield' && (q.counters.p1p1 || 0) > 0) { const k = q.counters.p1p1; this.addCounters(q, 'p1p1', k); this.log(`${q.def.name}'s +1/+1 counters are doubled (${k * 2}).`); } return;
      case 'nextUncounterable': pl.uncounterNext = this.turn; this.log(`The next spell ${pl.name} casts this turn can't be countered.`); return;
      case 'rollDie': {
        const k = e.n == null ? 1 : this.num(e.n, x); if (k <= 0) return;
        const add = e.addCount ? this.countFor(pl, e.addCount, source) : 0;
        const r = this.rollDice(pl, e.sides, k, source, { keep: e.keep, add }); ctx.memo.dieRoll = r.result; return;
      }
      case 'flipCoin': {
        const opps = e.perOpp ? this.opponents(pl) : null;
        const f = this.flipCoins(pl, opps ? opps.length : e.until ? 0 : this.num(e.n ?? 1, x), source, { until: e.until });
        if (opps) f.perOpp = opps.map((o, i) => ({ player: o, won: f.results[i] }));
        ctx.memo.flip = f; return;
      }
      case 'perOppFlip': for (const r of ctx.memo.flip?.perOpp || []) if (r.won === e.won && !r.player.lost) this.dealDamage(source, { kind: 'player', player: r.player }, e.n); return;
      // v1.114: Endurance — a player puts their whole graveyard on the bottom of their library in a random order.
      case 'gyToBottom': for (const p of (e.who === 'each' ? [...this.alive] : players)) { const cards = shuffle([...p.graveyard], this.rng); for (const c of cards) { this.remove(c); this.put(c, p, 'library', false); } this.log(`${p.name} puts ${cards.length} card(s) from their graveyard on the bottom of their library in a random order.`); } return;
      case 'becomeRenowned': if (source?.zone === 'battlefield') { source.flags.renowned = true; this.log(`${source.def.name} becomes renowned.`); } return;
      case 'sacAnyLands': {
        const lands = pl.battlefield.filter((c) => this.isLand(c));
        // The AI sacrifices only as many lands as it can find again in its library; a person chooses.
        const pick = pl.isAI ? lands.slice(0, Math.min(lands.length, pl.library.filter((c) => c.def.isLand).length)) : await pl.ctrl.chooseCards(this, pl, { title: 'Sacrifice any number of lands', cards: lands, min: 0, max: lands.length, purpose: 'sacrifice' });
        for (const c of pick) await this.sacrifice(c);
        ctx.memo.sacN = pick.length; if (pick.length) this.log(`${pl.name} sacrifices ${pick.length} land${pick.length > 1 ? 's' : ''}.`); return;
      }
      case 'searchLandsN': {
        const k = ctx.memo?.sacN || 0; const cands = pl.library.filter((c) => c.def.isLand);
        const pick = !k ? [] : pl.isAI ? cands.slice(0, k) : await pl.ctrl.chooseCards(this, pl, { title: `Search for up to ${k} land cards`, cards: cands, min: 0, max: Math.min(k, cands.length), purpose: 'ramp' });
        for (const c of pick) await this.moveCard(c, 'battlefield', { controller: pl, tapped: true });
        if (pick.length) this.log(`${pl.name} puts ${pick.map((c) => c.def.name).join(', ')} onto the battlefield tapped.`);
        this.shuffleLibrary(pl); return;
      }
      case 'commanderToBf': {
        const cmd = pl.command.filter((c) => c.isCommander && c.owner === pl); if (!cmd.length) return;
        const [c] = pl.isAI ? [cmd[0]] : await pl.ctrl.chooseCards(this, pl, { title: 'Put a commander from the command zone onto the battlefield?', cards: cmd, min: 0, max: 1, purpose: 'reanimate' });
        if (!c) return;
        await this.moveCard(c, 'battlefield', { controller: pl }); if (c.zone !== 'battlefield') return;
        c.flags.hasteTurn = this.turn; c.flags.atEnd = 'command'; ctx.subject = c; // "It gains haste" refers to the commander
        this.log(`${c.def.name} enters from the command zone with haste; it returns at the next end step.`); return;
      }
      case 'giveSunburst': { const it = this.stack.find((si) => si.card === ctx.subject); if (it) { it.sunburst = true; this.log(`${it.card.def.name} gains sunburst.`); } return; }
      case 'drawSpellColors': { if (!this.lastDid) return; const k = (ctx.subject?.def?.colors || []).length; if (k) await this.draw(pl, k); return; }
      case 'exileSelf': if (ctx.item) ctx.item.toExile = true; return;
      case 'suspendSelf': if (ctx.item && !ctx.item.isCopy) { ctx.item.toExile = true; ctx.item.suspendN = n || 1; } return; // v1.130
      case 'kinship': { // v1.130: Kinship — look at the top card; if it shares a creature type with ~, reveal it ("If you do, …")
        const top = pl.library[pl.library.length - 1]; this.lastDid = false; if (!top || !source?.def) return;
        if (top.def.isCreature || top.def.types?.includes('kindred') || top.def.types?.includes('tribal') || top.def.keywords?.has('changeling')) if (this.sharesCreatureType(source, top)) { this.lastDid = true; if (ctx.memo) ctx.memo.revealed = top; this.log(`${pl.name} reveals ${top.def.name} (kinship).`); }
        return; }
      case 'playRevealedFree': { const c = ctx.memo?.revealed; if (!c || c.zone !== 'library' || c.owner !== pl) return;
        if (c.def.isLand) { this.remove(c); this.log(`${pl.name} plays ${c.def.name}.`); await this.moveCard(c, 'battlefield', { controller: pl }); pl.landsPlayed = (pl.landsPlayed || 0) + 1; return; }
        if (pl.isAI || await pl.ctrl.yesNo(this, pl, `Cast ${c.def.name} without paying its mana cost?`, c)) { this.log(`${pl.name} casts ${c.def.name} for free.`); await this.castSpell(pl, c, { free: true }); }
        return; }
      case 'returnLand': {
        const lands = pl.battlefield.filter((c) => this.isLand(c));
        if (!lands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Return a land you control to your hand', cards: lands, min: 1, max: 1, purpose: 'returnLand', source });
        if (c) await this.moveCard(c, 'hand');
        return;
      }
      case 'loot': case 'wheelSelf': {
        const nd = e.type === 'wheelSelf' ? pl.hand.length : this.num(e.discard, x);
        const nDraw = e.type === 'wheelSelf' ? (e.n === 'that many' ? pl.hand.length : this.num(e.n, x)) : this.num(e.draw, x);
        if (e.may) {
          const cards = pl.hand.length ? await pl.ctrl.chooseCards(this, pl, { title: 'You may discard a card. If you do, draw a card.', cards: pl.hand, min: pl.isAI ? 1 : 0, max: 1, purpose: 'discard' }) : [];
          for (const c of cards) await this.moveCard(c, 'graveyard');
          if (cards.length) await this.draw(pl, nDraw);
          this.log(cards.length ? `${pl.name} discards a card and draws a card.` : `${pl.name} doesn't discard.`);
          return;
        }
        const discard = async (k) => { const cards = await pl.ctrl.chooseCards(this, pl, { title: `Discard ${k} card(s)`, cards: pl.hand, min: Math.min(k, pl.hand.length), max: Math.min(k, pl.hand.length), purpose: 'discard' }); if (ctx.memo) { ctx.memo.discardedMv = cards.reduce((s3, c3) => s3 + (c3.def.cmc || 0), 0); (ctx.memo.discardedCards ||= []).push(...cards); } for (const c of cards) await this.moveCard(c, 'graveyard'); };
        if (e.discardFirst || e.type === 'wheelSelf') { await discard(nd); await this.draw(pl, nDraw); } else { await this.draw(pl, nDraw); await discard(nd); }
        this.log(`${pl.name} draws ${nDraw} and discards ${nd}.`);
        return;
      }
      // ---- v1.129 (nightly) ----
      // ---- v1.130 (nightly) ----
      case 'noCombatDmg': for (const p of (e.onThat ? [ctx.memo?.prev?.[0]?.perm || ctx.that].filter((q) => q?.def) : perms)) if (p.zone === 'battlefield') { p.flags.noCombatDmg = this.turn; this.log(`${p.def.name} deals no combat damage this turn.`); } return;
      // ---- v1.131 (nightly) ----
      // ---- v1.154 (Dec 24) ----
      case 'becomePerm': {
        if (source?.zone !== 'battlefield' || !source.def.sf || (e.need && !this.hasSubtype(source, e.need))) return;
        const cur = source.def.sf; const cap = (k) => k[0].toUpperCase() + k.slice(1); const base = String(cur.type_line || '').split(' — ')[0];
        const sf = { ...cur, type_line: `${base} — ${e.types}`, ...(e.pt ? { power: e.pt[0], toughness: e.pt[1] } : {}), keywords: [...new Set([...(cur.keywords || []), ...e.keywords.map(cap)])], oracle_text: [e.keywords.map(cap).join(', '), cur.oracle_text, e.gain ? cap(e.gain) : ''].filter(Boolean).join('\n') };
        sf.oracle_id = `${cur.oracle_id || cur.name}:${e.types}:${(e.pt || []).join('/')}:${e.keywords.join()}`;
        source.permDef ||= source.def; source.def = makeDef(sf); this.log(`${source.def.name} becomes a ${e.types}${e.pt ? ` with base power and toughness ${e.pt.join('/')}` : ''}.`); return;
      }
      case 'ringLose': { const who = ctx.that; if (!who || who.lost) return; if ((pl.ringTempts || 0) >= e.n) { await this.eliminate(who, `${source?.def?.name || 'The Ring'} dealt them combat damage after the Ring tempted ${pl.name} ${pl.ringTempts} times`); await this.checkSBA(); } else await this.ringTempt(pl, source); return; }
      case 'losePerGyCreature': for (const o of this.opponents(pl)) { const k = o.graveyard.filter((c) => c.def.isCreature).length; if (k) { this.loseLife(o, k); this.log(`${o.name} loses ${k} life.`); } } return;
      case 'oddEvenNoBlock': { const crs = this.allPerms().filter((p) => this.isCreature(p) && p.controller !== pl); const odd = crs.filter((p) => (p.def.cmc || 0) % 2 === 1); const want = pl.isAI ? (odd.length * 2 >= crs.length ? 1 : 0) : ((await pl.ctrl.chooseModes(this, pl, [{ text: 'Odd', effects: [], v: 1 }, { text: 'Even', effects: [], v: 0 }], 1, source))?.[0]?.v ?? 1);
        for (const p of this.allPerms()) if (this.isCreature(p) && (p.def.cmc || 0) % 2 === want) p.temp.push({ p: 0, t: 0, keywords: ['cantblock'] }); this.log(`Creatures with ${want ? 'odd' : 'even'} mana values can't block this turn.`); return; }
      // ---- v1.155: Modular, Graft, Unearth, Embalm / Eternalize ----
      case 'modularMove': { const k = source?.zone === 'battlefield' ? source.counters.p1p1 || 0 : source?.lastCounters?.p1p1 || 0; for (const p of perms) if (k > 0) { this.addCounters(p, 'p1p1', k); this.log(`${p.def.name} gets ${k} +1/+1 counter${k > 1 ? 's' : ''} from ${source.def.name} (modular).`); } return; }
      case 'graftMove': { const c = ctx.subject; if (!c || c.zone !== 'battlefield' || source?.zone !== 'battlefield' || !((source.counters.p1p1 || 0) > 0)) return;
        if (pl.isAI && (c.controller !== pl || this.power(source) >= this.power(c))) return; // the AI only helps its own bigger creatures
        source.counters.p1p1--; this.addCounters(c, 'p1p1', 1); this.log(`${source.def.name} moves a +1/+1 counter onto ${c.def.name} (graft).`); return; }
      case 'unearth': { if (source?.zone !== 'graveyard') return; await this.moveCard(source, 'battlefield', { controller: source.owner, flags: { hasteTurn: this.turn, exileIfLeaves: true, atEnd: 'exile' } }); if (source.zone === 'battlefield') { source.flags.hasteTurn = this.turn; source.flags.exileIfLeaves = true; source.flags.atEnd = 'exile'; } this.log(`${source.def.name} is unearthed.`); return; }
      case 'embalm': { const sf0 = source?.def?.sf; if (!sf0) return; const tl = String(sf0.type_line || '').replace(/ — /, ' — Zombie ');
        const sf = { ...sf0, type_line: /Zombie/.test(sf0.type_line) ? sf0.type_line : tl, colors: e.eternal ? ['B'] : ['W'], mana_cost: '', cmc: 0, ...(e.eternal ? { power: '4', toughness: '4' } : {}), oracle_id: `${sf0.oracle_id || sf0.name}:${e.eternal ? 'eternal' : 'embalm'}` };
        const tk = await this.createTokenFromSf(pl, sf); if (tk) this.log(`${pl.name} creates a Zombie token copy of ${source.def.name}.`); return; }
      case 'backupGrant': { // v1.157 (702.165a): only another creature gets the abilities, until end of turn
        const lines = String(source?.def?.sf?.oracle_text || '').split('\n'); const i = lines.findIndex((l) => /^backup \d/i.test(l)); if (i < 0) return;
        const b = { name: source.def.name, text: lines.slice(i + 1).join('\n') }; if (!b.text.trim()) return;
        for (const { perm: q } of ctx.memo?.prev || []) if (q && q !== source && q.zone === 'battlefield') { q.temp.push({ p: 0, t: 0, keywords: [...this.backupDef(b).keywords], backup: b }); this.log(`${q.def.name} gains ${source.def.name}'s abilities until end of turn (backup).`); }
        return;
      }
      case 'baseXAll': for (const p of pl.battlefield) if (this.isCreature(p)) p.temp.push({ base: [x, x], keywords: e.allTypes ? ['changeling'] : [] }); this.log(`${pl.name}'s creatures are ${x}/${x} until end of turn.`); await this.checkSBA(); return;
      case 'eachCreatureHitsCtl': for (const p of [...this.allPerms()]) if (this.isCreature(p) && p.controller) this.dealDamage(p, { kind: 'player', player: p.controller }, e.n); return;
      case 'tokenPerDied': for (const w of ctx.memo?.died || []) if (!w.controller.lost) await this.runEffect({ ...e.token, n: 1 }, { ...ctx, controller: w.controller, targets: [] }); return;
      case 'tokenOthers': for (const q of this.alive) if (!players.includes(q)) await this.runEffect({ ...e.token, n: 1 }, { ...ctx, controller: q, targets: [] }); return;
      case 'rampWho': for (const q of this.whoList(e, ctx, pl, players, source)) if (!q.lost) await this.runEffect({ type: 'ramp', n: 1, filter: 'basic land', dest: 'battlefield', tapped: !!e.tapped, splitHand: false }, { ...ctx, controller: q, targets: [] }); return;
      case 'livingDeath': {
        const what = e.what || 'creature'; const isW = (c) => (what === 'creature' ? this.isCreature(c) : this.isType(c, what)); // v1.171: Scrap Mastery
        const back = this.alive.map((q) => [q, q.graveyard.filter((c) => (what === 'creature' ? c.def.isCreature : c.def.types.includes(what)))]);
        for (const [, cs] of back) for (const c of cs) await this.moveCard(c, 'exile');
        for (const c of [...this.allPerms()]) if (isW(c)) await this.sacrifice(c);
        for (const [q, cs] of back) for (const c of cs) if (c.zone === 'exile' && !q.lost) await this.moveCard(c, 'battlefield', { controller: q });
        this.log(what === 'creature' ? 'Living Death: the dead return and the living fall.' : 'Every artifact is traded for the ones in the graveyards.', 'big'); return;
      }
      case 'gyAllToHand': { const list = pl.graveyard.filter((c) => c.def.isCreature && (parseInt(c.def.power, 10) || 0) <= e.maxPower); for (const c of list) { this.remove(c); this.put(c, pl, 'hand'); } this.log(`${pl.name} returns ${list.length} creature card(s) to their hand.`); return; }
      case 'exileTopHalf': for (const q of players) { const k = (e.up ? Math.ceil : Math.floor)(q.library.length / 2); for (let i = 0; i < k; i++) await this.moveCard(q.library[q.library.length - 1], 'exile'); this.log(`${q.name} exiles the top ${k} cards of their library.`); } return;
      case 'exiledToHand': for (const c of this.exiledWith(source)) { const o = c.owner; this.remove(c); this.put(c, o, 'hand'); this.log(`${c.def.name} returns to ${o.name}'s hand.`); } return;
      case 'returnExiledNow': for (const { perm: c } of ctx.memo?.prev || []) if (c.zone === 'exile' && !c.isToken) { await this.moveCard(c, 'battlefield', { controller: pl }); this.log(`${c.def.name} returns to the battlefield.`); } return;
      case 'cutDeal': { let k = 0; for (const o of this.opponents(pl)) { const h0 = o.hand.length; await this.draw(o, 1); if (o.hand.length > h0) k++; } if (k) await this.draw(pl, k); this.log(`${pl.name} draws ${k}.`); return; } // Cut a Deal
      case 'sacAllYours': { if (ctx.memo) ctx.memo.returnedCount = 0; for (const c of [...pl.battlefield]) if (e.filter === 'permanent' || (e.filter === 'creature' ? this.isCreature(c) : c.def.types.includes(e.filter))) { this.log(`${pl.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); if (ctx.memo) ctx.memo.returnedCount++; } return; }
      case 'payXDraw': { // Well of Lost Dreams: pay {X}, X at most the life you just gained, draw X
        const cap = Math.min(ctx.amount || 0, maxX(this, pl, parseCost('{X}'))); if (cap <= 0) return;
        const k = pl.isAI ? cap : Math.max(0, Math.min(cap, (await pl.ctrl.chooseX(this, pl, source, cap)) ?? 0)); if (!k) return;
        const plan = planPayment(this, pl, parseCost(`{${k}}`)); if (!plan) return;
        await executePayment(this, pl, plan); this.log(`${pl.name} pays {${k}} and draws ${k}.`); await this.draw(pl, k); return;
      }
      case 'kodama': { // Kodama of the East Tree: not for a permanent its own ability put onto the battlefield
        const inc = ctx.subject; if (!inc) return; const tag = `${source?.id}:${inc.id}`; this.kodamaPuts ||= new Set();
        if (this.kodamaPuts.has(tag)) { this.kodamaPuts.delete(tag); return; }
        const cap = inc.def.cmc || 0; const cands = pl.hand.filter((c) => (c.def.isPermanentCard || c.def.isLand) && (c.def.cmc || 0) <= cap); if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Kodama: you may put a permanent card with mana value ${cap} or less from your hand onto the battlefield`, cards: cands, min: 0, max: 1, purpose: 'reanimate', source });
        if (!c) return; this.kodamaPuts.add(`${source?.id}:${c.id}`); this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); await this.moveCard(c, 'battlefield', { controller: pl }); return;
      }
      case 'payTakeMilled': { // Ripples of Undeath
        const cands = (ctx.memo?.milled || []).filter((c) => c.zone === 'graveyard' && c.owner === pl); if (!cands.length || pl.life <= e.life) return;
        const plan = planPayment(this, pl, parseCost(e.cost)); if (!plan || (pl.isAI && pl.life < 12)) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Pay ${e.cost} and ${e.life} life to put one of these cards into your hand?`, cards: cands, min: 0, max: 1, purpose: 'regrow', source }); if (!c) return;
        await executePayment(this, pl, plan); this.loseLife(pl, e.life); this.remove(c); this.put(c, pl, 'hand'); this.log(`${pl.name} pays ${e.cost} and ${e.life} life: ${c.def.name} goes to their hand.`); return;
      }
      case 'revealHandOrTop': { // Eladamri, Korvecdal
        const top = pl.library[pl.library.length - 1]; const pool = [...pl.hand, ...(top ? [top] : [])]; if (!pool.length) return;
        const crea = pool.filter((c) => c.def.isCreature);
        const c = pl.isAI ? [...crea].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0] : (await pl.ctrl.chooseCards(this, pl, { title: `Reveal a card from your hand or the top of your library${top ? ` (${top.def.name} is on top)` : ''}; a creature card goes onto the battlefield`, cards: pool, min: 1, max: 1, purpose: 'reanimate', source }))[0];
        if (!c) return; this.log(`${pl.name} reveals ${c.def.name}.`); if (c.def.isCreature) await this.moveCard(c, 'battlefield', { controller: pl }); return;
      }
      case 'selectiveObliteration': {
        const COLS = ['W', 'U', 'B', 'R', 'G']; const pick = new Map();
        for (const q of this.alive) { const col = q.isAI ? COLS.map((k) => [k, q.battlefield.filter((p) => { const cs = this.colorsOf(p); return cs.length === 1 && cs[0] === k; }).length]).sort((a2, b2) => b2[1] - a2[1])[0][0] : await q.ctrl.chooseColor(this, q, COLS, source); pick.set(q, col || 'W'); this.log(`${q.name} chooses ${{ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }[col || 'W']}.`); }
        for (const p of [...this.allPerms()]) { const cs = this.colorsOf(p); if (cs.length && !(cs.length === 1 && cs[0] === pick.get(p.controller))) await this.moveCard(p, 'exile'); }
        return;
      }
      case 'tutorGy': { // "Search your library and/or graveyard for …"
        const cap = e.maxMv === 'x' ? x : e.maxMv; const fits = (c) => (e.named ? c.def.name.toLowerCase() === e.named : this.cardMatchesText(c.def, e.filter)) && (cap == null || (c.def.cmc || 0) <= cap);
        const cands = [...pl.library, ...pl.graveyard].filter(fits); this.log(`${pl.name} searches their library and graveyard.`);
        const [c] = cands.length ? await pl.ctrl.chooseCards(this, pl, { title: 'Search your library and graveyard', cards: cands, min: 0, max: 1, purpose: 'tutor' }) : [];
        this.shuffleLibrary(pl); if (!c) return;
        if (e.dest === 'battlefield') { this.log(`${pl.name} puts ${c.def.name} onto the battlefield.`); await this.moveCard(c, 'battlefield', { controller: pl, tapped: !!e.tapped }); if (ctx.memo && c.zone === 'battlefield') ctx.memo.reanimated = [c]; }
        else { this.remove(c); this.put(c, pl, 'hand'); this.log(`${pl.name} puts ${c.def.name} into their hand.`); }
        return;
      }
      case 'exileSelfGy': { this.lastDid = false; if (source?.zone !== 'graveyard') return; await this.moveCard(source, 'exile'); this.log(`${source.def.name} is exiled from the graveyard.`); this.lastDid = true; return; }
      case 'tokenPerChosen': { const ty = ctx.memo?.chosenType || this.favouriteType(pl); const k = pl.battlefield.filter((c) => this.isCreature(c) && this.hasSubtype(c, ty)).length; if (k) await this.runEffect({ type: 'token', n: k, kind: e.kind, name: e.kind[0].toUpperCase() + e.kind.slice(1) }, ctx); return; }
      case 'behold': { // choose one you control or reveal one from your hand (it costs nothing, so it's done whenever it can be)
        const c = pl.battlefield.find((q) => this.hasSubtype(q, e.sub)) || pl.hand.find((q) => q !== source && this.hasSubtype(q, e.sub)); this.lastDid = !!c;
        if (c) this.log(`${pl.name} beholds ${c.def.name}${c.zone === 'hand' ? ' (revealed from hand)' : ''}.`); return;
      }
      case 'untapFound': for (const c of ctx.memo?.reanimated || (ctx.targets || []).flat().filter((z) => z?.kind === 'perm' && this.isLand(z.perm)).map((z) => z.perm)) if (c.zone === 'battlefield') { c.tapped = false; this.log(`${c.def.name} untaps.`); } return;
      case 'blight': { // put N -1/-1 counters on a creature you control ("you may blight 1. If you do, …")
        if (e.who) { for (const q of this.whoList(e, ctx, pl, players, source)) if (!q.lost) await this.runEffect({ ...e, who: null, target: null }, { ...ctx, controller: q, targets: [] }); return; } // v1.154: "each opponent blights 1"
        this.lastDid = false; const k = Math.max(1, n); const cands = pl.battlefield.filter((c) => this.isCreature(c)); if (!cands.length) return;
        let pick;
        if (pl.isAI) { const room = (c) => this.toughness(c) - (c.damage || 0); const safe = cands.filter((c) => room(c) > k || this.hasKw(c, 'persist') || this.hasKw(c, 'undying'));
          const order = (l) => [...l].sort((c1, c2) => (c2.isToken - c1.isToken) || (c2.counters.p1p1 || 0) - (c1.counters.p1p1 || 0) || (c1.def.cmc || 0) - (c2.def.cmc || 0));
          pick = order(safe)[0] || (e.may ? null : order(cands)[0]); }
        else [pick] = await pl.ctrl.chooseCards(this, pl, { title: `Blight ${k}: put ${k} -1/-1 counter${k > 1 ? 's' : ''} on a creature you control${e.may ? ' (optional)' : ''}`, cards: cands, min: e.may ? 0 : 1, max: 1, purpose: 'counter' });
        if (!pick) return;
        this.addCounters(pick, 'm1m1', k); this.lastDid = true; this.log(`${pl.name} blights ${k}: ${pick.def.name} gets ${k} -1/-1 counter${k > 1 ? 's' : ''}.`); return;
      }
      case 'recruit': { // draw, then discard; a nonland card discarded makes a 1/1 white Human Soldier
        await this.draw(pl, 1); if (!pl.hand.length) return;
        const [d] = await pl.ctrl.chooseCards(this, pl, { title: 'Recruit: discard a card (a nonland card makes a 1/1 Human Soldier)', cards: pl.hand, min: 1, max: 1, purpose: 'discard' });
        if (!d) return; await this.moveCard(d, 'graveyard'); this.log(`${pl.name} recruits, discarding ${d.def.name}.`);
        if (!d.def.isLand) await this.createToken(pl, { type: 'token', n: 1, p: '1', t: '1', colors: ['W'], name: 'Human Soldier', subtypes: ['human', 'soldier'], keywords: [], text: '' }, 0, source);
        return;
      }
      case 'processExile': { // Processors: put a card an opponent owns from exile into its owner's graveyard
        this.lastDid = false; const cands = this.opponents(pl).flatMap((q) => q.exile).filter((c) => c.owner !== pl && !c.faceDown); if (!cands.length) return;
        const [c] = pl.isAI ? [cands[0]] : await pl.ctrl.chooseCards(this, pl, { title: "Put a card an opponent owns from exile into that player's graveyard? (optional)", cards: cands, min: 0, max: 1, purpose: 'exileGy' });
        if (!c) return; this.remove(c); this.put(c, c.owner, 'graveyard'); this.lastDid = true; this.log(`${pl.name} puts ${c.def.name} from exile into ${c.owner.name}'s graveyard.`); return;
      }
      case 'sacUnlessDiscard': { // Masticore: "sacrifice ~ unless you discard a card" (at random: Balduvian Horde; a land card: Fallow Wurm)
        const host = source?.zone === 'battlefield' ? source : null; if (!host) return;
        const pool = e.filter ? pl.hand.filter((c) => this.cardMatchesText(c.def, e.filter)) : pl.hand;
        const keep = pool.length && (pl.isAI ? true : await pl.ctrl.yesNo(this, pl, `Discard ${e.random ? 'a card at random' : e.filter ? `a ${e.filter} card` : 'a card'} to keep ${host.def.name}?`, host));
        if (keep) { const [d] = e.random ? [pool[Math.floor(this.rng() * pool.length)]] : await pl.ctrl.chooseCards(this, pl, { title: `Discard a card to keep ${host.def.name}`, cards: pool, min: 1, max: 1, purpose: 'discard' }); if (d) { await this.moveCard(d, 'graveyard'); this.log(`${pl.name} discards ${d.def.name} to keep ${host.def.name}.`); return; } }
        this.log(`${pl.name} sacrifices ${host.def.name}.`); await this.sacrifice(host); return;
      }
      case 'endure': { // put N +1/+1 counters on it, or create an N/N white Spirit token (always the token if it's gone)
        const k = Math.max(1, n); const here = source?.zone === 'battlefield' && this.isCreature(source);
        const counters = here && (pl.isAI ? true : await pl.ctrl.yesNo(this, pl, `${source.def.name} endures ${k}: put ${k} +1/+1 counter${k > 1 ? 's' : ''} on it? (No: create a ${k}/${k} Spirit token)`, source));
        if (counters) { this.addCounters(source, 'p1p1', k); this.log(`${source.def.name} endures ${k}.`); return; }
        await this.createToken(pl, { type: 'token', n: 1, p: String(k), t: String(k), colors: ['W'], name: 'Spirit', subtypes: ['spirit'], keywords: [], text: '' }, 0, source); return;
      }
      case 'tapAllWhat': { const list = (e.mine ? pl.battlefield : this.allPerms()).filter((p) => (!e.other || p !== source) && (!e.noKw || !this.hasKw(p, e.noKw)) && (e.what === 'creature' ? this.isCreature(p) : e.what === 'land' ? this.isLand(p) : this.isType(p, e.what)));
        for (const p of list) p.tapped = true; this.log(`${e.mine ? `${pl.name} taps all ${e.what}s they control` : `All ${e.other ? 'other ' : ''}${e.what}s are tapped`}.`); return; }
      case 'vote': { // v1.165: voting (701.38) — starting with you, each player votes (extra votes from "While voting, you get an additional vote"); the results are kept for "If X gets more votes" and "for each X vote".
        const opts = e.options; const votes = Object.fromEntries(opts.map((o) => [o, 0])); const all = ctx.memo?.all || [];
        const branch = (o) => all.filter((f) => (f.cond?.k === 'vote' && f.cond.opt === o) || (f.type === 'repeatVotes' && f.opt === o)).flatMap((f) => (f.type === 'repeatVotes' ? f.effects : [{ ...f, cond: undefined }]));
        const val = (q, o) => { try { return q.ctrl?.effectsValue ? q.ctrl.effectsValue(this, pl, branch(o), source) : 0; } catch { return 0; } };
        const at = this.players.indexOf(pl); const order = [...this.players.slice(at), ...this.players.slice(0, at)].filter((q) => !q.lost);
        for (const q of order) {
          const times = 1 + q.battlefield.reduce((n2, c) => n2 + c.def.statics.filter((st) => st.kind === 'extraVote').length, 0);
          for (let k = 0; k < times; k++) {
            let o;
            if (q.isAI) { const ranked = [...opts].sort((o1, o2) => val(q, o2) - val(q, o1)); o = q === pl ? ranked[0] : ranked[ranked.length - 1]; }
            else o = (await q.ctrl.chooseModes(this, q, opts.map((x2) => ({ text: `Vote for ${x2}`, effects: branch(x2), o: x2 })), 1, source))?.[0]?.o || opts[0];
            votes[o]++; this.log(`${q.name} votes for ${o}.`);
          }
        }
        if (ctx.memo) ctx.memo.votes = votes; this.log(`Votes: ${opts.map((o) => `${o} ${votes[o]}`).join(', ')}.`); return;
      }
      case 'repeatVotes': { const k = ctx.memo?.votes?.[e.opt] || 0; for (let i = 0; i < k; i++) await this.runEffects(e.effects, { ...ctx, targets: [] }); return; } // v1.165: "… for each strength vote"
      case 'commandersHome': for (const q of players) for (const p of [...q.battlefield]) if (p.isCommander && p.controller === q) await this.moveCard(p, 'command'); return; // v1.165: Leadership Vacuum
      case 'setLife': { const who = e.who === 'you' ? [pl] : e.who === 'each' ? [...this.alive] : players; // "Target player's life total becomes 20."
        const lifes = this.alive.map((q) => q.life); const to = e.amongAll ? (e.amongAll === 'highest' ? Math.max(...lifes) : Math.min(...lifes)) : n; // v1.165: Arbiter of Knollridge
        for (const q of who) { if (q.lost) continue; const d = to - q.life; if (d > 0) this.gainLife(q, d); else if (d < 0) this.loseLife(q, -d, source); this.log(`${q.name}'s life total becomes ${q.life}.`); } return; }
      case 'noLandsTurn': for (const q of e.who === 'eachOpponent' ? this.opponents(pl) : players) { q.noLandsTurn = this.turn; this.log(`${q.name} can't play lands this turn.`); } return;
      case 'handToTop': for (const q of e.who === 'eachOpponent' ? this.opponents(pl) : players) { if (q.lost || !q.hand.length) continue; // Chittering Rats
        const [c] = q.isAI ? [[...q.hand].sort((c1, c2) => (c2.def.isLand - c1.def.isLand) || (c1.def.cmc || 0) - (c2.def.cmc || 0))[0]] : await q.ctrl.chooseCards(this, q, { title: 'Put a card from your hand on top of your library', cards: q.hand, min: 1, max: 1, purpose: 'top' });
        if (c) { this.remove(c); this.put(c, q, 'library', true); this.log(`${q.name} puts a card from their hand on top of their library.`); } } return;
      case 'vehicleAnimate': if (source?.zone === 'battlefield') { source.flags.animated = true; source.flags.animatedEOT = true; this.log(`${source.def.name} becomes an artifact creature until end of turn.`); } return;
      case 'eocAct': { const prev = (ctx.memo?.prev || []).map((z) => z.perm).filter((q) => q?.zone === 'battlefield'); const list = prev.length ? prev : [ctx.that, ctx.victim].filter((q) => q?.def && q.zone === 'battlefield').slice(0, 1);
        for (const p of list) { p.flags[e.act === 'bounce' ? 'bounceEOC' : 'destroyEOC'] = true; this.log(`${p.def.name} will be ${e.act === 'bounce' ? "returned to its owner's hand" : 'destroyed'} at end of combat.`); } return; }
      case 'p1p1OffEOC': if (source?.zone === 'battlefield') { source.flags.p1p1OffEOC = (source.flags.p1p1OffEOC || 0) + 1; } return; // v1.132
      case 'noPreventTurn': this.noPreventTurn = this.turn; this.log("Damage can't be prevented this turn."); return; // v1.132
      case 'noRegenTurn': for (const p of perms) { p.flags.noRegen = this.turn; this.log(`${p.def.name} can't be regenerated this turn.`); } return;
      case 'untapRemoveCombat': { const p = ctx.subject?.def ? ctx.subject : source; if (!p || p.zone !== 'battlefield') return;
        if (p.controller.isAI || await p.controller.ctrl.yesNo(this, p.controller, `Untap ${p.def.name} and remove it from combat?`, p)) {
          p.tapped = false; if (this.combat) { this.combat.attackers = this.combat.attackers.filter((a) => a.attacker !== p); for (const a of this.combat.attackers) a.blockers = a.blockers.filter((b) => b !== p); }
          this.log(`${p.def.name} untaps and is removed from combat.`);
        } return; }
      case 'playerExile': { const zone = e.zone === 'hand' ? 'hand' : 'graveyard'; const who = e.who === 'each' ? [...this.alive] : e.who === 'eachOpponent' ? this.opponents(pl) : players;
        for (const q of who) { const k = Math.min(n || 1, q[zone].length); if (!k) continue;
          const pick = q.isAI ? [...q[zone]].sort((a2, b2) => (zone === 'hand' ? (b2.def.isLand - a2.def.isLand) || a2.def.cmc - b2.def.cmc : a2.def.cmc - b2.def.cmc)).slice(0, k) : await q.ctrl.chooseCards(this, q, { title: `Exile ${k} card(s) from your ${zone}`, cards: q[zone], min: k, max: k, purpose: 'exile' });
          for (const c of pick || []) { await this.moveCard(c, 'exile'); if (c.zone === 'exile' && source?.id) c.flags.exiledWith = source.id; if (c.zone === 'exile' && ctx.memo) (ctx.memo.exiled ||= []).push(c); } // v1.160: Parallax Nexus
          this.log(`${q.name} exiles ${(pick || []).map((c) => c.def.name).join(', ')} from their ${zone}.`);
        } return; }
      case 'putLastCounters': { const from = source?.zone === 'battlefield' ? source.counters : source?.lastCounters || {}; const got = Object.entries(from).filter(([, v]) => v > 0); if (!got.length) return;
        for (const p of perms) { for (const [k, v] of got) this.addCounters(p, k, v); this.log(`${p.def.name} gets ${source.def.name}'s counters (${got.map(([k, v]) => `${v} ${k}`).join(', ')}).`); } return; }
      case 'loseNextEnd': pl.loseAtEnd = { turn: this.turn }; this.log(`${pl.name} will lose the game at the beginning of their next end step.`); return;
      case 'loseGameSelf': if (!pl.lost) { await this.eliminate(pl, `${source?.def?.name || 'an effect'} made them lose the game`); await this.checkSBA(); } return;
      case 'loseHalfLife': { const who = e.who === 'you' ? [pl] : e.who === 'each' ? [...this.alive] : e.who === 'eachOpponent' ? this.opponents(pl) : players;
        for (const q of who) { const k = e.up ? Math.ceil(Math.max(0, q.life) / 2) : Math.floor(Math.max(0, q.life) / 2); if (k) { this.loseLife(q, k, source); this.log(`${q.name} loses half their life (${k}).`); } } return; }
      case 'loseKw': for (const p of perms) { p.flags.loseKw = { turn: this.turn, kws: [...(p.flags.loseKw?.turn === this.turn ? p.flags.loseKw.kws : []), ...e.kws] }; p.temp = (p.temp || []).map((tm) => (tm.keywords ? { ...tm, keywords: tm.keywords.filter((k) => !e.kws.includes(k)) } : tm)); this.log(`${p.def.name} loses ${e.kws.join(' and ')} until end of turn.`); } return;
      case 'shuffleGyCards': for (const q of players) {
        if (!q.graveyard.length) continue;
        const pick = pl.isAI ? [...q.graveyard].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0)).slice(0, q === pl ? e.n : 0)
          : await pl.ctrl.chooseCards(this, pl, { title: `Choose up to ${e.n} card(s) in ${q.name}'s graveyard to shuffle into their library`, cards: q.graveyard, min: 0, max: Math.min(e.n, q.graveyard.length), purpose: 'target' }, source);
        for (const c of pick || []) { this.remove(c); this.put(c, q, 'library'); }
        this.shuffleLibrary(q); this.log(`${q.name} shuffles ${(pick || []).length} card(s) from their graveyard into their library.`);
      } return;
      case 'landTypeEot': for (const p of perms) {
        const BASIC = { W: 'plains', U: 'island', B: 'swamp', R: 'mountain', G: 'forest' };
        let col;
        if (e.col) col = e.col; // v1.130: "Target land becomes an Island until end of turn."
        else if (pl.isAI && p.controller !== pl) { const seen = { W: 0, U: 0, B: 0, R: 0, G: 0 }; for (const c of [...p.controller.battlefield, ...p.controller.hand]) for (const k of c.def.colors || []) if (k in seen) seen[k]++; col = Object.keys(seen).sort((a2, b2) => seen[a2] - seen[b2])[0]; }
        else col = await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G'], source);
        p.flags.landTypeEot = { turn: this.turn, sub: BASIC[col] || 'island', color: BASIC[col] ? col : 'U' };
        this.log(`${p.def.name} becomes a ${p.flags.landTypeEot.sub} until end of turn.`);
      } return;
      case 'typeEot': for (const p of perms) { const sub = await this.pickCreatureType(pl, source); p.flags.typeSet = { turn: this.turn, sub }; this.log(`${p.def.name} becomes a ${sub} until end of turn.`); } return;
      case 'millTopMay': { // v1.153 Rita Repulsa: "You may put that card into their graveyard." (the player looked at just before)
        const who = (ctx.targets || []).flat().filter((z) => z?.kind === 'player').map((z) => z.player).filter((q) => !q.lost);
        for (const q of who) {
          const top = q.library[q.library.length - 1]; if (!top) continue;
          const mine = q === pl; const land = top.def.isLand;
          const want = pl.isAI ? (mine ? land && pl.battlefield.filter((c) => c.def.isLand).length >= 5 : !land) : await pl.ctrl.yesNo(this, pl, `Put ${top.def.name} from the top of ${mine ? 'your' : `${q.name}'s`} library into ${mine ? 'your' : 'their'} graveyard?`, source);
          if (!want) { this.log(`${pl.name} leaves the top card of ${q.name}'s library where it is.`); continue; }
          q.library.pop(); this.put(top, q, 'graveyard'); this.log(`${pl.name} puts ${top.def.name} from the top of ${q.name}'s library into their graveyard.`);
        }
        return;
      }
      case 'lookTopOf': for (const q of players) this.log(`${pl.name} looks at the top card of ${q.name}'s library${pl.isAI ? '' : `: ${q.library[q.library.length - 1]?.def?.name || 'empty'}`}.`); return;
      case 'skipTurn': { const who = e.target ? players : [pl]; for (const q of who) { q.skipTurns = (q.skipTurns || 0) + 1; this.log(`${q.name} will skip their next turn.`, 'big'); } return; }
      case 'regen': { const list = e.who === 'self' ? [source] : e.who === 'attached' ? [source?.attachedTo].filter(Boolean) : e.who === 'allMine' ? pl.battlefield.filter((q) => this.isCreature(q)) : perms; for (const p of list) if (p.zone === 'battlefield') p.flags.regen = this.turn; return; }
      case 'extraLand': pl.landLimit += 1; this.log(`${pl.name} may play an additional land this turn.`); return;
      case 'energy': pl.energy = (pl.energy || 0) + n; this.log(`${pl.name} gets ${n} energy (${pl.energy}).`); return;
      case 'monarch': this.becomeMonarch(pl); return;
      case 'chaosWarp': for (const p of perms) {
        const owner = p.owner; this.log(`${p.def.name} is shuffled into ${owner.name}'s library.`);
        await this.moveCard(p, 'library'); this.shuffleLibrary(owner);
        const top = owner.library[owner.library.length - 1];
        if (top) { this.log(`${owner.name} reveals ${top.def.name}.`); if (top.def.isPermanentCard || top.def.isLand) await this.moveCard(top, 'battlefield', { controller: owner }); }
      } return;
      // v1.126: "Defending player exiles the top twenty cards of their library" (Ulamog), "That player exiles the top two …" (Sire of Stagnation).
      case 'exileTopOf': {
        const k = this.num(e.n, x);
        for (const q of this.whoList(e, ctx, pl, players, source)) { let c2 = 0; for (let i = 0; i < k && q.library.length; i++) { const ec = q.library[q.library.length - 1]; await this.moveCard(ec, 'exile'); if (ctx.memo && ec.zone === 'exile') (ctx.memo.exiled ||= []).push(ec); this.lastAffected = ec; if (source?.def?.statics?.some((st) => st.kind === 'castExiledTurn')) { ec.flags.exiledWith = source.id; ec.flags.exiledTurn = this.turn; } c2++; } this.log(`${q.name} exiles the top ${c2} card(s) of their library.`); }
        return;
      }
      case 'impulse': {
        const k = this.num(e.n, x); const got = [];
        if (e.noPlay) { for (let i = 0; i < k && pl.library.length; i++) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'exile'); if (source?.id && c.zone === 'exile') c.flags.exiledWith = source.id; got.push(c.def.name); } if (got.length) this.log(`${pl.name} exiles ${got.join(', ')} from the top of their library.`); return; }
        for (let i = 0; i < k && pl.library.length; i++) { const c = pl.library[pl.library.length - 1]; await this.moveCard(c, 'exile'); (ctx.memo?.exiled || []).push(c); this.lastAffected = c; c.flags.playBy = pl; c.flags.playUntil = (pl.turnsTaken || 0) + 1; if (e.eot) c.flags.playOnlyTurn = this.turn; if (e.castOnly) c.flags.castOnly = true; got.push(c.def.name); }
        if (e.onlyIf) { const c = this.lastAffected; if (c?.zone === 'exile' && !this.cardMatchesText(c.def, e.onlyIf)) { delete c.flags.playBy; delete c.flags.playUntil; delete c.flags.castOnly; this.log(`${pl.name} exiles ${got.join(', ')}.`); return; } } // v1.168: Rundvelt Hordemaster
        this.log(`${pl.name} exiles ${got.join(', ')} and may play ${got.length > 1 ? 'them' : 'it'}.`);
        // v1.150: "Choose one of them. … you may play that card." (Fireglass Mentor, Riverwheel Sweep) — only the chosen card stays playable.
        if (e.pick) { const ex = (ctx.memo?.exiled || []).slice(-got.length).filter((c) => c.zone === 'exile'); if (ex.length > 1) {
          const best = [...ex].sort((a2, b2) => (a2.def.isLand - b2.def.isLand) || (b2.def.cmc || 0) - (a2.def.cmc || 0))[0];
          const [keep] = pl.isAI ? [best] : await pl.ctrl.chooseCards(this, pl, { title: 'Choose the card you may play', cards: ex, min: 1, max: 1, purpose: 'tutor' });
          for (const c of ex) if (c !== (keep || best)) { delete c.flags.playBy; delete c.flags.playUntil; }
          this.log(`${pl.name} chooses ${(keep || best).def.name}.`); } }
        return;
      }
      // Misleading Signpost: the target attacking creature attacks another player or planeswalker (not its own controller's).
      case 'reselectAttack': {
        const atk = perms[0]; const entry = this.combat?.attackers.find((a) => a.attacker === atk);
        if (!entry) return;
        const opts = this.alive.filter((q) => q !== atk.controller);
        const cands = [...opts.map((q) => ({ kind: 'player', player: q })), ...opts.flatMap((q) => q.battlefield.filter((c) => c.def.types.includes('planeswalker')).map((c) => ({ kind: 'perm', perm: c })))];
        if (!cands.length) return;
        let pick;
        if (pl.isAI) {
          // Send it away from yourself: at the opponent with the most life (or, for your own attacker, the one with the least).
          const others = opts.filter((q) => q !== pl);
          const q = atk.controller === pl ? [...others].sort((a, b) => a.life - b.life)[0] : (entry.defender === pl ? [...others].sort((a, b) => b.life - a.life)[0] : null);
          if (!q || q === entry.defender) return;
          pick = { kind: 'player', player: q };
        } else {
          const r = await pl.ctrl.chooseTargets(this, pl, { count: 1, types: [] }, cands, { type: 'reselectAttack' }, source);
          pick = r?.[0]; if (!pick) return;
        }
        if (pick.kind === 'player') { entry.defender = pick.player; entry.pw = null; } else { entry.defender = pick.perm.controller; entry.pw = pick.perm; }
        this.log(`${atk.def.name} now attacks ${pick.kind === 'player' ? pick.player.name : pick.perm.def.name}.`);
        return;
      }
      // Myr Battlesphere: tap any number (X) of untapped creatures of a type; +X/+0 and X damage to what it's attacking.
      case 'tapXBoost': {
        const cands = pl.battlefield.filter((p) => !p.tapped && this.isCreature(p) && this.hasSubtype(p, e.subtype));
        if (!cands.length || source?.zone !== 'battlefield') return;
        const picked = pl.isAI ? cands : await pl.ctrl.chooseCards(this, pl, { title: `Tap any number of untapped ${e.subtype} (X)`, cards: cands, min: 0, max: cands.length, purpose: 'tapCost', source });
        const n = picked.length; if (!n) return;
        for (const p of picked) { p.tapped = true; this.queueEvent('tapped', { subject: p, player: pl }); }
        source.temp.push({ p: n, t: 0 });
        this.log(`${pl.name} taps ${n} ${e.subtype}: ${source.def.name} gets +${n}/+0.`);
        const atk = this.combat?.attackers.find((a) => a.attacker === source);
        if (atk?.pw?.zone === 'battlefield') this.dealDamage(source, { kind: 'perm', perm: atk.pw }, n);
        else if (atk?.defender && !atk.defender.lost && !atk.pw) this.dealDamage(source, { kind: 'player', player: atk.defender }, n);
        return;
      }
      case 'exileWholeGy': {
        const who = e.who === 'eachOpponent' ? this.opponents(pl) : e.who === 'each' ? [...this.players] : players;
        for (const p of who) { const n = p.graveyard.length; for (const c of [...p.graveyard]) { await this.moveCard(c, 'exile'); if (c.zone === 'exile' && ctx.memo) (ctx.memo.exiled ||= []).push(c); } if (n) this.log(`${p.name}'s graveyard (${n}) is exiled.`); }
        return;
      }
      case 'exileGy': {
        const cnt = e.n === 'x' ? x : e.n === '2x' ? 2 * x : e.n;
        if (!(cnt > 0)) return;
        const mvCap = e.maxMv === '@selfPower' || e.maxMv === '@selfPowerLess' ? (source?.zone === 'battlefield' ? this.power(source) - (e.maxMv === '@selfPowerLess' ? 1 : 0) : -1) : e.maxMv; // v1.150
        const pool = (e.ofThat ? [ctx.that || (this.combat?.attackers || []).find((a) => a.attacker === source)?.defender].filter(Boolean) : e.yours ? [pl] : e.opp ? this.opponents(pl) : this.players).flatMap((q) => q.graveyard).filter((c) => (!e.filter || this.cardMatchesText(c.def, e.filter)) && (!e.fromBfTurn || c.diedTurn === this.turn) && (mvCap == null || (c.def.cmc || 0) <= mvCap) && (!e.mvX || (c.def.cmc || 0) === x) && (!e.cycling || Object.keys(c.def.kw || {}).some((k) => /cycling$/.test(k))));
        if (e.castCopy) { // v1.150: Psionic Ritual, Narset — exile it and cast a copy of it without paying its mana cost
          if (!pool.length) return;
          const best = [...pool].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0];
          const [c] = pl.isAI ? [best] : await pl.ctrl.chooseCards(this, pl, { title: 'Exile a card from a graveyard and cast a copy of it', cards: pool, min: 1, max: 1, purpose: 'tutor' });
          if (!c) return;
          await this.moveCard(c, 'exile'); this.lastExiledGy = c; this.lastAffected = c; this.log(`${c.def.name} is exiled from a graveyard.`);
          if (c.zone !== 'exile' || (!pl.isAI && !(await pl.ctrl.yesNo(this, pl, `Cast a copy of ${c.def.name} without paying its mana cost?`, c)))) return;
          const cp = { ...this.makeCard(c.def, pl), isCopy: true, castCopy: true }; this.put(cp, pl, 'exile');
          this.log(`${pl.name} casts a copy of ${c.def.name} without paying its mana cost.`);
          const ok = await this.castSpell(pl, cp, { free: true, exileAfter: true }); if (!ok && cp.zone === 'exile') this.remove(cp);
          return;
        }
        if (!pool.length) return;
        const pick = pl.isAI ? [...pool].sort((a2, b2) => (b2.owner !== pl) - (a2.owner !== pl) || (b2.def.isCreature - a2.def.isCreature) || b2.def.cmc - a2.def.cmc).slice(0, cnt) : await pl.ctrl.chooseCards(this, pl, { title: 'Exile a card from a graveyard', cards: pool, min: e.upTo ? 0 : 1, max: cnt, purpose: 'exile' });
        if (e.single && pick.length > 1) { const from = pick[0].owner; pick.splice(0, pick.length, ...pick.filter((c) => c.owner === from)); } // v1.158: "from a single graveyard" — the first card's
        for (const c of pick) { await this.moveCard(c, 'exile'); if (c.zone === 'exile' && source?.id) c.flags.exiledWith = source.id; if (c.zone === 'exile' && ctx.memo) (ctx.memo.exiled ||= []).push(c); this.lastExiledGy = c; this.lastAffected = c; this.log(`${c.def.name} is exiled from a graveyard.`); }
        return;
      }
      case 'sacIt': { const t = ctx.memo?.biteMine?.zone === 'battlefield' ? ctx.memo.biteMine : ctx.subject?.zone === 'battlefield' && ctx.subject.controller === pl ? ctx.subject : source; this.lastDid = false; if (t?.zone === 'battlefield') { const pw = this.isCreature(t) ? Math.max(0, this.power(t)) : 0; if (ctx.memo) ctx.memo.sacPower = pw; this.log(`${pl.name} sacrifices ${t.def.name}.`); await this.sacrifice(t); this.lastDid = true; } return; }
      // ---- v1.133 (nightly) ----
      case 'exileGyAll': { // "Exile all [creature] cards from target player's graveyard / all graveyards" (Bojuka Bog, Honor the Fallen)
        const who = e.who === 'target' ? players : e.who === 'all' ? [...this.players] : e.who === 'opponents' ? this.opponents(pl) : e.who === 'you' ? [pl] : [ctx.that?.graveyard ? ctx.that : players[0] || (ctx.targets || []).flat().find((z) => z?.kind === 'player')?.player].filter(Boolean);
        const parts = (e.filter || '').split(/,? and |, | or /).map((w) => w.trim()).filter(Boolean);
        const ok = (c) => (!parts.length || (parts.every((w) => w.startsWith('non')) ? parts.every((w) => this.cardMatchesText(c.def, w)) : parts.some((w) => this.cardMatchesText(c.def, w)))) && !(e.exceptBasic && c.def.isLand && c.def.supertypes?.includes('basic')) && (!e.fromBfTurn || c.diedTurn === this.turn);
        let k = 0;
        for (const q of who) for (const c of q.graveyard.filter(ok)) { await this.moveCard(c, 'exile'); if (c.zone === 'exile') { k++; if (ctx.memo) (ctx.memo.exiled ||= []).push(c); } }
        if (ctx.memo) ctx.memo.exiledN = (ctx.memo.exiledN || 0) + k;
        this.log(`${k} card${k === 1 ? '' : 's'} exiled from ${who.length === 1 ? `${who[0].name}'s graveyard` : 'graveyards'}.`); return;
      }
      case 'homeward': { // Homeward Path: each player gains control of all creatures they own
        for (const p of this.allPerms()) if (this.isCreature(p) && p.controller !== p.owner && !p.owner.lost) { this.remove(p); p.controller = p.owner; p.zone = null; this.put(p, p.owner, 'battlefield'); p.sick = true; this.log(`${p.owner.name} gains control of ${p.def.name}.`); }
        return;
      }
      case 'handToBottom': { // Fire Prophecy: "You may put a card from your hand on the bottom of your library. If you do, draw a card."
        this.lastDid = false; if (!pl.hand.length) return;
        if (e.may && !pl.isAI && !(await pl.ctrl.yesNo(this, pl, 'Put a card from your hand on the bottom of your library?', source))) return;
        const pick = pl.isAI ? [...pl.hand].sort((a2, b2) => (a2.def.isLand - b2.def.isLand) * (pl.battlefield.filter((q) => this.isLand(q)).length >= 5 ? -1 : 1) || a2.def.cmc - b2.def.cmc)[0] : (await pl.ctrl.chooseCards(this, pl, { title: 'Put a card on the bottom of your library', cards: [...pl.hand], min: 1, max: 1 }))[0];
        if (!pick) return; this.remove(pick); pick.zone = null; this.put(pick, pl, 'library'); this.remove(pick); pl.library.unshift(pick); pick.zone = 'library';
        this.lastDid = true; this.log(`${pl.name} puts a card from their hand on the bottom of their library.`); return;
      }
      case 'destroyThatCombatant': { const q = ctx.that; if (q?.def && q.zone === 'battlefield') await this.destroy(q); return; } // v1.135: "destroy that creature" (the creature it blocked)
      case 'dmgMinusHand': { const q = ctx.that; if (!q || q.lost) return; const k = Math.max(0, e.k - q.hand.length); if (k) this.dealDamage(source, { kind: 'player', player: q }, k); return; } // v1.135
      case 'bounceSelfEOC': if (source?.zone === 'battlefield') { source.flags.bounceEndCombat = true; this.log(`${source.def.name} will return to its owner's hand at end of combat.`); } return;
      case 'sacSelfEOC': if (source?.zone === 'battlefield') { source.flags.sacEndCombat = true; this.log(`${source.def.name} will be sacrificed at end of combat.`); } return;
      case 'nextISCopy': pl.nextISCopy = { turn: this.turn, n: (pl.nextISCopy?.turn === this.turn ? pl.nextISCopy.n : 0) + 1 }; this.log(`${pl.name}'s next instant or sorcery spell this turn will be copied.`); return;
      case 'returnSelfEnduring': { // the Enduring cycle: back as an enchantment that isn't a creature
        if (!source || source.zone !== 'graveyard' || !source.def.types.includes('creature')) return;
        await this.moveCard(source, 'battlefield', { controller: source.owner, flags: { notCreature: true } });
        if (source.zone === 'battlefield') { source.flags.notCreature = true; this.log(`${source.def.name} returns to the battlefield as an enchantment (not a creature).`); }
        return;
      }
      case 'enduringMark': return;
      case 'exileDyingTurn': this.exileDyingTurn = this.turn; this.log('Creatures that would die this turn are exiled instead.'); return;
      case 'bounceOwn': {
        this.lastDid = false;
        const cands = pl.battlefield.filter((c) => (!e.other || c !== source) && (e.filter === 'permanent' || this.cardMatchesText(c.def, e.filter) || (e.filter === 'creature' && this.isCreature(c))));
        if (!cands.length) return;
        // v1.132: "you may return another …" — the AI only does it for an "If you do" payoff or a creature with an enters ability worth replaying.
        if (e.may && pl.isAI && !cands.some((c) => c.def.triggers?.some((tr) => (tr.on || []).some?.((o) => o.event === 'etb' && o.self)))) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Return ${e.other ? 'another' : 'a'} ${e.filter} you control to your hand`, cards: cands, min: e.may ? 0 : 1, max: 1, purpose: 'bounce' });
        if (c) { this.log(`${c.def.name} returns to ${pl.name}'s hand.`); await this.moveCard(c, 'hand'); this.lastDid = true; }
        return;
      }
      case 'discardUnless': {
        if (e.who === 'prevPlayer') { for (const q of this.whoList(e, ctx, pl, players, source)) await this.runEffect({ ...e, who: null }, { ...ctx, controller: q }); return; }
        const art = pl.hand.filter((c) => this.cardMatchesText(c.def, e.filter));
        if (art.length && (pl.isAI || await pl.ctrl.yesNo(this, pl, `Discard one ${e.filter} card instead of ${e.n} cards?`))) { const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Discard a ${e.filter} card`, cards: art, min: 1, max: 1, purpose: 'discard' }); if (c) { await this.moveCard(c, 'graveyard'); this.log(`${pl.name} discards ${c.def.name}.`); return; } }
        const k = Math.min(e.n, pl.hand.length); if (!k) return;
        const cs = await pl.ctrl.chooseCards(this, pl, { title: `Discard ${k} cards`, cards: pl.hand, min: k, max: k, purpose: 'discard' });
        for (const c of cs) await this.moveCard(c, 'graveyard');
        this.log(`${pl.name} discards ${k}.`); return;
      }
      case 'shuffleSelfIntoLibrary': { const c = source; if (c && e.fromBf && c.zone === 'battlefield') { await this.moveCard(c, 'library'); if (c.zone === 'library') { this.shuffleLibrary(c.owner); this.log(`${c.def.name} is shuffled into ${c.owner.name}'s library.`); } return; } if (c && c.zone === 'graveyard') { this.remove(c); this.put(c, c.owner, 'library', false); this.shuffleLibrary(c.owner); this.log(`${c.def.name} is shuffled into ${c.owner.name}'s library.`); } return; }
      case 'revealPut': {
        const k = e.n === '@amount' ? (ctx.amount || 0) : this.num(e.n, x);
        const top = pl.library.slice(-k).reverse(); if (!top.length) return;
        this.log(`${pl.name} reveals ${top.map((c) => c.def.name).join(', ')}.`);
        const ok = top.filter((c) => this.cardMatchesText(c.def, e.filter));
        const take = !ok.length ? [] : pl.isAI ? ok : await pl.ctrl.chooseCards(this, pl, { title: `Put any number onto the ${e.dest === 'hand' ? 'hand' : 'battlefield'}`, cards: ok, min: 0, max: ok.length, purpose: 'take' });
        for (const c of top) this.remove(c);
        for (const c of take) { if (e.dest === 'hand') this.put(c, pl, 'hand'); else { this.put(c, pl, 'library'); await this.moveCard(c, 'battlefield', { controller: pl }); } }
        for (const c of shuffle(top.filter((c) => !take.includes(c)), this.rng)) this.put(c, pl, e.rest === 'graveyard' ? 'graveyard' : 'library', false);
        return;
      }
      case 'revealUntil': {
        const revealed = []; let hit = null;
        while (pl.library.length) { const c = pl.library[pl.library.length - 1]; revealed.push(c); if (this.cardMatchesText(c.def, e.filter) && (!e.share || (ctx.subject && this.sharesCreatureType(ctx.subject, c)))) { hit = c; break; } this.remove(c); }
        if (e.rest === 'random') for (let i = revealed.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [revealed[i], revealed[j]] = [revealed[j], revealed[i]]; } // v1.163: Heirloom Blade
        this.log(`${pl.name} reveals ${revealed.length} card(s)${hit ? ` and finds ${hit.def.name}` : ''}.`);
        if (hit) { if (e.dest === 'battlefield') await this.moveCard(hit, 'battlefield', { controller: pl }); else { this.remove(hit); this.put(hit, pl, 'hand'); } }
        for (const c of revealed) if (c !== hit) this.put(c, pl, e.rest === 'graveyard' ? 'graveyard' : 'library', false);
        if (e.hurts) this.dealDamage(source, { kind: 'player', player: pl }, revealed.length); // v1.170: Audacious Reshapers
        return;
      }
      case 'dig': {
        const k = Math.min(this.num(e.n, x), pl.library.length);
        const top = pl.library.slice(-k).reverse();
        const permOk = (c) => (c.def.isPermanentCard || c.def.isLand) && !(/nonland/.test(e.filter) && c.def.isLand);
        let ok = top.filter((c) => !e.filter || (/permanent/.test(e.filter) ? permOk(c) && (() => { const w = e.filter.replace(/\b(nonland|permanent)\b/g, '').trim(); return !w || this.cardMatchesText(c.def, w); })() : this.cardMatchesText(c.def, e.filter)));
        if (e.maxTotalMv != null) ok = ok.filter((c) => (c.def.cmc || 0) <= e.maxTotalMv);
        let picked;
        if (e.maxTotalMv != null && pl.isAI) {
          // Fit as much mana value as possible under the cap, biggest first.
          picked = []; let left = e.maxTotalMv;
          for (const c of [...ok].sort((a, b) => (b.def.cmc || 0) - (a.def.cmc || 0))) if ((c.def.cmc || 0) <= left && picked.length < e.take) { picked.push(c); left -= c.def.cmc || 0; }
        } else {
          picked = ok.length ? await pl.ctrl.chooseCards(this, pl, { title: `Look at the top ${k}: choose ${e.take >= 99 ? 'any number' : 'up to ' + e.take}${e.filter ? ' (' + e.filter + ')' : ''}${e.maxTotalMv != null ? ` with total mana value ${e.maxTotalMv} or less` : ''}`, cards: ok, min: 0, max: Math.min(e.take, ok.length), purpose: e.dest === 'battlefield' ? 'reanimate' : 'tutor', seen: top }) : [];
          if (e.maxTotalMv != null) { let tot = 0; picked = picked.filter((c) => { const mv = c.def.cmc || 0; if (tot + mv > e.maxTotalMv) return false; tot += mv; return true; }); }
        }
        for (const c of picked) { if (e.dest === 'battlefield') await this.moveCard(c, 'battlefield', { controller: pl }); else { this.remove(c); this.put(c, pl, 'hand'); } }
        for (const c of top) if (!picked.includes(c) && c.zone === 'library') { this.remove(c); if (e.rest === 'graveyard') this.put(c, pl, 'graveyard'); else this.put(c, pl, 'library', false); }
        this.log(`${pl.name} looks at the top ${k} and takes ${picked.length}.`);
        return;
      }
      case 'copyToken': {
        const list = (e.who === 'self' ? [source] : e.who === 'subject' ? [ctx.subject] : perms).filter(Boolean);
        if (e.gy) { // v1.158: a creature card in your graveyard (Feldon of the Third Path)
          const cs = pl.graveyard.filter((c) => this.cardMatchesText(c.def, e.gy)); if (!cs.length) return;
          const [pick] = pl.isAI ? [[...cs].sort((a2, b2) => (b2.def.cmc || 0) - (a2.def.cmc || 0))[0]] : await pl.ctrl.chooseCards(this, pl, { title: `Copy which ${e.gy} card?`, cards: cs, min: 1, max: 1, purpose: 'copy' }); if (!pick) return; list.push(pick);
        }
        if (e.who === 'imprinted') { const c = this.exiledWith(source).filter((z) => z.def.isCreature || z.def.isPermanent !== false)[0]; if (!c) return; list.splice(0, list.length, c); } // v1.166: Mimic Vat
        if (e.forPrev && ctx.subject?.controller && ctx.subject.controller !== pl) return this.runEffect({ ...e, forPrev: false }, { ...ctx, controller: ctx.subject.controller }); // v1.154: "that creature's controller creates …" (Bramble Sovereign)
        for (const p of list) {
          if (!p.def.sf || !['battlefield', 'graveyard', 'exile'].includes(p.zone)) continue;
          const sf = e.except ? this.exceptSf(p.def.sf, e.except) : e.nonLegendary ? { ...p.def.sf, type_line: String(p.def.sf.type_line || '').replace(/Legendary\s+/, '') } : e.addType && !p.def.types.includes(e.addType.toLowerCase()) ? { ...p.def.sf, type_line: `${e.addType} ${p.def.sf.type_line}`.replace(/^(\w+) Legendary /, 'Legendary $1 ') } : p.def.sf;
          const k = this.tokenCount(pl, {}, e.n != null ? n : 1);
          for (let i = 0; i < k; i++) { const c = await this.createTokenFromSf(pl, sf, e.nonLegendary || e.addType || e.except ? null : p.def); if (e.tapped && c) c.tapped = true; if (e.haste) c.temp.push({ p: 0, t: 0, keywords: ['haste'] }); if (e.except?.counter) this.addCounters(c, 'p1p1', e.except.counter); if (ctx.memo) (ctx.memo.created ||= []).push(c); ctx.memo && (ctx.memo.prev = [{ perm: c, controller: pl, power: this.power(c) }]); }
        }
        if (list.length) await this.extraMutagen(pl);
        return;
      }
      // v1.115: flicker — exile the targets, then return them together (tapped / under your control / with a +1/+1 counter as written).
      // A commander is exiled and comes straight back, so its owner doesn't move it to the command zone (it never stays in exile).
      // Tokens cease to exist in exile (rule 111.8) and don't return.
      case 'flicker': {
        const back = [];
        for (const p of perms) { const ctl = e.yours ? pl : p.owner; await this.moveCard(p, 'exile', { returnsAtOnce: true }); if (p.zone === 'exile') back.push([p, ctl]); }
        const returned = [];
        for (const [p, ctl] of back) { await this.moveCard(p, 'battlefield', { controller: ctl, tapped: !!e.tapped, ...(e.p1p1 ? { p1p1: e.p1p1 } : {}) }); if (p.zone === 'battlefield') { returned.push(p); this.lastAffected = p; } }
        if (returned.length) { this.log(`${returned.map((p) => p.def.name).join(', ')} ${returned.length === 1 ? 'is' : 'are'} exiled and returned to the battlefield${e.p1p1 ? ' with a +1/+1 counter' : ''}.`); if (ctx.memo) ctx.memo.prev = returned.map((p) => ({ perm: p, controller: p.controller, power: this.isCreature(p) ? this.power(p) : 0 })); }
        return;
      }
      case 'returnPrev': for (const p of ctx.memo?.prev?.length || !e.yours || !ctx.subject ? ctx.memo?.prev || [] : [{ perm: ctx.subject }]) { const c = p.perm; if (c.zone === 'exile' || c.zone === 'graveyard') await this.moveCard(c, 'battlefield', { controller: e.yours ? pl : c.owner }); if (ctx.memo && c.zone === 'battlefield') (ctx.memo.reanimated ||= []).push(c); } return;
      case 'untapAttackers': { const ids = new Set(e.now ? (this.combat?.attackers || []).map((a) => a.attacker.id) : this.th.attacks.flatMap((r) => r.ids)); const list = this.allPerms().filter((p) => ids.has(p.id)); for (const p of list) p.tapped = false; if (list.length) this.log(`Untaps ${list.map((p) => p.def.name).join(', ')}.`); return; } // v1.115
      case 'untapAll': for (const p of pl.battlefield) if (e.types === 'permanents' || (e.types === 'lands' ? this.isLand(p) : this.isCreature(p))) p.tapped = false; return;
      case 'tapAllOpp': for (const o of this.opponents(pl)) for (const p of o.battlefield) if (this.isCreature(p)) p.tapped = true; return;
      case 'pumpAll': for (const p of this.allPerms()) if (this.isCreature(p) && !(e.other && p === source)) p.temp.push({ p: this.signed(e.p, x), t: this.signed(e.t, x) }); return;
      case 'returnSelf': if (source.zone === 'stack' && ctx.item && ctx.item.card === source) { ctx.item.buyback = true; return; } // v1.132: a resolving spell ("If you win, return ~ to its owner's hand")
        if (source.zone === 'battlefield') { this.log(`${source.def.name} returns to ${source.owner.name}'s hand.`); await this.moveCard(source, 'hand'); return; }
        if (source.zone === 'graveyard') { this.remove(source); this.put(source, source.owner, 'hand'); this.log(`${source.def.name} returns to ${source.owner.name}'s hand.`); } return;
      case 'addMana': {
        if (e.keepSym) { const k = this.num(e.n, x); for (let i = 0; i < k; i++) for (const c of e.symbols) (pl.poolR ||= []).push({ c, only: null, keep: this.turn }); if (k) this.log(`${pl.name} adds ${k} {${e.symbols.join('')}}, kept until end of turn.`); return; } // v1.150: Sakiko
        if (e.colorsAmong) { const cols = ['W', 'U', 'B', 'R', 'G'].filter((k) => pl.battlefield.some((q) => this.colorsOf(q).includes(k))); pl.pool.push(...cols); return; }
        if (e.only || e.keep) {
          const k = this.num(e.n, x);
          const one = e.oneColor && k ? await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']) : null; // Photon: all of one colour
          for (let i = 0; i < k; i++) { const c = one || await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']); (pl.poolR ||= []).push({ c, only: e.only || null, keep: e.keep ? this.turn : null }); }
          if (k) this.log(`${pl.name} adds ${k} mana${e.only === 'spell' ? ' (spells only)' : e.only ? ` (${e.only} spells only)` : ''}${e.keep ? ', kept until end of turn' : ''}.`);
          return;
        }
        if (e.hasteMark) { for (const c of e.symbols) (pl.poolR ||= []).push({ c, only: null, haste: true }); this.log(`${pl.name} adds ${e.symbols.map((c) => `{${c}}`).join('')}.`); return; } // v1.168: Arena of Glory
        if (e.combo) { for (let i = 0; i < n; i++) pl.pool.push(e.combo.length === 1 ? e.combo[0] : await pl.ctrl.chooseColor(this, pl, e.combo)); return; }
        if (e.perPower) { const c = ctx.subject?.zone === 'battlefield' ? ctx.subject : source?.zone === 'battlefield' ? source : null; const k = c ? Math.max(0, this.power(c)) : 0; for (let i = 0; i < k; i++) (pl.poolR ||= []).push({ c: e.perPower, only: null, keep: this.turn }); this.log(`${pl.name} adds ${k} ${e.perPower}.`); return; }
        if (e.perSacMv) { const k = (ctx.memo?.sacMv ?? ctx.sacMv ?? 0); for (let i = 0; i < k; i++) pl.pool.push(e.perSacMv); return; }
        if (e.thresholdSymbols && pl.graveyard.length >= 7) { pl.pool.push(...e.thresholdSymbols); return; }
        if (e.oneColor && !e.symbols) { const c1 = n > 0 ? await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']) : null; for (let i = 0; i < n; i++) pl.pool.push(c1); if (n) this.log(`${pl.name} adds ${n} {${c1}}.`); return; }
        if (e.different) { const got = []; for (let i = 0; i < Math.min(5, n); i++) got.push(await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G'].filter((c) => !got.includes(c)))); pl.pool.push(...got); this.log(`${pl.name} adds ${got.map((c) => `{${c}}`).join('')}.`); return; } // v1.135: "N mana of different colors"
        if (e.symbols) { pl.pool.push(...e.symbols); if (ctx.memo) ctx.memo.lastMana = e.symbols.length; }
        else for (let i = 0; i < n; i++) pl.pool.push(await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']));
        return;
      }
      case 'putLand': {
        this.lastDid = false;
        const lands = pl.hand.filter((c) => c.def.isLand && (!e.basic || c.def.supertypes?.includes('basic')));
        if (!lands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: `Put a land onto the battlefield${e.tapped ? ' tapped' : ''}`, cards: lands, min: 0, max: 1, purpose: 'ramp', source });
        if (c) { await this.moveCard(c, 'battlefield', { controller: pl, tapped: e.tapped }); this.lastDid = true; }
        return;
      }
      case 'proliferate': {
        const twice = pl.battlefield.filter((q) => q.def.statics.some((st) => st.kind === 'proliferateTwice')).length; const had = new Map(pl.battlefield.map((q) => [q.id, sum(Object.values(q.counters), (k) => k)])); // v1.167: Tekuthal
        if (twice && !e.again) for (let k = 1; k < 2 ** Math.min(twice, 3); k++) await this.runEffect({ ...e, again: true }, ctx);
        for (const p of pl.battlefield) for (const k of Object.keys(p.counters)) if (k !== 'm1m1' && p.counters[k] > 0) p.counters[k]++;
        for (const o of this.opponents(pl)) { if (o.poison > 0) o.poison++; for (const p of o.battlefield) if (p.counters.m1m1) p.counters.m1m1++; }
        this.queueEvent('proliferated', { player: pl }); // v1.158
        if (ctx.memo && !e.again) ctx.memo.proliferated = pl.battlefield.filter((q) => sum(Object.values(q.counters), (k) => k) > (had.get(q.id) || 0));
        return;
      }
      // v1.158: "~ deals N damage to target player and each creature that player controls" (Flame Wave, Chandra's ultimates).
      case 'damagePlayerAndBoard': for (const q of players) { const board = q.battlefield.filter((c) => this.isCreature(c) || (e.pw && c.def.types.includes('planeswalker'))); this.dealDamage(source, { kind: 'player', player: q }, n); for (const c of board) this.dealDamage(source, { kind: 'perm', perm: c }, n); } return;
      case 'playExiled': { // v1.164
        if (e.milled) { const ms = (ctx.memo?.milled || []).filter((c) => c.zone === 'graveyard' && c.owner === pl); for (const c of ms) c.flags.castFromGyTurn = this.turn; if (ms.length) this.log(`${pl.name} may play ${ms.map((c) => c.def.name).join(', ')} from the graveyard this turn.`); return; } // Tablet of Discovery
        const cs = (ctx.memo?.exiled || []).filter((c) => c.zone === 'exile' && !c.isToken);
        for (const c of cs) { Object.assign(c.flags, { playBy: pl, playUntil: e.until === 'exiled' ? 1e9 : (pl.turnsTaken || 0) + 1, ...(e.castOnly ? { castOnly: true } : {}), ...(e.anyMana ? { anyMana: e.anyMana } : {}), ...(e.exileAfter ? { exileAfterCast: true } : {}) }); if (e.until === 'eot') c.flags.playOnlyTurn = this.turn; else delete c.flags.playOnlyTurn; }
        if (cs.length) this.log(`${pl.name} may ${e.castOnly ? 'cast' : 'play'} ${cs.map((c) => (c.flags.faceDown ? 'a face-down card' : c.def.name)).join(', ')} ${e.until === 'next' ? 'until the end of their next turn' : e.until === 'eot' ? 'this turn' : 'for as long as it stays exiled'}${e.anyMana ? ' (with mana of any color)' : ''}.`);
        return;
      }
      case 'mayPlay': { const cs = (ctx.memo?.exiled || []).filter((c) => c.zone === 'exile' && !c.isToken); for (const c of cs) { c.flags.playBy = pl; c.flags.playUntil = (pl.turnsTaken || 0) + 1; if (!e.next) c.flags.playOnlyTurn = this.turn; } if (cs.length) this.log(`${pl.name} may play ${cs.map((c) => c.def.name).join(', ')} ${e.next ? 'until the end of their next turn' : 'this turn'}.`); return; }
      // v1.159: Squad's trigger — one token copy for each time it was paid (a copy's own squad wasn't paid, so it stops there).
      case 'squadTokens': { const k = this.tokenCount(pl, {}, source?.flags?.squad || 0); if (!source?.def?.sf) return; for (let i = 0; i < k; i++) { const c = await this.createTokenFromSf(pl, source.def.sf, source.def); if (ctx.memo && c) (ctx.memo.created ||= []).push(c); } if (k) this.log(`${pl.name} creates ${k} token cop${k > 1 ? 'ies' : 'y'} of ${source.def.name} (squad).`); return; }
      // "… of an opponent's choice you don't control" (Volcanic Offering): that opponent picks as it happens.
      case 'oppChoice': {
        const done = new Set((ctx.memo?.prev || []).map((z) => z.perm)); const cands = this.legalTargets(e.spec, pl, source).map((z) => z.perm).filter((q) => q && !done.has(q)); const opps = this.opponents(pl).filter((o) => !o.lost); if (!cands.length || !opps.length) return;
        const opp = pl.isAI || opps.length === 1 ? [...opps].sort((a2, b2) => a2.battlefield.length - b2.battlefield.length)[0] : (await pl.ctrl.pickPlayer?.('Which opponent chooses?', opps)) || opps[0];
        const best = [...cands].sort((a2, b2) => (a2.controller === opp) - (b2.controller === opp) || (a2.controller === opp ? 1 : -1) * ((a2.def.cmc || 0) - (b2.def.cmc || 0)))[0];
        const [p] = opp.isAI ? [best] : await opp.ctrl.chooseCards(this, opp, { title: `${source?.def?.name || 'Effect'}: you choose what is ${e.act === 'destroy' ? 'destroyed' : `dealt ${e.n} damage`}`, cards: cands, min: 1, max: 1, purpose: 'edict' });
        const q = p || best; this.log(`${opp.name} chooses ${q.def.name}.`); await this.runEffect(e.act === 'destroy' ? { type: 'destroy' } : { type: 'damage', n: e.n }, { ...ctx, t: [{ kind: 'perm', perm: q }] }); return;
      }
      // "… unless its controller has ~ deal N damage to them": its controller decides.
      case 'unlessDamage': {
        const p = perms[0]; if (!p) return; const who = p.controller; const worth = this.isCreature(p) ? this.power(p) + (p.def.cmc || 0) : 3;
        const take = n > 0 && !who.lost && (who.isAI ? who.life > n * 3 + 5 && worth >= n : await who.ctrl.yesNo(this, who, `${source?.def?.name || 'Effect'}: take ${n} damage to save ${p.def.name}?`, p));
        if (take) { this.log(`${who.name} takes ${n} damage instead.`); this.dealDamage(source, { kind: 'player', player: who }, n); return; }
        await this.runEffect(e.effect, { ...ctx, t: [{ kind: 'perm', perm: p }] }); return;
      }
      // Crooked Scales: a lost flip destroys your creature unless you pay and flip again.
      case 'flipAgain': {
        const mine = perms[0]; const theirs = (ctx.targets || []).flat().map((z) => z?.perm).find((q) => q && q !== mine && q.zone === 'battlefield' && q.controller !== pl);
        for (let i = 0; i < 20 && mine; i++) {
          const plan = planPayment(this, pl, parseCost(e.cost), 0, 0, { artifact: true });
          if (!plan || !(await pl.ctrl.yesNo(this, pl, `Pay ${e.cost.toUpperCase()} and flip again? If you don't, ${mine.def.name} is destroyed.`, source))) { await this.runEffect({ type: 'destroy' }, { ...ctx, t: [{ kind: 'perm', perm: mine }] }); return; }
          await executePayment(this, pl, plan); const f = this.flipCoins(pl, 1, source);
          if (f.won) { if (theirs) await this.runEffect({ type: 'destroy' }, { ...ctx, t: [{ kind: 'perm', perm: theirs }] }); return; }
        }
        return;
      }
      case 'tuckAll': { const list = this.allPerms().filter((q) => (e.what === 'creatures' ? this.isCreature(q) : e.what === 'nonland permanents' ? !this.isLand(q) : this.isType(q, e.what.replace(/s$/, '')))); this.log(`All ${e.what} are put on the bottom of their owners' libraries.`); for (const q of list) if (q.zone === 'battlefield') await this.moveCard(q, 'library', { top: false }); return; }
      // v1.158: Radiance / "each other creature with the same name": the same effect on the target and on every match.
      case 'spreadLike': {
        const p0 = perms[0]; if (!p0) return;
        if (e.effect.protChoice) { const pc = await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']); const { protChoice, ...z } = e.effect; e = { ...e, effect: { ...z, keywords: [...(z.keywords || []), 'prot:' + (pl.isAI ? this.protColorFor(pl) || pc : pc)] } }; } // one colour for all of them
        const cols = this.colorsOf(p0); const cre = this.isCreature(p0); const ench = !cre && p0.def.types.includes('enchantment');
        const like = this.allPerms().filter((q) => q !== p0 && !(e.tokensOnly && !q.isToken) && (cre ? this.isCreature(q) : ench ? q.def.types.includes('enchantment') : this.isType(p0, 'land') ? this.isLand(q) : true) && !(e.sameCtl && q.controller !== p0.controller) && (e.by === 'color' ? this.colorsOf(q).some((k) => cols.includes(k)) : q.def.name === p0.def.name));
        for (const q of [p0, ...like]) if (q.zone === 'battlefield') await this.runEffect(e.effect, { ...ctx, t: [{ kind: 'perm', perm: q }], targets: [[{ kind: 'perm', perm: q }]] });
        return;
      }
      case 'exploited': if (source) this.queueEvent('exploited', { subject: source, player: pl }); return; // v1.158
      default:
        return this.assist(pl, source, [`(${e.type})`]);
    }
  }

  // If the source card lists this token on Scryfall, use the real token (with its art).
  async officialToken(e, source, x) {
    if (!this.io.fetchToken || !source?.def?.tokenParts?.length) return null;
    const want = String(e.name || '').toLowerCase().replace(/ token$/, '');
    const part = source.def.tokenParts.find((t) => t.name.toLowerCase() === want);
    if (!part) return null;
    try {
      const sf = await this.io.fetchToken(part.id);
      if (!sf) return null;
      if (!e.kind && !e.sf && (String(sf.power) !== String(this.signed(e.p, x)) || String(sf.toughness) !== String(this.signed(e.t, x)))) return null;
      return sf;
    } catch { return null; }
  }

  async createToken(pl, e, x = 0, source = null, opts = {}) {
    if (this.cutpurse?.turn === this.turn && this.opponents(this.players[this.cutpurse.by]).includes(pl)) pl = this.players[this.cutpurse.by]; // v1.170: Crafty Cutpurse
    { const ex = !e.sf && this.activePlayer() === pl && pl.battlefield.find((q) => q.def.statics.some((st) => st.kind === 'esix') && (q.flags.esix?.turn !== this.turn || (q.flags.esix.seq === this.effSeq && q.flags.esix.pick))); // v1.170: Esix
      if (ex) { const seq = this.effSeq ?? null; if (ex.flags.esix?.turn !== this.turn) { const cs = this.allPerms().filter((q) => q !== ex && this.isCreature(q) && q.def.sf); const val = (q) => this.power(q) + this.toughness(q); const [c] = !cs.length ? [] : pl.isAI ? [...cs].sort((a, b) => val(b) - val(a)) : await pl.ctrl.chooseCards(this, pl, { title: 'Esix: create copies of a creature instead?', cards: cs, min: 0, max: 1, purpose: 'copy', source: ex }) || []; ex.flags.esix = { turn: this.turn, seq, pick: c?.id || null }; }
        const c = this.allPerms().find((q) => q.id === ex.flags.esix.pick); if (c) { this.log(`${ex.def.name}: a copy of ${c.def.name} is created instead.`); return this.createTokenFromSf(pl, { ...c.def.sf }); } } }
    let sf = await this.officialToken(e, source, x);
    if (!sf) {
      const kind = e.kind;
      if (e.sf) sf = e.sf;
      else if (kind && PREDEFINED[kind]) sf = PREDEFINED[kind];
      else if (kind) sf = { name: e.name, type_line: `Token Artifact — ${e.name}`, oracle_text: '' };
      else {
        const cap = (w) => w.replace(/\b[a-z]/g, (c) => c.toUpperCase());
        const kwText = (e.keywords || []).map((k) => k[0].toUpperCase() + k.slice(1)).join(', ');
        const extra = e.text ? e.text.replace(/~/g, 'this creature').replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/([.:] )([a-z])/g, (_, a, b) => a + b.toUpperCase()) : '';
        const subs = cap((e.subtypes && e.subtypes.length ? e.subtypes.join(' ') : e.name) || 'Token');
        sf = { name: /token$/i.test(e.name) || e.name === 'Walker' || (e.subtypes?.length && cap(e.subtypes.join(' ')) !== e.name) ? e.name : `${e.name} Token`, type_line: `${e.legendary ? 'Legendary ' : ''}Token ${e.artifact ? 'Artifact ' : ''}${e.enchantment ? 'Enchantment ' : ''}Creature — ${subs}`, oracle_text: [kwText, extra].filter(Boolean).join('\n'), power: String(this.signed(e.p, x)), toughness: String(this.signed(e.t, x)), colors: e.colors || [], keywords: e.keywords || [] };
      }
      const cImg = customTokenImage(sf.name); if (cImg && !sf.image_uris) sf = { ...sf, image_uris: cImg }; // v1.138: Megazord / Ultrazord art
      sf = { ...sf, oracle_id: sf.oracle_id || 'token:' + sf.name + ':' + (sf.power || '') + (sf.toughness || '') + ':' + (sf.oracle_text || '').length, cmc: 0, color_identity: [] };
    }
    const def = makeDef(sf);
    def.isTokenDef = true;
    const c = this.makeCard(def, pl);
    c.isToken = true;
    c.zone = null;
    this.put(c, pl, 'battlefield');
    pl.tokensCreatedTurn = (pl.tokensCreatedTurn || 0) + 1;
    this.stats.tokens = this.stats.tokens || {}; this.stats.tokens[pl.index] = (this.stats.tokens[pl.index] || 0) + 1;
    await this.enterBattlefield(c, { tapped: e.tapped, attachTo: opts.attachTo });
    // "…that's tapped and attacking": join the current attack.
    if (e.attacking && this.combat && this.combat.attacker === pl && this.isCreature(c)) {
      const with_ = this.combat.attackers.find((a) => a.attacker === source);
      const def2 = with_?.defender || this.combat.attackers[0]?.defender || this.opponents(pl)[0];
      if (def2) this.combat.attackers.push({ attacker: c, defender: def2, pw: with_?.pw || null, blockers: [] });
    }
    return c;
  }

  // v1.161: put a card onto the battlefield face down as a 2/2 (from the library, or from hand for Kozilek).
  async manifestCard(o, card) {
    this.remove(card); card.zone = null; this.put(card, o, 'exile'); card.flags.manifested = true;
    const mf = await this.createToken(o, { name: 'Manifest', subtypes: [], p: '2', t: '2', colors: [], keywords: [] }, 0, null);
    if (mf) mf.manifestOf = card; return mf;
  }
  // v1.164: a copy "except it's a 4/4 Hero in addition to its other types and has haste".
  exceptSf(sf0, x) {
    const sf = { ...(sf0.card_faces?.length && !sf0.type_line?.includes('//') ? sf0 : sf0.card_faces?.length ? { ...sf0, ...sf0.card_faces[0], card_faces: undefined, layout: 'normal' } : sf0) };
    let [left, right = ''] = String(sf.type_line || '').split(' — '); if (x.nonLegendary) left = left.replace(/Legendary\s+/, ''); if (x.legendary && !/Legendary/.test(left)) left = `Legendary ${left}`;
    for (const t of x.types || []) if (!left.includes(t)) left = t === 'Creature' ? `${left} Creature` : left.replace(/^((?:Legendary |Snow |Basic )*)/, `$1${t} `);
    for (const s of x.subs || []) if (!right.split(' ').includes(s)) right = [right, s].filter(Boolean).join(' ');
    sf.type_line = right ? `${left} — ${right}` : left;
    if (x.pt) { sf.power = String(x.pt[0]); sf.toughness = String(x.pt[1]); } if (x.colors) sf.colors = [...new Set([...(sf.colors || []), ...x.colors])];
    if (x.kws) { const cap = (w) => w[0].toUpperCase() + w.slice(1); sf.oracle_text = [x.kws.map(cap).join(', '), sf.oracle_text].filter(Boolean).join('\n'); sf.keywords = [...(sf.keywords || []), ...x.kws.map(cap)]; }
    if (x.name) sf.name = x.name.replace(/~/g, 'Mishra').replace(/\b[a-z]/g, (c, i, s2) => (s2[i - 1] === "'" ? c : c.toUpperCase()));
    sf.oracle_id = `${sf.oracle_id || sf.name}:${JSON.stringify(x)}`; delete sf.id; return sf;
  }
  async createTokenFromSf(pl, sf, shareDef = null, flags = null) {
    const def = shareDef ? { ...shareDef } : makeDef(sf);
    def.isTokenDef = true;
    const c = this.makeCard(def, pl);
    c.isToken = true; c.zone = null; if (flags) Object.assign(c.flags, flags);
    this.put(c, pl, 'battlefield');
    await this.enterBattlefield(c, {});
    this.log(`${pl.name} creates a ${def.name} token.`);
    return c;
  }

  // ---------- combat ----------
  canAttack(p) {
    if (!this.isCreature(p) || p.tapped) return false;
    if (p.sick && !this.hasKw(p, 'haste')) return false;
    const kw = this.keywords(p);
    for (const q of this.allPerms()) for (const st of q.def.statics) { // v1.170
      if (st.kind === 'onlyKwAttack' && !st.kws.some((k) => kw.has(k))) return false;
      if (st.kind === 'castersCantAttack' && this.opponents(q.controller).includes(p.controller) && this.histCount('casts', { ctl: p.controller }) > 0) return false;
    }
    if ((kw.has('defender') && !kw.has('attacksDespiteDefender')) || kw.has('pacified') || kw.has('noattack')) return false;
    { const nl = p.def.statics.find((st) => st.kind === 'needLands'); if (nl && p.controller.battlefield.filter((q) => this.isLand(q)).length < nl.n) return false; } // Topiary Stomper (v1.128)
    { const ai = p.def.statics.find((st) => st.kind === 'attackIfDefLand'); if (ai && !this.opponents(p.controller).some((o) => o.battlefield.some((q) => this.hasSubtype(q, ai.sub)))) return false; } // Pirate Ship (v1.123)
    return true;
  }
  canBlock(blocker, attacker) {
    if (this.allPerms().some((q) => q.controller !== blocker.controller && q.def.statics.some((st) => st.kind === 'subLock' && this.hasSubtype(blocker, st.sub)))) return false; // v1.171: Varchild
    if (!this.isCreature(blocker) || blocker.tapped) return false;
    if (attacker.flags?.noBlockFrom?.turn === this.turn && attacker.flags.noBlockFrom.id === blocker.controller?.id) return false; // v1.168: The Black Gate
    const bkS = (attacker.temp || []).flatMap((t) => (t.backup ? this.backupDef(t.backup).statics : [])); // v1.157: Chomping Kavu's backup
    for (const s of bkS.length ? attacker.def.statics.concat(bkS) : attacker.def.statics) { if (s.kind === 'evadeGreater' && this.power(blocker) > this.power(attacker)) return false; if (s.kind === 'evadePower' && this.power(blocker) <= s.n) return false; if (s.kind === 'evadeLess' && this.power(blocker) < this.power(attacker)) return false; }
    if (attacker.controller?.battlefield.some((q) => q.def.statics.some((st) => st.kind === 'groupEvadeLess') && this.power(blocker) < this.power(q))) return false; // v1.154: Champion of Lambholt
    const bk = this.keywords(blocker); const ak = this.keywords(attacker);
    if (this.protFrom(attacker, blocker)) return false;
    // Landwalk (rule 702.14, v1.84): can't be blocked while the defending player controls a land of that type.
    for (const t of ['swamp', 'island', 'forest', 'mountain', 'plains']) if (ak.has(t + 'walk') && blocker.controller.battlefield.some((p) => this.isLand(p) && this.hasSubtype(p, t))) return false;
    for (const k of ak) if (/^evade:\d+$/.test(k) && this.power(blocker) <= +k.slice(6)) return false; // v1.114: Wrecking Ball Arm
    if (ak.has('nonbasic landwalk') && blocker.controller.battlefield.some((p) => this.isLand(p) && !p.def.supertypes?.includes('basic'))) return false; // v1.114
    if (bk.has('pacified') || bk.has('cantblock')) return false;
    if (this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'colorCantBlock' && this.colorsOf(blocker).includes(st.color)))) return false; // v1.170: Razorjaw Oni
    if (bk.has('decayed') || (bk.has('unleash') && (blocker.counters.p1p1 || 0) > 0)) return false;
    if (ak.has('unblockable')) return false;
    // v1.127: "can't be blocked by creatures with power 3 or greater" / "… by artifact (or white …) creatures"; "Target creature can't block ~ this turn".
    for (const k of ak) {
      if (/^evadeGE:\d+$/.test(k) && this.power(blocker) >= +k.slice(8)) return false;
      if (k === 'evadeBy:flying') { if (bk.has('flying')) return false; continue; } // v1.133: Gnat Alley Creeper
      if (k === 'aloneUnblock' && (this.combat?.attackers || []).length === 1) return false; // v1.133: Dream Prowler
      if (/^evadeBy:/.test(k)) { const w = k.slice(8); if (w === 'artifact' ? this.isType(blocker, 'artifact') : blocker.def.colors.includes(COLOR_OF[w])) return false; }
    }
    if (bk.has('cantblockvs:' + attacker.id)) return false;
    if (this.ringAt(attacker, 1) && this.power(blocker) > this.power(attacker)) return false; // the Ring, level 1
    for (const r of attacker.controller.battlefield) for (const st of r.def.statics) if (st.kind === 'groupEvadeBy' && this.hasSubtype(blocker, st.by) && this.matchesFilter(attacker, st.filter, r.controller, r)) return false; // Graaz
    if (attacker.def.statics.some((st) => st.kind === 'selfEvadeBy' && this.hasSubtype(blocker, st.by))) return false; // Juggernaut (v1.122)
    for (const k of ak) if (/^evadeExcept:/.test(k) && !this.hasSubtype(blocker, k.slice(12))) return false; // Invisibility (v1.123)
    for (const k of ak) { // v1.131: "can't be blocked except by black creatures / creatures with flying or reach"; "…as long as defending player controls an artifact"
      if (/^evadeOnly:/.test(k)) { const w = k.slice(10); const okB = w === 'flyreach' ? bk.has('flying') || bk.has('reach') : w === 'flying' ? bk.has('flying') : w === 'haste' ? bk.has('haste') : w === 'artifact' ? this.isType(blocker, 'artifact') : this.colorsOf(blocker).includes(COLOR_OF[w]); if (!okB) return false; }
      if (/^unblockIfDef:/.test(k)) { const w = k.slice(13); if (blocker.controller.battlefield.some((q) => (w === 'creature with flying' ? this.isCreature(q) && this.hasKw(q, 'flying') : this.isType(q, w) || this.hasSubtype(q, w)))) return false; }
    }
    if (blocker.def.statics.some((st) => st.kind === 'cantBlockPowerGE' && this.power(attacker) >= st.n)) return false; // Ironclaw Orcs (v1.122)
    { const nl = blocker.def.statics.find((st) => st.kind === 'needLands'); if (nl && blocker.controller.battlefield.filter((q) => this.isLand(q)).length < nl.n) return false; } // Topiary Stomper (v1.128)
    for (const q of this.alive) for (const r of q.battlefield) for (const st of r.def.statics) if (st.kind === 'blockOnlyBy' && this.hasSubtype(attacker, st.subtype) && !this.hasSubtype(blocker, st.by)) return false;
    if (ak.has('flying') && !bk.has('flying') && !bk.has('reach')) return false;
    if (ak.has('fear') && !blocker.def.types.includes('artifact') && !blocker.def.colors.includes('B')) return false;
    if (ak.has('intimidate') && !blocker.def.types.includes('artifact') && !blocker.def.colors.some((c) => attacker.def.colors.includes(c))) return false;
    if (ak.has('skulk') && this.power(blocker) > this.power(attacker)) return false;
    if ((ak.has('shadow') || ak.has('horsemanship')) && !bk.has('shadow') && !bk.has('horsemanship')) return false;
    for (const k of ak) if (/^(\w+)walk$/.test(k) && k !== 'landwalk') { const t = k.replace('walk', ''); if (blocker.controller.battlefield.some((l) => this.isLand(l) && l.def.subtypes.includes(t))) return false; }
    return true;
  }

  // v1.170: Master Warcraft — someone else decides which creatures attack and block this turn.
  async warcraftAttack(pl) {
    const by = this.players[this.warcraft.by]; const cs = pl.battlefield.filter((p) => this.canAttack(p)); const foes = this.opponents(pl); if (!cs.length || !foes.length) return [];
    if (by.isAI) return by === pl ? await pl.ctrl.declareAttackers(this, pl) : foes.some((f) => f !== by) ? cs.map((c) => ({ attacker: c, defender: [...foes].filter((f) => f !== by).sort((a, b) => a.life - b.life)[0] })) : [];
    const xs = await by.ctrl.chooseCards(this, by, { title: `Master Warcraft: which of ${pl.name}'s creatures attack?`, cards: cs, min: 0, max: cs.length, purpose: 'attackChoice' }); if (!xs?.length) return [];
    const d = foes.length === 1 ? foes[0] : await by.ctrl.pickPlayer('Whom do they attack?', foes) || foes[0]; return xs.map((c) => ({ attacker: c, defender: d }));
  }
  async warcraftBlock(d, mine) {
    const by = this.players[this.warcraft.by]; const out = []; const used = new Set(); if (by.isAI) return by === d ? await d.ctrl.declareBlockers(this, d, mine) : [];
    for (const a of mine) { const cs = d.battlefield.filter((b) => this.isCreature(b) && !b.tapped && !used.has(b) && this.canBlock(b, a.attacker)); if (!cs.length) continue; const xs = await by.ctrl.chooseCards(this, by, { title: `Master Warcraft: which creatures block ${a.attacker.def.name}?`, cards: cs, min: 0, max: cs.length, purpose: 'blockChoice', source: a.attacker }); for (const b of xs || []) { used.add(b); out.push({ blocker: b, attacker: a.attacker }); } }
    return out;
  }
  async combatPhase(pl) {
    const attackers = this.opponents(pl).length ? this.warcraft?.turn === this.turn ? await this.warcraftAttack(pl) : await pl.ctrl.declareAttackers(this, pl) : [];
    let valid = (attackers || []).filter((a) => a.attacker.zone === 'battlefield' && this.canAttack(a.attacker) && a.defender && !a.defender.lost && a.defender !== pl && !(this.goader(a.attacker) === a.defender.id && this.alive.filter((q) => q !== pl).length > 1) && (!a.pw || (a.pw.zone === 'battlefield' && a.pw.controller === a.defender)));
    // Encore tokens attack the opponent they were made for, if able (Territorial Hellkite: this combat only).
    for (const p of pl.battlefield) {
      const must = p.flags.mustAttack ?? p.flags.mustAttackOnce;
      if (must == null || !this.canAttack(p)) continue;
      const o = this.players.find((q) => q.index === must && !q.lost && q !== pl);
      if (!o) continue;
      const cur = valid.find((a) => a.attacker === p);
      if (cur) { cur.defender = o; cur.pw = null; } else valid.push({ attacker: p, defender: o });
    }
    // Creatures that attack each combat if able (rule 508.1d) are added if the player left them home.
    for (const p of pl.battlefield) {
      if (!this.isCreature(p) || valid.some((a) => a.attacker === p) || !this.canAttack(p) || !this.mustAttackEach(p)) continue;
      const gb = this.goader(p); const opts = this.opponents(pl).filter((o) => o.id !== gb);
      const o = this.mustAttackP(p) || (opts.length ? opts : this.opponents(pl)).sort((a, b) => a.life - b.life)[0];
      if (o) { valid.push({ attacker: p, defender: o }); this.log(`${p.def.name} attacks ${o.name} (it must attack if able).`); }
    }
    for (const p of pl.battlefield) if (p.flags.attackNext) delete p.flags.attackNext;
    // v1.170: Gideon Jura — "During target opponent's next turn, creatures that player controls attack Gideon Jura if able."
    if (pl.lure && pl.lure.at <= (pl.turnsTaken || 0)) { const gj = pl.lure.at === (pl.turnsTaken || 0) && this.allPerms().find((q) => q.id === pl.lure.id && q.controller !== pl); if (pl.lure.at < (pl.turnsTaken || 0)) pl.lure = null;
      if (gj) for (const p of pl.battlefield) { if (!this.isCreature(p) || !this.canAttack(p) || this.cantAttackPlayers(p).has(gj.controller)) continue; const cur = valid.find((a) => a.attacker === p); if (cur) { cur.defender = gj.controller; cur.pw = gj; } else { valid.push({ attacker: p, defender: gj.controller, pw: gj }); this.log(`${p.def.name} attacks ${gj.def.name} (it must attack if able).`); } } }
    // v1.154: the Vows — "can't attack you or planeswalkers you control" (you = who controls the Aura). The AI picks someone else.
    { const banned = (c) => this.cantAttackPlayers(c);
      valid = valid.filter((a) => { const no = banned(a.attacker); if (!no.has(a.defender)) return true; const other = pl.isAI && this.opponents(pl).filter((o) => !no.has(o)).sort((x1, x2) => x1.life - x2.life)[0]; if (other) { a.defender = other; a.pw = null; return true; } this.log(`${a.attacker.def.name} can't attack ${a.defender.name}.`); return false; }); }
    if (valid.length > 1 && this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'oneAttacker'))) { valid = pl.isAI ? [[...valid].sort((x1, x2) => this.power(x2.attacker) - this.power(x1.attacker))[0]] : valid.slice(0, 1); this.log(`Only one creature can attack: ${valid[0].attacker.def.name}.`); } // v1.171: Silent Arbiter
    // Attack taxes: pay {N} for each creature attacking a player with Propaganda-style cards; drop what you can't pay for.
    const taxOf = (d) => d.battlefield.reduce((s2, c) => s2 + c.def.statics.filter((st) => st.kind === 'attackTax' && (!st.cond || this.condMet(c.controller, st.cond, c))).reduce((a, st) => a + st.n, 0), 0);
    if (valid.some((a) => taxOf(a.defender))) {
      const keep = []; let due = 0;
      for (const a of [...valid].sort((p, q) => this.power(q.attacker) - this.power(p.attacker))) {
        const t = taxOf(a.defender);
        if (!t) { keep.push(a); continue; }
        if (planPayment(this, pl, { generic: due + t, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] })) { due += t; keep.push(a); }
      }
      if (due) { await executePayment(this, pl, planPayment(this, pl, { generic: due, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] })); this.log(`${pl.name} pays {${due}} to attack.`); }
      if (keep.length < valid.length) this.log(`${valid.length - keep.length} attacker(s) stay home — ${pl.name} can't pay the attack tax.`);
      valid = valid.filter((a) => keep.includes(a));
    }
    if (valid.length === 1 && this.hasKw(valid[0].attacker, 'cantattackalone')) { this.log(`${valid[0].attacker.def.name} can't attack alone.`); valid = []; } // v1.129: Militia Rallier, Mogg Flunkies
    for (const p of pl.battlefield) if (this.isCreature(p)) p.flags.lastAttackedId = valid.find((a) => a.attacker === p)?.defender?.id ?? null;
    if (!valid.length) return;
    this.combat = { attacker: pl, attackers: valid.map((a) => ({ attacker: a.attacker, defender: a.defender, pw: a.pw || null, blockers: [] })) };
    // v1.115: turn record — who attacked, with which creatures (last-known), and which players were attacked.
    this.recordAttack(pl, this.combat.attackers);
    pl.lastAttack = { tt: pl.turnsTaken, opps: this.oppsAttackedThisTurn(pl).map((o) => o.id) };
    for (const a of this.combat.attackers) { a.attacker.flags.attackedTurn = this.turn; const f = a.attacker.flags; if (f.attackedIds?.turn !== this.turn) f.attackedIds = { turn: this.turn, ids: [] }; if (a.defender && !a.pw) f.attackedIds.ids.push(a.defender.id); }
    for (const a of this.combat.attackers) if (!this.hasKw(a.attacker, 'vigilance')) this.queueEvent('tapped', { subject: a.attacker, player: pl });
    for (const a of this.combat.attackers) if (!this.hasKw(a.attacker, 'vigilance')) a.attacker.tapped = true;
    const byDef = new Map();
    for (const a of this.combat.attackers) { const k = a.pw ? `${a.pw.def.name} (${a.defender.name})` : a.defender.name; byDef.set(k, (byDef.get(k) || []).concat(a.attacker.def.name)); }
    for (const [d, names] of byDef) this.log(`${pl.name} attacks ${d} with ${names.join(', ')}.`, 'combat');
    this.io.update();
    await this.io.fx?.('attack', { attackers: this.combat.attackers });
    await this.io.pace(pl);
    // Exalted: a creature attacking alone gets +1/+1 for each exalted instance its controller has.
    if (this.combat.attackers.length === 1) {
      const n = pl.battlefield.filter((p) => this.hasKw(p, 'exalted')).length;
      if (n) this.combat.attackers[0].attacker.temp.push({ p: n, t: n });
    }
    this.combatNo = { turn: this.turn, n: (this.combatNo?.turn === this.turn ? this.combatNo.n : 0) + 1 }; if (this.combat.attackers.some((a) => a.attacker.isToken && a.attacker.controller === pl)) this.tokenAtk = { [`${this.turn}:${pl.index}`]: 1 }; // v1.170
    await this.fireTriggers('youAttack', { player: pl });
    for (const a of [...this.combat.attackers]) await this.fireTriggers('attacks', { subject: a.attacker, player: pl, defender: a.defender, that: a.defender });
    // The Ring, level 2: your Ring-bearer attacks → draw a card, then discard a card.
    for (const a of [...this.combat.attackers]) if (this.ringAt(a.attacker, 2)) { this.log(`The Ring: ${a.attacker.def.name} attacks — ${pl.name} draws a card, then discards a card.`); await this.runEffects(RING_LOOT, { source: a.attacker, controller: pl, targets: [] }); }
    // Decayed: "When this creature attacks, sacrifice it at end of combat." Myriad: a token copy attacking each other
    // opponent, exiled at end of combat. Flanking: blockers without flanking get -1/-1 (in declareBlockers).
    for (const a of [...this.combat.attackers]) {
      if (this.hasKw(a.attacker, 'decayed')) a.attacker.flags.sacEndCombat = true;
      if (this.hasKw(a.attacker, 'myriad') && a.attacker.def.sf && !a.attacker.flags.myriadCopy) {
        const sf = { ...a.attacker.def.sf, type_line: String(a.attacker.def.sf.type_line || '').replace(/Legendary\s+/, '') };
        for (const o of this.opponents(pl)) {
          if (o === a.defender || (a.defender?.controller && o === a.defender.controller)) continue;
          const c = await this.createTokenFromSf(pl, sf); if (!c) continue;
          c.tapped = true; c.flags.exileEndCombat = true; c.flags.myriadCopy = true;
          this.combat.attackers.push({ attacker: c, defender: o, pw: null, blockers: [] });
          this.log(`${a.attacker.def.name} (myriad): a token copy attacks ${o.name}.`);
        }
      }
    }
    for (const d of new Set(this.combat.attackers.map((a) => a.defender).filter(Boolean))) await this.fireTriggers('attackedN', { player: pl, defender: d, that: pl, amount: this.combat.attackers.filter((a) => a.defender === d).length }); // v1.166: Mangara
    for (const d of new Set(this.combat.attackers.map((a) => a.defender).filter(Boolean))) await this.fireTriggers('playerAttacked', { player: pl, defender: d, that: d });
    // Annihilator N: the defending player sacrifices N permanents.
    for (const a of [...this.combat.attackers]) {
      const n = parseInt(a.attacker.def.kw?.annihilator, 10) || (a.attacker.def.statics.some((st) => st.kind === 'annihilatorCounters') ? a.attacker.counters.p1p1 || 0 : 0) || +([...this.keywords(a.attacker)].find((k) => /^annihilator:\d+$/.test(k)) || ':0').split(':')[1];
      if (n && !a.defender.lost) for (let i = 0; i < n && a.defender.battlefield.length; i++) {
        const [c] = await a.defender.ctrl.chooseCards(this, a.defender, { title: `Annihilator: sacrifice a permanent (${i + 1}/${n})`, cards: a.defender.battlefield, min: 1, max: 1, purpose: 'sacrifice' });
        if (c) await this.sacrifice(c);
      }
    }
    // Declare attackers step: a short window only for cards that care about it (Misleading Signpost).
    await this.attackersWindow(pl);
    if (this.over || !this.combat) { this.combat = null; return; }
    this.combat.step = 'blockers';
    // Blocks
    for (const d of this.opponents(pl)) {
      const mine = this.combat.attackers.filter((a) => a.defender === d);
      if (!mine.length) continue;
      const blocks = (this.warcraft?.turn === this.turn ? await this.warcraftBlock(d, mine) : await d.ctrl.declareBlockers(this, d, mine)) || [];
      const used = new Map(); // v1.127: some creatures can block an additional creature, or any number
      const blockCap = (p) => (this.hasKw(p, 'blockany') ? 99 : this.hasKw(p, 'extrablock') ? 2 : 1);
      for (const b of blocks) {
        const entry = mine.find((a) => a.attacker === b.attacker);
        if (!entry || (used.get(b.blocker) || 0) >= blockCap(b.blocker) || entry.blockers.includes(b.blocker) || !this.canBlock(b.blocker, b.attacker) || b.blocker.controller !== d) continue;
        used.set(b.blocker, (used.get(b.blocker) || 0) + 1); entry.blockers.push(b.blocker);
      }
      if (used.size === 1 && this.hasKw([...used.keys()][0], 'cantblockalone')) { const lone = [...used.keys()][0]; for (const a of mine) a.blockers = a.blockers.filter((q) => q !== lone); this.log(`${lone.def.name} can't block alone.`); } // v1.129: Ember Beast
      // Lure (v1.123): every creature able to block a lured attacker does so.
      for (const a of mine) if (this.hasKw(a.attacker, 'lure')) for (const b of d.battlefield) if (this.isCreature(b) && !b.tapped && this.canBlock(b, a.attacker) && !a.blockers.includes(b)) { for (const o of mine) o.blockers = o.blockers.filter((x) => x !== b); a.blockers.push(b); }
      // v1.127: blocking requirements (509.1c) — "Target creature blocks ~ this turn if able", "… blocks this turn if able",
      // and "~ must be blocked if able" (a creature that isn't blocking yet is added).
      { const blocking = (b) => mine.some((o) => o.blockers.includes(b)); const free = (b) => this.isCreature(b) && !b.tapped && !blocking(b);
        for (const b of d.battlefield) {
          if (!free(b)) continue; const ks = this.keywords(b); let want = null;
          for (const k of ks) if (k.startsWith('mustblock:')) { want = mine.find((a) => a.attacker.id === k.slice(10) && this.canBlock(b, a.attacker)); if (want) break; }
          if (!want && ks.has('mustblockany')) want = mine.find((a) => this.canBlock(b, a.attacker));
          if (want) { want.blockers.push(b); this.log(`${b.def.name} blocks ${want.attacker.def.name} (it must block if able).`); }
        }
        for (const a of mine) if (!a.blockers.length && this.hasKw(a.attacker, 'mustbeblocked')) { const b = d.battlefield.find((x) => free(x) && this.canBlock(x, a.attacker)); if (b) { a.blockers.push(b); this.log(`${b.def.name} blocks ${a.attacker.def.name} (it must be blocked if able).`); } }
      }
      // v1.162: Archangel of Tithes — {1} for each creature that blocks while it attacks; what can't be paid for doesn't block.
      { const per = this.combat.attackers.reduce((s2, a) => s2 + a.attacker.def.statics.filter((st) => st.kind === 'blockTax').reduce((k, st) => k + st.n, 0), 0) + (this.warCadence?.turn === this.turn ? this.warCadence.n : 0);
        if (per) { const bl = [...new Set(mine.flatMap((a) => a.blockers))].sort((x1, x2) => this.power(x2) - this.power(x1)); const pay = (k) => planPayment(this, d, parseCost(`{${k * per}}`)); let k = bl.length; while (k > 0 && !pay(k)) k--;
          if (k) { await executePayment(this, d, pay(k)); this.log(`${d.name} pays {${k * per}} to block.`); } const off = bl.slice(k); if (off.length) { for (const a of mine) a.blockers = a.blockers.filter((q) => !off.includes(q)); this.log(`${off.map((q) => q.def.name).join(', ')} can't block: the cost wasn't paid.`); } } }
      if (this.allPerms().some((q) => q.def.statics.some((st) => st.kind === 'oneBlocker'))) { let one = this.combat.attackers.filter((a) => !mine.includes(a)).flatMap((a) => a.blockers)[0] || null; for (const a of mine) a.blockers = a.blockers.filter((b) => { if (!one) one = b; return b === one; }); } // v1.171: Silent Arbiter
      // Menace: a single blocker is not allowed.
      for (const a of mine) if (a.blockers.length && a.attacker.def.statics.some((st) => st.kind === 'allBlockOrNone')) { const all = d.battlefield.filter((q) => this.isCreature(q)); if (!all.every((q) => a.blockers.includes(q))) { a.blockers = []; this.log(`${a.attacker.def.name} can't be blocked unless every creature blocks it.`); } } // v1.170: Tromokratis
      for (const a of mine) if (this.hasKw(a.attacker, 'menace') && a.blockers.length === 1) a.blockers = [];
      // Michelangelo, Mutant BFF: "can't be blocked by more than one creature" (v1.73).
      for (const a of mine) if (this.hasKw(a.attacker, 'maxoneblock') && a.blockers.length > 1) a.blockers = a.blockers.slice(0, 1);
      // v1.127: "can't be blocked except by three or more creatures" (Gorilla Berserkers).
      for (const a of mine) { const mk = [...this.keywords(a.attacker)].find((k) => k.startsWith('minblock:')); if (mk && a.blockers.length && a.blockers.length < +mk.slice(9)) a.blockers = []; }
      const blocked = mine.filter((a) => a.blockers.length);
      if (blocked.length) this.log(`${d.name} blocks: ${blocked.map((a) => `${a.blockers.map((b) => b.def.name).join(' + ')} → ${a.attacker.def.name}`).join('; ')}.`, 'combat');
      for (const a of blocked) {
        await this.fireTriggers('blocked', { subject: a.attacker, player: pl, blockers: a.blockers.length });
        for (const b of a.blockers) await this.fireTriggers('blockedBy', { subject: a.attacker, player: pl, that: b }); // v1.129: once per blocker
        // The Ring, level 3: each creature blocking your Ring-bearer is sacrificed at end of combat.
        if (this.ringAt(a.attacker, 3)) for (const b of a.blockers) { b.flags.ringSac = true; this.log(`The Ring: ${b.def.name} will be sacrificed at end of combat.`); }
        // Flanking: each blocking creature without flanking gets -1/-1 until end of turn (702.25).
        if (this.hasKw(a.attacker, 'flanking')) for (const b of a.blockers) if (!this.hasKw(b, 'flanking')) { b.temp.push({ p: -1, t: -1 }); this.log(`${b.def.name} gets -1/-1 (flanking).`); }
        for (const b of a.blockers) (this.th.fought ||= []).push([a.attacker.id, b.id]); // v1.164: "that blocked this turn"
        for (const b of a.blockers) await this.fireTriggers('blocks', { subject: b, player: d, that: a.attacker });
      }
      // v1.113: "Whenever ~ attacks and isn't blocked" (Guiltfeeder).
      for (const a of mine) if (!a.blockers.length && a.attacker.zone === 'battlefield') await this.fireTriggers('unblocked', { subject: a.attacker, player: pl, that: d });
      { const free = mine.filter((a) => !a.blockers.length && !a.pw && a.attacker.zone === 'battlefield'); if (free.length) await this.fireTriggers('unblockedGroup', { player: pl, that: pl, defender: d }); } // v1.163: Coveted Jewel (once per combat)
    }
    this.io.update();
    for (const a of this.combat.attackers) if (a.blockers.length) a.wasBlocked = true;
    await this.ninjutsuStep(pl); if (this.over || !this.combat) { this.combat = null; return; } // v1.156
    // Combat tricks: defenders first, then the attacker.
    await this.priorityWindow(pl, 'combat');
    if (this.over || !this.combat) { this.combat = null; return; }
    // Damage
    const fs = this.combat.attackers.some((a) => this.hasKw(a.attacker, 'first strike') || this.hasKw(a.attacker, 'double strike') || a.blockers.some((b) => this.hasKw(b, 'first strike') || this.hasKw(b, 'double strike')));
    const before = this.players.map((p) => p.life);
    if (fs) { await this.combatDamage(true); await this.checkSBA(); await this.runCipher(); }
    if (!this.over) { await this.combatDamage(false); await this.checkSBA(); await this.runCipher(); }
    const hit = this.players.reduce((s, p, i) => s + (p !== pl ? Math.max(0, before[i] - p.life) : 0), 0);
    this.stats.bigHit = this.stats.bigHit || {}; this.stats.bigHit[pl.index] = Math.max(this.stats.bigHit[pl.index] || 0, hit);
    for (const c of this.eocExile?.splice(0) || []) if (c.zone === 'battlefield') { this.log(`${c.def.name} is exiled (end of combat).`); await this.moveCard(c, 'exile'); } // v1.170: Mirror Match
    this.combat = null;
    for (const p of this.allPerms().filter((q) => q.flags.bounceEOC)) { delete p.flags.bounceEOC; this.log(`${p.def.name} returns to its owner's hand at end of combat.`); await this.moveCard(p, 'hand'); } // v1.130: Wall of Tears
    for (const p of this.allPerms().filter((q) => q.flags.p1p1OffEOC)) { const k = Math.min(p.flags.p1p1OffEOC, p.counters.p1p1 || 0); delete p.flags.p1p1OffEOC; if (k) { p.counters.p1p1 -= k; this.log(`${p.def.name} loses ${k === 1 ? 'a +1/+1 counter' : `${k} +1/+1 counters`} at end of combat.`); } } // v1.132: Clockwork Beetle
    for (const p of this.allPerms().filter((q) => q.flags.destroyEOC)) { delete p.flags.destroyEOC; this.log(`${p.def.name} is destroyed at end of combat.`); await this.destroy(p); } // Cockatrice (v1.122)
    for (const p of this.allPerms()) if (p.flags.animatedEOC) { p.flags.animatedEOC = false; p.flags.animated = false; p.flags.animatedEOT = false; p.temp = p.temp.filter((t) => !t.eoc); } // Jade Statue (v1.122)
    // "Sacrifice those tokens at end of combat" (Shredder's copies).
    for (const p of this.allPerms()) if (p.flags.bounceEndCombat) { delete p.flags.bounceEndCombat; this.log(`${p.def.name} returns to its owner's hand at end of combat.`); await this.moveCard(p, 'hand'); } // v1.135
    for (const p of this.allPerms()) if (p.flags.sacEndCombat) { this.log(`${p.def.name} is sacrificed at end of combat.`); await this.sacrifice(p); }
    for (const q of this.alive) for (const p of [...q.battlefield]) if (p.flags.ringSac) { delete p.flags.ringSac; this.log(`${p.def.name} is sacrificed (the Ring).`); await this.sacrifice(p); }
    for (const p of [...pl.battlefield]) if (p.flags.exileEndCombat) { this.log(`${p.def.name} is exiled at end of combat.`); await this.moveCard(p, 'exile'); }
    this.io.update();
  }

  // v1.127: "You may have ~ assign its combat damage as though it weren't blocked" — the AI does when it can't kill a blocker.
  async assignAsUnblocked(atk, blockers, dmg) {
    const pl = atk.controller;
    if (pl.isAI) return !blockers.some((b) => this.hasKw(atk, 'deathtouch') || this.toughness(b) - b.damage <= dmg);
    return !!(await pl.ctrl.yesNo(this, pl, `Have ${atk.def.name} assign its combat damage as though it weren't blocked?`));
  }

  // v1.132: Cipher — whenever a creature with an encoded card deals combat damage to a player, its controller may cast a copy for free.
  async runCipher() {
    const list = this.pendingCipher || []; this.pendingCipher = [];
    for (const perm of list) {
      if (this.over || perm.zone !== 'battlefield') continue;
      const ctl = perm.controller;
      for (const enc of this.players.flatMap((q) => q.exile.filter((c) => c.flags.encodedOn === perm.id))) {
        const cp = { ...this.makeCard(enc.def, ctl), isCopy: true, cipherCopy: true }; cp.zone = 'prepared';
        if (enc.def.spell && !this.castHasTargets(ctl, cp)) continue;
        if (!ctl.isAI && !(await ctl.ctrl.yesNo(this, ctl, `Cipher: cast a copy of ${enc.def.name} without paying its mana cost?`, enc))) continue;
        this.log(`${ctl.name} casts a copy of the encoded ${enc.def.name}.`);
        if (await this.castSpell(ctl, cp, { free: true })) await this.resolveStack();
      }
    }
  }
  async combatDamage(firstStep) {
    if (this.fogTurn === this.turn && this.noPreventTurn !== this.turn) { if (!firstStep) { this.log('Combat damage is prevented.'); const by = new Map(); for (const a of this.combat?.attackers || []) if (!a.blockers?.length && !a.pw && a.attacker.zone === 'battlefield' && a.defender) by.set(a.defender, (by.get(a.defender) || 0) + Math.max(0, this.combatPower(a.attacker))); for (const [player, amount] of by) if (amount) this.queueEvent('dmgPrevented', { player, amount }); } return; }
    const deals = (p) => {
      const f = this.hasKw(p, 'first strike'); const d = this.hasKw(p, 'double strike');
      return firstStep ? f || d : !f || d;
    };
    const hits = []; const dealtB = new Set();
    for (const a of this.combat.attackers) {
      const atk = a.attacker;
      if (atk.zone !== 'battlefield') continue;
      const alive = a.blockers.filter((b) => b.zone === 'battlefield');
      if (deals(atk)) {
        let dmg = this.combatPower(atk);
        if (dmg > 0) {
          const face = a.pw ? (a.pw.zone === 'battlefield' ? { kind: 'perm', perm: a.pw } : null) : { kind: 'player', player: a.defender };
          if (!a.blockers.length) { if (face) hits.push([atk, face, dmg]); }
          else if (face && (this.hasKw(atk, 'asunblocked') || this.combat.attackers.some((z) => z.attacker.zone === 'battlefield' && z.attacker.controller === atk.controller && z.attacker.def.statics.some((st) => st.kind === 'siegeAll')) || (atk.controller.battlefield.some((z) => z.def.statics.some((st) => st.kind === 'plainUnblocked')) && this.hasNoAbilities(atk))) && await this.assignAsUnblocked(atk, alive, dmg)) { hits.push([atk, face, dmg]); this.log(`${atk.def.name} assigns its combat damage as though it weren't blocked.`); }
          else if (alive.length) {
            const dt = this.hasKw(atk, 'deathtouch');
            for (let i = 0; i < alive.length && dmg > 0; i++) {
              const b = alive[i];
              const lethal = dt ? 1 : Math.max(0, this.toughness(b) - b.damage);
              const last = i === alive.length - 1;
              const give = last && !this.hasKw(atk, 'trample') ? dmg : Math.min(dmg, lethal);
              hits.push([atk, { kind: 'perm', perm: b }, give]); dmg -= give;
            }
            if (dmg > 0 && this.hasKw(atk, 'trample') && face) hits.push([atk, face, dmg]);
          } else if (this.hasKw(atk, 'trample') && face) hits.push([atk, face, dmg]);
        }
      }
      for (const b of alive) if (deals(b) && this.combatPower(b) > 0 && !dealtB.has(b)) { dealtB.add(b); hits.push([b, { kind: 'perm', perm: atk }, this.combatPower(b)]); } // a creature blocking two attackers deals its damage to the first
    }
    if (hits.length) await this.io.fx?.('hits', { hits });
    const playerHits = []; const dmgTo = new Map();
    for (const [src, tgt, n] of hits) {
      if (this.hasFogBank(src) || (tgt.kind === 'perm' && this.hasFogBank(tgt.perm))) continue; // prevented
      if (src.flags?.noCombatDmg === this.turn) continue; // v1.130: "assigns no combat damage this turn" (Dwarven Vigilantes, Fend Off)
      this.dealDamage(src, tgt, n, { combat: true });
      if (tgt.kind === 'player') { playerHits.push(src); dmgTo.set(src, (dmgTo.get(src) || 0) + n); }
    }
    // v1.164: "to a player or planeswalker" — the planeswalker half (the event is about its controller).
    { const pw = new Map(); for (const [src, tgt, n] of hits) if (tgt.kind === 'perm' && tgt.perm.def?.types?.includes('planeswalker') && src.controller !== tgt.perm.controller && this.combat?.attackers.some((a) => a.attacker === src && a.pw === tgt.perm)) pw.set(src, { n: (pw.get(src)?.n || 0) + n, to: tgt.perm });
      for (const [src, h] of pw) if (src.zone === 'battlefield') await this.fireTriggers('combatDamage', { subject: src, player: src.controller, that: h.to.controller, amount: h.n, toPw: true }); }
    const hitBy = new Map(); const dealersOf = new Map(); const cdBatch = `c${this.batchSeq = (this.batchSeq || 0) + 1}`; // v1.158: one batch for each player hit
    this.lastHits = [...new Set(playerHits)].map((src) => ({ src, n: dmgTo.get(src) || 0, ctl: src.controller, trample: this.hasKw(src, 'trample'), to: this.combat?.attackers.find((a) => a.attacker === src)?.defender })); // v1.169
    for (const src of new Set(playerHits)) {
      dealersOf.set(src.controller, (dealersOf.get(src.controller) || []).concat(src));
      const victim = this.combat?.attackers.find((a) => a.attacker === src)?.defender;
      // Monarch: dealing combat damage to the monarch steals the crown.
      if (victim && this.monarch === victim && src.controller !== victim) this.becomeMonarch(src.controller);
      const toxic = parseInt(src.def.kw?.toxic, 10);
      if (toxic && victim) { victim.poison += toxic; this.log(`${victim.name} gets ${toxic} poison (toxic).`); }
      if (src.zone === 'battlefield') await this.fireTriggers('combatDamage', { subject: src, player: src.controller, that: victim, amount: dmgTo.get(src), batch: `${cdBatch}:${victim?.index}` });
      // The Ring, level 4: your Ring-bearer deals combat damage to a player → each opponent loses 3 life.
      if (victim && this.ringAt(src, 4)) { this.log(`The Ring: ${src.def.name} hit ${victim.name} — each opponent of ${src.controller.name} loses 3 life.`); for (const o of this.opponents(src.controller)) this.loseLife(o, 3, src); }
      hitBy.set(src.controller, true);
    }
    await this.flushEvents();
    for (const pl2 of hitBy.keys()) await this.fireTriggers('combatDamageOnce', { player: pl2, dealers: dealersOf.get(pl2) || [] });
    await this.flushEvents();
    this.io.update();
  }

  // ---------- manual tools (used by the UI) ----------
  async manualMove(card, zone, opts = {}) {
    if (card.zone === 'stack') { this.stack = this.stack.filter((s) => s.card !== card); card.zone = null; }
    if (zone === 'library-bottom') return this.moveCard(card, 'library', { top: false });
    await this.moveCard(card, zone, { controller: opts.controller || card.controller });
    await this.checkSBA();
  }
  adjustLife(pl, d) { pl.life += d; this.log(`${pl.name} ${d >= 0 ? 'gains' : 'loses'} ${Math.abs(d)} life (manual, ${pl.life}).`); this.io.update(); }
  adjustCounter(p, kind, d) { p.counters[kind] = Math.max(0, (p.counters[kind] || 0) + d); this.io.update(); }
}

// Commander deck validation (warnings only, so casual/house-rule decks still load).
// Deck size: Commander decks are exactly 100 cards, commanders included. Only a card that says so changes that
// (Yorion's companion condition: at least twenty more than the minimum). A companion sits outside the deck.
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
export function deckSizeRule(defs, total) {
  let min = 100; let max = 100; let why = ''; let outside = 0;
  for (const d of defs) {
    if (/a deck with this commander has no maximum deck size/i.test(d.oracle || '') && max === 100) { max = Infinity; why = `${d.name} has no maximum deck size`; }
    const m = /starting deck contains at least (\w+) cards? more than the minimum/i.exec(d.oracle || '');
    if (m) { const n = NUMW[m[1].toLowerCase()] ?? (parseInt(m[1], 10) || 0); if (100 + n > min || max === 100) { min = 100 + n; max = Infinity; why = `${d.name} (companion) needs at least ${min} cards`; } if (/companion\s*[—-]/i.test(d.oracle)) outside = 1; }
  }
  const count = total - outside;
  const ok = count >= min && count <= max;
  return { ok, count, min, max, why, msg: ok ? '' : max === Infinity ? `This deck has ${count} cards — ${why}.` : `This deck has ${count} cards. Commander decks must have exactly 100, including the commander — ${count < 100 ? `add ${100 - count}` : `take out ${count - 100}`} to play it.` };
}
export function validateDeck(commanders, cards) {
  const warn = [];
  const size = deckSizeRule([...commanders, ...cards], commanders.length + cards.length);
  if (!size.ok) warn.push(size.msg);
  if (!commanders.length) warn.push('No commander chosen.');
  // A Background is a legal commander when its partner chooses a Background.
  const bgOk = (c) => partnerInfo(c).isBackground && commanders.some((o) => o !== c && partnerInfo(o).background);
  for (const c of commanders) if (!(canLeadDeck(c) || bgOk(c))) warn.push(`${c.name} may not be a legal commander.`);
  if (commanders.length > 2) warn.push('More than two commanders.');
  else if (commanders.length === 2) { const why = pairProblem(commanders[0], commanders[1]); if (why) warn.push(why); }
  const ci = new Set(commanders.flatMap((c) => c.ci));
  const off = [...new Set(cards.filter((c) => c.ci.some((x) => !ci.has(x))).map((c) => c.name))];
  if (off.length && commanders.length) warn.push(`Outside commander's colours: ${off.slice(0, 6).join(', ')}${off.length > 6 ? '…' : ''}`);
  const counts = new Map();
  // "A deck can have any number of / up to nine cards named …" (Relentless Rats, Nazgûl) is allowed.
  const upTo = (c) => { const m = /a deck can have (any number of|up to (\w+)) cards named/i.exec(c.oracle || ''); return !m ? 1 : m[1] === 'any number of' ? Infinity : wordToNum(m[2], 1); };
  for (const c of cards) if (!(c.supertypes.includes('basic'))) counts.set(c.name, { n: (counts.get(c.name)?.n || 0) + 1, max: upTo(c) });
  const dup = [...counts].filter(([, v]) => v.n > v.max).map(([k]) => k);
  if (dup.length) warn.push(`More than one copy of: ${dup.slice(0, 6).join(', ')}. Commander decks normally allow one of each card except basic lands — you can still play it.`);
  const onlyCmd = [...new Set(cards.filter((c) => commanderOnly(c.name)).map((c) => c.name))];
  if (onlyCmd.length) warn.push(`${onlyCmd.join(', ')} can only be your commander — take ${onlyCmd.length > 1 ? 'them' : 'it'} out of the 99 or tap Set commander.`);
  const banned = [...new Set(cards.concat(commanders).filter((c) => c.legal === 'banned').map((c) => c.name))];
  if (banned.length) warn.push(`Banned in Commander: ${banned.join(', ')}`);
  return warn;
}

export { costTotal, parseCost, BASIC_COLOR, sum };
