// Heuristic AI opponent. It reads the same legal-action list as the human player, scores each option,
// and plays the best one. Multiplayer awareness: it tracks who is the biggest threat and who has been
// attacking it ("grudges"), holds counterspells and instant-speed removal on harder settings, keeps
// blockers back when the crack-back would be dangerous, and goes for lethal when it sees it.
import { protoDef } from './cards.js'; // v1.178
import { parseCost } from './cards.js'; // v1.180
import { totalAvailable, colorsAvailable, planPayment } from './mana.js';
import { sum, maxBy, minBy, badCounter } from './util.js';
import { bountyTargets } from './bounty.js'; // Bounty mode: a small nudge toward the Bounty

const PROFILES = {
  easy: { aggression: 0.35, holdInstants: false, smartBlocks: false, randomness: 0.5, counterThreshold: 99 },
  normal: { aggression: 0.55, holdInstants: true, smartBlocks: true, randomness: 0.15, counterThreshold: 6 },
  hard: { aggression: 0.65, holdInstants: true, smartBlocks: true, randomness: 0.03, counterThreshold: 4.5, focus: true },
};

// Personalities change how an AI plays on top of its difficulty (and what it says at the table).
export const PERSONALITIES = {
  balanced: { label: 'Balanced', icon: '⚖️', blurb: 'A bit of everything.', aggression: 0, keepBack: 1, creature: 0, removal: 0, counter: 0 },
  aggro: { label: 'Aggro', icon: '🔥', blurb: 'Fills the board and attacks every turn, going after the lowest life total.', aggression: 0.3, keepBack: 0.35, creature: 1.5, removal: -0.3, counter: 1 },
  control: { label: 'Control', icon: '🛡️', blurb: 'Holds back blockers, answers your threats and wins late.', aggression: -0.25, keepBack: 1.8, creature: -0.6, removal: 1.6, counter: -1.5, holdInstants: true },
  politician: { label: 'Politician', icon: '🤝', blurb: "Gangs up on whoever's winning, never forgets who hit it, and leaves quiet players alone.", aggression: 0, keepBack: 1, creature: 0, removal: 0.3, counter: 0 },
};
export const PERSONALITY_KEYS = Object.keys(PERSONALITIES);
export const randomPersonality = () => PERSONALITY_KEYS[Math.floor(Math.random() * PERSONALITY_KEYS.length)];

const castDef = (a) => (/^omen(:|$)/.test(a.flashback || '') ? a.card.def.omen : /^proto(:|$)/.test(a.flashback || '') ? protoDef(a.card.def) /* v1.178 */ : a.card.def); // the Omen or Adventure half being cast (v1.173)

export class AIController {
  constructor(difficulty = 'normal', personality = 'balanced') {
    const base = PROFILES[difficulty] || PROFILES.normal;
    this.personality = PERSONALITIES[personality] ? personality : 'balanced';
    const st = this.style = PERSONALITIES[this.personality];
    this.profile = { ...base, aggression: Math.min(0.95, Math.max(0.1, base.aggression + st.aggression)), holdInstants: base.holdInstants || !!st.holdInstants, counterThreshold: base.counterThreshold + st.counter };
    this.difficulty = difficulty;
    this.grudge = {}; this.usedThisTurn = new Map(); this.turnSeen = -1;
  }

  // ----- valuations -----
  permValue(g, p) {
    if (!p || p.zone !== 'battlefield') return 0;
    let v = 0;
    if (g.isCreature(p)) {
      const kw = g.keywords(p);
      const pw = g.power(p); const tg = g.toughness(p);
      v = pw + tg * 0.5;
      if (kw.has('flying')) v += 1 + pw * 0.3;
      if (kw.has('deathtouch')) v += 1.2;
      if (kw.has('lifelink')) v += 0.5;
      if (kw.has('double strike')) v += pw;
      if (kw.has('trample')) v += 0.4;
      if (kw.has('indestructible')) v += 2;
      if (kw.has('hexproof')) v += 1;
      if (kw.has('unblockable')) v += pw * 0.5;
    } else if (g.isLand(p)) v = p.def.supertypes.includes('basic') ? 0.4 : 0.8;
    else if (p.def.types.includes('planeswalker')) v = 3 + (p.counters.loyalty || 0) * 0.6;
    else v = 1 + p.def.cmc * 0.7;
    v += p.def.triggers.length * 0.8 + p.def.statics.length * 1.2 + p.def.activated.filter((a) => a.kind !== 'equip').length * 0.5;
    if (p.def.mana.length && !g.isLand(p)) v += 1.5;
    if (p.isCommander) v += 3;
    if (p.isToken && !g.isCreature(p)) v = 0.5;
    return v;
  }
  boardValue(g, pl) { return sum(pl.battlefield, (p) => this.permValue(g, p)); }
  boardPower(g, pl) { return sum(pl.battlefield.filter((p) => g.isCreature(p)), (p) => Math.max(0, g.power(p))); }

  threat(g, me, op) {
    let t = this.boardValue(g, op) * 0.6 + this.boardPower(g, op) * 0.8 + op.hand.length * 0.3;
    t += (this.grudge[op.id] || 0) * 1.5;
    t -= Math.max(0, 20 - op.life) * 0.15; // weak players are less of a threat (but easier to finish)
    if (op.battlefield.some((p) => p.isCommander)) t += 2;
    return t;
  }
  mostThreatening(g, me, among = g.opponents(me)) { return maxBy(among, (o) => this.threat(g, me, o)); }

  noteAttack(g, attacker, defender) { /* called via declareBlockers */ }

  newTurnCheck(g) { if (g.turn !== this.turnSeen) { this.turnSeen = g.turn; this.usedThisTurn.clear(); } }

  // How much would these effects help me? (Used for spells, abilities and modes.)
  effectsValue(g, me, effects, source, { combat = false } = {}) {
    let v = 0;
    const opps = g.opponents(me);
    for (const e of effects) {
      const n = typeof e.n === 'number' ? e.n : (/^\d+$/.test(String(e.n)) ? +e.n : { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 }[e.n] ?? (e.n === 'x' ? Math.max(1, totalAvailable(g, me) - (source?.def?.cmc || 0)) : 1));
      switch (e.type) {
        case 'draw': v += e.who === 'each' ? n * 0.5 : e.who === 'target' ? n * 1.5 : n * 1.6; break;
        // v1.140: "{2}{R}{W}: Transform ~" (the Rangers, and any card like it): worth what the back face adds over the front.
        case 'transformSelf': { if (!source || source.zone !== 'battlefield' || source.frontDef) break; const back = g.backFaceDef(source); if (back) v += Math.max(0, this.defValue(g, back) - this.defValue(g, source.def)) + 1; break; }
        case 'damage':
          if (e.who === 'eachOpponent') v += n * 0.7 * opps.length;
          else if (e.who === 'all') v += sum(g.allPerms().filter((p) => g.matchesFilter(p, e.filter, me, source) && g.toughness(p) - p.damage <= n), (p) => (p.controller === me ? -this.permValue(g, p) : this.permValue(g, p) * 0.8));
          else if (e.target) v += this.bestTargetScore(g, me, e, source).score;
          break;
        case 'destroy': case 'exile': v += this.bestTargetScore(g, me, e, source).score * (e.type === 'exile' ? 1.1 : 1); break;
        case 'tuck': if (e.target) v += this.bestTargetScore(g, me, e, source).score * 0.9; break; // v1.175
        case 'bounce': v += this.bestTargetScore(g, me, e, source).score * 0.5; break;
        case 'destroyAll': case 'exileAll': case 'bounceAll': {
          const hit = g.allPerms().filter((p) => g.matchesFilter(p, e.filter, me, source) && !(e.type === 'destroyAll' && g.hasKw(p, 'indestructible')));
          const mine = sum(hit.filter((p) => p.controller === me), (p) => this.permValue(g, p));
          const theirs = sum(hit.filter((p) => p.controller !== me), (p) => this.permValue(g, p));
          v += (theirs / Math.max(1, opps.length)) * 1.2 - mine * 1.3 - 2;
          break;
        }
        // ---- v1.199 ----
        case 'hordeBlocks': { const at = me.battlefield.filter((p) => g.isCreature(p) && g.canAttack(p)); const foes = opps.flatMap((o) => o.battlefield.filter((p) => g.isCreature(p) && !p.tapped)); v += g.activePlayer() === me && g.phase === 'main1' && at.length > 1 && foes.length && g.horde?.turn !== g.turn ? Math.min(8, sum(at, (p) => g.power(p)) * 0.5) : -9; break; }
        case 'shareLife': { const top = Math.max(...g.alive.map((q) => q.life)); v += (top - me.life) * 0.35 - 2; break; }
        case 'mastery': { const cs = me.graveyard.filter((c) => c !== source && (c.def.types.includes('instant') || c.def.types.includes('sorcery')) && g.canCastFree179(me, c)).map((c) => c.def.cmc || 0).sort((a, b) => b - a); v += cs.length ? (e.all ? sum(cs, (n2) => n2) : cs[0]) * 1.3 - 1 : -20; break; }
        case 'takeSpell': v -= 20; break; // only in response (see respond)
        // ---- v1.197 ----
        case 'radTo': v += e.who === 'you' ? -n * 0.7 : e.who === 'each' ? n * 0.4 * (opps.length - 1) : n * 0.6 * (e.who === 'eachOpponent' ? opps.length : 1); break;
        case 'radClear': v += me.rad ? me.rad * 0.7 : -6; break;
        case 'pumpNamed': v += (e.keywords?.includes('unblockable') ? g.activePlayer() === me && g.phase === 'main1' : g.phase === 'combat') ? me.battlefield.filter((p) => g.isCreature(p) && p.def.name === source?.def?.name && g.canAttack(p) && !g.hasKw(p, 'unblockable')).length * 1.5 : -5; break;
        case 'fightTwo': { const p = this.fightPair(g, me, source); v += p ? this.permValue(g, p[1].perm) - (g.power(p[1].perm) >= g.toughness(p[0].perm) - p[0].perm.damage ? this.permValue(g, p[0].perm) : 0) : -12; break; }
        case 'nextCascade': { const cs = me.hand.filter((c) => c !== source && !c.def.isLand && e.what.some((w) => (w === 'noncreature' ? !c.def.isCreature : c.def.types.includes(w))) && (c.def.cmc || 0) >= 3 && (c.def.cmc || 0) + 3 <= totalAvailable(g, me)); v += g.activePlayer() === me && g.phase === 'main1' && cs.length && !me.nextCascade?.some((z) => z.turn === g.turn && z.what === e.what[0]) ? 3.5 : -9; break; }
        case 'sendAttack': v += opps.length > 1 && g.activePlayer() !== me ? 1.5 : -6; break;
        case 'giveSelfTo': v += (source?.def?.triggers || []).some((t) => t.on?.some((o) => o.attacksYou)) && opps.some((o) => o !== source.owner) ? 3 : -9; break;
        case 'exiledFlashHome': v += me.exile.some((c) => c.def.kw?.flashback != null) ? 3.5 : -20; break;
        case 'bounceMyCmdr': v -= 9; break; // only a person has a reason to
        case 'corruptBleed': v += opps.filter((o) => o.poison >= 3).length * e.n * 0.6; break;
        case 'beastSweep': v += sum(g.allPerms().filter((p) => g.isCreature(p) && g.toughness(p) - p.damage <= 5), (p) => (p.controller === me ? -1 : 0.8) * this.permValue(g, p)); break;
        case 'burnSettled': case 'colorSweep': case 'poisonShrink': {
          const x = (source?.zone === 'battlefield' ? 0 : totalAvailable(g, me) - (source?.def?.cmc || 0)) + (e.xAdd || 0); const cs = g.allPerms().filter((p) => g.isCreature(p) && (e.type === 'poisonShrink' ? p.controller !== me && g.toughness(p) <= p.controller.poison + 1 : g.toughness(p) - p.damage <= x && (e.type !== 'burnSettled' || p.flags.enteredTurn !== g.turn)));
          const worth = (list) => sum(list, (p) => (p.controller === me ? -this.permValue(g, p) : this.permValue(g, p) * 0.8)); v += (e.type === 'colorSweep' ? Math.max(...['W', 'U', 'B', 'R', 'G'].map((k) => worth(cs.filter((p) => g.colorsOf(p).includes(k))))) : worth(cs)) - 1; break; }
        case 'parityExile': { const cs = g.allPerms().filter((p) => g.isCreature(p)); const worth = (z) => sum(cs.filter((p) => (p.def.cmc || 0) % 2 === z), (p) => (p.controller === me ? -this.permValue(g, p) : this.permValue(g, p) * 0.9)); v += Math.max(worth(0), worth(1)) - 1; break; }
        case 'basePtFoes': v += g.phase === 'combat' && g.combat ? sum(g.combat.attackers.filter((a) => a.attacker.controller !== me && a.defender === me), (a) => Math.max(0, g.power(a.attacker) - e.p)) * 0.6 + sum(g.combat.attackers.filter((a) => a.attacker.controller === me), (a) => a.blockers.length * 2) : -8; break;
        case 'endCombat': { const at = (g.combat?.attackers || []).filter((a) => a.defender === me); const hit = sum(at, (a) => g.power(a.attacker)); v += g.phase === 'combat' && g.activePlayer() !== me && hit ? hit * 0.5 + (hit >= me.life ? 30 : 0) : e.may ? -3 : -20; break; }
        case 'edictElseHalf': v += sum(opps, (o) => (o.battlefield.some((p) => g.isCreature(p)) ? 2.5 : o.life / 2 * 0.4)); break;
        case 'clashLoop': v += me.life > 8 ? 3.5 : -6; break;
        case 'tutorThird': v += 1.5; break;
        case 'theyRegrow': v += me.graveyard.some((c) => c.def.isCreature) ? 2.5 : -4; break;
        case 'spellBite': v -= 20; break; // needs a big spell on the stack: left to people
        // ---- v1.195 ----
        case 'gainControl': { if (!e.target || e.toThat) break; const s = this.bestTargetScore(g, me, e, source).score; if (!e.eot) { v += Math.max(-3, s); break; } v += g.activePlayer() === me && g.phase === 'main1' && s > 0 ? s * 0.7 + (source?.def?.types?.includes("instant") ? 2 : 0) : -6; break; } // borrow a creature to attack with it, so before combat
        case 'sacOwn': if (effects.some((z) => z.type === 'damage' && z.xCount === '@subjectPower')) { const cs = me.battlefield.filter((p) => g.isCreature(p) && p !== source); v += cs.length ? -Math.min(...cs.map((p) => this.permValue(g, p))) * 0.7 : -20; } break; // Grab the Reins, second mode
        case 'giveEot': if (e.onPrev && /deals combat damage to a player, draw/i.test(e.text || '')) { const k = me.battlefield.filter((p) => g.isCreature(p) && g.canAttack(p)).length; v += g.activePlayer() === me && g.phase === 'main1' && k ? Math.min(k, totalAvailable(g, me) - 2) * 2.2 : -8; } break; // Open into Wonder
        case 'tutorEachMv': v += e.mvs.filter((mv) => me.library.some((c) => (c.def.cmc || 0) === mv && g.cardMatchesText(c.def, e.filter))).length * 2.5; break;
        case 'addCounter': if (e.kind === 'bribery' && e.target) { const cs = g.legalTargets(e.target, me, source).filter((c) => c.perm && !(c.perm.counters.bribery > 0)); v += cs.length ? Math.max(...cs.map((c) => this.permValue(g, c.perm))) * 0.6 - 2.4 : -9; } break; // Gwafa Hazid: a creature not bribed yet (its controller draws)
        // ---- v1.189 (fixer A) ----
        case 'joinForces': { const k = totalAvailable(g, me) - (source?.def?.cmc || 0); if (source?.zone !== 'battlefield' && k < 4) v -= 8; break; } // wait until there is mana to put in
        case 'epicExperiment': { const k = totalAvailable(g, me) - 2; v += k >= 4 ? k * 0.9 : -8; break; }
        case 'colorExileTokens': { const k = totalAvailable(g, me) - 1; v += k >= 3 ? k * 0.5 : -5; break; }
        case 'castExiledFree': { const obj = g.objOf(source); const cs = g.exiledWith(source).filter((c) => c.flags.exiledObj === obj && g.castHasTargets(me, c) && g.canCastFree179(me, c)); v += cs.length ? sum(cs, (c) => c.def.cmc || 0) * 0.7 : -9; break; }
        case 'exileGy': { if (!source?.def?.activated?.some((ab) => ab.effects.some((z) => z.type === 'castExiledFree'))) break; const cs = me.graveyard.filter((c) => g.cardMatchesText(c.def, e.filter)); v += cs.length ? 0.8 + Math.max(...cs.map((c) => c.def.cmc || 0)) * 0.4 : -5; break; } // Izzet Chemister
        case 'parityBounce': v += g.parityPlan(me).v * 0.6 - 2; break;
        case 'balance': { const n0 = (q, w) => (w === 'hand' ? q.hand.length - (q === me && source?.zone === 'hand' ? 1 : 0) : q.battlefield.filter((c) => (w === 'land' ? g.isLand(c) : g.isCreature(c) && c !== source)).length); for (const w of e.order) { const low = Math.min(...g.alive.map((q) => n0(q, w))); const k = { land: 1.6, hand: 1, creature: 2.4 }[w]; v += k * (sum(opps, (o) => n0(o, w) - low) / Math.max(1, opps.length) * 1.2 - (n0(me, w) - low) * 1.3); } break; }
        case 'donate': { const cs = this.spareGifts(g, me, source); v += source?.zone === 'battlefield' && cs.length ? 1.6 : -20; break; } // Zedruu; never a card that only gives something away
        case 'animateTarget': { if (!e.sub) break; const k = g.countFor(me, e.xCount, source); const cost = parseCost('{3}{G}'); v += k >= 3 && g.phase === 'main1' && g.activePlayer() === me && me.battlefield.some((c) => g.isLand(c) && !c.tapped && !g.isCreature(c) && planPayment(g, me, cost, 0, 0, { not: c })) ? k * 0.5 : -5; break; } // Destiny Spinner
        case 'keepOneDestroy':
        case 'vowKeep': { // v1.163: everyone keeps their best creature
          const rest = (q) => { const c = q.battlefield.filter((p) => g.isCreature(p)); return sum(c, (p) => this.permValue(g, p)) - (c.length ? Math.max(...c.map((p) => this.permValue(g, p))) : 0); };
          v += (sum(opps, rest) / Math.max(1, opps.length)) * 1.2 - rest(me) * 1.3 + 1; break;
        }
        case 'levelUp': v += 4; break; // v1.177 (fixer B): a Class gains its next level
        case 'emblem': v += 10; break; // v1.164: worth an ultimate
        case 'returnDied': v += e.all ? 0 : 3; break;
        case 'gainLife': v += n * (me.life < 15 ? 0.4 : 0.12); break;
        case 'loseGameSelf': case 'loseNextEnd': v -= 1000; break;
        case 'extraTurnLoseMark': { const pw = sum(me.battlefield.filter((p) => g.isCreature(p)), (p) => g.power(p)); if (!(opps.length === 1 && pw >= opps[0].life)) v -= 1000; break; } // v1.135: Final Fortune — only when the extra turn can win // v1.130: never by choice (Demonic Pact's last mode)
        case 'loseHalfLife': v -= e.who === 'you' ? Math.ceil(me.life / 2) * 0.15 : -Math.ceil((opps[0]?.life || 0) / 2) * 0.5; break;
        case 'loseLife': v += e.who === 'eachOpponent' ? n * 0.6 * opps.length : e.who === 'you' ? -n * 0.15 : n * 0.6; break;
        case 'ramp': if (e.n === 'x' && e.xCount && !e.xCount.startsWith('@')) { const k = Math.min(g.countFor(me, e.xCount, source), 12); v += k ? k * (e.dest === 'battlefield' ? 1.6 : 1) : -20; break; } /* v1.195: Traverse the Outlands */ v += (me.battlefield.filter((p) => g.isLand(p)).length < 9 ? 3 : 1) * n * (e.dest === 'battlefield' ? 1 : 0.6); break;
        case 'tutor': v += 3; break;
        case 'goyfToken': v += 3; break; // v1.173
        case 'token': v += e.kind ? (e.kind === 'treasure' ? 1.2 : 0.8) * n : n * Math.max(1, ((parseInt(e.p, 10) || 1) + (parseInt(e.t, 10) || 1)) / 2 + (e.keywords?.length || 0) * 0.5); break;
        case 'counters': v += n * (e.who === 'allYours' ? me.battlefield.filter((p) => g.isCreature(p)).length : 1) * 1.1; break;
        case 'pump': v += combat ? 2 : 0; break;
        case 'reanimate': { const pool = e.from === 'any' ? g.alive.flatMap((p) => p.graveyard) : me.graveyard; const best = maxBy(pool.filter((c) => g.cardMatchesText(c.def, e.filter)), (c) => this.defValue(g, c.def)); v += best ? this.defValue(g, best.def) * (e.dest === 'battlefield' ? 1 : 0.6) : -5; break; }
        case 'scry': v += n * 0.3; break;
        case 'mill': v += e.who === 'you' ? 0.1 * n : 0.15 * n; break;
        case 'discard': v += n * 0.9 * (e.who === 'eachOpponent' ? opps.length : 1); break;
        case 'edict': v += 2.2 * (e.who === 'player' ? opps.length - 1 : opps.length); break;
        case 'tap': v += combat ? 1.5 : 0.2; break;
        case 'fight': case 'bite': v += this.bestTargetScore(g, me, { ...e, type: 'destroy' }, source).score * 0.7; break;
        case 'proliferate': v += 1; break;
        case 'pilotSquad': v += g.th.entered.filter((r) => r.ctl === me.index && r.c.subtypes?.some((s) => s === 'mount' || s === 'vehicle')).length * 1.5; break; case 'gearToken': v += e.size ? 3 : 1.5; break; // #162
        // #166
        case 'polymorph': v += Math.max(-3, ...g.legalTargets(e.target, me, source).filter((c) => c.perm).map((c) => Math.min(8, c.perm.controller === me ? this.polyGain(g, me, c.perm) : this.permValue(g, c.perm) - 6))); break;
        // #170: piles and guesses
        case 'piles': v += Math.min(6, (e.n === 'x' || e.xCount ? 3 : n) * 0.8 + (e.by === 'you' ? 0 : 0.5)); break;
        case 'pileSpoils': v += Math.min(5, me.graveyard.filter((c) => c.def.isPermanentCard || c.def.isLand).length * 0.9); break;
        case 'pileParley': { const k = g.alive.flatMap((q) => q.graveyard).filter((c) => c.def.isCreature).length; v += k ? Math.min(12, 2 + k * 2) : -6; break; }
        case 'pileGlory': { const k = me.graveyard.filter((c) => c.def.isCreature).length; v += k > 1 ? Math.min(12, k * 2) : -6; break; }
        case 'pileNegotiate': v += 5; break; case 'pilePerform': v += 8; break; case 'pilePortal': v += me.library.length > 25 ? 2.5 : -3; break; case 'pileUltimatum': v += 10; break; case 'searchAll': v += 12; break; case 'pileStash': v += 4; break;
        case 'pileDoom': case 'pileExample': case 'pileFight': case 'shellGame': { const best = Math.max(0, ...opps.map((o) => g.pileWorth(o.battlefield.filter((c) => e.what === 'permanents' || g.isCreature(c))))); v += best ? Math.min(10, best * 0.5) : -5; break; }
        case 'pileHide': v += e.gy ? Math.min(9, Math.max(...g.alive.map((q) => q.graveyard.filter((c) => c.def.isCreature).length)) * 1.6 - 1) : 3; break;
        case 'guessHand': case 'guessName': case 'guessTop': case 'guessNumber': v += 1; break; case 'ambassador': v += 5; break;
        // #167: the Super Friends deck
        case 'peelCast': v += 5; break;
        case 'raiseExiled': { const cs = g.exiledWith(source).filter((c) => c.def.isCreature && (c.def.cmc || 0) === g.limX); v += cs.length ? Math.max(...cs.map((c) => this.defValue(g, c.def))) : -9; break; }
        case 'exileHandGy': v += sum(opps, (o) => o.hand.length * 1.5 + o.graveyard.length * 0.2); break;
        case 'dreadhorde': { let left = me.life - 6; for (const c of g.alive.flatMap((q) => q.graveyard).filter((c) => c.def.isCreature || c.def.types.includes('planeswalker')).sort((x, y) => (y.def.cmc || 0) - (x.def.cmc || 0))) if ((c.def.cmc || 0) <= left) { left -= c.def.cmc || 0; v += this.defValue(g, c.def) * 0.6; } v -= 4; break; }
        case 'handDrop': v += 8; break;
        case 'chainVeil': { const k = me.battlefield.filter((c) => g.isType(c, 'planeswalker') && g.loyDone(c)).length; v += k ? k * 2.5 : -5; break; }
        case 'hushPerm': v += Math.max(0, ...g.legalTargets(e.target, me, source).map((t) => (t.perm && g.isCreature(t.perm) ? Math.min(5, g.power(t.perm)) : 0.5))); break;
        case 'loyaltyPerDied': break;
        case 'restartGame': { const mine = sum(me.battlefield, (p) => this.permValue(g, p)); const best = Math.max(0, ...opps.map((o) => sum(o.battlefield, (p) => this.permValue(g, p)))); v += (best - mine) * 0.4 + sum(g.exiledWith(source).filter((c) => c.def.isPermanentCard || c.def.isLand), (c) => this.defValue(g, c.def)) + 4; break; }
        case 'massPolymorph': { const cs = me.battlefield.filter((c) => g.isCreature(c)); v += cs.length ? Math.min(12, sum(cs, (c) => this.polyGain(g, me, c)) * 0.6) : -5; break; }
        case 'pirateReveal': case 'bolasExile': v += 2.5; break; case 'fateseal': v += 0.8; break; case 'mindUlt': v += 14; break;
        case 'leaveBottom': if (e.who === 'eachOpponent') v += 14; break; case 'weakAttacks': v += sum(opps, (o) => o.battlefield.filter((c) => g.isCreature(c) && g.power(c) > 0).length) * 0.6; break;
        case 'empowerJace': v += Math.min(4, 1 + (Number(e.n) || (e.xCount ? g.countFor(me, e.xCount, source) : 1)) * 0.4); break;
        case 'bolasDoom': v += opps.filter((o) => !g.cantLose(o) && !o.battlefield.some((c) => g.isType(c, 'planeswalker') || (g.isCreature(c) && g.isLegend(c)))).length * 15; break;
        case 'rotateBoards': { const w = (q) => sum(q.battlefield.filter((c) => c !== source && !g.isLand(c)), (c) => this.permValue(g, c)); v += (Math.max(0, ...opps.map(w)) - w(me)) * 0.5; break; }
        case 'warpWorld': { const own = (q) => g.allPerms().filter((p) => p.owner === q); const worth = (q) => sum(own(q).filter((p) => !g.isLand(p)), (p) => this.permValue(g, p)); const avg = (f) => sum(opps, f) / Math.max(1, opps.length); v += e.mine ? own(me).length * 1.2 - worth(me) * 0.6 : (own(me).length - avg((q) => own(q).length)) * 1.2 + (avg(worth) - worth(me)) * 0.4; break; } // #163: good with more permanents (tokens count) and a weaker board than the others
        case 'anotherCounter': v += Math.max(0, ...g.legalTargets(e.target, me, source).map((c) => this.moreCounters(g, me, c, e.all))); break; // #158
        case 'playOneExiled': { const cs = g.exiledWith(source).filter((c) => !c.def.isLand && c.flags.exiledObj === source?.flags?.objId); v += cs.length && g.activePlayer() === me && !combat ? Math.max(...cs.map((c) => c.def.cmc || 0)) * 0.9 : -5; break; } // v1.173
        case 'gambit': { const at = (g.combat?.attackers || []); const mine = at.filter((a) => a.defender === me && !a.pw && !(a.blockers || []).length).reduce((s, a) => s + Math.max(0, g.power(a.attacker)), 0); v += combat && opps.length ? (mine >= me.life ? 30 : mine >= 6 ? mine * 0.7 : 0) : 0; break; } // v1.173
        case 'lonis': v += 3; break; case 'artCreature': case 'watchHits': v += 2.5; break; case 'kwain': v += 1.5; break; // v1.173 (fixer B)
        case 'doubleMine': v += (me.energy || 0) * 0.4 + (me.experience || 0) - (me.poison || 0) * 5; break; // v1.172 (fixer A)
        case 'markTarget': v += this.bestTargetScore(g, me, { ...e, type: 'destroy' }, source).score * 0.6; break;
        case 'castHandFree': v += me.hand.filter((c) => !c.def.isLand).reduce((s, c) => s + (c.def.cmc || 0), 0) * 0.8; break;
        case 'castFromTop': v += e.cap === 'any' ? 5 : 0; break;
        case 'comeuppance': v += combat ? (g.combat?.attackers || []).filter((a) => a.defender === me && !(a.blockers || []).length).reduce((s, a) => s + g.power(a.attacker), 0) * 0.8 : 0; break;
        case 'manual': v += 1; break;
        case 'modal': v += Math.max(0, ...e.modes.map((m) => this.effectsValue(g, me, m.effects, source))); break;
        default: break;
      }
    }
    return v;
  }

  defValue(g, def) {
    let v = def.cmc * 0.8;
    if (def.isCreature) v = (parseInt(def.power, 10) || 0) + (parseInt(def.toughness, 10) || 0) * 0.5 + def.keywords.size * 0.6 + def.triggers.length;
    if (def.edhrecRank) v += Math.max(0, 2 - def.edhrecRank / 3000);
    return v;
  }

  // v1.189 (fixer A): what it can give away without missing it (Zedruu): a small token, or a land once it has plenty.
  spareGifts(g, me, source) {
    const lands = me.battlefield.filter((c) => g.isLand(c)).length;
    return me.battlefield.filter((c) => c !== source && !c.isCommander && c.owner === me && !g.isType(c, 'planeswalker') && (g.isLand(c) ? lands >= 7 : c.isToken ? this.permValue(g, c) <= 2.5 : this.permValue(g, c) <= 1)).sort((a, b) => (a.tapped ? 0 : 1) - (b.tapped ? 0 : 1) || this.permValue(g, a) - this.permValue(g, b));
  }

  // v1.195: "Untap target creature and gain control of it" (Threaten): the untap is the first step of a steal.
  untapSteal(e, source) {
    if (e?.type !== 'untap' || !e.target) return false; const d = source?.def || {}; const key = JSON.stringify(e.target);
    return [d.spell, ...(d.triggers || []), ...(d.activated || [])].some((x) => (x?.effects || []).some((q, i, all) => q.type === 'untap' && JSON.stringify(q.target) === key && all[i + 1]?.type === 'gainControl' && all[i + 1].onPrev && !all[i + 1].toThat));
  }
  isNegative(e) { return (e.type === 'addCounter' && e.kind === 'bribery') || ['gainControl' /* v1.195 */, 'landSwap', 'spellBite', 'takeSpell', 'goad' /* v1.197 */, 'tapLandsOf', 'tapAllOf', 'exileWithAuras', 'tuck', 'attachedFights', 'attachedBite', 'eitherPump', 'commit', 'grind', 'spiral', 'slaughter', 'bounceAny', 'bounceOf', 'settle', 'markTarget', 'oppDragon', 'damage', 'destroy', 'exile', 'bounce', 'tap', 'loseLife', 'discard', 'mill', 'edict', 'fight', 'bite', 'counter', 'exileWholeGy', 'subjectDealsAmount', 'subjectDealsPower', 'setColor', 'lookHand', 'manaShort', 'loseKw', 'skipNextUntap', 'lookTopOf', 'forceAttack', 'millHalf', 'buryFromLib', 'drawOrMillDamage'].includes(e.type) || (e.type === 'aura' && e.negative) || (e.type === 'pump' && (String(e.p).startsWith('-'))) || (e.type === 'counters' && e.kind === 'm1m1'); }

  bestTargetScore(g, me, e, source) {
    const cands = g.legalTargets(e.target, me, source);
    let best = { score: -1, target: null };
    const n = typeof e.n === 'number' ? e.n : parseInt(e.n, 10) || ({ a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 }[e.n] ?? 3);
    for (const c of cands) {
      let s = -1;
      if (c.kind === 'perm') {
        const p = c.perm;
        if (p.def.types.includes('battle') && e.type === 'damage') { if (p.controller !== me) continue; s = n >= (p.counters.defense || 0) ? 9 : n * 0.45; if (s > best.score) best = { score: s, target: c }; continue; } // v1.177 (fixer A): burn finishes your own Siege
        if (p.controller === me) continue;
        if (e.type === 'damage' && g.isCreature(p) && g.toughness(p) - p.damage > n && !(source && g.hasKw(source, 'deathtouch'))) continue;
        if ((e.type === 'destroy') && g.hasKw(p, 'indestructible')) continue;
        s = this.permValue(g, p) + this.threat(g, me, p.controller) * 0.05;
      } else if (c.kind === 'player') {
        if (c.player === me) continue;
        if (e.type === 'damage') s = c.player.life <= n ? 50 : n * 0.5 + (this.grudge[c.player.id] || 0) * 0.3;
        else s = 1 + this.threat(g, me, c.player) * 0.05;
      }
      if (s > best.score) best = { score: s, target: c };
    }
    return best;
  }

  // ----- mulligans and simple choices -----
  async keepHand(g, pl, hand, n) {
    if (n >= 2) return true;
    const lands = hand.filter((c) => c.def.isLand || c.def.backLand).length;
    const ramp = hand.filter((c) => c.def.mana.length && !c.def.isLand && c.def.cmc <= 3).length;
    return lands >= 2 && lands <= 5 || (lands === 1 && ramp >= 2 && n >= 1);
  }

  neededColors(g, pl) {
    const need = {};
    for (const c of [...pl.hand, ...pl.command]) for (const k of ['W', 'U', 'B', 'R', 'G']) need[k] = (need[k] || 0) + (c.def.cost[k] || 0);
    const have = colorsAvailable(g, pl);
    for (const k of Object.keys(need)) if (have.has(k)) need[k] *= 0.3;
    return need;
  }
  landProduces(def) { return new Set(def.mana.flatMap((m) => m.produce.flat())); }

  async chooseCards(g, pl, { cards, min, max, purpose, source }) {
    const lands = pl.battlefield.filter((p) => g.isLand(p)).length;
    let ranked;
    const val = (c) => this.defValue(g, c.def);
    if (purpose === 'ramp') {
      const need = this.neededColors(g, pl);
      ranked = [...cards].sort((a, b) => sum([...this.landProduces(b.def)], (k) => need[k] || 0) - sum([...this.landProduces(a.def)], (k) => need[k] || 0) || (a.def.entersTapped - b.def.entersTapped));
      // Avoid picking two copies of the same need if a different colour is available.
      const out = []; const seen = new Set();
      for (const c of ranked) { if (out.length >= max) break; if (!seen.has(c.def.name) || ranked.length <= max) { out.push(c); seen.add(c.def.name); } }
      for (const c of ranked) if (out.length < max && !out.includes(c)) out.push(c);
      return out.slice(0, max);
    }
    if (purpose === 'tutor') {
      const avail = totalAvailable(g, pl) + 1;
      ranked = [...cards].sort((a, b) => (val(b) + (b.def.cmc <= avail ? 2 : 0)) - (val(a) + (a.def.cmc <= avail ? 2 : 0)));
      return ranked.slice(0, Math.max(min, 1)).slice(0, max);
    }
    if (purpose === 'regrowMany') return [...cards].sort((a, b) => val(b) - val(a)).slice(0, max); // "up to three target land cards" (v1.110)
    if (purpose === 'reanimate' || purpose === 'regrow') return [...cards].sort((a, b) => val(b) - val(a)).slice(0, Math.max(min, Math.min(max, 1)));
    if (purpose === 'returnLand') {
      // Return a tapped basic (never the bounce land itself if anything else is available).
      const others = cards.filter((c) => c !== arguments[2].source);
      const pool = others.length ? others : cards;
      return [minBy(pool, (c) => (c.tapped ? 0 : 2) + (c.def.supertypes.includes('basic') ? 0 : 1) + (c.def.mana.length > 1 ? 1 : 0))];
    }
    if (purpose === 'crew') {
      const need = arguments[2].need || 1; const out = []; let pw = 0;
      const veh = arguments[2].vehicle; const pilot = (c) => (veh?.def.statics.some((st) => st.kind === 'crewedByBonus' && st.name === c.def.name.toLowerCase()) ? 0 : 1); // v1.148: the Zord's own Ranger first
      for (const c of [...cards].sort((a, b) => pilot(a) - pilot(b) || (a.sick ? 0 : 1) - (b.sick ? 0 : 1) || g.power(a) - g.power(b))) { if (pw >= need) break; out.push(c); pw += g.crewPower ? g.crewPower(c, arguments[2].vehicle) : Math.max(0, g.power(c)); }
      return out;
    }
    // "Choose up to one … you may …" picks made on resolution: hurt opponents (negative) or help yourself.
    if (purpose === 'target') {
      const neg = !!arguments[2].negative;
      const sc = (c) => (neg ? (c.controller === pl ? -99 : this.permValue(g, c) + this.threat(g, pl, c.controller) * 0.05) : (c.controller === pl ? this.permValue(g, c) + (g.isCreature(c) ? g.power(c) : 0) : -99));
      const ok = [...cards].filter((c) => sc(c) > -50).sort((a, b) => sc(b) - sc(a));
      return ok.slice(0, Math.max(min, Math.min(max, ok.length)));
    }
    // A permanent returned to hand as a cost: the cheapest one, never a token (it would vanish), best one with an enters trigger.
    if (purpose === 'bounceCost') return [...cards].sort((a, b) => (this.permValue(g, a) + (a.isToken ? 50 : 0) + (a === source ? 30 : 0) - (a.def.triggers.some((t) => t.on?.some((o) => o.event === 'etb' && o.self)) ? 2 : 0)) - (this.permValue(g, b) + (b.isToken ? 50 : 0) + (b === source ? 30 : 0) - (b.def.triggers.some((t) => t.on?.some((o) => o.event === 'etb' && o.self)) ? 2 : 0))).slice(0, Math.max(min, 1));
    if (purpose === 'tapCost') return [...cards].sort((a, b) => this.permValue(g, a) - this.permValue(g, b)).slice(0, min);
    if (purpose === 'grow') return [...cards].sort((a, b) => this.permValue(g, b) - this.permValue(g, a)).slice(0, max); // v1.197
    if (purpose === 'tutor' && max > 1) return [...cards].sort((a, b) => val(b) - val(a)).slice(0, max);
    if (purpose === 'sacPower') return [...cards].filter((c) => !c.isCommander).sort((a, b) => (g.power(b) * 2 - this.permValue(g, b)) - (g.power(a) * 2 - this.permValue(g, a))).slice(0, Math.max(min, 1));
    if (purpose === 'sacrifice' && cards.some((c) => c.flags?.controlEOT)) { const lent = cards.filter((c) => c.flags.controlEOT && c.flags.controlEOT !== pl); if (lent.length >= Math.max(min, 1)) return lent.sort((a, b) => g.power(b) - g.power(a)).slice(0, Math.max(min, 1)); } // v1.195: a borrowed creature goes first
    if (purpose === 'sacrifice') return [...cards].sort((a, b) => (this.permValue(g, a) + (a.isCommander ? 5 : 0)) - (this.permValue(g, b) + (b.isCommander ? 5 : 0))).slice(0, Math.max(min, 1));
    if (purpose === 'scry' || purpose === 'surveil') {
      return cards.filter((c) => (c.def.isLand ? lands >= 6 : lands <= 2 && c.def.cmc >= 5)).slice(0, max);
    }
    // bottom / discard: get rid of extra lands when flooded, otherwise the most expensive spells.
    const handLands = cards.filter((c) => c.def.isLand).length;
    ranked = [...cards].sort((a, b) => {
      const sa = a.def.isLand ? (handLands + lands > 6 ? -5 : 5) : -a.def.cmc + val(a) * 0.3;
      const sb = b.def.isLand ? (handLands + lands > 6 ? -5 : 5) : -b.def.cmc + val(b) * 0.3;
      return sa - sb;
    });
    return ranked.slice(0, min);
  }

  // v1.140: what an Equipment's "as long as equipped creature is …" bonuses (Power Sword: "…is named Red Ranger, it has double
  // strike") are worth on creature p — the engine's own condition check, tried with the Equipment on p.
  condEquipBonus(g, pl, eq, p) {
    const sts = (eq?.def?.statics || []).filter((st) => st.kind === 'attachedIf' && st.cond); if (!sts.length || !p) return 0;
    const was = eq.attachedTo; let v = 0;
    try { eq.attachedTo = p; for (const st of sts) if (g.condMet(pl, st.cond, eq)) v += st.p + st.t * 0.5 + (st.keywords?.length || 0) * 2 + (st.abilities ? 2 : 0); }
    finally { eq.attachedTo = was; }
    return v;
  }

  // What another counter on this permanent or player is worth: good kinds on its own side, bad kinds (-1/-1, poison …) on the others' (#158).
  moreCounters(g, pl, c, all) {
    const mine = (c.perm ? c.perm.controller : c.player) === pl; const has = c.perm ? c.perm.counters || {} : { poison: c.player?.poison, rad: c.player?.rad, energy: c.player?.energy, experience: c.player?.experience };
    const worth = Object.keys(has).filter((k) => has[k] > 0).map((k) => (badCounter(k) !== mine ? 1 : -1) * (k === 'poison' ? 3 : k === 'p1p1' || k === 'm1m1' || k === 'loyalty' ? 1.5 : 1)); if (!worth.length) return -1;
    return (all ? sum(worth, (z) => z) : Math.max(...worth)) + (c.perm && worth.some((z) => z > 0) ? Math.min(0.4, this.permValue(g, c.perm) * 0.02) : 0);
  }

  // Polymorph on your own creature: what an average creature card of the library is worth more than it (#166).
  polyGain(g, pl, p) { const cs = pl.library.filter((c) => c.def.isCreature); return cs.length ? sum(cs, (c) => (c.def.cmc || 0) + (parseInt(c.def.power, 10) || 0)) / cs.length * 0.8 - (p.isToken ? 1 : (p.def.cmc || 0) + g.power(p) + (p.isCommander ? 6 : 0)) : -9; }

  // v1.197: Clash of Titans — my creature that wins the fight, against the best creature it beats (or two of theirs that trade).
  fightPair(g, pl, source) {
    const cs = g.legalTargets({ types: ['creature'], controller: null, count: 1 }, pl, source).filter((c) => c.perm); const foes = cs.filter((c) => c.perm.controller !== pl); let best = null; let top = 0;
    for (const a of cs) for (const b of foes) { if (a === b || !this.canKill(g, a.perm, b.perm)) continue; const back = this.canKill(g, b.perm, a.perm) ? this.permValue(g, a.perm) : 0; const s = this.permValue(g, b.perm) + (a.perm.controller === pl ? -back : back); if (s > top) { top = s; best = [a, b]; } }
    return best;
  }

  async chooseTargets(g, pl, spec, cands, effect, source) {
    // ---- v1.197 ----
    if (effect?.type === 'fightTwo') { const p = this.fightPair(g, pl, source); if (p) return p.map((z) => cands.find((c) => c.perm === z.perm)).filter(Boolean); }
    if (effect?.type === 'giveSelfTo') { const cs = cands.filter((c) => c.player && c.player !== pl); if (cs.length) return [maxBy(cs, (c) => this.threat(g, pl, c.player))]; }
    if (effect?.type === 'noop' && spec.types?.includes('land') && spec.controller === 'you' && cands.length) return [minBy(cands, (c) => this.permValue(g, c.perm) + (c.perm.def.supertypes?.includes('basic') ? 0 : 3) + (c.perm.tapped ? 0 : 0.5))]; // Vedalken Plotter: the land it gives away
    if (effect?.type === 'noop' && spec.types?.includes('creature') && !spec.controller) { const cs = cands.filter((c) => c.perm?.controller !== pl && g.isCreature(c.perm)); if (cs.length) return [maxBy(cs, (c) => (c.perm.controller === g.activePlayer() ? 10 : 0) + g.power(c.perm))]; } // Dulcet Sirens
    if (effect?.type === 'sendAttack') { const cs = cands.filter((c) => c.player && c.player !== pl); const ok = cs.filter((c) => c.player !== g.activePlayer()); if (ok.length || cs.length) return [maxBy(ok.length ? ok : cs, (c) => this.threat(g, pl, c.player))]; }
    if (effect?.type === 'anotherCounter') return [...cands].sort((x, y) => this.moreCounters(g, pl, y, effect.all) - this.moreCounters(g, pl, x, effect.all)).slice(0, 1);
    if (effect?.type === 'blightLand') { const v = (c) => (c.perm.controller === pl ? -20 : 0) + (c.perm.counters.blight > 0 ? -10 : 0) + (c.perm.def.supertypes?.includes('basic') ? 0 : 4) + c.perm.def.activated.length + (c.perm.def.mana?.length || 0) * 0.5; return cands.filter((c) => c.perm).sort((x, y) => v(y) - v(x)).slice(0, 1); } // Ultima
    if (effect?.type === 'doppel') return [...cands].sort((a, b) => this.permValue(g, b.perm) - this.permValue(g, a.perm)).slice(0, spec.count); // v1.177 (fixer A): copy the best permanents, whoever controls them
    if (effect?.type === 'donate') { const cs = this.spareGifts(g, pl, source); if (!cs.length && source?.zone === 'battlefield') return []; return [...cands].filter((c) => c.perm).sort((x, y) => { const i = (c) => (cs.includes(c.perm) ? cs.indexOf(c.perm) : 99 + this.permValue(g, c.perm)); return i(x) - i(y); }).slice(0, 1); } // v1.189
    if (effect?.type === 'animateTarget' && effect.sub) return cands.filter((c) => c.perm?.controller === pl).sort((x, y) => (x.perm.tapped ? 1 : 0) + (g.isCreature(x.perm) ? 1 : 0) - (y.perm.tapped ? 1 : 0) - (g.isCreature(y.perm) ? 1 : 0) || (planPayment(g, pl, parseCost('{3}{G}'), 0, 0, { not: x.perm }) ? 0 : 1) - (planPayment(g, pl, parseCost('{3}{G}'), 0, 0, { not: y.perm }) ? 0 : 1)).slice(0, 1); // v1.189
    // v1.174 (fixer A): choices where "mine or theirs" isn't the question
    if (effect?.type === 'blockSubject') { const at = (g.combat?.attackers || []).map((z) => z.attacker).filter((c) => c.controller === pl); return cands.filter((c) => c.perm && c.perm.controller !== pl && at.some((z) => g.power(z) >= g.toughness(c.perm))).sort((x, y) => this.permValue(g, y.perm) - this.permValue(g, x.perm)).slice(0, 1); } // v1.177 (fixer B): Fighter Class
    if (effect?.type === 'cloneLegion') { const v = (q) => q.battlefield.filter((c) => g.isCreature(c)).reduce((z, c) => z + this.defValue(g, c.def), 0); return cands.filter((c) => c.kind === 'player').sort((x, y) => v(y.player) - v(x.player)).slice(0, 1); }
    if (effect?.type === 'stageCopy') { const cs = cands.filter((c) => c.perm && c.perm !== source && c.perm.def.name !== source?.def.name && !(c.perm.controller === pl && g.isLegend(c.perm))); return (cs.filter((c) => !(c.perm.def.supertypes || []).includes('basic')).length ? cs.filter((c) => !(c.perm.def.supertypes || []).includes('basic')) : cs).slice(0, 1); }
    if (effect?.type === 'becomeSub') { const n = effect.p + effect.t; const size = (c) => g.power(c.perm) + g.toughness(c.perm); const gain = (c) => (c.perm === source && !effect.self ? -9 : c.perm.controller === pl ? n - (g.isCreature(c.perm) ? size(c) : 0) : size(c) - n); return [...cands].filter((c) => c.perm && gain(c) > -9).sort((x, y) => gain(y) - gain(x)).slice(0, 1); }
    if (effect?.type === 'fateseal' || effect?.type === 'mindUlt') return [...cands].filter((c) => c.player !== pl).sort((x, y) => x.player.life - y.player.life).slice(0, 1); // #166
    if (effect?.type === 'polymorph') { const v = (c) => (c.perm.controller === pl ? this.polyGain(g, pl, c.perm) : this.permValue(g, c.perm) - 6); return [...cands].filter((c) => c.perm).sort((x, y) => v(y) - v(x)).slice(0, spec.count || 1); } // #166
    if (effect?.type === 'pileDoom') { const v = (c) => g.pileWorth(c.player.battlefield.filter((z) => effect.what === 'permanents' || g.isCreature(z))); return cands.filter((c) => c.player && c.player !== pl).sort((x, y) => v(y) - v(x)).slice(0, 1); } // #170
    if (effect?.type === 'pileHide') { if (effect.gy) { const v = (c) => c.player.graveyard.filter((z) => z.def.isCreature).length + (c.player === pl ? 0 : 0.5); return cands.filter((c) => c.player).sort((x, y) => v(y) - v(x)).slice(0, 1); } return cands.filter((c) => c.perm && !c.perm.isCommander).sort((x, y) => this.permValue(g, x.perm) - this.permValue(g, y.perm)).slice(0, 1); } // #170
    if (effect?.type === 'gearBite') return cands.filter((c) => c.perm?.controller !== pl).sort((x, y) => this.permValue(g, y.perm) - this.permValue(g, x.perm)).slice(0, 1); // #163
    if (effect?.type === 'pump' && spec.count > 1 && effect.keywords?.includes('unblockable') && g.phase === 'main1' && g.activePlayer() === pl) { const cs = cands.filter((c) => c.perm?.controller === pl && g.canAttack(c.perm)); if (cs.length >= spec.count) cands = cs; } // v1.195: the ones that can attack
    if (effect?.type === 'addCounter' && effect.kind === 'bribery' && cands.some((c) => c.perm && !(c.perm.counters.bribery > 0))) cands = cands.filter((c) => c.perm && !(c.perm.counters.bribery > 0)); // v1.195
    const count = spec.count || 1;
    const neg = this.isNegative(effect || {}) || this.untapSteal(effect, source);
    const score = (c) => {
      if (c.kind === 'spell') return c.item.controller === pl ? -99 : this.defValue(g, c.item.card.def) + this.threat(g, pl, c.item.controller) * 0.1;
      if (c.kind === 'ability') return c.ab?.controller === pl ? -99 : 5;
      if (c.kind === 'player') {
        if (!neg) return c.player === pl ? 10 : -10;
        if (c.player === pl) return -99;
        if (effect?.type === 'damage') { const n = parseInt(effect.n, 10) || 1; return c.player.life <= n ? 60 : n * 0.4 + this.threat(g, pl, c.player) * 0.1; }
        return 1 + this.threat(g, pl, c.player) * 0.1;
      }
      const p = c.perm;
      // Returning your own permanent (Rescue, Pepper Potts): worth it to replay an enters trigger, or for a bonus
      // that depends on what came back ("If it was an artifact, …"). Never a token (it would just vanish).
      if (effect?.type === 'bounce' && spec.controller === 'you' && p.controller === pl) {
        if (p.isToken) return -99;
        const etb = (p.def.triggers || []).some((t) => t.on?.some((o) => o.event === 'etb' && o.self));
        const bonus = (source?.def?.triggers || []).some((t) => t.effects?.some((e) => e.cond?.k === 'lastExiledType' && g.cardMatchesText(p.def, e.cond.what)));
        return etb || bonus ? (etb ? 8 : 0) + (bonus ? 5 : 0) - (p.def.cmc || 0) * 0.6 : -45;
      }
      if (neg) {
        if (p.controller === pl) return -50 - this.permValue(g, p);
        if (effect?.type === 'damage') { const n = parseInt(effect.n, 10) || 1; if (g.isCreature(p) && g.toughness(p) - p.damage > n) return -1; }
        return this.permValue(g, p) + this.threat(g, pl, p.controller) * 0.05;
      }
      if (effect?.type === 'equip' || effect?.type === 'fightMine') return p.controller === pl ? g.power(p) + this.permValue(g, p) * 0.3 + (g.hasKw(p, 'flying') ? 2 : 0) + (effect?.type === 'equip' ? this.condEquipBonus(g, pl, source, p) * 2 : 0) : -50;
      return p.controller === pl ? this.permValue(g, p) : -50;
    };
    // v1.129: divided damage — kill what the damage can kill (best first), then put the rest on an opponent.
    if (effect?.divided && neg) {
      let left = typeof effect.n === 'number' ? effect.n : 0; const out = [];
      const foes = cands.filter((c) => c.kind === 'perm' && c.perm.controller !== pl && g.isCreature(c.perm)).sort((a, b) => this.permValue(g, b.perm) - this.permValue(g, a.perm));
      for (const c of foes) { const need = Math.max(1, g.toughness(c.perm) - (c.perm.damage || 0)); if (need <= left && out.length < count) { out.push(c); left -= need; } }
      if ((left > 0 || !out.length) && out.length < count) { const pc = cands.filter((c) => c.kind === 'player' && c.player !== pl).sort((a, b) => score(b) - score(a))[0]; if (pc) out.push(pc); }
      if (out.length) return out;
    }
    const avoid = g.avoidTargets;
    const sc = (c) => score(c) - (neg && avoid?.has(c.perm || c.player) && (c.perm || c.player)?.controller !== pl && c.player !== pl ? 30 : 0);
    // v1.179 (fixer A, part 1): a target with ward it can't pay for comes last (the whole spell or ability would be countered), and several targets stay within what it can pay.
    const ward = new Map(); if (g.wardStops) for (const c of cands) { const o = c.perm ? c.perm.controller : c.player; if (o && o !== pl && (c.player || c.perm.def.wardAlt || g.wardDue(pl, c))) { const due = g.wardDue(pl, c); if (due || c.perm?.def.wardAlt) ward.set(c, g.wardStops(pl, [c], source) ? 'no' : due); } }
    const sw = (c) => { const w = ward.get(c); return w === 'no' ? -45 + Math.min(4, Math.max(0, sc(c)) * 0.1) : sc(c) - (w || 0) * 0.5; };
    const sorted = [...cands].sort((a, b) => sw(b) - sw(a));
    let out = sorted.filter((c) => sw(c) > (spec.upTo && spec.playersOnly && count > 1 ? 0 : -40)).slice(0, count); // #163: "any number of target players": only those it helps
    if (ward.size && out.length > 1 && g.wardStops(pl, out, source)) { const fit = []; for (const c of out) if (!ward.has(c) || !g.wardStops(pl, [...fit, c], source)) fit.push(c); if (fit.length && (spec.upTo || fit.length >= (spec.min || count))) out = fit; }
    if (!out.length && !spec.upTo) return sorted.slice(0, count);
    return out;
  }

  async chooseModes(g, pl, modes, pick, source) {
    const ranked = [...modes].sort((a, b) => this.effectsValue(g, pl, b.effects, source) - this.effectsValue(g, pl, a.effects, source));
    const k = pick === -1 ? Math.min(2, ranked.length) : Math.min(pick, ranked.length);
    return ranked.slice(0, k);
  }
  async chooseX(g, pl, card, max) { const e = card?.zone !== 'battlefield' && card?.def?.spell?.effects?.find((z) => z.target?.count === 'x' && z.type === 'pump' && !this.isNegative(z)); if (e) { const k = g.legalTargets({ ...e.target, count: 1 }, pl, card).filter((c) => c.perm?.controller === pl && (!e.keywords?.includes('unblockable') || g.canAttack(c.perm))).length; if (k) return Math.min(max, k); } return max; } // v1.195: no more targets than its own creatures (Open into Wonder)
  async chooseCreatureType(g, pl) { return g.favouriteType(pl); }
  async yesNo() { return true; }
  async chooseColor(g, pl, colors) { const need = this.neededColors(g, pl); return maxBy(colors, (c) => need[c] || 0) || colors[0]; }
  async commanderToCommandZone() { return true; }

  // ----- main phase -----
  // ---- v1.180 (fixer B) ---- a search that won't find anything: the library can't be searched, or there isn't mana left for Leonin Arbiter.
  vainSearch(g, pl, a) {
    if (!g.arbiters || !(g.searchBan(pl, true) || g.arbiters(pl).length)) return false;
    const ab = a.type === 'activate' ? (a.perm.zone === 'battlefield' ? g.activatedOf(a.perm) : a.perm.def.activated)[a.index] : null; const fx = a.type === 'cast' ? castDef(a).spell?.effects : ab?.effects; const e = fx?.[0];
    if (!e || !g.ownSearch(e)) return false; if (g.searchBan(pl, true)) return true; const more = `{${g.arbiters(pl).reduce((n, z) => n + z.n, 0)}}`;
    if (a.type === 'cast') return !g.canAfford(pl, parseCost(`${castDef(a).sf?.mana_cost || ''}${more}`));
    const was = a.perm.tapped; if (ab.cost?.tap) a.perm.tapped = true; try { return !g.canAfford(pl, parseCost(`${(String(ab.cost?.raw || '').match(/\{[^}]+\}/g) || []).filter((z) => !/^\{[tqex]\}$/i.test(z)).join('')}${more}`)); } finally { a.perm.tapped = was; }
  }
  scoreAction(g, pl, a, { instant = false, combat = false } = {}) {
    const rnd = (Math.random() - 0.5) * 2 * this.profile.randomness * 3;
    if (a.type === 'land') return 100;
    if (this.vainSearch(g, pl, a)) return -1; // v1.180 (fixer B): Leonin Arbiter
    if (a.type === 'cast') {
      const d = castDef(a); // v1.172 (fixer A)
      const sp = d.halves ? g.spellFor(d, a.flashback) : d.spell; // split cards: the half (or both halves) being cast
      let v;
      if (sp) {
        if (sp.effects.some((e) => e.type === 'counter')) return -1; // only in response
        v = this.effectsValue(g, pl, sp.effects, a.card, { combat }) + (sp.unhandled.length ? d.cmc * 0.5 : 0);
        if (a.flashback === 'fuse') v += 0.5;
        if (d !== a.card.def && d.subtypes.includes('adventure') && v > 0.5) v += 1.5; // v1.173: the card isn't used up, its other half can be cast later
        const removal = sp.effects.some((e) => ['destroy', 'exile', 'damage', 'bounce', 'tuck'].includes(e.type) && e.target);
        const fast = d.types.includes('instant') || d.keywords.has('flash');
        if (d.selfTgtLess?.specs && v > -1 && sp.effects.some((e) => ['destroy', 'exile', 'damage', 'bounce', 'tuck'].includes(e.type) && e.target)) { // v1.175 (fixer A): "costs less if it targets …": worth it for the cheap target; never pointed at its own things for the discount
          const real = a.card.def; let good; a.card.def = d; try { good = g.castCands(pl, a.card).filter((z) => z.perm && z.perm.controller !== pl && g.selfTgtOk(pl, a.card, z)); } finally { a.card.def = real; }
          const full = totalAvailable(g, pl) >= d.cmc; if (!good.length && !full) return -1;
          if (good.length) { const top = Math.max(...good.map((z) => this.permValue(g, z.perm))); const back = sp.effects.some((e) => e.type === 'bounce'); if (!full) v = top * (back ? 0.7 : 0.9); return v + d.selfTgtLess.total * 0.5 < 2 ? -1 : v + d.selfTgtLess.total * 0.5 + (instant || !fast ? 0 : -2); }
          if (sp.effects.some((e) => e.type === 'bounce') && v >= 1.5) return v + (instant ? 1.5 : -1); // both targets count, not only the best one
        }
        if (removal && v < (fast && !instant && this.profile.holdInstants ? 4.5 : 2.5)) return -1;
        if (fast && !instant && this.profile.holdInstants && !removal) v -= 2; // prefer casting at end of turn
      } else {
        v = this.defValue(g, d) + 1;
        if (d.mana.length && !d.isLand) v += pl.battlefield.filter((p) => g.isLand(p)).length < 7 ? 3 : 0.5;
        if (a.card.zone === 'command') v += 3;
        if (d.statics.some((s) => s.kind === 'anthem')) v += pl.battlefield.filter((p) => g.isCreature(p)).length * 0.7;
        if (d.enchant && d.subtypes.includes('aura') && !a.flashback && !/player|^opponent|graveyard/.test(d.enchant)) { // v1.174: bad Auras are removal; good ones need something of its own to go on
          const spec = g.auraSpec(d);
          if (g.auraBad(d)) { const b = this.bestTargetScore(g, pl, { type: 'destroy', target: spec }, a.card); if (b.score < (spec.types.includes('creature') || spec.types.includes('permanent') ? 2.5 : 0.5)) return -1; v = b.score; }
          else if (!g.legalTargets(spec, pl, a.card).some((z) => z.perm?.controller === pl)) return -1;
        }
        if (d.isLegendary && pl.battlefield.some((p) => p.def.name === d.name)) return -1;
        if (d.keywords.has('flash') && !instant && this.profile.holdInstants && d.isCreature) v -= 0.5;
      }
      if (a.flashback === 'mutate') v += d.triggers.some((t) => t.on?.some((o) => o.event === 'mutated')) ? 1.2 : -0.5; // v1.162
      if (d.isCreature) v += this.style.creature;
      if (sp && sp.effects.some((e) => ['destroy', 'exile', 'damage', 'bounce', 'destroyAll', 'exileAll'].includes(e.type))) v += this.style.removal;
      return v + d.cmc * 0.6 + rnd;
    }
    if (a.type === 'activate') {
      const ab = (a.perm.zone === 'battlefield' ? g.activatedOf(a.perm) : a.perm.def.activated)[a.index];
      const key = a.perm.id + ':' + a.index;
      if ((this.usedThisTurn.get(key) || 0) >= 2) return -1;
      if (ab.effects[0]?.type === 'unlockDoor') return pl.hand.some((c) => !c.def.isLand && c.def.isPermanentCard && g.canAfford(pl, c.def.cost)) ? 0.2 : 4; // v1.172: a Room's other door, with mana to spare
      if (ab.effects[0]?.type === 'unmorph') return a.perm.permDef ? 4 + this.defValue(g, a.perm.permDef) * 0.3 + rnd : -1; // v1.156
      if (ab.effects.some((e) => e.type === 'addMana')) return -1;
      if (ab.outlast) return g.phase === 'main2' && !a.perm.tapped ? 0.9 + rnd : -1; // v1.161: after combat, with a creature that stayed home
      if (!ab.effects.length) return -1; // nothing the engine can do automatically
      let v = this.effectsValue(g, pl, ab.effects, a.perm, { combat }) + (ab.unhandled.length ? 0.5 : 0);
      { const d0 = a.perm.def; const spent = !g.isCreature(a.perm) && !g.isLand(a.perm) && !d0.mana?.length && !(d0.statics || []).length && (d0.activated || []).length === 1 && (d0.triggers || []).every((t) => t.on?.every((o) => o.event === 'etb' && o.self)); // v1.175: nothing else left to do on the battlefield (Hour of Victory): giving it up costs next to nothing
      if (ab.cost.sacSelf) v -= spent ? 0.3 : this.permValue(g, a.perm) * 0.8; }
      if (ab.cost.more) v -= ab.cost.more.reduce((s, m) => s + (m.pay === 'discardSelf' ? 1.5 + (a.perm.def.isLand && pl.battlefield.filter((p) => g.isLand(p)).length < 5 ? 3 : 0) : m.pay === 'energy' ? 0.3 : 0.4), 0); // v1.170
      if (ab.cost.life) v -= ab.cost.life * 0.2;
      if (ab.cost.addCounter === 'm1m1') { if (g.toughness(a.perm) <= 1) return -1; v -= 1.5; } // Devoted Druid: don't kill it (v1.112)
      // Master Transmuter: returning a permanent is only worth it when there's something to put down instead.
      if (ab.cost.bounce) { const put = ab.effects.find((e) => e.type === 'putFromHand'); if (put && !pl.hand.some((c) => g.cardMatchesText(c.def, put.filter))) return -1; v -= put ? 0.5 : 1.5; }
      if (ab.cost.sac?.n >= 5 && !g.opponents(pl).every((o) => o.life <= 10)) return -1; // v1.170: Bolas's Citadel — ten permanents only to win the game
      if (ab.cost.mana) v -= 0.3;
      return v + rnd;
    }
    if (a.type === 'loyalty') {
      const ab = g.loyaltyOf(a.perm)[a.index];
      const loy = a.perm.counters.loyalty || 0;
      const lc = g.loyCost(pl, ab); const px = ab.cost === 'X' ? g.aiLoyX(pl, a.perm, ab, loy + g.loyPlus(pl)) : null; const c = typeof lc === 'number' ? lc : -(px || 0); if (px != null) g.limX = px; // #167
      let v = this.effectsValue(g, pl, ab.effects, a.perm) + c * 0.6; if (px != null) g.limX = null;
      if (loy + c <= 0 && !pl.battlefield.some((q) => q.def.statics.some((s) => s.kind === 'pwZeroOk'))) v -= a.perm.isCommander ? 6 : 3; // a planeswalker commander (Oathbreaker mode) costs tax to bring back
      return v + 1 + rnd;
    }
    if (a.type === 'cycle') {
      const d = a.card.def; const lands = pl.battlefield.filter((p) => g.isLand(p)).length;
      if (a.kind === 'transmute') return lands >= (d.cmc || 0) + 4 ? 0.8 + rnd : -1; // v1.122: late game, trade it for the best card of that mana value
      if (/land/.test(a.kind)) return lands < 6 && !pl.hand.some((c) => c.def.isLand) ? 3 + rnd : -1;
      return d.cmc > lands + 2 || (d.isLand && lands >= 7) ? 1.5 + rnd : -1;
    }
    if (a.type === 'saddle') { // #162: before attacking, with creatures that can't attack anyway or with small ones
      const v = a.perm; if (g.phase !== 'main1' || g.activePlayer() !== pl || v.tapped || (v.sick && !g.hasKw(v, 'haste')) || !g.activatedOf(v) || !(v.def.triggers.some((t) => t.on?.some((o) => o.saddled)) || /saddled/i.test(String(v.def.oracle || '').replace(/\([^)]*\)/g, '')))) return -1;
      const cs = pl.battlefield.filter((c) => c !== v && g.isCreature(c) && !c.tapped); const pow = (l) => l.reduce((s2, c) => s2 + g.crewPower(c, v, true), 0);
      return pow(cs.filter((c) => c.sick && !g.hasKw(c, 'haste'))) >= a.n ? 3 + rnd : cs.some((c) => g.crewPower(c, v, true) >= a.n && g.power(c) <= Math.max(2, g.power(v))) ? 2 + rnd : -1;
    }
    if (a.type === 'crew') {
      if (g.phase !== 'main1' || g.activePlayer() !== pl) return -1;
      const v = a.perm; const crewers = pl.battlefield.filter((c) => c !== v && g.isCreature(c) && !c.tapped);
      // v1.148: a Zord is already a creature, so crewing is a power-up: once a turn, for one that can attack, with its own Ranger or creatures that can't attack anyway.
      if (g.isCreature(v)) {
        if (v.tapped || (v.sick && !g.hasKw(v, 'haste')) || g.th.crews.some((r) => r.v === v.id)) return -1;
        const own = crewers.some((c) => v.def.statics.some((st) => st.kind === 'crewedByBonus' && st.name === c.def.name.toLowerCase()));
        const idle = crewers.filter((c) => c.sick && !g.hasKw(c, 'haste')).reduce((s2, c) => s2 + g.crewPower(c, v), 0);
        return own || idle >= a.n ? 2 + rnd : -1;
      }
      const sick = crewers.filter((c) => c.sick && !g.hasKw(c, 'haste'));
      const sickPower = sick.reduce((s2, c) => s2 + g.crewPower(c, v), 0); // v1.146: a Ranger piloting its own Zord
      return !v.sick && (parseInt(v.def.power, 10) || 0) >= 3 && (sickPower >= a.n || crewers.length >= 2) ? 2 + rnd : -1;
    }
    if (a.type === 'handExile') return g.activePlayer() === pl && !g.stack.length && !g.canAfford(pl, a.card.def.cost) && !pl.battlefield.some((q) => q.flags.ccFrom?.length) ? 2 + rnd : -1; // v1.161: Emrakul, the Exigent Doom — a land that taps for two
    if (a.type === 'handPut') return pl.landsPlayed >= (g.landCap ? g.landCap(pl) : pl.landLimit) && g.activePlayer() === pl ? 0.6 + rnd : -1; // v1.122: Talon Gates — after the land drop
    if (a.type === 'handCycle') return !g.canAfford(pl, a.card.def.cost) && g.phase === 'main2' ? 0.6 + rnd : -1; // v1.171
    if (a.type === 'planarDie') return !a.cost ? (g.phase === 'main1' ? 50 : 3) + rnd : g.phase === 'main2' && a.cost <= 2 ? 0.6 + rnd * 0.2 : -1; // Planechase: the free roll first thing; a paid one only with spare mana after combat
    if (a.type === 'foretell' || a.type === 'plot') return !g.canAfford(pl, a.card.def.cost) ? 1 + rnd : -1; // v1.156: when it can't cast the card this turn anyway
    if (a.type === 'suspend') {
      // Suspend when the card is too expensive to hard-cast soon (the free cast comes in a few turns).
      const d = a.card.def; const lands = pl.battlefield.filter((p) => g.isLand(p)).length; const su = d.kw.suspend;
      return d.cmc >= lands + 2 || !d.cost || (d.cost.generic + (d.cost.X ? 99 : 0) === 0 && !d.cmc) ? 2 + d.cmc * 0.3 - (su.n === 'x' ? 0 : su.n * 0.2) + rnd : -1;
    }
    if (a.type === 'encore') {
      // A hasty copy for each opponent, gone at end of turn: worth it when the copies can hit.
      const n = g.opponents(pl).length; const pw = parseInt(a.card.def.power, 10) || 0;
      return g.phase === 'main1' ? 1 + pw * n * 0.5 + this.defValue(g, a.card.def) * 0.2 + rnd : -1;
    }
    if (a.type === 'equip' && g.reconfigured && a.perm.def.kw?.reconfigure) {
      // v1.160: Reconfigure gives up a creature to make another one better: worth it when that one can attack and this one adds little by itself.
      if (a.unattach || g.reconfigured(a.perm)) return -1;
      const hosts = pl.battlefield.filter((c) => c !== a.perm && g.isCreature(c) && !c.tapped && !c.sick && !(c.def.kw?.reconfigure && g.power(c) < 3)); if (!hosts.length || g.phase !== 'main1') return -1;
      const s = a.perm.def.statics.find((x) => x.kind === 'attached'); const gain = s ? s.p + s.t * 0.4 + s.keywords.length * 1.2 : 1;
      const lose = a.perm.sick || a.perm.tapped ? 0.5 : g.power(a.perm) + 0.5;
      return gain > lose ? gain - lose + 0.4 : -1;
    }
    if (a.type === 'equip') {
      if (a.perm.attachedTo && g.isCreature(a.perm.attachedTo)) {
        // v1.140: move it when another creature would get its "named …" bonus and the current one doesn't (Power Sword → Red Ranger).
        const here = this.condEquipBonus(g, pl, a.perm, a.perm.attachedTo);
        const best = Math.max(0, ...pl.battlefield.filter((c) => c !== a.perm.attachedTo && g.isCreature(c) && g.equipFits(a.perm.def.activated[a.index] || {}, c)).map((c) => this.condEquipBonus(g, pl, a.perm, c)));
        return best > here ? best - here + 0.5 : -1;
      }
      const s = a.perm.def.statics.find((x) => x.kind === 'attached');
      return (s ? s.p + s.t * 0.5 + s.keywords.length : 1) + 0.5;
    }
    return -1;
  }

  async mainAction(g, pl, acts) {
    this.newTurnCheck(g);
    // Land first: choose the one that best fixes colours.
    const lands = acts.filter((a) => a.type === 'land');
    if (lands.length) {
      const need = this.neededColors(g, pl);
      const spellsCastable = acts.some((a) => a.type === 'cast');
      const best = maxBy(lands, (a) => {
        const def = a.back ? a.card.def.backLand : a.card.def;
        let s = sum([...this.landProduces(def)], (k) => need[k] || 0) + this.landProduces(def).size * 0.2;
        if (def.entersTapped) s += spellsCastable ? -1.5 : 1;
        if (a.back) s -= 2; // keep MDFC spells as spells when possible
        if (!def.mana.length) s -= 0.5;
        return s;
      });
      return best;
    }
    // Hold up a counterspell on hard difficulty.
    const reserve = this.profile.holdInstants ? this.reserveForInstants(g, pl) : 0;
    let best = null; let bestS = 0.4;
    for (const a of acts) {
      let s = this.scoreAction(g, pl, a);
      if (s <= bestS) continue;
      if (reserve && a.type === 'cast' && !castDef(a).isLand) {
        const after = totalAvailable(g, pl) - castDef(a).cmc;
        if (after < reserve && s < 6) s -= 2;
      }
      if (s > bestS) { best = a; bestS = s; }
    }
    if (best && best.type === 'activate') this.usedThisTurn.set(best.perm.id + ':' + best.index, (this.usedThisTurn.get(best.perm.id + ':' + best.index) || 0) + 1);
    return best || { type: 'pass' };
  }

  reserveForInstants(g, pl) {
    const ctr = pl.hand.filter((c) => c.def.spell?.effects.some((e) => e.type === 'counter'));
    if (!ctr.length || this.difficulty !== 'hard') return 0;
    return Math.min(...ctr.map((c) => c.def.cmc));
  }

  async instantAction(g, pl, acts, when) {
    this.newTurnCheck(g);
    const combat = when === 'combat';
    // Declare attackers step (only offered for Misleading Signpost-style cards): use it when a real attack is coming at me
    // and there's another opponent to send it to.
    if (when === 'attackers') {
      const hit = (g.combat?.attackers || []).filter((x) => x.defender === pl && !x.pw).reduce((n, x) => n + Math.max(0, g.power(x.attacker)), 0);
      return hit >= 3 && g.opponents(pl).length > 1 && acts[0] ? acts[0] : { type: 'pass' };
    }
    // End step: use instants on the turn of the player before me (or any end step with spare mana).
    const nextIsMe = g.turnOrderFrom(g.activePlayer())[1] === pl;
    if (when === 'end' && !nextIsMe && g.activePlayer() !== pl && this.profile.holdInstants) {
      // still use removal on big threats
    }
    let best = null; let bestS = combat ? 2.5 : (when === 'end' && (nextIsMe || g.activePlayer() === pl) ? 1 : 3);
    for (const a of acts) {
      if (a.type !== 'cast' && a.type !== 'activate') continue;
      if (a.type === 'cast' && castDef(a).spell?.effects.some((e) => e.type === 'counter')) continue;
      if (combat && a.type === 'cast' && castDef(a).isCreature) continue;
      if (combat && g.combat) {
        const myCreatureIn = g.combat.attackers.some((x) => x.attacker.controller === pl || x.blockers.some((b) => b.controller === pl)) || g.combat.attackers.some((x) => x.defender === pl);
        if (!myCreatureIn) continue;
      }
      const s = this.scoreAction(g, pl, a, { instant: true, combat });
      if (s > bestS) { best = a; bestS = s; }
    }
    if (best && best.type === 'activate') this.usedThisTurn.set(best.perm.id + ':' + best.index, (this.usedThisTurn.get(best.perm.id + ':' + best.index) || 0) + 1);
    return best || { type: 'pass' };
  }

  async respond(g, pl, acts, top) {
    if (top.controller === pl) return { type: 'pass' };
    const counters = acts.filter((a) => (a.type === 'cast' && castDef(a).spell?.effects.some((e) => e.type === 'counter' && g.counterMatches(e, top, pl)))
      || (a.type === 'activate' && (a.perm.def.activated[a.index]?.effects || []).some((e) => e.type === 'counter' && g.counterMatches(e, top, pl))));
    // v1.199: Aethersnatch takes a big spell; Refuse burns whoever cast one.
    if (!counters.length && top.kind === 'spell') { const mv = top.card.def.cmc || 0; const has = (ty) => acts.find((a) => a.type === 'cast' && castDef(a).spell?.effects.some((e) => e.type === ty)); const take = mv >= 4 && has('takeSpell'); const burn = (mv >= 5 || mv >= top.controller.life) && has('spellBite'); if (take || burn) return take || burn; }
    if (!counters.length) return { type: 'pass' };
    const d = top.card.def;
    let danger = this.defValue(g, d) + d.cmc * 0.5;
    // Is it aimed at me or my stuff?
    const ts = (top.chosen?.targets || []).flat().filter(Boolean);
    if (ts.some((t) => (t.kind === 'player' && t.player === pl) || (t.kind === 'perm' && t.perm.controller === pl))) danger += 3;
    if (d.spell?.effects.some((e) => e.type === 'destroyAll' || e.type === 'exileAll')) danger += this.boardValue(g, pl) * 0.5;
    if (top.card.isCommander) danger += 2;
    danger += this.threat(g, pl, top.controller) * 0.05;
    if (danger >= this.profile.counterThreshold + Math.random() * 2) return minBy(counters, (a) => (a.type === 'activate' ? -1 : castDef(a).cmc));
    return { type: 'pass' };
  }

  // ----- combat -----
  canKill(g, a, b) { return g.power(a) >= g.toughness(b) - b.damage || (g.hasKw(a, 'deathtouch') && g.power(a) > 0); }
  blockersFor(g, att, defender) { return defender.battlefield.filter((b) => g.canBlock(b, att)); }

  async declareAttackers(g, pl) {
    const opps = g.opponents(pl);
    const mine = pl.battlefield.filter((p) => g.canAttack(p));
    if (!mine.length || !opps.length) return [];
    // Lethal check against each opponent: total evasive/unblockable damage.
    for (const o of [...opps].sort((a, b) => a.life - b.life)) {
      const blockers = o.battlefield.filter((b) => g.isCreature(b) && !b.tapped);
      const total = sum(mine, (p) => g.power(p));
      const evasive = sum(mine.filter((p) => !blockers.some((b) => g.canBlock(b, p))), (p) => g.power(p));
      const cmdrLethal = mine.some((p) => p.isCommander && (o.commanderDamage[p.id] || 0) + g.power(p) >= 21 && !blockers.some((b) => g.canBlock(b, p)));
      if (evasive >= o.life || cmdrLethal || (total - blockers.length * 3 >= o.life && blockers.length < mine.length)) return mine.map((p) => ({ attacker: p, defender: o }));
    }
    // Danger: how much could hit me back next turn?
    const crack = sum(opps, (o) => this.boardPower(g, o)) / Math.max(1, opps.length) * 1.3;
    const keepBack = Math.round((pl.life <= crack + 4 ? 1 + Math.floor(crack / 6) : this.personality === 'control' ? 1 : 0) * this.style.keepBack);
    const leader = this.personality === 'politician' ? maxBy(opps, (o) => this.threat(g, pl, o) + o.life * 0.05) : null;
    const out = [];
    // Hard AI focuses its attacks: pick the opponent it can hurt most relative to their life.
    let focus = null;
    if (this.profile.focus) {
      let best = -Infinity;
      for (const o of opps) {
        const bl = o.battlefield.filter((b) => g.isCreature(b) && !b.tapped);
        const through = sum(mine.filter((p) => !bl.some((b) => g.canBlock(b, p) && this.canKill(g, b, p))), (p) => g.power(p));
        const score = through / Math.max(1, o.life) + this.threat(g, pl, o) * 0.01 + (this.grudge[o.id] || 0) * 0.05;
        if (score > best) { best = score; focus = o; }
      }
    }
    const wanted = bountyTargets(g, pl); // Bounty mode: opponents worth hitting for the current Bounty (usually none)
    const sortedMine = [...mine].sort((a, b) => this.permValue(g, a) - this.permValue(g, b));
    const defenders = sortedMine.filter((p) => !g.hasKw(p, 'vigilance'));
    const reserved = new Set(keepBack ? defenders.slice(-keepBack) : []);
    for (const p of mine) {
      if (g.mustAttackEach(p) || g.goader(p)) { const gb = g.goader(p); const opts = g.opponents(pl).filter((o) => o.id !== gb); const o = g.mustAttackP(p) || (opts.length ? opts.sort((a, b) => a.life - b.life)[0] : this.mostThreatening(g, pl)); if (o) { out.push({ attacker: p, defender: o }); continue; } }
      if (reserved.has(p)) continue;
      if (g.power(p) <= 0) continue;
      // Pick the opponent where this creature is safest / most useful.
      let bestO = null; let bestS = -Infinity;
      for (const o of opps) {
        const bl = this.blockersFor(g, p, o);
        const killers = bl.filter((b) => this.canKill(g, b, p) && !this.canKill(g, p, b));
        const traders = bl.filter((b) => this.canKill(g, b, p));
        let s = this.threat(g, pl, o) * 0.15 + (this.grudge[o.id] || 0) * 0.8 - o.life * 0.03;
        if (!bl.length) s += 4; else if (!killers.length && !traders.length) s += 3; else if (killers.length) s -= 6; else s -= 2 * (1 - this.profile.aggression);
        if (p.isCommander) s += (o.commanderDamage[p.id] || 0) * 0.15;
        if (focus === o) s += 2.5;
        if (wanted.includes(o.index)) s += 1.5;
        if (this.personality === 'aggro') s += (40 - o.life) * 0.04; // go for the kill
        if (this.personality === 'politician') { s += (this.grudge[o.id] || 0) * 1.0 + (o === leader ? 1.8 : 0); if (!this.grudge[o.id] && o !== leader) s -= 2.5; }
        if (s > bestS) { bestS = s; bestO = o; }
      }
      const threshold = -2 + (1 - this.profile.aggression) * 3;
      if (bestO && bestS > threshold) {
        const pws = bestO.battlefield.filter((c) => c.def.types.includes('planeswalker') && !g.isCreature(c) && (c.counters.loyalty || 0) <= g.power(p) && !out.some((o) => o.pw === c));
        const pw = pws.find((c) => c.isCommander) || pws[0]; // Oathbreaker mode: knock out a planeswalker commander first
        out.push({ attacker: p, defender: bestO, pw: pw && (pw.isCommander || this.profile.aggression > 0.5 || (pw.counters.loyalty || 0) >= 4) ? pw : undefined });
      }
    }
    // ---- v1.177 (fixer A, part 2) ---- attack your own Sieges when that is safe, unless the attack on players wins the game.
    const sieges = g.allPerms().filter((c) => c.def.types.includes('battle') && c.controller === pl && g.guardOf(c) && g.guardOf(c) !== pl && !g.guardOf(c).lost);
    if (sieges.length && !opps.some((o) => sum(out.filter((a) => a.defender === o && !a.pw), (a) => g.power(a.attacker)) >= o.life)) for (const s of sieges.sort((a, b) => (a.counters.defense || 0) - (b.counters.defense || 0))) {
      const d = g.guardOf(s); let left = s.counters.defense || 0; const team = [];
      const safe = mine.filter((p) => g.power(p) > 0 && !g.goader(p) && !g.mustAttackEach(p) && (!reserved.has(p) || g.hasKw(p, 'vigilance')) && !out.some((a) => a.attacker === p && a.pw) && !this.blockersFor(g, p, d).some((b) => this.canKill(g, b, p)));
      for (const p of safe.sort((a, b) => this.blockersFor(g, a, d).length - this.blockersFor(g, b, d).length || g.power(b) - g.power(a))) { if (left <= 0) break; team.push(p); left -= g.power(p); }
      for (const p of team) { const cur = out.find((a) => a.attacker === p); if (cur) { cur.defender = d; cur.pw = s; } else out.push({ attacker: p, defender: d, pw: s }); }
    }
    return out;
  }

  async declareBlockers(g, pl, attackersIn) {
    let attackers = attackersIn;
    for (const a of attackers) this.grudge[a.attacker.controller.id] = (this.grudge[a.attacker.controller.id] || 0) + 1;
    const avail = pl.battlefield.filter((b) => g.isCreature(b) && !b.tapped);
    if (!avail.length) return [];
    const incoming = sum(attackers.filter((a) => !a.pw), (a) => g.power(a.attacker));
    const poisonIn = sum(attackers.filter((a) => g.hasKw(a.attacker, 'infect')), (a) => g.power(a.attacker));
    const blocks = []; const used = new Set();
    const lethalCmdr = attackers.some((a) => a.attacker.isCommander && (pl.commanderDamage[a.attacker.id] || 0) + g.power(a.attacker) >= 21);
    let mustPrevent = Math.max(0, incoming - pl.life + 1);
    attackers = attackers.filter((a) => !a.pw || g.power(a.attacker) >= (a.pw.counters.loyalty || a.pw.counters.defense || 0) || mustPrevent <= 0);
    if (poisonIn + pl.poison >= 10) mustPrevent = Math.max(mustPrevent, 1);
    const sortedAtt = [...attackers].sort((x, y) => g.power(y.attacker) - g.power(x.attacker));
    // 1) Good blocks: kill the attacker and survive.
    if (this.profile.smartBlocks) {
      for (const a of sortedAtt) {
        const att = a.attacker;
        const good = avail.filter((b) => !used.has(b) && g.canBlock(b, att) && this.canKill(g, b, att) && !this.canKill(g, att, b));
        if (good.length && !(g.hasKw(att, 'menace'))) { const b = minBy(good, (x) => this.permValue(g, x)); blocks.push({ blocker: b, attacker: att }); used.add(b); mustPrevent -= g.power(att); }
      }
      // 2) Fair trades against more valuable attackers.
      for (const a of sortedAtt) {
        if (blocks.some((x) => x.attacker === a.attacker)) continue;
        const att = a.attacker;
        const trade = avail.filter((b) => !used.has(b) && g.canBlock(b, att) && this.canKill(g, b, att) && this.permValue(g, b) < this.permValue(g, att));
        if (trade.length && !g.hasKw(att, 'menace')) { const b = minBy(trade, (x) => this.permValue(g, x)); blocks.push({ blocker: b, attacker: att }); used.add(b); mustPrevent -= g.power(att); }
      }
    }
    // 3) Chump block if the damage would kill me (or commander damage would).
    for (const a of sortedAtt) {
      if (mustPrevent <= 0 && !(lethalCmdr && a.attacker.isCommander)) break;
      if (blocks.some((x) => x.attacker === a.attacker)) continue;
      const att = a.attacker;
      const can = avail.filter((b) => !used.has(b) && g.canBlock(b, att));
      if (!can.length) continue;
      if (g.hasKw(att, 'menace')) {
        if (can.length >= 2) { const two = [...can].sort((x, y) => this.permValue(g, x) - this.permValue(g, y)).slice(0, 2); two.forEach((b) => { blocks.push({ blocker: b, attacker: att }); used.add(b); }); }
        else continue;
      } else { const b = minBy(can, (x) => this.permValue(g, x)); blocks.push({ blocker: b, attacker: att }); used.add(b); }
      mustPrevent -= g.hasKw(att, 'trample') ? 1 : g.power(att);
    }
    // 4) Oathbreaker mode: chump block an attack that would knock my planeswalker commander out.
    for (const a of sortedAtt) {
      if (!a.pw?.isCommander || a.pw.controller !== pl || blocks.some((x) => x.attacker === a.attacker)) continue;
      const att = a.attacker; const can = avail.filter((b) => !used.has(b) && g.canBlock(b, att));
      if (!can.length || (g.hasKw(att, 'menace') && can.length < 2)) continue;
      const pick = [...can].sort((x, y) => this.permValue(g, x) - this.permValue(g, y)).slice(0, g.hasKw(att, 'menace') ? 2 : 1);
      pick.forEach((b) => { blocks.push({ blocker: b, attacker: att }); used.add(b); });
    }
    return blocks;
  }
}

// A target dummy for goldfish games: never acts, never blocks, can't be drawn out.
export class GoldfishController {
  constructor() { this.difficulty = 'goldfish'; this.grudge = {}; }
  async keepHand() { return true; }
  async chooseCards(g, pl, { cards, min }) { return cards.slice(0, min); }
  async chooseTargets() { return []; }
  async chooseModes(g, pl, modes) { return modes.slice(0, 1); }
  async chooseX() { return 0; }
  async yesNo() { return false; }
  async chooseColor(g, pl, colors) { return colors[0]; }
  async chooseCreatureType(g, pl) { return g.favouriteType(pl); }
  async commanderToCommandZone() { return true; }
  async mainAction() { return { type: 'pass' }; }
  async instantAction() { return { type: 'pass' }; }
  async respond() { return { type: 'pass' }; }
  async declareAttackers() { return []; }
  async declareBlockers() { return []; }
}
