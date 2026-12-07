// Guided Learn tutorials: the step engine (what the guide box suggests right now) and the scripted Practice partner.
// Data lives in js/tutorials.js; the plan is docs/learn-tutorials.md.
import { AIController } from './ai.js';
import { TUTORIALS } from './tutorials.js';

const PARTNER_BASICS = 30;

// The Practice partner's deck: its commander (if any), its scripted hand, then only basic lands, so it never draws a threat.
export function partnerDeck(t, defOf) {
  const p = t.partner;
  const cards = [...p.hand.filter((x) => x !== p.commander), ...Array(PARTNER_BASICS).fill(p.basic)].map(defOf).filter(Boolean);
  return { commanders: p.commander ? [defOf(p.commander)].filter(Boolean) : [], cards };
}

// Game settings for a tutorial: no mulligan, you go first, both libraries stacked.
export function stackedSettings(t) {
  return { first: 0, players: [{ top: [...t.player.hand, ...t.player.top] }, { top: [...t.partner.hand] }] };
}

const nameOf = (a) => (a.card || a.perm)?.def?.name;

export class Tutorial {
  constructor(key) {
    this.key = key; this.t = TUTORIALS[key];
    this.say = null;        // the partner's latest narration
    this.skipped = false;   // "Skip tutorial": the guide switches off
    this.offScript = false; // the player did something else at least once
    this.lastStep = null;
  }
  get winRound() { return this.t.winRound; }

  ctx(g, me) {
    const opp = g.players.find((p) => p !== me);
    return {
      g, me, opp, round: me.turnsTaken || 0,
      canActivate: (name) => g.legalActions(me).some((a) => a.type === 'activate' && a.perm.def.name === name),
    };
  }

  // Is the step's suggestion something the player can do right now?
  legalFor(step, acts) {
    const a = step.act || {};
    if (a.land) return acts.find((x) => x.type === 'land' && nameOf(x) === a.land);
    if (a.cast) return acts.find((x) => x.type === 'cast' && nameOf(x) === a.cast);
    if (a.activate) return acts.find((x) => x.type === 'activate' && nameOf(x) === a.activate);
    if (a.respond?.pass) return { type: 'pass' }; // "let this one through" (blue: Volcanic Hammer)
    if (a.respond) return acts.find((x) => (x.type === 'activate' || x.type === 'cast') && nameOf(x) === (a.respond.activate || a.respond.cast));
    return null;
  }

  // What the guide box shows now. kind: the decision the player is facing ('main', 'attack', 'block', 'instant',
  // 'target', 'assist') or null while waiting. Returns { step?, hint, why?, hl: [], off? } or null when the guide is off.
  current(g, me, kind, { top = null, acts = null } = {}) {
    if (this.skipped || !this.t) return null;
    const s = this.ctx(g, me);
    const mine = g.activePlayer() === me;
    const steps = this.t.steps.filter((x) => x.round === s.round);
    if (!kind) return this.say && !mine ? { hint: this.say, hl: [], partner: true } : null;
    if (kind === 'main' && mine) {
      acts ||= g.legalActions(me);
      const open = steps.filter((x) => x.ph === g.phase && x.done && !x.done(s));
      // Targets glow once you're choosing them (target mode), not before, so the first glow is always the card to play.
      for (const st of open) if (this.legalFor(st, acts)) { this.lastStep = st; return { step: st, hint: st.hint, why: st.why, hl: (st.hl || []).filter((x) => !/^(opp|player):/.test(x)) }; }
      if (open.length) {
        this.offScript = true;
        return { off: true, hint: `That works too! The plan was: ${open[0].hint.replace(/^\w/, (c) => c.toLowerCase())} It can't be done right now, so tap 💡 Hint for a good play.`, hl: ['btn:hint'] };
      }
      const attackLater = steps.some((x) => x.ph === 'attack');
      if (g.phase === 'main1' && (attackLater || steps.some((x) => x.ph === 'main2' && x.done && !x.done(s)))) {
        return { hint: 'That\'s everything for now. Tap Go to combat.', why: 'The gold button moves the game on: main phase → combat → second main phase → end of turn.', hl: ['btn:pass'] };
      }
      if (s.round > this.t.winRound) return { off: true, hint: 'Off the script — play what you like, or tap 💡 Hint for a good play.', hl: ['btn:hint'] };
      return { hint: g.phase === 'main1' ? 'Nothing more to do this turn. Tap End turn.' : 'You\'re done for this turn. Tap End turn.', why: 'Your turn passes to your partner. Your cards untap at the start of your next turn.', hl: [g.phase === 'main1' ? 'btn:endturn' : 'btn:pass'] };
    }
    if (kind === 'attack') {
      const st = steps.find((x) => x.ph === 'attack');
      if (st) { this.lastStep = st; return { step: st, hint: st.hint, why: st.why, hl: st.hl || [] }; }
      return { hint: 'Choose who attacks (tap your creatures), or tap No attack.', hl: [] };
    }
    if (kind === 'instant') {
      if (top && top.controller !== me) {
        const st = steps.find((x) => x.ph === 'respond' && x.to === top.card.def.name);
        if (st && (!acts || this.legalFor(st, acts))) { this.lastStep = st; return { step: st, hint: st.hint, why: st.why, hl: st.hl || [] }; }
        return { hint: `${this.say || `Your partner is casting ${top.card.def.name}.`} Tap Continue to let it happen.`, why: 'When an opponent casts a spell you get a chance to respond. Continue passes and lets it resolve.', hl: ['btn:pass'] };
      }
      return { hint: 'Tap Continue.', hl: ['btn:pass'] };
    }
    if (kind === 'target') {
      // v1.102: a Counterspell-style response targets the spell on the stack.
      const ls = this.lastStep;
      if (ls?.ph === 'respond' && ls.act?.respond?.cast && ls.to && g.stack.some((y) => y.card?.def?.name === ls.to)) return { hint: `Choose ${ls.to} as the target: tap it in the Stack row (the middle of the row, not the card's name).`, hl: [`stack:${ls.to}`] };
      const ts = ls?.act?.targets || [];
      return { hint: ts.length ? (ts[0] === 'partner' ? 'Choose your partner as the target: tap their life total or seat.' : `Choose ${ts[0]} as the target.`) : 'Choose a target.', hl: ts.map((x) => (x === 'partner' ? 'player:partner' : me.battlefield.some((c) => c.def.name === x) ? `bf:${x}` : `opp:${x}`)) };
    }
    if (kind === 'block') {
      // Your partner's turn N comes right after your turn N, so the block step is keyed by your round.
      const st = steps.find((x) => x.ph === 'block' && (x.act?.block || []).every(([b, a]) => me.battlefield.some((c) => c.def.name === b && !c.tapped) && (g.combat?.attackers || []).some((y) => y.attacker.def.name === a)));
      if (st) { this.lastStep = st; return { step: st, hint: st.hint, why: st.why, hl: st.hl || [] }; }
      return { hint: 'You\'re being attacked. Choose blockers, or tap Done blocking.', hl: [] };
    }
    return null;
  }
}

// The Practice partner: plays only its script for its turn number (skipping anything illegal), then lands only.
// It attacks only as scripted, never counters, never targets your commander, and only makes the blocks its script names.
export class TutorialPartner extends AIController {
  constructor(tut) {
    super('easy');
    this.tut = tut; this.used = new Set(); this.pending = null; this.difficulty = 'tutorial';
  }
  get script() { return this.tut.t.partner; }
  opp(g, pl) { return g.players.find((p) => p !== pl); }

  async keepHand() { return true; }
  async yesNo() { return false; }
  async commanderToCommandZone() { return true; }
  async respond() { return { type: 'pass' }; }
  // Only the scripted attacks (keyed by the partner's round), and never one that could threaten lethal.
  async declareAttackers(g, pl) {
    const me = this.opp(g, pl); const r = pl.turnsTaken || 0;
    const x = (this.script.attacks || []).find((y) => y.round === r);
    if (!x || !me || me.life <= 15) return [];
    const picks = x.attackers.map((nm) => pl.battlefield.find((c) => c.def.name === nm && g.canAttack(c))).filter(Boolean);
    if (!picks.length || picks.reduce((t, c) => t + g.power(c), 0) >= me.life - 10) return [];
    // A blocking lesson: attack only when you have an untapped creature that can block every attacker.
    if (!picks.every((a) => me.battlefield.some((c) => g.isCreature(c) && !c.tapped && g.canBlock(c, a)))) return [];
    if (x.say) this.tut.say = x.say;
    return picks.map((c) => ({ attacker: c, defender: me }));
  }
  // Only the scripted blocks (keyed by YOUR round), and only when they're legal.
  async declareBlockers(g, pl, attackers) {
    const me = this.opp(g, pl); const r = me?.turnsTaken || 0; const out = []; const used = new Set();
    for (const x of this.script.blocks || []) {
      if (x.round !== r) continue;
      const a = attackers.find((y) => y.attacker.def.name === x.attacker && !y.pw);
      const b = pl.battlefield.find((c) => c.def.name === x.blocker && !used.has(c) && g.isCreature(c) && !c.tapped);
      if (!a || !b || !g.canBlock(b, a.attacker)) continue;
      used.add(b); out.push({ blocker: b, attacker: a.attacker });
      if (x.say) this.tut.say = x.say;
    }
    return out;
  }

  async mainAction(g, pl, acts) {
    const me = this.opp(g, pl);
    // Fail-safe: if the lesson runs long, the partner concedes so the tutorial always ends.
    if (me && (me.turnsTaken || 0) >= this.tut.winRound + 4 && !pl.lost) {
      this.tut.say = 'Your practice partner concedes — well played!';
      await g.eliminate(pl, 'conceded'); await g.checkSBA();
      return { type: 'pass' };
    }
    const round = pl.turnsTaken || 0;
    if (this.turnSeenSay !== round) { this.turnSeenSay = round; this.tut.say = null; } // last turn's narration is stale
    const list = this.script.script[round] || [];
    for (let i = 0; i < list.length; i++) {
      const key = `${round}:${i}`;
      if (this.used.has(key)) continue;
      this.used.add(key);
      const x = list[i];
      const a = x.land ? acts.find((y) => y.type === 'land' && nameOf(y) === x.land) : acts.find((y) => y.type === 'cast' && nameOf(y) === x.cast);
      if (!a) continue; // illegal now (missing, can't pay, no target): skip it
      this.pending = x;
      if (x.say) this.tut.say = x.say;
      return a;
    }
    const land = acts.find((y) => y.type === 'land');
    return land || { type: 'pass' };
  }

  async instantAction(g, pl, acts, when) {
    const me = this.opp(g, pl);
    const r = me?.turnsTaken || 0;
    for (const [i, x] of (this.script.instants || []).entries()) {
      const key = `i${i}`;
      if (this.used.has(key) || x.round !== r || x.when !== when || g.activePlayer() !== me) continue;
      const a = acts.find((y) => y.type === 'cast' && nameOf(y) === x.cast);
      if (!a) continue;
      this.used.add(key);
      this.pending = x;
      if (x.say) this.tut.say = x.say;
      return a;
    }
    return { type: 'pass' };
  }

  async chooseTargets(g, pl, spec, cands, effect, source) {
    const want = this.pending?.target; this.pending = null;
    const opp = this.opp(g, pl);
    const named = want && cands.find((c) => c.kind === 'perm' && c.perm.def.name === want && c.perm.controller === opp);
    if (named) return [named];
    if (this.isNegative(effect || {})) {
      // Missing target: the player's smallest non-commander creature, never the player or their commander.
      const ok = cands.filter((c) => c.kind === 'perm' && c.perm.controller === opp && !c.perm.isCommander);
      ok.sort((a, b) => this.permValue(g, a.perm) - this.permValue(g, b.perm));
      return ok.slice(0, 1);
    }
    return super.chooseTargets(g, pl, spec, cands, effect, source);
  }
}
