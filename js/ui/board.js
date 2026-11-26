// Game screen: renders the table and implements the human player's controller.
// The engine awaits promises from HumanController; the UI resolves them from taps and buttons.
import { Game, PHASES, PHASE_LABEL } from '../engine.js';
import { manaSources, tapForMana } from '../mana.js';
import { $, h, sheet, toast, manaSymbols } from './dom.js';
import { sleep } from '../util.js';

const ZONE_LABEL = { hand: 'Hand', graveyard: 'Graveyard', exile: 'Exile', library: 'Library', command: 'Command zone', battlefield: 'Battlefield' };

export class GameView {
  constructor(root, { players, settings, onExit, onRematch }) {
    this.root = root; this.settings = settings; this.onExit = onExit; this.onRematch = onRematch;
    this.mode = null; this.logOpen = false; this.pending = false; this.expanded = new Set();
    this.human = new HumanController(this);
    players.forEach((p) => { if (!p.isAI) p.ctrl = this.human; });
    this.game = new Game({
      players, settings: { autoCommandZone: settings.autoCommandZone },
      io: {
        log: () => this.queueRender(),
        update: () => this.queueRender(),
        pace: async (pl) => { if (pl?.isAI) { this.queueRender(); await sleep(this.settings.aiSpeed); } },
        assist: (info) => this.human.assist(info),
        gameOver: (w) => this.gameOver(w),
      },
    });
    this.me = this.game.players.find((p) => !p.isAI);
    root.addEventListener('click', (e) => this.onClick(e));
    this.render();
  }

  start() { this.game.run().catch((e) => { console.error(e); toast('Engine error: ' + e.message, 6000); this.game.log('Engine error: ' + e.message, 'warn'); this.render(); }); }

  queueRender() { if (this.pending) return; this.pending = true; requestAnimationFrame(() => { this.pending = false; this.render(); }); }

  setMode(m) { this.mode = m; this.render(); }

  findCard(id) {
    for (const p of this.game.players) for (const z of ['battlefield', 'hand', 'graveyard', 'exile', 'command', 'library']) { const c = p[z].find((x) => x.id === id); if (c) return c; }
    for (const s of this.game.stack) if (s.card.id === id) return s.card;
    return null;
  }

  currentActs() {
    const m = this.mode;
    if (!m || (m.kind !== 'main' && m.kind !== 'instant')) return [];
    return this.game.legalActions(this.me, { instantOnly: m.kind === 'instant' });
  }

  // ---------- rendering ----------
  cardHtml(c, { mini = false, extra = '' } = {}) {
    const g = this.game; const d = c.def;
    const m = this.mode;
    const isTarget = m?.kind === 'target' && m.cands.some((t) => t.kind === 'perm' && t.perm === c);
    const picked = m?.kind === 'target' && m.picked.some((t) => t.kind === 'perm' && t.perm === c);
    const attacking = g.combat?.attackers.find((a) => a.attacker === c);
    const blocking = g.combat?.attackers.some((a) => a.blockers.includes(c));
    const atkSel = m?.kind === 'attack' && m.sel.has(c);
    const blkSel = m?.kind === 'block' && (m.picked === c || m.assign.has(c));
    const canAct = (this._acts || []).some((a) => (a.card || a.perm) === c);
    const cls = ['card', mini ? 'mini' : '', c.tapped ? 'tapped' : '', isTarget ? 'cand' : '', picked || atkSel || blkSel ? 'picked' : '', attacking ? 'attacking' : '', blocking ? 'blocking' : '', canAct ? 'can' : '', c.isCommander ? 'cmdr' : ''].join(' ');
    const img = d.image?.[mini ? 'small' : 'small'];
    const cre = c.zone === 'battlefield' && g.isCreature(c);
    const pt = cre ? `<span class="pt ${g.power(c) !== (parseInt(d.power, 10) || 0) || g.toughness(c) !== (parseInt(d.toughness, 10) || 0) ? 'mod' : ''}">${g.power(c)}/${g.toughness(c) - c.damage}</span>` : '';
    const ctr = Object.entries(c.counters).filter(([, v]) => v).map(([k, v]) => `<span class="ctr ctr-${k}">${k === 'p1p1' ? '+' : k === 'm1m1' ? '−' : k === 'loyalty' ? '◆' : ''}${v}</span>`).join('');
    const sick = c.zone === 'battlefield' && cre && c.sick && !g.hasKw(c, 'haste') && c.controller === g.activePlayer() ? '<span class="sick" title="Summoning sick">z</span>' : '';
    const eq = c.attachedTo ? '<span class="att" title="Attached">⛓</span>' : '';
    const face = img ? `<img src="${h(img)}" alt="${h(d.name)}" loading="lazy" draggable="false">` : `<div class="txt"><b>${h(d.name)}</b><small>${h(d.typeLine.replace('Token ', ''))}</small><small>${h(d.oracle.slice(0, 60))}</small></div>`;
    return `<div class="${cls}" data-card="${c.id}" ${extra}>${face}${pt}${ctr}${sick}${eq}</div>`;
  }

  groupLands(cards) {
    // Collapse identical untapped basic lands into one stack with a count.
    const out = []; const groups = new Map();
    for (const c of cards) {
      if (this.game.isLand(c) && c.def.supertypes.includes('basic') && !c.counters.p1p1) {
        const k = c.def.name + (c.tapped ? ':t' : '');
        if (groups.has(k)) { groups.get(k).n++; continue; }
        const gEntry = { c, n: 1 }; groups.set(k, gEntry); out.push(gEntry);
      } else out.push({ c, n: 1 });
    }
    return out.map(({ c, n }) => this.cardHtml(c, { mini: true, extra: n > 1 ? `data-n="${n}"` : '' }));
  }

  seatHtml(p) {
    const g = this.game; const m = this.mode;
    const cand = m?.kind === 'target' && m.cands.some((t) => t.kind === 'player' && t.player === p);
    const picked = m?.kind === 'target' && m.picked.some((t) => t.kind === 'player' && t.player === p);
    const defSel = m?.kind === 'attack' && m.defender === p;
    const active = g.activePlayer() === p;
    const cmdDmg = Math.max(0, ...Object.values(p.commanderDamage));
    const lands = p.battlefield.filter((c) => g.isLand(c) && !g.isCreature(c));
    const others = p.battlefield.filter((c) => !lands.includes(c));
    const open = this.expanded.has(p.id) || p === this.me;
    return `<section class="seat ${p === this.me ? 'me' : 'opp'} ${active ? 'active' : ''} ${p.lost ? 'lost' : ''} ${cand ? 'cand' : ''} ${picked || defSel ? 'picked' : ''}" style="--seat:${p.color}">
      <header data-player="${p.id}">
        <span class="nm">${h(p.name)}${p.isAI ? `<small>${h(p.deckName)}</small>` : ''}</span>
        <span class="stats">
          ${p.poison ? `<span class="stat poison" title="Poison">☣${p.poison}</span>` : ''}
          ${cmdDmg ? `<span class="stat" title="Most commander damage taken">⚔${cmdDmg}</span>` : ''}
          <span class="stat" title="Cards in hand">✋${p.hand.length}</span>
          <span class="stat" title="Library">📚${p.library.length}</span>
          <span class="life">${p.lost ? '✕' : p.life}</span>
        </span>
      </header>
      ${p.lost ? `<div class="out">Out — ${h(p.lostReason)}</div>` : `
      <div class="field ${open ? 'open' : ''}">
        <div class="row nonland">${others.map((c) => this.cardHtml(c, { mini: true })).join('') || '<span class="empty">No creatures or other permanents</span>'}</div>
        <div class="row lands">${this.groupLands(lands).join('')}</div>
        ${p.command.length && p !== this.me ? `<div class="row cz"><span class="lbl">Command</span>${p.command.map((c) => this.cardHtml(c, { mini: true, extra: `data-tax="${g.commanderTax(c)}"` })).join('')}</div>` : ''}
      </div>
      ${p !== this.me ? `<button class="expand" data-expand="${p.id}">${open ? 'Hide board' : `Show board (${p.battlefield.length})`}</button>` : ''}`}
    </section>`;
  }

  promptHtml() {
    const g = this.game; const m = this.mode; const me = this.me;
    const opp = g.activePlayer() !== me;
    if (g.over) return `<div class="prompt"><p>${g.winner ? h(g.winner.name) + ' wins!' : 'Draw.'}</p><button class="btn" data-ui="gameover">Results</button></div>`;
    if (!m) return `<div class="prompt quiet"><p>${opp ? `${h(g.activePlayer().name)} is playing…` : 'Working…'}</p></div>`;
    const btn = (id, label, cls = '') => `<button class="btn ${cls}" data-ui="${id}">${label}</button>`;
    switch (m.kind) {
      case 'main': {
        const n = (this._acts || []).length;
        const next = g.phase === 'main1' ? 'Go to combat' : 'End turn';
        return `<div class="prompt"><p>${g.phase === 'main1' ? 'Your main phase' : 'Second main phase'}${n ? ` · <b>${n}</b> play${n > 1 ? 's' : ''} available — tap a glowing card` : ''}</p><div class="btns">${g.phase === 'main1' ? btn('endturn', 'End turn', 'ghost') : ''}${btn('pass', next, 'go')}</div></div>`;
      }
      case 'instant': return `<div class="prompt"><p>${h(m.msg)}</p><div class="btns">${btn('pass', 'Pass', 'go')}</div></div>`;
      case 'attack': {
        const opps = g.opponents(me);
        const chips = opps.map((o) => `<button class="chip ${m.defender === o ? 'on' : ''}" data-def="${o.id}">${h(o.name)} <small>${o.life}</small></button>`).join('');
        return `<div class="prompt"><p>Tap creatures to attack${opps.length > 1 ? '. Attacking:' : ''}</p>${opps.length > 1 ? `<div class="chips">${chips}</div>` : ''}<div class="btns">${btn('attackall', 'All', 'ghost')}${btn('noattack', 'No attack', 'ghost')}${btn('attack', `Attack (${m.sel.size})`, 'go')}</div></div>`;
      }
      case 'block': {
        const dmg = m.attackers.reduce((s, a) => s + (m.assignTo(a.attacker).length ? 0 : g.power(a.attacker)), 0);
        return `<div class="prompt warn"><p>${m.picked ? `Now tap the attacker for <b>${h(m.picked.def.name)}</b> to block` : 'You are attacked. Tap your creature, then the attacker it blocks.'} · Unblocked damage: <b>${dmg}</b></p><div class="btns">${btn('clearblocks', 'Clear', 'ghost')}${btn('block', 'Done blocking', 'go')}</div></div>`;
      }
      case 'target': return `<div class="prompt"><p>${h(m.msg)} <small>(${m.picked.length}/${m.count})</small></p><div class="btns">${btn('cancel', m.upTo ? 'Skip' : 'Cancel', 'ghost')}${m.count > 1 || m.upTo ? btn('confirm', 'Confirm', 'go') : ''}</div></div>`;
      case 'assist': return `<div class="prompt assist"><p><b>Manual step — ${h(m.source.def.name)}</b>${m.player !== me ? ` <small>(${h(m.player.name)}'s card)</small>` : ''}</p><p class="ot">${h(m.texts.join(' '))}</p><p><small>Use the card menus or Tools to apply it, then tap Done.</small></p><div class="btns">${btn('tools', 'Tools', 'ghost')}${btn('done', 'Done', 'go')}</div></div>`;
      default: return '';
    }
  }

  render() {
    const g = this.game; const me = this.me;
    if (!me) return;
    const opps = g.players.filter((p) => p !== me);
    const acts = this._acts = this.currentActs();
    const phaseBar = PHASES.filter((p) => !['untap', 'cleanup'].includes(p)).map((p) => `<span class="${g.phase === p ? 'on' : ''}">${PHASE_LABEL[p]}</span>`).join('');
    const stack = g.stack.length ? `<div class="stack"><span class="lbl">Stack</span>${[...g.stack].reverse().map((s) => `<div class="stack-item ${this.mode?.kind === 'target' && this.mode.cands.some((t) => t.kind === 'spell' && t.item === s) ? 'cand' : ''}" data-stack="${s.id}">${this.cardHtml(s.card, { mini: true })}<span>${h(s.card.def.name)}<small>${h(s.controller.name)}</small></span></div>`).join('')}</div>` : '';
    const pool = me.pool.length ? `<span class="pool">${me.pool.map((c) => `<b class="ms ms-${c.toLowerCase()}">${c}</b>`).join('')}</span>` : '';
    const hand = me.hand.map((c) => this.cardHtml(c, {})).join('');
    const lastLog = g.logLines.slice(-3).map((l) => `<div class="${l.cls || ''}">${h(l.msg)}</div>`).join('');
    this.root.innerHTML = `
      <div class="board">
        <div class="topbar">
          <button class="icon" data-ui="menu" aria-label="Menu">☰</button>
          <div class="phases">${phaseBar}</div>
          <button class="icon" data-ui="log" aria-label="Game log">≡</button>
        </div>
        <div class="opps">${opps.map((p) => this.seatHtml(p)).join('')}</div>
        <div class="mid">
          ${stack}
          ${this.promptHtml()}
          <div class="ticker" data-ui="log">${lastLog}</div>
        </div>
        ${this.seatHtml(me)}
        <div class="handbar">
          <div class="zones">
            <button class="zbtn" data-zone="graveyard">GY ${me.graveyard.length}</button>
            <button class="zbtn" data-zone="exile">Exile ${me.exile.length}</button>
            <button class="zbtn" data-zone="library">Lib ${me.library.length}</button>
            ${me.command.length ? `<span class="czlbl">Cmd</span>${me.command.map((c) => this.cardHtml(c, { mini: true, extra: `data-tax="${g.commanderTax(c)}"` })).join('')}` : ''}
            ${pool}
          </div>
          <div class="hand ${acts.length ? 'live' : ''}">${hand || '<span class="empty">Your hand is empty</span>'}</div>
        </div>
      </div>
      ${this.logOpen ? `<div class="logpanel"><header><b>Game log</b><button class="icon" data-ui="log">✕</button></header><div class="lines">${g.logLines.slice(-250).map((l) => `<div class="${l.cls || ''}">${h(l.msg)}</div>`).join('')}</div></div>` : ''}`;
    const lines = $('.logpanel .lines', this.root); if (lines) lines.scrollTop = lines.scrollHeight;
  }

  // ---------- input ----------
  onClick(e) {
    const t = e.target.closest('[data-ui],[data-card],[data-player],[data-def],[data-zone],[data-expand],[data-stack]');
    if (!t) return;
    const m = this.mode;
    if (t.dataset.ui) return this.onButton(t.dataset.ui);
    if (t.dataset.expand) { const id = t.dataset.expand; this.expanded.has(id) ? this.expanded.delete(id) : this.expanded.add(id); return this.render(); }
    if (t.dataset.def) { if (m?.kind === 'attack') { m.defender = this.game.players.find((p) => p.id === t.dataset.def); for (const k of m.sel.keys()) m.sel.set(k, m.defender); this.render(); } return; }
    if (t.dataset.zone) return this.zoneSheet(this.me, t.dataset.zone);
    if (t.dataset.stack) {
      const item = this.game.stack.find((s) => s.id === t.dataset.stack);
      if (m?.kind === 'target') { const c = m.cands.find((x) => x.kind === 'spell' && x.item === item); if (c) return this.pickTarget(c); }
      return this.cardSheet(item.card);
    }
    if (t.dataset.player) {
      const p = this.game.players.find((x) => x.id === t.dataset.player);
      if (m?.kind === 'target') { const c = m.cands.find((x) => x.kind === 'player' && x.player === p); if (c) return this.pickTarget(c); }
      if (m?.kind === 'attack' && p !== this.me && !p.lost) { m.defender = p; this.render(); return; }
      return this.playerSheet(p);
    }
    if (t.dataset.card) {
      const c = this.findCard(t.dataset.card);
      if (!c) return;
      if (m?.kind === 'target') { const cand = m.cands.find((x) => x.kind === 'perm' && x.perm === c); if (cand) return this.pickTarget(cand); }
      if (m?.kind === 'attack' && c.controller === this.me && c.zone === 'battlefield') {
        if (this.game.canAttack(c)) { m.sel.has(c) ? m.sel.delete(c) : m.sel.set(c, m.defender); return this.render(); }
      }
      if (m?.kind === 'block' && c.zone === 'battlefield') {
        if (c.controller === this.me && this.game.isCreature(c) && !c.tapped) { m.picked = m.picked === c ? null : c; return this.render(); }
        const atk = m.attackers.find((a) => a.attacker === c);
        if (atk && m.picked) {
          if (!this.game.canBlock(m.picked, c)) { toast(`${m.picked.def.name} can't block ${c.def.name}.`); return; }
          m.assign.set(m.picked, c); m.picked = null; return this.render();
        }
      }
      return this.cardSheet(c);
    }
  }

  pickTarget(cand) {
    const m = this.mode;
    const i = m.picked.indexOf(cand);
    if (i >= 0) m.picked.splice(i, 1); else if (m.picked.length < m.count) m.picked.push(cand);
    if (m.count === 1 && !m.upTo && m.picked.length === 1) { const r = m.resolve; this.mode = null; r(m.picked); }
    this.render();
  }

  onButton(id) {
    const m = this.mode; const g = this.game;
    const done = (v) => { const r = m.resolve; this.mode = null; this.render(); r(v); };
    switch (id) {
      case 'menu': return this.menuSheet();
      case 'log': this.logOpen = !this.logOpen; return this.render();
      case 'tools': return this.toolsSheet();
      case 'gameover': return this.gameOver(g.winner);
      case 'pass': if (m) done({ type: 'pass' }); return;
      case 'endturn': this.human.skipToEnd = g.turn; if (m) done({ type: 'pass' }); return;
      case 'attack': if (m) done([...m.sel].map(([attacker, defender]) => ({ attacker, defender }))); return;
      case 'attackall': if (m) { for (const c of this.me.battlefield) if (g.canAttack(c)) m.sel.set(c, m.defender); this.render(); } return;
      case 'noattack': if (m) done([]); return;
      case 'block': if (m) done([...m.assign].map(([blocker, attacker]) => ({ blocker, attacker }))); return;
      case 'clearblocks': if (m) { m.assign.clear(); m.picked = null; this.render(); } return;
      case 'cancel': if (m) done([]); return;
      case 'confirm': if (m) done(m.picked); return;
      case 'done': if (m) done(true); return;
    }
  }

  // ---------- sheets ----------
  cardSheet(c) {
    const g = this.game; const d = c.def; const me = this.me;
    const acts = this.currentActs().filter((a) => (a.card || a.perm) === c);
    const mine = c.owner === me || c.controller === me;
    const src = c.zone === 'battlefield' && c.controller === me ? manaSources(g, me).find((s) => s.perm === c) : null;
    const big = d.image?.normal;
    const zones = ['hand', 'battlefield', 'graveyard', 'exile', 'library', 'library-bottom', ...(c.isCommander ? ['command'] : [])].filter((z) => z !== c.zone);
    const kw = c.zone === 'battlefield' ? [...g.keywords(c)].filter((k) => !['pacified', 'cantblock'].includes(k)) : [];
    const s = sheet(`
      <div class="cardsheet">
        ${big ? `<img class="big" src="${h(big)}" alt="${h(d.name)}">` : ''}
        <div class="info">
          <h3>${h(d.name)} <span class="cost">${manaSymbols(d.manaCostStr)}</span></h3>
          <p class="type">${h(d.typeLine)}${c.zone === 'battlefield' && g.isCreature(c) ? ` · <b>${g.power(c)}/${g.toughness(c)}</b>${c.damage ? ` (${c.damage} damage)` : ''}` : ''}</p>
          ${kw.length ? `<p class="kw">${kw.map(h).join(' · ')}</p>` : ''}
          <p class="oracle">${h(d.oracle).replace(/\n/g, '<br>')}</p>
          ${c.zone === 'command' ? `<p class="kw">Commander tax: +${g.commanderTax(c)}</p>` : ''}
          ${d.unhandledStatic?.length ? `<p class="warnline">Not automated: ${h(d.unhandledStatic.join(' ').slice(0, 220))}</p>` : ''}
        </div>
        ${acts.length ? `<div class="acts">${acts.map((a, i) => `<button class="btn go" data-a="${i}">${h(a.label)}</button>`).join('')}</div>` : ''}
        ${src && !c.tapped ? `<div class="acts">${[...new Set(src.units.flat())].map((col) => `<button class="btn ghost" data-mana="${col}">Tap for <b class="ms ms-${col.toLowerCase()}">${col}</b></button>`).join('')}</div>` : ''}
        ${mine || c.zone === 'battlefield' ? `<details class="manual"><summary>Manual adjustments</summary>
          <div class="grid">
            ${c.zone === 'battlefield' ? `<button class="btn ghost" data-t="tap">${c.tapped ? 'Untap' : 'Tap'}</button>
            <button class="btn ghost" data-t="p1p1+">+1/+1 counter</button><button class="btn ghost" data-t="p1p1-">Remove +1/+1</button>
            <button class="btn ghost" data-t="m1m1+">−1/−1 counter</button><button class="btn ghost" data-t="dmg+">1 damage</button>
            ${d.types.includes('planeswalker') ? '<button class="btn ghost" data-t="loyalty+">+1 loyalty</button><button class="btn ghost" data-t="loyalty-">−1 loyalty</button>' : ''}
            <button class="btn ghost" data-t="steal">${c.controller === me ? 'Give to opponent' : 'Gain control'}</button>` : ''}
            ${zones.map((z) => `<button class="btn ghost" data-move="${z}">→ ${z === 'library-bottom' ? 'Library bottom' : z === 'library' ? 'Library top' : ZONE_LABEL[z]}</button>`).join('')}
          </div></details>` : ''}
      </div>`, { tall: true });
    s.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a != null) { const a = acts[+b.dataset.a]; s.close(); const m = this.mode; if (m && (m.kind === 'main' || m.kind === 'instant')) { this.mode = null; this.render(); m.resolve(a); } return; }
      if (b.dataset.mana) { await tapForMana(g, me, c, b.dataset.mana); s.close(); this.render(); return; }
      if (b.dataset.move) { s.close(); await g.manualMove(c, b.dataset.move); g.log(`(Manual) ${d.name} → ${b.dataset.move}.`); this.render(); return; }
      const t = b.dataset.t;
      if (!t) return;
      if (t === 'tap') c.tapped = !c.tapped;
      else if (t === 'dmg+') { c.damage++; await g.checkSBA(); }
      else if (t === 'steal') {
        const to = c.controller === me ? (g.opponents(me)[0]) : me;
        const opps = g.opponents(me);
        if (c.controller === me && opps.length > 1) { s.close(); const pick = await this.human.pickPlayer('Give control to…', opps); if (!pick) return; this.moveControl(c, pick); return; }
        this.moveControl(c, to);
      } else { const k = t.replace(/[+-]$/, ''); g.adjustCounter(c, k, t.endsWith('+') ? 1 : -1); await g.checkSBA(); }
      s.close(); this.render();
    });
  }

  moveControl(c, to) {
    const g = this.game;
    g.remove(c); c.controller = to; c.zoneOwner = to; to.battlefield.push(c); c.sick = true;
    g.log(`(Manual) ${to.name} gains control of ${c.def.name}.`); this.render();
  }

  zoneSheet(p, zone) {
    const list = p[zone];
    const shown = zone === 'library' ? [] : [...list].reverse();
    const s = sheet(`<h3>${h(p.name)} — ${ZONE_LABEL[zone]} (${list.length})</h3>
      ${zone === 'library' ? `<div class="acts"><button class="btn ghost" data-l="draw">Draw a card</button><button class="btn ghost" data-l="shuffle">Shuffle</button><button class="btn ghost" data-l="search">Search (move a card)</button><button class="btn ghost" data-l="mill">Mill 1</button><button class="btn ghost" data-l="top">Look at top 3</button></div>` : ''}
      <div class="cardgrid">${shown.map((c) => this.cardHtml(c, { mini: true })).join('') || (zone === 'library' ? '' : '<p class="empty">Empty</p>')}</div>`, { tall: true });
    s.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-l]');
      const cardEl = e.target.closest('[data-card]');
      const g = this.game;
      if (cardEl) { const c = this.findCard(cardEl.dataset.card); s.close(); if (c) this.cardSheet(c); return; }
      if (!b) return;
      s.close();
      if (b.dataset.l === 'draw') { await g.draw(p, 1); g.log(`(Manual) ${p.name} draws a card.`); }
      if (b.dataset.l === 'shuffle') { g.shuffleLibrary(p); g.log(`(Manual) ${p.name} shuffles.`); }
      if (b.dataset.l === 'mill' && p.library.length) { await g.moveCard(p.library[p.library.length - 1], 'graveyard'); }
      if (b.dataset.l === 'search' || b.dataset.l === 'top') {
        const cards = b.dataset.l === 'top' ? p.library.slice(-3).reverse() : [...p.library].sort((a, b2) => a.def.name.localeCompare(b2.def.name));
        const picked = await this.human.chooseCards(g, p, { title: b.dataset.l === 'top' ? 'Top of library (tap one to manage it)' : 'Choose a card to manage', cards, min: 0, max: 1 });
        if (picked[0]) this.cardSheet(picked[0]);
        if (b.dataset.l === 'search') g.shuffleLibrary(p);
      }
      this.render();
    });
  }

  playerSheet(p) {
    const g = this.game;
    const cmd = Object.entries(p.commanderDamage).map(([id, n]) => { const c = this.findCard(id); return `<li>${h(c?.def.name || 'Commander')} (${h(c?.owner.name || '')}): <b>${n}</b>/21</li>`; }).join('');
    const s = sheet(`<h3>${h(p.name)}</h3>
      <p>${p.isAI ? `AI · ${h(p.deckName)} · ${h(p.ctrl.difficulty)}` : 'You'}</p>
      <div class="lifeadj"><button class="btn ghost" data-d="-5">−5</button><button class="btn ghost" data-d="-1">−1</button><span class="life big">${p.life}</span><button class="btn ghost" data-d="1">+1</button><button class="btn ghost" data-d="5">+5</button></div>
      <div class="acts"><button class="btn ghost" data-pz="poison">+1 poison</button><button class="btn ghost" data-z="graveyard">Graveyard (${p.graveyard.length})</button><button class="btn ghost" data-z="exile">Exile (${p.exile.length})</button>${p === this.me ? '<button class="btn ghost" data-z="library">Library</button>' : ''}</div>
      ${cmd ? `<h4>Commander damage taken</h4><ul>${cmd}</ul>` : ''}`);
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.d) { g.adjustLife(p, +b.dataset.d); s.el.querySelector('.life').textContent = p.life; g.checkSBA(); }
      if (b.dataset.pz) { p.poison++; g.log(`(Manual) ${p.name} gets a poison counter.`); g.checkSBA(); s.close(); }
      if (b.dataset.z) { s.close(); this.zoneSheet(p, b.dataset.z); }
    });
  }

  toolsSheet() {
    const g = this.game; const me = this.me;
    const s = sheet(`<h3>Tools</h3>
      <div class="acts">
        <button class="btn ghost" data-k="draw">Draw a card</button>
        <button class="btn ghost" data-k="untap">Untap all mine</button>
        <button class="btn ghost" data-k="search">Search my library</button>
        <button class="btn ghost" data-k="shuffle">Shuffle my library</button>
        <button class="btn ghost" data-k="gy">My graveyard</button>
        <button class="btn ghost" data-k="mana">Add mana to pool</button>
      </div>
      <h4>Create token</h4>
      <form class="tokform"><input name="name" placeholder="Name (e.g. Beast)" value="Beast"><input name="pt" placeholder="P/T" value="3/3" size="4"><input name="n" type="number" min="1" max="20" value="1"><select name="who">${g.alive.map((p) => `<option value="${p.id}">${h(p.name)}</option>`).join('')}</select><input name="kw" placeholder="Keywords (flying, trample)"><button class="btn go">Create</button></form>
      <p class="hint">For anything else, tap a card or a player to move it, add counters, or change life totals.</p>`);
    s.el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const [pw, tg] = String(f.get('pt')).split('/');
      const pl = g.players.find((p) => p.id === f.get('who'));
      const kw = String(f.get('kw') || '').toLowerCase().split(/,\s*/).filter(Boolean);
      for (let i = 0; i < (+f.get('n') || 1); i++) await g.createToken(pl, { name: String(f.get('name') || 'Token'), p: pw || '1', t: tg || '1', colors: [], keywords: kw });
      g.log(`(Manual) ${pl.name} creates ${f.get('n')} ${f.get('name')} token(s).`);
      s.close(); this.render();
    });
    s.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      s.close();
      const k = b.dataset.k;
      if (k === 'draw') { await g.draw(me, 1); g.log('(Manual) You draw a card.'); }
      if (k === 'untap') me.battlefield.forEach((c) => (c.tapped = false));
      if (k === 'search') this.zoneSheet(me, 'library');
      if (k === 'shuffle') g.shuffleLibrary(me);
      if (k === 'gy') this.zoneSheet(me, 'graveyard');
      if (k === 'mana') { const c = await this.human.chooseColor(g, me, ['W', 'U', 'B', 'R', 'G', 'C']); me.pool.push(c); }
      this.render();
    });
  }

  menuSheet() {
    const s = sheet(`<h3>Game</h3><div class="acts col">
      <button class="btn ghost" data-k="tools">Tools</button>
      <button class="btn ghost" data-k="log">Game log</button>
      <button class="btn ghost" data-k="speed">AI speed: ${this.settings.aiSpeed < 300 ? 'Fast' : this.settings.aiSpeed < 900 ? 'Normal' : 'Slow'}</button>
      <button class="btn ghost" data-k="concede">Concede</button>
      <button class="btn ghost" data-k="exit">Leave game</button></div>`);
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      s.close();
      const k = b.dataset.k;
      if (k === 'tools') this.toolsSheet();
      if (k === 'log') { this.logOpen = true; this.render(); }
      if (k === 'speed') { this.settings.aiSpeed = this.settings.aiSpeed < 300 ? 650 : this.settings.aiSpeed < 900 ? 1200 : 150; toast('AI speed changed'); }
      if (k === 'concede') { this.game.eliminate(this.me, 'conceded').then(() => this.game.checkSBA()); }
      if (k === 'exit') { this.game.over = true; this.onExit(); }
    });
  }

  gameOver(w) {
    this.render();
    const g = this.game;
    const rows = g.players.map((p) => `<li><b>${h(p.name)}</b> — ${p.lost ? h(p.lostReason) : p === w ? 'winner' : `${p.life} life`}</li>`).join('');
    const s = sheet(`<h3>${w ? (w === this.me ? 'You win! 🏆' : `${h(w.name)} wins`) : 'Game over'}</h3>
      <p>${Math.max(...g.players.map((p) => p.turnsTaken || 0))} rounds</p><ul>${rows}</ul>
      <div class="acts"><button class="btn go" data-k="again">Rematch</button><button class="btn ghost" data-k="home">Home</button><button class="btn ghost" data-k="stay">Look at the board</button></div>`, { dismissable: false });
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      s.close();
      if (b.dataset.k === 'again') this.onRematch();
      if (b.dataset.k === 'home') this.onExit();
    });
  }
}

// ---------- Human controller ----------
export class HumanController {
  constructor(view) { this.view = view; this.skipToEnd = -1; this.difficulty = 'human'; }
  get g() { return this.view.game; }
  ask(mode) { return new Promise((resolve) => this.view.setMode({ ...mode, resolve })); }

  async keepHand(g, pl, hand, n) {
    return new Promise((resolve) => {
      const s = sheet(`<h3>Opening hand${n ? ` (mulligan ${n})` : ''}</h3>
        <div class="cardgrid hand7">${hand.map((c) => this.view.cardHtml(c)).join('')}</div>
        <p class="hint">${n ? `If you keep, you'll put ${Math.max(0, n - (g.players.length > 2 ? 1 : 0))} card(s) on the bottom.` : 'Your first mulligan is free.'}</p>
        <div class="acts"><button class="btn ghost" data-k="mull">Mulligan</button><button class="btn go" data-k="keep">Keep ${hand.length}</button></div>`, { dismissable: false, tall: true });
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; s.close(); resolve(b.dataset.k === 'keep'); });
    });
  }

  async chooseCards(g, pl, { title, cards, min = 0, max = 1 }) {
    if (!cards.length) return [];
    return new Promise((resolve) => {
      const picked = new Set();
      const s = sheet(`<h3>${h(title)}</h3><p class="hint">${min === max ? `Choose ${min}` : `Choose ${min ? min + '–' : 'up to '}${max}`}</p>
        <div class="cardgrid pick">${cards.map((c) => this.view.cardHtml(c)).join('')}</div>
        <div class="acts"><button class="btn go" data-k="ok">Confirm</button></div>`, { dismissable: false, tall: true });
      const upd = () => { s.el.querySelectorAll('[data-card]').forEach((el) => el.classList.toggle('picked', [...picked].some((c) => c.id === el.dataset.card))); const ok = s.el.querySelector('[data-k=ok]'); ok.disabled = picked.size < min; ok.textContent = `Confirm (${picked.size})`; };
      s.el.addEventListener('click', (e) => {
        const cEl = e.target.closest('[data-card]');
        if (cEl) { const c = cards.find((x) => x.id === cEl.dataset.card); if (picked.has(c)) picked.delete(c); else if (picked.size < max) picked.add(c); else if (max === 1) { picked.clear(); picked.add(c); } upd(); return; }
        if (e.target.closest('[data-k=ok]') && picked.size >= min) { s.close(); resolve([...picked]); }
      });
      upd();
    });
  }

  async pickPlayer(title, players) {
    return new Promise((resolve) => {
      const s = sheet(`<h3>${h(title)}</h3><div class="acts col">${players.map((p) => `<button class="btn ghost" data-p="${p.id}">${h(p.name)}</button>`).join('')}</div>`, { onClose: () => resolve(null) });
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (!b) return; resolve(players.find((p) => p.id === b.dataset.p)); s.close(); });
    });
  }

  async mainAction(g, pl, acts) {
    if (this.skipToEnd === g.turn) return { type: 'pass' };
    return this.ask({ kind: 'main' });
  }

  async instantAction(g, pl, acts, when) {
    if (!this.view.settings.stopForInstants || this.skipToEnd === g.turn && g.activePlayer() === pl) return { type: 'pass' };
    const usable = acts.filter((a) => a.type === 'cast' || a.type === 'activate');
    if (!usable.length) return { type: 'pass' };
    const who = g.activePlayer();
    const msg = when === 'combat' ? 'Combat: cast an instant or use an ability before damage?' : who === pl ? 'End of your turn: anything else?' : `End of ${who.name}'s turn: cast an instant?`;
    return this.ask({ kind: 'instant', msg });
  }

  async respond(g, pl, acts, top) {
    if (!this.view.settings.stopForInstants) return { type: 'pass' };
    if (!acts.some((a) => a.type === 'cast')) return { type: 'pass' };
    return this.ask({ kind: 'instant', msg: `${top.controller.name} casts ${top.card.def.name}${g.describeTargets(top.chosen?.targets)}. Respond?` });
  }

  async declareAttackers(g, pl) {
    if (this.skipToEnd === g.turn) return [];
    if (!pl.battlefield.some((c) => g.canAttack(c))) return [];
    const opps = g.opponents(pl);
    return this.ask({ kind: 'attack', sel: new Map(), defender: opps[0] });
  }

  async declareBlockers(g, pl, attackers) {
    if (!pl.battlefield.some((c) => g.isCreature(c) && !c.tapped && attackers.some((a) => g.canBlock(c, a.attacker)))) {
      await sleep(this.view.settings.aiSpeed);
      return [];
    }
    const assign = new Map();
    return this.ask({ kind: 'block', attackers, assign, picked: null, assignTo: (att) => [...assign].filter(([, a]) => a === att).map(([b]) => b) });
  }

  async chooseTargets(g, pl, spec, cands, effect, source) {
    const count = Math.min(spec.count || 1, cands.length);
    const what = effect?.type === 'equip' ? 'creature to equip' : effect?.type === 'aura' ? 'what to enchant' : effect?.type === 'counter' ? 'spell to counter' : effect?.type === 'fightMine' ? 'your creature' : 'target';
    return this.ask({ kind: 'target', cands, count, upTo: !!spec.upTo, picked: [], msg: `${source.def.name}: choose ${what}${count > 1 ? `s` : ''}` });
  }

  async chooseModes(g, pl, modes, pick, source) {
    return new Promise((resolve) => {
      const max = pick === -1 ? modes.length : pick; const sel = new Set();
      const s = sheet(`<h3>${h(source.def.name)}</h3><p class="hint">Choose ${pick === -1 ? 'one or more' : pick}</p><div class="acts col">${modes.map((m, i) => `<button class="btn ghost mode" data-m="${i}">${h(m.text)}</button>`).join('')}</div><div class="acts"><button class="btn go" data-k="ok">Confirm</button></div>`, { dismissable: false });
      s.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]');
        if (b) { const i = +b.dataset.m; if (sel.has(i)) sel.delete(i); else if (sel.size < max) sel.add(i); else if (max === 1) { sel.clear(); sel.add(i); } s.el.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('on', sel.has(+x.dataset.m))); if (max === 1) { s.close(); resolve([modes[i]]); } return; }
        if (e.target.closest('[data-k=ok]') && sel.size) { s.close(); resolve([...sel].map((i) => modes[i])); }
      });
    });
  }

  async chooseX(g, pl, card, max) {
    return new Promise((resolve) => {
      const s = sheet(`<h3>${h(card.def.name)}: choose X</h3><div class="xrow"><input type="range" min="0" max="${max}" value="${max}"><b>${max}</b></div><div class="acts"><button class="btn go">Cast with X = <span>${max}</span></button></div>`, { dismissable: false });
      const r = s.el.querySelector('input');
      r.addEventListener('input', () => { s.el.querySelector('.xrow b').textContent = r.value; s.el.querySelector('.btn span').textContent = r.value; });
      s.el.querySelector('.btn').addEventListener('click', () => { s.close(); resolve(+r.value); });
    });
  }

  async yesNo(g, pl, msg) {
    return new Promise((resolve) => {
      const s = sheet(`<p>${h(msg)}</p><div class="acts"><button class="btn ghost" data-v="0">No</button><button class="btn go" data-v="1">Yes</button></div>`, { dismissable: false });
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; s.close(); resolve(b.dataset.v === '1'); });
    });
  }

  async chooseColor(g, pl, colors) {
    return new Promise((resolve) => {
      const s = sheet(`<h3>Choose a colour</h3><div class="acts">${colors.map((c) => `<button class="btn ghost" data-c="${c}"><b class="ms ms-${c.toLowerCase()}">${c}</b></button>`).join('')}</div>`, { dismissable: false });
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; s.close(); resolve(b.dataset.c); });
    });
  }

  async commanderToCommandZone(g, card, zone) { return this.yesNo(g, card.owner, `Move ${card.def.name} to the command zone instead of the ${zone}?`); }

  async assist({ player, source, texts }) {
    if (player.isAI && this.view.settings.aiAssist === 'skip') return;
    await this.ask({ kind: 'assist', player, source, texts });
  }
}
