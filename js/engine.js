// The assisted Commander rules engine.
// Automates: turn structure, zones, land drops, casting with automatic mana payment, the stack with
// responses, commander tax and the command zone, combat (flying/reach, menace, trample, deathtouch,
// lifelink, first/double strike, vigilance, haste, defender, infect, indestructible), commander damage,
// state-based actions, triggered/activated/loyalty abilities and a large set of common Oracle effects.
// Text the parser does not understand is passed to io.assist() so the player can resolve it by hand.
import { uid, shuffle, makeRng, wordToNum, sum, maxBy } from './util.js';
import { makeDef, parseCost, costTotal, BASIC_COLOR } from './cards.js';
import { planPayment, executePayment, maxX, totalAvailable } from './mana.js';

export const PHASES = ['untap', 'upkeep', 'draw', 'main1', 'combat', 'main2', 'end', 'cleanup'];
export const PHASE_LABEL = { untap: 'Untap', upkeep: 'Upkeep', draw: 'Draw', main1: 'Main 1', combat: 'Combat', main2: 'Main 2', end: 'End', cleanup: 'Cleanup' };
const ZONES = ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield'];
const nullIO = { log() {}, update() {}, async assist() {}, async pace() {}, gameOver() {}, announce() {} };

export class Game {
  constructor({ players, seed, io = {}, settings = {} }) {
    this.rng = makeRng(seed ?? (Date.now() >>> 0));
    this.io = { ...nullIO, ...io };
    this.settings = { startingLife: 40, maxTurns: 60, autoCommandZone: true, ...settings };
    this.players = players.map((p, i) => this.makePlayer(p, i));
    this.stack = [];
    this.turn = 0; this.active = 0; this.phase = 'untap';
    this.logLines = []; this.over = false; this.winner = null;
    this.combat = null; this.triggerDepth = 0; this.ts = 0;
  }

  makePlayer(p, i) {
    const pl = {
      id: 'p' + i, index: i, name: p.name, isAI: !!p.isAI, ctrl: p.ctrl, deckName: p.deckName || '',
      life: this.settings.startingLife, poison: 0, lost: false, lostReason: '',
      library: [], hand: [], graveyard: [], exile: [], command: [], battlefield: [], pool: [],
      commanderDamage: {}, commanderCasts: {}, landsPlayed: 0, landLimit: 1, drewEmpty: false,
      mulligans: 0, color: p.color,
    };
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
    msg = msg.replace(/\bYou (is|wins|goes|plays|casts|attacks|blocks|loses|gains|draws|sacrifices|discards|searches|creates|activates|uses|equips|keeps|mills|scries|surveils|returns|gets|finds|can't pay|shuffles)\b/g, (m, v) => 'You ' + ({ is: 'are', wins: 'win', goes: 'go', scries: 'scry', searches: 'search', "can't pay": "can't pay" }[v] || v.replace(/s$/, '')));
    this.logLines.push({ t: this.turn, msg, cls }); if (this.logLines.length > 600) this.logLines.shift(); this.io.log(msg, cls); }
  allPerms() { return this.players.flatMap((p) => p.battlefield); }
  isCreature(p) { return p.def.types.includes('creature') || !!p.flags.animated; }
  isLand(p) { return p.def.types.includes('land'); }
  isType(p, t) { return t === 'permanent' ? true : p.def.types.includes(t); }
  num(n, x = 0) { return typeof n === 'number' ? n : wordToNum(n, x); }
  signed(s, x = 0) { s = String(s); const neg = s.startsWith('-'); const v = /x/i.test(s) ? x : parseInt(s.replace(/[+-]/, ''), 10) || 0; return neg ? -v : v; }

  // ---------- static abilities: power, toughness, keywords ----------
  staticMods(p) {
    let pw = 0; let tg = 0; const kw = new Set();
    for (const src of p.controller.battlefield) {
      for (const s of src.def.statics) {
        if (s.kind !== 'anthem' || !this.isCreature(p)) continue;
        if (s.other && src === p) continue;
        if (s.subtype && !p.def.subtypes.includes(s.subtype) && !p.def.subtypes.includes(s.subtype.replace(/s$/, ''))) continue;
        if (s.attackingOnly && !(this.combat && this.combat.attackers.some((a) => a.attacker === p))) continue;
        pw += s.p; tg += s.t; s.keywords.forEach((k) => kw.add(k));
      }
    }
    for (const a of this.allPerms()) {
      if (a.attachedTo !== p) continue;
      for (const s of a.def.statics) {
        if (s.kind === 'attached') { pw += s.p; tg += s.t; s.keywords.forEach((k) => kw.add(k)); }
        if (s.kind === 'pacifism') kw.add('pacified');
      }
    }
    for (const s of p.def.statics) if (s.kind === 'selfKeyword') s.keywords.forEach((k) => kw.add(k)); else if (s.kind === 'cantBlock') kw.add('cantblock');
    for (const t of p.temp) { pw += t.p; tg += t.t; (t.keywords || []).forEach((k) => kw.add(k)); }
    return { pw, tg, kw };
  }
  power(p) { const b = parseInt(p.def.power, 10) || 0; const c = (p.counters.p1p1 || 0) - (p.counters.m1m1 || 0); return b + c + this.staticMods(p).pw; }
  toughness(p) { const b = parseInt(p.def.toughness, 10) || 0; const c = (p.counters.p1p1 || 0) - (p.counters.m1m1 || 0); return b + c + this.staticMods(p).tg; }
  keywords(p) { const s = new Set(p.def.keywords); for (const k of this.staticMods(p).kw) s.add(k); return s; }
  hasKw(p, k) { return this.keywords(p).has(k); }

  // ---------- zones ----------
  put(card, pl, zone, top = true) {
    card.zone = zone; card.zoneOwner = pl;
    if (zone === 'library' && !top) pl.library.unshift(card); else pl[zone].push(card);
  }
  remove(card) {
    if (!card.zoneOwner) return;
    const arr = card.zoneOwner[card.zone];
    if (!Array.isArray(arr)) return;
    const i = arr.indexOf(card); if (i >= 0) arr.splice(i, 1);
  }

  async moveCard(card, zone, opts = {}) {
    const from = card.zone;
    const wasCreature = from === 'battlefield' && this.isCreature(card);
    const controller = card.controller;
    if (from === 'battlefield') this.leaveBattlefield(card);
    this.remove(card);
    if (card.isToken && zone !== 'battlefield') { card.zone = 'gone'; this.io.update(); if (wasCreature && zone === 'graveyard') await this.fireDies(card, controller); return; }
    let dest = zone; let pl = zone === 'battlefield' ? (opts.controller || card.owner) : card.owner;
    // Commander replacement: its owner may put it in the command zone instead.
    if (card.isCommander && ['graveyard', 'exile', 'hand', 'library'].includes(zone) && from !== 'command') {
      const toCz = this.settings.autoCommandZone || !card.owner.ctrl?.commanderToCommandZone ? true : await card.owner.ctrl.commanderToCommandZone(this, card, zone);
      if (toCz) dest = 'command';
    }
    // Reset object state when it changes zones.
    Object.assign(card, { tapped: false, sick: false, counters: {}, damage: 0, deathtouched: false, attachedTo: null, temp: [], flags: {} });
    card.controller = zone === 'battlefield' ? pl : card.owner;
    if (dest === 'library') { this.put(card, pl, 'library', opts.top !== false); }
    else this.put(card, pl, dest);
    if (dest === 'command' && zone !== 'command') this.log(`${card.def.name} returns to the command zone.`);
    if (wasCreature && zone === 'graveyard') await this.fireDies(card, controller);
    if (dest === 'battlefield') await this.enterBattlefield(card, opts);
    this.io.update();
  }

  leaveBattlefield(card) {
    for (const a of this.allPerms()) if (a.attachedTo === card) a.attachedTo = null;
    if (this.combat) {
      this.combat.attackers = this.combat.attackers.filter((a) => a.attacker !== card);
      for (const a of this.combat.attackers) a.blockers = a.blockers.filter((b) => b !== card);
    }
  }

  async enterBattlefield(card, opts = {}) {
    card.ts = ++this.ts;
    card.tapped = !!opts.tapped || card.def.entersTapped;
    card.sick = true;
    if (card.def.etbCounters) card.counters.p1p1 = card.def.etbCounters;
    if (card.def.types.includes('planeswalker')) card.counters.loyalty = parseInt(card.def.loyalty, 10) || 0;
    if (opts.attachTo && opts.attachTo.zone === 'battlefield') card.attachedTo = opts.attachTo;
    if (card.def.unhandledStatic?.length && !card.isToken) this.log(`Note: ${card.def.name} has text that isn't automated — use the manual tools if it matters.`, 'warn');
    await this.fireTriggers('etb', { subject: card });
    if (this.isLand(card)) await this.fireTriggers('landfall', { subject: card });
    if (this.isCreature(card)) await this.fireTriggers('allyCreatureEtb', { subject: card });
  }

  async draw(pl, n = 1) {
    for (let i = 0; i < n; i++) {
      if (!pl.library.length) { pl.drewEmpty = true; continue; }
      const c = pl.library.pop();
      c.zone = 'hand'; pl.hand.push(c);
    }
    this.io.update();
  }

  shuffleLibrary(pl) { shuffle(pl.library, this.rng); }

  // ---------- life / damage ----------
  loseLife(pl, n, source, silent) { if (n <= 0 || pl.lost) return; pl.life -= n; if (!silent) this.log(`${pl.name} loses ${n} life (${pl.life}).`); }
  gainLife(pl, n) { if (n <= 0 || pl.lost) return; pl.life += n; this.log(`${pl.name} gains ${n} life (${pl.life}).`); }

  dealDamage(source, target, n, { combat = false } = {}) {
    if (n <= 0) return 0;
    const srcPerm = source && source.def ? source : null;
    const infect = srcPerm && this.hasKw(srcPerm, 'infect');
    const dt = srcPerm && this.hasKw(srcPerm, 'deathtouch');
    if (target.kind === 'player') {
      const pl = target.player;
      if (pl.lost) return 0;
      if (infect) { pl.poison += n; this.log(`${pl.name} gets ${n} poison (${pl.poison}).`); }
      else { pl.life -= n; this.log(`${srcPerm ? srcPerm.def.name : 'Damage'} deals ${n} to ${pl.name} (${pl.life}).`); }
      if (combat && srcPerm?.isCommander) pl.commanderDamage[srcPerm.id] = (pl.commanderDamage[srcPerm.id] || 0) + n;
    } else {
      const p = target.perm;
      if (p.zone !== 'battlefield') return 0;
      if (p.def.types.includes('planeswalker') && !this.isCreature(p)) p.counters.loyalty = Math.max(0, (p.counters.loyalty || 0) - n);
      else if (infect) p.counters.m1m1 = (p.counters.m1m1 || 0) + n;
      else { p.damage += n; if (dt) p.deathtouched = true; }
    }
    if (srcPerm && this.hasKw(srcPerm, 'lifelink')) this.gainLife(srcPerm.controller, n);
    return n;
  }

  async destroy(p) {
    if (p.zone !== 'battlefield') return;
    if (this.hasKw(p, 'indestructible')) { this.log(`${p.def.name} is indestructible.`); return; }
    await this.moveCard(p, 'graveyard');
  }
  async sacrifice(p) { if (p.zone === 'battlefield') await this.moveCard(p, 'graveyard'); }

  // ---------- state-based actions ----------
  async checkSBA() {
    for (let guard = 0; guard < 20; guard++) {
      let changed = false;
      for (const pl of this.alive) {
        let why = '';
        if (pl.life <= 0) why = 'life total reached 0';
        else if (pl.poison >= 10) why = '10 poison counters';
        else if (pl.drewEmpty) why = 'drew from an empty library';
        else { const cd = Object.entries(pl.commanderDamage).find(([, v]) => v >= 21); if (cd) why = '21 commander damage'; }
        if (why) { await this.eliminate(pl, why); changed = true; }
      }
      for (const p of [...this.allPerms()]) {
        if (p.zone !== 'battlefield') continue;
        if (this.isCreature(p)) {
          const t = this.toughness(p);
          if (t <= 0) { this.log(`${p.def.name} dies (0 toughness).`); await this.moveCard(p, 'graveyard'); changed = true; continue; }
          if ((p.damage >= t || (p.deathtouched && p.damage > 0)) && !this.hasKw(p, 'indestructible')) { this.log(`${p.def.name} dies.`); await this.moveCard(p, 'graveyard'); changed = true; continue; }
        }
        if (p.def.types.includes('planeswalker') && !this.isCreature(p) && (p.counters.loyalty || 0) <= 0) { this.log(`${p.def.name} runs out of loyalty.`); await this.moveCard(p, 'graveyard'); changed = true; continue; }
        if (p.def.subtypes.includes('aura') && (!p.attachedTo || p.attachedTo.zone !== 'battlefield')) { await this.moveCard(p, 'graveyard'); changed = true; continue; }
        if (p.attachedTo && p.attachedTo.zone !== 'battlefield') p.attachedTo = null;
        // +1/+1 and -1/-1 counters annihilate.
        if (p.counters.p1p1 && p.counters.m1m1) { const k = Math.min(p.counters.p1p1, p.counters.m1m1); p.counters.p1p1 -= k; p.counters.m1m1 -= k; }
      }
      // Legend rule: keep the newest.
      for (const pl of this.alive) {
        const seen = new Map();
        for (const p of [...pl.battlefield].sort((a, b) => b.ts - a.ts)) {
          if (!p.def.isLegendary) continue;
          if (seen.has(p.def.name)) { this.log(`Legend rule: ${p.def.name} goes to the graveyard.`); await this.moveCard(p, 'graveyard'); changed = true; } else seen.set(p.def.name, p);
        }
      }
      if (!changed) break;
    }
    if (this.alive.length <= 1 && !this.over) this.finish(this.alive[0] || null);
  }

  async eliminate(pl, why) {
    pl.lost = true; pl.lostReason = why;
    this.log(`${pl.name} is out: ${why}.`, 'big');
    for (const p of [...this.allPerms()]) if (p.owner === pl || p.controller === pl) { this.leaveBattlefield(p); this.remove(p); p.zone = 'gone'; }
    this.stack = this.stack.filter((s) => s.controller !== pl);
    this.io.update();
  }

  finish(winner) {
    this.over = true; this.winner = winner;
    this.log(winner ? `${winner.name} wins!` : 'The game is a draw.', 'big');
    this.io.gameOver(winner);
  }

  // ---------- game flow ----------
  async start() {
    for (const pl of this.players) this.shuffleLibrary(pl);
    this.active = Math.floor(this.rng() * this.players.length);
    this.log(`${this.players[this.active].name} goes first.`);
    for (const pl of this.players) await this.mulligan(pl);
    this.io.update();
  }

  async mulligan(pl) {
    // London mulligan; the first mulligan is free in multiplayer Commander.
    for (let n = 0; n < 7; n++) {
      await this.draw(pl, 7);
      const keep = await pl.ctrl.keepHand(this, pl, pl.hand, n);
      if (keep) {
        const bottom = Math.max(0, n - (this.players.length > 2 ? 1 : 0));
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
    let resumeAt = resume ? this.resumePoint : null;
    while (!this.over) {
      await this.takeTurn(this.activePlayer(), resumeAt);
      resumeAt = null;
      if (this.over) break;
      do { this.active = (this.active + 1) % this.players.length; } while (this.players[this.active].lost);
      if (this.turn >= this.settings.maxTurns * this.players.length) { this.log('Turn limit reached.'); this.finish(maxBy(this.alive, (p) => p.life)); }
    }
    return this.winner;
  }

  async setPhase(ph, keepPool = false) { this.phase = ph; if (!keepPool) this.players.forEach((p) => (p.pool = [])); this.io.update(); }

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
      this.log(`— Round ${pl.turnsTaken}: ${pl.name} —`, 'turn');
    }
    for (let i = Math.max(0, startIdx); i < PHASES.length; i++) {
      const ph = PHASES[i];
      const began = !!(resumeAt && i === startIdx && resumeAt.started);
      await this.setPhase(ph, began);
      if (!began) this.checkpoint(false);
      await this.runPhase(pl, ph, began);
      if (this.over || pl.lost) return;
    }
  }

  async runPhase(pl, ph, began) {
    switch (ph) {
      case 'untap':
        pl.landsPlayed = 0;
        for (const p of pl.battlefield) { if (!p.flags.noUntap) p.tapped = false; p.sick = false; p.flags.loyaltyUsed = false; }
        return;
      case 'upkeep':
        await this.fireTriggers('upkeep', { player: pl });
        return this.checkSBA();
      case 'draw':
        // The first player skips their first draw only in a 2-player game.
        if (!(this.turn === 1 && this.players.length === 2)) await this.draw(pl, 1);
        return this.checkSBA();
      case 'main1':
        if (!began) await this.fireTriggers('main1', { player: pl });
        return this.mainPhase(pl);
      case 'combat':
        await this.fireTriggers('combat', { player: pl });
        return this.combatPhase(pl);
      case 'main2':
        return this.mainPhase(pl);
      case 'end':
        await this.fireTriggers('endstep', { player: pl });
        await this.checkSBA(); if (this.over || pl.lost) return;
        return this.priorityWindow(pl, 'end');
      case 'cleanup': {
        if (pl.hand.length > 7) {
          const n = pl.hand.length - 7;
          const cards = await pl.ctrl.chooseCards(this, pl, { title: `Discard ${n} card(s) (hand size)`, cards: pl.hand, min: n, max: n, purpose: 'discard' });
          for (const c of cards) await this.moveCard(c, 'graveyard');
        }
        for (const p of this.allPerms()) { p.damage = 0; p.deathtouched = false; p.temp = []; if (p.flags.animatedEOT) { p.flags.animated = false; } }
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

  turnOrderFrom(pl) { const n = this.players.length; const out = []; for (let i = 0; i < n; i++) { const p = this.players[(pl.index + i) % n]; if (!p.lost) out.push(p); } return out; }

  // ---------- legal actions ----------
  canSorcery(pl) { return this.activePlayer() === pl && (this.phase === 'main1' || this.phase === 'main2') && this.stack.length === 0; }

  commanderTax(card) { return 2 * (card.owner.commanderCasts[card.id] || 0); }

  castCost(card) { return { cost: card.def.cost, extra: card.zone === 'command' ? this.commanderTax(card) : 0 }; }

  canAfford(pl, cost, extra = 0, x = 0) { return !!planPayment(this, pl, cost, x, extra); }

  legalActions(pl, { instantOnly = false } = {}) {
    const acts = [];
    if (pl.lost || this.over) return acts;
    const sorc = this.canSorcery(pl) && !instantOnly;
    if (sorc && pl.landsPlayed < pl.landLimit) {
      for (const c of pl.hand) {
        if (c.def.isLand) acts.push({ type: 'land', card: c, label: `Play ${c.def.name}` });
        else if (c.def.backLand) acts.push({ type: 'land', card: c, back: true, label: `Play ${c.def.backLand.name} (land side)` });
      }
    }
    const castable = [...pl.hand, ...pl.command];
    for (const c of castable) {
      if (c.def.isLand) continue;
      const fast = c.def.types.includes('instant') || c.def.keywords.has('flash');
      if (!(sorc || fast)) continue;
      const { cost, extra } = this.castCost(c);
      if (!this.canAfford(pl, cost, extra, cost.X ? 1 : 0) && !(cost.X && this.canAfford(pl, cost, extra, 0))) continue;
      if (!this.castHasTargets(pl, c)) continue;
      acts.push({ type: 'cast', card: c, label: `Cast ${c.def.name}${extra ? ` (+${extra} tax)` : ''}` });
    }
    for (const p of pl.battlefield) {
      p.def.activated.forEach((ab, idx) => {
        if (ab.kind === 'equip') {
          if (!sorc) return;
          if (!pl.battlefield.some((c) => this.isCreature(c) && c !== p && c !== p.attachedTo)) return;
          if (!this.canAfford(pl, ab.cost.mana)) return;
          acts.push({ type: 'equip', perm: p, index: idx, label: `Equip ${p.def.name}` });
          return;
        }
        if (ab.sorcery && !sorc) return;
        if (!this.canPayAbility(pl, p, ab)) return;
        acts.push({ type: 'activate', perm: p, index: idx, label: `${p.def.name}: ${ab.text.slice(0, 60)}` });
      });
      if (sorc && p.def.loyaltyAbilities.length && !p.flags.loyaltyUsed) {
        p.def.loyaltyAbilities.forEach((ab, idx) => {
          if (typeof ab.cost === 'number' && ab.cost < 0 && (p.counters.loyalty || 0) < -ab.cost) return;
          acts.push({ type: 'loyalty', perm: p, index: idx, label: `${p.def.name} [${ab.cost > 0 ? '+' : ''}${ab.cost}]` });
        });
      }
    }
    return acts;
  }

  canPayAbility(pl, p, ab) {
    const c = ab.cost;
    if (c.unhandled) return false;
    if (c.tap && (p.tapped || (p.sick && this.isCreature(p) && !this.hasKw(p, 'haste')))) return false;
    if (c.life && pl.life <= c.life) return false;
    if (c.discard && pl.hand.length < c.discard) return false;
    if (c.mana && !this.canAfford(pl, c.mana)) return false;
    if (!ab.effects.length && !ab.unhandled.length) return false;
    return true;
  }

  castHasTargets(pl, card) {
    const def = card.def;
    if (def.enchant && /creature/.test(def.enchant)) return this.allPerms().some((p) => this.isCreature(p));
    if (!def.spell) return true;
    const effs = def.spell.effects;
    if (effs.length === 1 && effs[0].type === 'modal') return true;
    for (const e of effs) {
      if (e.type === 'counter') { if (!this.stack.some((s) => s.controller !== pl && s.kind === 'spell' && this.counterMatches(e, s))) return false; continue; }
      if (e.target && !e.target.upTo && this.legalTargets(e.target, pl, card).length < 1) return false;
    }
    return true;
  }

  // ---------- targeting ----------
  legalTargets(spec, controller, source) {
    if (!spec) return [];
    const out = [];
    if (spec.playersOnly || spec.players || spec.any) {
      for (const p of this.alive) if (!(spec.opponentOnly && p === controller)) out.push({ kind: 'player', player: p });
      if (spec.playersOnly) return out;
    }
    for (const p of this.allPerms()) {
      if (p === source) continue;
      if (!spec.types.some((t) => (t === 'creature' ? this.isCreature(p) : this.isType(p, t)))) continue;
      if (spec.controller === 'opponent' && p.controller === controller) continue;
      if (spec.controller === 'you' && p.controller !== controller) continue;
      if (spec.nonland && this.isLand(p)) continue;
      if (spec.noncreature && this.isCreature(p)) continue;
      if (spec.nontoken && p.isToken) continue;
      if (spec.tapped && !p.tapped) continue;
      if (spec.legendary && !p.def.isLegendary) continue;
      if (spec.attacking && !(this.combat && this.combat.attackers.some((a) => a.attacker === p))) continue;
      if (spec.notColor && p.def.colors.includes(spec.notColor)) continue;
      if (spec.maxCmc != null && p.def.cmc > spec.maxCmc) continue;
      if (spec.minPower != null && this.power(p) < spec.minPower) continue;
      if (spec.maxPower != null && this.power(p) > spec.maxPower) continue;
      const kw = this.keywords(p);
      if (kw.has('shroud')) continue;
      if (kw.has('hexproof') && p.controller !== controller) continue;
      out.push({ kind: 'perm', perm: p });
    }
    return out;
  }

  // Choose modes and targets for a list of effects. Returns { effects, targets } or null if impossible.
  async chooseForEffects(pl, effects, source, x = 0) {
    let effs = effects;
    if (effs.length === 1 && effs[0].type === 'modal') {
      const m = effs[0];
      const usable = m.modes.map((md, i) => ({ ...md, i })).filter((md) => md.effects.every((e) => !e.target || e.target.upTo || this.legalTargets(e.target, pl, source).length));
      if (!usable.length) return null;
      const picked = await pl.ctrl.chooseModes(this, pl, usable, m.pick, source);
      effs = picked.flatMap((md) => md.effects);
      const unh = picked.flatMap((md) => md.unhandled);
      if (unh.length) effs = [...effs, { type: 'manual', texts: unh }];
    }
    const targets = [];
    for (const e of effs) {
      if (e.type === 'counter') {
        const cands = this.stack.filter((s) => s.kind === 'spell' && s.controller !== pl && this.counterMatches(e, s)).map((s) => ({ kind: 'spell', item: s }));
        if (!cands.length) return null;
        targets.push(await pl.ctrl.chooseTargets(this, pl, { count: 1 }, cands, e, source));
        continue;
      }
      if (!e.target) { targets.push(null); continue; }
      const cands = this.legalTargets(e.target, pl, source);
      if (!cands.length) { if (e.target.upTo) { targets.push([]); continue; } return null; }
      const t = await pl.ctrl.chooseTargets(this, pl, e.target, cands, e, source);
      if ((!t || !t.length) && !e.target.upTo) return null;
      targets.push(t || []);
    }
    return { effects: effs, targets };
  }

  counterMatches(e, item) {
    const f = (e.filter || '').toLowerCase();
    const d = item.card.def;
    if (e.maxCmc != null && d.cmc > e.maxCmc) return false;
    if (!f) return true;
    if (f.includes('noncreature')) return !d.isCreature;
    const kinds = f.split(/ or |, /).map((s) => s.trim()).filter(Boolean);
    return kinds.some((k) => (k === 'instant' || k === 'sorcery' ? d.types.includes(k) : d.types.includes(k.replace(/s$/, ''))));
  }

  // ---------- performing actions ----------
  async perform(pl, a) {
    if (a.type === 'land') return this.playLand(pl, a.card, a.back);
    if (a.type === 'cast') return this.castSpell(pl, a.card);
    if (a.type === 'activate') return this.activate(pl, a.perm, a.index);
    if (a.type === 'loyalty') return this.loyalty(pl, a.perm, a.index);
    if (a.type === 'equip') return this.equip(pl, a.perm, a.index);
  }

  async playLand(pl, card, back = false) {
    if (back && card.def.backLand) { card.def = card.def.backLand; }
    pl.landsPlayed++;
    this.log(`${pl.name} plays ${card.def.name}.`);
    await this.moveCard(card, 'battlefield', { controller: pl });
  }

  async castSpell(pl, card, opts = {}) {
    const def = card.def;
    const fromCommand = card.zone === 'command';
    const extra = fromCommand ? this.commanderTax(card) : 0;
    let x = 0;
    if (def.cost.X) {
      const mx = maxX(this, pl, { ...def.cost, generic: def.cost.generic + extra });
      x = await pl.ctrl.chooseX(this, pl, card, mx);
    }
    // Targets are chosen before paying.
    let chosen = { effects: [], targets: [] };
    let attachTo = null;
    if (def.spell) {
      chosen = await this.chooseForEffects(pl, def.spell.effects, card, x);
      if (!chosen) { this.log(`${def.name}: no legal targets.`); return false; }
    } else if (def.enchant) {
      const spec = { types: [/land/.test(def.enchant) ? 'land' : /artifact/.test(def.enchant) ? 'artifact' : /player/.test(def.enchant) ? 'none' : 'creature'], controller: /you control/.test(def.enchant) ? 'you' : null, count: 1 };
      const cands = this.legalTargets(spec, pl, card);
      if (cands.length) {
        const t = await pl.ctrl.chooseTargets(this, pl, spec, cands, { type: 'aura', negative: def.statics.some((s) => s.kind === 'pacifism' || (s.kind === 'attached' && s.p < 0)) }, card);
        attachTo = t?.[0]?.perm || null;
      }
      if (!attachTo && spec.types[0] !== 'none') { this.log(`${def.name}: nothing to enchant.`); return false; }
    }
    const plan = planPayment(this, pl, def.cost, x, extra);
    if (!plan) { this.log(`${pl.name} can't pay for ${def.name}.`); return false; }
    await executePayment(this, pl, plan);
    if (fromCommand) pl.commanderCasts[card.id] = (pl.commanderCasts[card.id] || 0) + 1;
    this.remove(card); card.zone = 'stack';
    const item = { id: uid('s'), kind: 'spell', card, controller: pl, x, chosen, attachTo };
    this.stack.push(item);
    this.log(`${pl.name} casts ${def.name}${x ? ` (X=${x})` : ''}${this.describeTargets(chosen.targets)}.`, 'cast');
    this.io.update();
    await this.fireTriggers('cast', { player: pl, card });
    await this.fireTriggers('oppCast', { player: pl, card });
    await this.resolveStack();
    return true;
  }

  describeTargets(targets) {
    const names = (targets || []).flat().filter(Boolean).map((t) => (t.kind === 'player' ? t.player.name : t.kind === 'perm' ? t.perm.def.name : t.item.card.def.name));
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
      card.zone = null;
      await this.moveCard(card, 'battlefield', { controller: pl, attachTo: item.attachTo });
      return;
    }
    // Instant / sorcery: check targets are still legal.
    const anyTargeted = item.chosen.targets.some((t) => t && t.length);
    const stillLegal = item.chosen.targets.map((ts) => (ts || []).filter((t) => this.targetStillLegal(t)));
    if (anyTargeted && stillLegal.every((t) => !t.length) && item.chosen.effects.every((e) => e.target || e.type === 'counter')) {
      this.log(`${def.name} fizzles (no legal targets).`);
    } else {
      this.log(`${def.name} resolves.`);
      await this.runEffects(item.chosen.effects, { source: card, controller: pl, targets: stillLegal, x: item.x });
      if (def.spell.unhandled.length) await this.assist(pl, card, def.spell.unhandled);
    }
    card.zone = null;
    if (card.zone !== 'battlefield') { this.put(card, card.owner, 'graveyard'); if (card.isCommander) await this.moveCard(card, 'command'); }
    this.io.update();
  }

  targetStillLegal(t) {
    if (!t) return false;
    if (t.kind === 'player') return !t.player.lost;
    if (t.kind === 'perm') return t.perm.zone === 'battlefield';
    if (t.kind === 'spell') return this.stack.includes(t.item);
    return false;
  }

  async assist(pl, source, texts, why = 'resolve') {
    this.log(`Manual step for ${source.def.name}: ${texts.join(' ')}`, 'warn');
    await this.io.assist({ player: pl, source, texts, why });
  }

  async activate(pl, perm, index) {
    const ab = perm.def.activated[index];
    if (!this.canPayAbility(pl, perm, ab)) return false;
    const chosen = await this.chooseForEffects(pl, ab.effects, perm);
    if (!chosen) { this.log(`${perm.def.name}: no legal targets.`); return false; }
    const c = ab.cost;
    if (c.mana) await executePayment(this, pl, planPayment(this, pl, c.mana));
    if (c.tap) perm.tapped = true;
    if (c.life) this.loseLife(pl, c.life, perm, true);
    if (c.discard) { const d = await pl.ctrl.chooseCards(this, pl, { title: 'Discard a card', cards: pl.hand, min: 1, max: 1, purpose: 'discard' }); for (const x of d) await this.moveCard(x, 'graveyard'); }
    if (c.sacSelf) await this.sacrifice(perm);
    this.log(`${pl.name} activates ${perm.def.name}${this.describeTargets(chosen.targets)}.`);
    await this.runEffects(chosen.effects, { source: perm, controller: pl, targets: chosen.targets });
    if (ab.unhandled.length) await this.assist(pl, perm, ab.unhandled);
    this.io.update();
    return true;
  }

  async loyalty(pl, perm, index) {
    const ab = perm.def.loyaltyAbilities[index];
    const chosen = await this.chooseForEffects(pl, ab.effects, perm);
    if (!chosen) { this.log(`${perm.def.name}: no legal targets.`); return false; }
    perm.flags.loyaltyUsed = true;
    perm.counters.loyalty = (perm.counters.loyalty || 0) + (typeof ab.cost === 'number' ? ab.cost : 0);
    this.log(`${pl.name} uses ${perm.def.name} [${ab.cost > 0 ? '+' : ''}${ab.cost}]${this.describeTargets(chosen.targets)}.`);
    await this.runEffects(chosen.effects, { source: perm, controller: pl, targets: chosen.targets });
    if (ab.unhandled.length) await this.assist(pl, perm, ab.unhandled);
    await this.checkSBA();
    return true;
  }

  async equip(pl, perm, index) {
    const ab = perm.def.activated[index];
    const cands = pl.battlefield.filter((c) => this.isCreature(c) && c !== perm.attachedTo).map((c) => ({ kind: 'perm', perm: c }));
    const t = await pl.ctrl.chooseTargets(this, pl, { count: 1, types: ['creature'], controller: 'you' }, cands, { type: 'equip' }, perm);
    if (!t?.length) return false;
    await executePayment(this, pl, planPayment(this, pl, ab.cost.mana));
    perm.attachedTo = t[0].perm;
    this.log(`${pl.name} equips ${perm.def.name} to ${t[0].perm.def.name}.`);
    this.io.update();
    return true;
  }

  // ---------- triggers ----------
  async fireTriggers(event, ctx) {
    if (this.triggerDepth > 6 || this.over) return;
    const list = [];
    const own = ['etb', 'attack', 'dies', 'combatDamagePlayer'];
    if (own.includes(event)) {
      const s = ctx.subject;
      for (const t of s.def.triggers) if (t.events.includes(event)) list.push([s, t, ctx.controller || s.controller]);
    } else if (['upkeep', 'endstep', 'combat', 'main1'].includes(event)) {
      for (const p of ctx.player.battlefield) for (const t of p.def.triggers) if (t.events.includes(event)) list.push([p, t, p.controller]);
      if (event === 'upkeep') for (const o of this.opponents(ctx.player)) for (const p of o.battlefield) for (const t of p.def.triggers) if (t.events.includes('oppUpkeep')) list.push([p, t, p.controller]);
    } else if (['landfall', 'allyCreatureEtb'].includes(event)) {
      const s = ctx.subject;
      for (const p of s.controller.battlefield) for (const t of p.def.triggers) {
        if (!t.events.includes(event)) continue;
        if (p === s && event === 'allyCreatureEtb') continue;
        list.push([p, t, p.controller]);
      }
    } else if (event === 'allyDies') {
      for (const p of ctx.controller.battlefield) for (const t of p.def.triggers) if (t.events.includes(event)) list.push([p, t, p.controller]);
    } else if (event === 'cast') {
      for (const p of ctx.player.battlefield) for (const t of p.def.triggers) if (t.events.includes('cast') && this.castFilterMatches(t.castFilter, ctx.card)) list.push([p, t, p.controller]);
    } else if (event === 'oppCast') {
      for (const o of this.opponents(ctx.player)) for (const p of o.battlefield) for (const t of p.def.triggers) if (t.events.includes('oppCast')) list.push([p, t, p.controller]);
    } else if (event === 'gainLife') {
      for (const p of ctx.player.battlefield) for (const t of p.def.triggers) if (t.events.includes('gainLife')) list.push([p, t, p.controller]);
    }
    this.triggerDepth++;
    try {
      for (const [src, t, pl] of list) {
        if (pl.lost || this.over) continue;
        if (t.optional && !(await pl.ctrl.yesNo(this, pl, `Use ${src.def.name}'s trigger? ${t.text}`, src))) continue;
        const chosen = await this.chooseForEffects(pl, t.effects, src);
        if (!chosen) { if (t.effects.length) this.log(`${src.def.name}'s trigger has no legal targets.`); continue; }
        this.log(`${src.def.name} triggers${this.describeTargets(chosen.targets)}.`, 'trigger');
        await this.runEffects(chosen.effects, { source: src, controller: pl, targets: chosen.targets, that: ctx.player });
        if (t.unhandled.length) await this.assist(pl, src, t.unhandled, 'trigger');
      }
    } finally { this.triggerDepth--; }
  }

  async fireDies(card, controller) {
    await this.fireTriggers('dies', { subject: card, controller });
    if (!controller.lost) await this.fireTriggers('allyDies', { controller, subject: card });
  }

  castFilterMatches(f, card) {
    if (!f) return true;
    const d = card.def; f = f.toLowerCase();
    if (f.includes('noncreature')) return !d.isCreature;
    if (f.includes('instant or sorcery')) return d.types.includes('instant') || d.types.includes('sorcery');
    if (f.includes('creature')) return d.isCreature;
    if (f.includes('legendary')) return d.isLegendary;
    if (f.includes('artifact')) return d.types.includes('artifact');
    if (f.includes('enchantment')) return d.types.includes('enchantment');
    if (f.includes('multicolored')) return d.colors.length > 1;
    return d.subtypes.some((s) => f.includes(s));
  }

  // ---------- effects ----------
  async runEffects(effects, ctx) {
    for (let i = 0; i < effects.length; i++) {
      if (this.over) return;
      await this.runEffect(effects[i], { ...ctx, t: ctx.targets?.[i] || [] });
    }
    this.io.update();
  }

  matchesFilter(p, f, controller, source) {
    if (f.other && p === source) return false;
    if (f.controller === 'opponent' && p.controller === controller) return false;
    if (f.controller === 'you' && p.controller !== controller) return false;
    if (f.nonland && this.isLand(p)) return false;
    if (f.noncreature && this.isCreature(p)) return false;
    if (f.minPower != null && this.power(p) < f.minPower) return false;
    if (f.maxCmc != null && p.def.cmc > f.maxCmc) return false;
    if (f.minCmc != null && p.def.cmc < f.minCmc) return false;
    if (!f.types?.length) return true;
    return f.types.some((t) => (t === 'creature' ? this.isCreature(p) : this.isType(p, t)));
  }

  cardMatchesText(def, filter) {
    const f = (filter || '').toLowerCase().replace(/\bcards?\b/g, '').trim();
    if (!f) return true;
    if (/basic land/.test(f)) return def.isLand && def.supertypes.includes('basic');
    const kinds = f.split(/ or |, | and\/or /).map((s) => s.trim().replace(/^(a|an) /, '')).filter(Boolean);
    return kinds.some((k) => {
      if (k.startsWith('non')) return !def.types.includes(k.slice(3));
      if (['creature', 'land', 'artifact', 'enchantment', 'instant', 'sorcery', 'planeswalker'].includes(k)) return def.types.includes(k);
      if (k === 'legendary') return def.isLegendary;
      return def.subtypes.includes(k) || def.types.includes(k);
    });
  }

  async runEffect(e, ctx) {
    const { controller: pl, source, t } = ctx;
    let x = ctx.x || 0;
    if (e.xCount) x = e.xCount === '@hand' ? pl.hand.length : e.xCount === '@life' ? pl.life : pl.battlefield.filter((p) => this.cardMatchesText(p.def, e.xCount.replace(/s$/, '').replace(/^(other )?/, ''))).length;
    if (e.who === 'sameTarget') { const prev = (ctx.targets || []).flat().filter((z) => z?.kind === 'player').map((z) => z.player); for (const p of prev) this.loseLife(p, this.num(e.n, x), source); return; }
    if (e.who === 'that' && ctx.that) {
      if (e.type === 'loseLife') { this.loseLife(ctx.that, this.num(e.n, x), source); return; }
      if (e.type === 'draw') { await this.draw(ctx.that, this.num(e.n, x)); return; }
    }
    const n = e.n != null ? this.num(e.n, x) : 0;
    const perms = (t || []).filter((z) => z?.kind === 'perm' && z.perm.zone === 'battlefield').map((z) => z.perm);
    const players = (t || []).filter((z) => z?.kind === 'player' && !z.player.lost).map((z) => z.player);
    switch (e.type) {
      case 'noop': return;
      case 'manual': return this.assist(pl, source, e.texts);
      case 'draw': {
        const who = e.who === 'each' ? this.alive : e.who === 'target' ? players : [pl];
        for (const p of who) { await this.draw(p, n); this.log(`${p.name} draws ${n}.`); }
        return;
      }
      case 'damage': {
        if (e.who === 'eachOpponent') for (const o of this.opponents(pl)) this.dealDamage(source, { kind: 'player', player: o }, n);
        else if (e.who === 'eachPlayer') for (const o of this.alive) this.dealDamage(source, { kind: 'player', player: o }, n);
        else if (e.who === 'you') this.dealDamage(source, { kind: 'player', player: pl }, n);
        else if (e.who === 'all') { for (const p of this.allPerms().filter((p) => this.matchesFilter(p, e.filter, pl, source))) this.dealDamage(source, { kind: 'perm', perm: p }, n); if (e.players) for (const o of this.alive) this.dealDamage(source, { kind: 'player', player: o }, n); }
        else for (const z of t) if (this.targetStillLegal(z)) { this.dealDamage(source, z, n); if (z.kind === 'perm') this.log(`${source.def.name} deals ${n} to ${z.perm.def.name}.`); }
        return;
      }
      case 'destroy': for (const p of perms) { this.log(`${p.def.name} is destroyed.`); await this.destroy(p); } return;
      case 'destroyAll': {
        const list = this.allPerms().filter((p) => this.matchesFilter(p, e.filter, pl, source));
        this.log(`Destroying ${list.length} permanent(s).`);
        for (const p of list) await this.destroy(p);
        return;
      }
      case 'exile': for (const p of perms) { this.log(`${p.def.name} is exiled.`); await this.moveCard(p, 'exile'); } return;
      case 'exileAll': { const list = this.allPerms().filter((p) => this.matchesFilter(p, e.filter, pl, source)); for (const p of list) await this.moveCard(p, 'exile'); this.log(`Exiled ${list.length} permanent(s).`); return; }
      case 'bounce': for (const p of perms) { this.log(`${p.def.name} returns to hand.`); await this.moveCard(p, 'hand'); } return;
      case 'bounceAll': { const list = this.allPerms().filter((p) => this.matchesFilter(p, e.filter, pl, source)); for (const p of list) await this.moveCard(p, 'hand'); return; }
      case 'counter': {
        for (const z of t) if (z?.kind === 'spell' && this.stack.includes(z.item)) {
          const it = z.item; this.stack.splice(this.stack.indexOf(it), 1); it.countered = true;
          this.log(`${it.card.def.name} is countered.`, 'big');
          it.card.zone = null; this.put(it.card, it.card.owner, 'graveyard');
          if (it.card.isCommander) await this.moveCard(it.card, 'command');
        }
        return;
      }
      case 'gainLife': this.gainLife(pl, e.perOpponent ? n * this.opponents(pl).length : n); await this.fireTriggers('gainLife', { player: pl }); return;
      case 'loseLife': {
        const who = e.who === 'eachOpponent' ? this.opponents(pl) : e.who === 'target' ? players : [pl];
        for (const p of who) this.loseLife(p, n, source);
        return;
      }
      case 'ramp': {
        const want = (d) => d.isLand && (/basic/.test(e.filter) ? d.supertypes.includes('basic') : true) && (/(forest|plains|island|swamp|mountain)/.test(e.filter) && !/basic plains, island/.test(e.filter) ? d.subtypes.includes(/(forest|plains|island|swamp|mountain)/.exec(e.filter)[1]) : true);
        const cands = pl.library.filter((c) => want(c.def));
        const count = Math.min(n, cands.length);
        if (!count) { this.log(`${pl.name} finds no matching land.`); this.shuffleLibrary(pl); return; }
        const picked = await pl.ctrl.chooseCards(this, pl, { title: `Choose up to ${count} land(s)`, cards: cands, min: 0, max: count, purpose: 'ramp' });
        let first = true;
        for (const c of picked) {
          const dest = e.splitHand && !first ? 'hand' : e.dest;
          if (dest === 'battlefield') await this.moveCard(c, 'battlefield', { controller: pl, tapped: e.tapped });
          else { this.remove(c); this.put(c, pl, 'hand'); }
          first = false;
        }
        this.log(`${pl.name} searches for ${picked.map((c) => c.def.name).join(', ') || 'nothing'}.`);
        this.shuffleLibrary(pl);
        return;
      }
      case 'tutor': {
        const cands = pl.library.filter((c) => this.cardMatchesText(c.def, e.filter));
        if (!cands.length) { this.shuffleLibrary(pl); return; }
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Search your library', cards: cands, min: 0, max: 1, purpose: 'tutor' });
        this.shuffleLibrary(pl);
        if (!c) return;
        this.log(`${pl.name} searches their library${e.dest === 'hand' ? ' for a card' : ''}.`);
        if (e.dest === 'battlefield') await this.moveCard(c, 'battlefield', { controller: pl });
        else if (e.dest === 'top') { this.remove(c); this.put(c, pl, 'library'); }
        else { this.remove(c); this.put(c, pl, 'hand'); }
        return;
      }
      case 'token': {
        for (let i = 0; i < n; i++) await this.createToken(pl, e, x, source);
        this.log(`${pl.name} creates ${n} ${e.name}${n > 1 ? ' tokens' : ' token'}.`);
        return;
      }
      case 'counters': {
        const list = e.who === 'self' ? [source].filter((p) => p.zone === 'battlefield') : e.who === 'allYours' ? pl.battlefield.filter((p) => this.isCreature(p) && !(e.other && p === source)) : perms;
        for (const p of list) p.counters.p1p1 = (p.counters.p1p1 || 0) + n;
        return;
      }
      case 'pump': {
        const list = e.who === 'self' ? [source].filter((p) => p.zone === 'battlefield') : e.who === 'allYours' ? pl.battlefield.filter((p) => this.isCreature(p)) : perms;
        for (const p of list) p.temp.push({ p: this.signed(e.p, x), t: this.signed(e.t, x), keywords: e.keywords });
        return;
      }
      case 'reanimate': {
        const pools = e.from === 'any' ? this.alive.flatMap((p) => p.graveyard) : pl.graveyard;
        const cands = pools.filter((c) => this.cardMatchesText(c.def, e.filter));
        if (!cands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Choose a card from a graveyard', cards: cands, min: 1, max: 1, purpose: e.dest === 'battlefield' ? 'reanimate' : 'regrow' });
        if (!c) return;
        this.log(`${pl.name} returns ${c.def.name} to ${e.dest === 'hand' ? 'hand' : 'the battlefield'}.`);
        if (e.dest === 'battlefield') await this.moveCard(c, 'battlefield', { controller: pl }); else { this.remove(c); this.put(c, c.owner, 'hand'); }
        return;
      }
      case 'scry': {
        const top = pl.library.slice(-n).reverse();
        if (!top.length) return;
        const away = await pl.ctrl.chooseCards(this, pl, { title: e.surveil ? `Surveil ${n}: choose cards for the graveyard` : `Scry ${n}: choose cards for the bottom`, cards: top, min: 0, max: top.length, purpose: e.surveil ? 'surveil' : 'scry' });
        for (const c of away) { this.remove(c); if (e.surveil) this.put(c, pl, 'graveyard'); else this.put(c, pl, 'library', false); }
        this.log(`${pl.name} ${e.surveil ? 'surveils' : 'scries'} ${n}.`);
        return;
      }
      case 'mill': {
        const who = e.who === 'eachOpponent' ? this.opponents(pl) : e.who === 'target' ? players : [pl];
        for (const p of who) { for (let i = 0; i < n && p.library.length; i++) { const c = p.library.pop(); this.put(c, p, 'graveyard'); } this.log(`${p.name} mills ${n}.`); }
        return;
      }
      case 'discard': {
        const who = e.who === 'eachOpponent' ? this.opponents(pl) : players;
        for (const p of who) {
          const k = Math.min(n, p.hand.length); if (!k) continue;
          const cards = await p.ctrl.chooseCards(this, p, { title: `Discard ${k} card(s)`, cards: p.hand, min: k, max: k, purpose: 'discard' });
          for (const c of cards) await this.moveCard(c, 'graveyard');
          this.log(`${p.name} discards ${k}.`);
        }
        return;
      }
      case 'edict': {
        const who = e.who === 'player' ? this.alive : e.who === 'target' ? players : e.who === 'that' ? [ctx.that].filter((p) => p && !p.lost) : this.opponents(pl);
        for (const p of who) {
          const cands = p.battlefield.filter((c) => this.matchesFilter(c, { ...e.filter, controller: null }, p, null));
          if (!cands.length) continue;
          const [c] = await p.ctrl.chooseCards(this, p, { title: 'Choose a permanent to sacrifice', cards: cands, min: 1, max: 1, purpose: 'sacrifice' });
          if (c) { this.log(`${p.name} sacrifices ${c.def.name}.`); await this.sacrifice(c); }
        }
        return;
      }
      case 'tap': for (const p of perms) p.tapped = true; return;
      case 'untap': { const list = e.who === 'self' ? [source] : perms; for (const p of list) p.tapped = false; return; }
      case 'fight': case 'bite': {
        let mine = e.self ? source : null;
        if (!mine) {
          const c = this.legalTargets(e.mine || { types: ['creature'], controller: 'you', count: 1 }, pl, null).filter((z) => z.kind === 'perm');
          if (c.length) { const r = await pl.ctrl.chooseTargets(this, pl, { count: 1 }, c, { type: 'fightMine' }, source); mine = r?.[0]?.perm; }
        }
        const victim = (t || []).find((z) => this.targetStillLegal(z));
        if (!mine || mine.zone !== 'battlefield' || !this.isCreature(mine) || !victim) return;
        this.log(`${mine.def.name} ${e.type === 'fight' ? 'fights' : 'deals damage to'} ${victim.kind === 'player' ? victim.player.name : victim.perm.def.name}.`);
        this.dealDamage(mine, victim, this.power(mine));
        if (e.type === 'fight' && victim.kind === 'perm') this.dealDamage(victim.perm, { kind: 'perm', perm: mine }, this.power(victim.perm));
        return;
      }
      case 'addMana': {
        if (e.symbols) pl.pool.push(...e.symbols);
        else for (let i = 0; i < n; i++) pl.pool.push(await pl.ctrl.chooseColor(this, pl, ['W', 'U', 'B', 'R', 'G']));
        return;
      }
      case 'putLand': {
        const lands = pl.hand.filter((c) => c.def.isLand);
        if (!lands.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, { title: 'Put a land onto the battlefield', cards: lands, min: 0, max: 1, purpose: 'ramp' });
        if (c) await this.moveCard(c, 'battlefield', { controller: pl });
        return;
      }
      case 'proliferate': {
        for (const p of pl.battlefield) for (const k of Object.keys(p.counters)) if (k !== 'm1m1' && p.counters[k] > 0) p.counters[k]++;
        for (const o of this.opponents(pl)) { if (o.poison > 0) o.poison++; for (const p of o.battlefield) if (p.counters.m1m1) p.counters.m1m1++; }
        return;
      }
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
      if (!e.kind && (String(sf.power) !== String(this.signed(e.p, x)) || String(sf.toughness) !== String(this.signed(e.t, x)))) return null;
      return sf;
    } catch { return null; }
  }

  async createToken(pl, e, x = 0, source = null) {
    const official = await this.officialToken(e, source, x);
    if (official) {
      const d = makeDef(official); d.isTokenDef = true;
      const t = this.makeCard(d, pl); t.isToken = true; t.zone = null;
      this.put(t, pl, 'battlefield');
      await this.enterBattlefield(t, { tapped: e.tapped });
      return t;
    }
    const kind = e.kind;
    let sf;
    if (kind === 'treasure') sf = { name: 'Treasure', type_line: 'Token Artifact — Treasure', oracle_text: '{T}, Sacrifice this artifact: Add one mana of any color.' };
    else if (kind === 'food') sf = { name: 'Food', type_line: 'Token Artifact — Food', oracle_text: '{2}, {T}, Sacrifice this artifact: You gain 3 life.' };
    else if (kind === 'clue') sf = { name: 'Clue', type_line: 'Token Artifact — Clue', oracle_text: '{2}, Sacrifice this artifact: Draw a card.' };
    else if (kind === 'blood') sf = { name: 'Blood', type_line: 'Token Artifact — Blood', oracle_text: '{1}, {T}, Discard a card, Sacrifice this artifact: Draw a card.' };
    else if (kind) sf = { name: e.name, type_line: `Token Artifact — ${e.name}`, oracle_text: '' };
    else {
      const kwText = (e.keywords || []).map((k) => k[0].toUpperCase() + k.slice(1)).join(', ');
      sf = { name: `${e.name} Token`, type_line: `Token ${e.artifact ? 'Artifact ' : ''}Creature — ${e.name}`, oracle_text: kwText, power: String(this.signed(e.p, x)), toughness: String(this.signed(e.t, x)), colors: e.colors, keywords: e.keywords };
    }
    const def = makeDef({ ...sf, oracle_id: 'token:' + sf.name + ':' + (sf.power || '') + (sf.toughness || ''), cmc: 0, color_identity: [] });
    def.isTokenDef = true;
    const c = this.makeCard(def, pl);
    c.isToken = true;
    c.zone = null;
    this.put(c, pl, 'battlefield');
    await this.enterBattlefield(c, { tapped: e.tapped });
    return c;
  }

  async createTokenFromSf(pl, sf) {
    const def = makeDef(sf);
    def.isTokenDef = true;
    const c = this.makeCard(def, pl);
    c.isToken = true; c.zone = null;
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
    if (kw.has('defender') || kw.has('pacified')) return false;
    return true;
  }
  canBlock(blocker, attacker) {
    if (!this.isCreature(blocker) || blocker.tapped) return false;
    const bk = this.keywords(blocker); const ak = this.keywords(attacker);
    if (bk.has('pacified') || bk.has('cantblock')) return false;
    if (ak.has('unblockable')) return false;
    if (ak.has('flying') && !bk.has('flying') && !bk.has('reach')) return false;
    return true;
  }

  async combatPhase(pl) {
    const attackers = this.opponents(pl).length ? await pl.ctrl.declareAttackers(this, pl) : [];
    const valid = (attackers || []).filter((a) => a.attacker.zone === 'battlefield' && this.canAttack(a.attacker) && a.defender && !a.defender.lost && a.defender !== pl);
    if (!valid.length) return;
    this.combat = { attacker: pl, attackers: valid.map((a) => ({ attacker: a.attacker, defender: a.defender, blockers: [] })) };
    for (const a of this.combat.attackers) if (!this.hasKw(a.attacker, 'vigilance')) a.attacker.tapped = true;
    const byDef = new Map();
    for (const a of this.combat.attackers) byDef.set(a.defender, (byDef.get(a.defender) || []).concat(a.attacker.def.name));
    for (const [d, names] of byDef) this.log(`${pl.name} attacks ${d.name} with ${names.join(', ')}.`, 'combat');
    this.io.update();
    await this.io.pace(pl);
    for (const a of [...this.combat.attackers]) await this.fireTriggers('attack', { subject: a.attacker });
    // Blocks
    for (const d of this.opponents(pl)) {
      const mine = this.combat.attackers.filter((a) => a.defender === d);
      if (!mine.length) continue;
      const blocks = (await d.ctrl.declareBlockers(this, d, mine)) || [];
      const used = new Set();
      for (const b of blocks) {
        const entry = mine.find((a) => a.attacker === b.attacker);
        if (!entry || used.has(b.blocker) || !this.canBlock(b.blocker, b.attacker) || b.blocker.controller !== d) continue;
        used.add(b.blocker); entry.blockers.push(b.blocker);
      }
      // Menace: a single blocker is not allowed.
      for (const a of mine) if (this.hasKw(a.attacker, 'menace') && a.blockers.length === 1) a.blockers = [];
      const blocked = mine.filter((a) => a.blockers.length);
      if (blocked.length) this.log(`${d.name} blocks: ${blocked.map((a) => `${a.blockers.map((b) => b.def.name).join(' + ')} → ${a.attacker.def.name}`).join('; ')}.`, 'combat');
    }
    this.io.update();
    // Combat tricks: defenders first, then the attacker.
    await this.priorityWindow(pl, 'combat');
    if (this.over || !this.combat) { this.combat = null; return; }
    // Damage
    const fs = this.combat.attackers.some((a) => this.hasKw(a.attacker, 'first strike') || this.hasKw(a.attacker, 'double strike') || a.blockers.some((b) => this.hasKw(b, 'first strike') || this.hasKw(b, 'double strike')));
    if (fs) { await this.combatDamage(true); await this.checkSBA(); }
    if (!this.over) { await this.combatDamage(false); await this.checkSBA(); }
    this.combat = null;
    this.io.update();
  }

  async combatDamage(firstStep) {
    const deals = (p) => {
      const f = this.hasKw(p, 'first strike'); const d = this.hasKw(p, 'double strike');
      return firstStep ? f || d : !f || d;
    };
    const hits = [];
    for (const a of this.combat.attackers) {
      const atk = a.attacker;
      if (atk.zone !== 'battlefield') continue;
      const alive = a.blockers.filter((b) => b.zone === 'battlefield');
      if (deals(atk)) {
        let dmg = this.power(atk);
        if (dmg > 0) {
          if (!a.blockers.length) hits.push([atk, { kind: 'player', player: a.defender }, dmg]);
          else if (alive.length) {
            const dt = this.hasKw(atk, 'deathtouch');
            for (let i = 0; i < alive.length && dmg > 0; i++) {
              const b = alive[i];
              const lethal = dt ? 1 : Math.max(0, this.toughness(b) - b.damage);
              const last = i === alive.length - 1;
              const give = last && !this.hasKw(atk, 'trample') ? dmg : Math.min(dmg, lethal);
              hits.push([atk, { kind: 'perm', perm: b }, give]); dmg -= give;
            }
            if (dmg > 0 && this.hasKw(atk, 'trample')) hits.push([atk, { kind: 'player', player: a.defender }, dmg]);
          } else if (this.hasKw(atk, 'trample')) hits.push([atk, { kind: 'player', player: a.defender }, dmg]);
        }
      }
      for (const b of alive) if (deals(b) && this.power(b) > 0) hits.push([b, { kind: 'perm', perm: atk }, this.power(b)]);
    }
    const playerHits = [];
    for (const [src, tgt, n] of hits) {
      this.dealDamage(src, tgt, n, { combat: true });
      if (tgt.kind === 'player') playerHits.push(src);
    }
    for (const src of new Set(playerHits)) if (src.zone === 'battlefield') await this.fireTriggers('combatDamagePlayer', { subject: src });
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
export function validateDeck(commanders, cards) {
  const warn = [];
  const total = commanders.length + cards.length;
  if (total !== 100) warn.push(`Deck has ${total} cards (Commander decks have 100).`);
  if (!commanders.length) warn.push('No commander chosen.');
  for (const c of commanders) if (!(c.isLegendary && (c.isCreature || /can be your commander/i.test(c.oracle)))) warn.push(`${c.name} may not be a legal commander.`);
  const ci = new Set(commanders.flatMap((c) => c.ci));
  const off = [...new Set(cards.filter((c) => c.ci.some((x) => !ci.has(x))).map((c) => c.name))];
  if (off.length && commanders.length) warn.push(`Outside commander's colours: ${off.slice(0, 6).join(', ')}${off.length > 6 ? '…' : ''}`);
  const counts = new Map();
  for (const c of cards) if (!(c.supertypes.includes('basic')) && !/any number of cards named/i.test(c.oracle)) counts.set(c.name, (counts.get(c.name) || 0) + 1);
  const dup = [...counts].filter(([, v]) => v > 1).map(([k]) => k);
  if (dup.length) warn.push(`Duplicates: ${dup.slice(0, 6).join(', ')}`);
  const banned = [...new Set(cards.concat(commanders).filter((c) => c.legal === 'banned').map((c) => c.name))];
  if (banned.length) warn.push(`Banned in Commander: ${banned.join(', ')}`);
  return warn;
}

export { costTotal, parseCost, BASIC_COLOR, sum };
