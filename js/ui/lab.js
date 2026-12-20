// Deck Lab: analysis, opening hands, batch testing against AI or a goldfish, and history for one deck.
import { analyzeDeck, handStats, TEMPLATE, roles } from '../analysis.js';
import { listHistory, addHistory, clearHistory, getReportCard, saveReportCard } from '../storage.js';
import { reportCard } from '../reportcard.js';
import { $, h, sheet, toast, pips, manaCost } from './dom.js';
import { shuffle } from '../util.js';
import { openHold } from './hold.js';
import { summarise } from '../sim.js';

const STALL_MS = 20000; // test worker silent this long = frozen: replace it and carry on from the next game
import { facesOf, FLIP_BADGE } from '../faces.js';

const COLOR_NAME = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
const pct = (x) => (x == null ? '—' : `${Math.round(x)}%`);
const num1 = (x) => (x == null ? '—' : x.toFixed(1));

export class DeckLab {
  // deps: { deck, defs, sfCards, settings, onBack, pickOpponents(cb), loadOpponent(o) -> {name, commanders, cards} (Scryfall data) }
  constructor(root, deps) {
    Object.assign(this, deps);
    this.root = root; this.tab = 'overview'; this.worker = null; this.running = null;
    this.analysis = analyzeDeck(this.defs.commanders, this.defs.cards);
    this.opps = [{ src: 'random' }, { src: 'random' }, { src: 'random' }];
    this.simMode = 'goldfish'; this.simGames = 25; this.simDiff = 'normal'; this.rcGames = 50;
    this.render();
  }
  destroy() { clearInterval(this.simDog); this.worker?.terminate(); this.worker = null; if (this.root.onclick === this.clickH) { this.root.onclick = null; this.root.onkeydown = null; } }

  render() {
    const a = this.analysis; const d = this.deck;
    const tabs = [['overview', 'Overview'], ['hands', 'Opening hands'], ['test', 'Test'], ['report', 'Report card'], ['history', 'History']];
    this.root.innerHTML = `<div class="screen lab">
      <header class="bar"><button class="icon" data-k="back" aria-label="Back">‹</button><h2>Deck Lab</h2><span></span></header>
      <div class="labhead">
        ${this.cmdHeadHtml()}
        <div><b>${h(d.title)}</b><span class="labcmds">${this.defs.commanders.map((c, i) => `<span class="labcmd" role="button" tabindex="0" data-cmdpeek data-hold ${this.cmdArt(c) ? `data-hold-for="labcmdimg${i}"` : `id="labcmdimg${i}" data-hold-name="${h(c.name)}"`}>${h(c.name)}${facesOf(c) ? FLIP_BADGE : ''}</span>`).join(' + ')}</span>${pips(a.ci)}
        <span class="chips2"><i>${a.count} cards</i><i title="Average mana value: how expensive your spells are">Avg cost ${a.avgMV.toFixed(2)}</i><i>Bracket ${a.bracket.bracket}</i></span></div>
      </div>
      <div class="seg tabs">${tabs.map(([k, l]) => `<button class="${this.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
      <div class="labbody">${this[`${this.tab}Html`]()}</div>
    </div>`;
    this.bind();
  }

  // v1.70: the commander(s) at the top open the card preview (tap or hold), with ⟲ for a double-faced card.
  cmdArt(c) { return this.settings.showArt !== false && c.image?.normal; }
  cmdHeadHtml() {
    const imgs = this.defs.commanders.map((c, i) => (this.cmdArt(c) ? `<img id="labcmdimg${i}" src="${h(c.image.normal)}" alt="${h(c.name)} — tap to see the card" role="button" tabindex="0" data-cmdpeek data-hold data-hold-name="${h(c.name)}" data-hold-img="${h(c.image.normal)}">` : '')).join('');
    return imgs ? `<span class="labcmdimgs">${imgs}</span>` : '';
  }

  // ---------- overview ----------
  overviewHtml() {
    const a = this.analysis;
    const max = Math.max(1, ...a.curve);
    const curve = `<div class="curve">${a.curve.map((n, i) => `<div class="col"><span class="n">${n || ''}</span><i style="height:${(100 * n) / max}%"></i><span class="mv">${i === 7 ? '7+' : i}</span></div>`).join('')}</div>`;
    const roleRows = Object.entries(TEMPLATE).map(([k, t]) => {
      const n = (a.byRole[k] || []).length;
      const st = n < t.min ? 'low' : n > t.max ? 'high' : 'ok';
      const range = t.max >= 99 ? (t.min ? `${t.min}+` : '—') : `${t.min}–${t.max}`;
      const meaning = { lands: 'Make mana every turn.', ramp: 'Extra mana early (mana rocks, land search) so you cast big things sooner.', draw: 'Extra cards so you don\'t run out of things to do.', removal: 'Deal with one problem card an opponent has.', wipes: 'Clear the whole board when you\'re behind.', counters: 'Stop a spell while it\'s being cast.', tutors: 'Search your deck for a specific card.' }[k] || '';
      const verdict = t.max >= 99 && !t.min ? '' : st === 'low' ? `Below the usual ${range} — consider adding a few.` : st === 'high' ? `More than the usual ${range} — you could trade some for other roles.` : 'In the usual range.';
      return `<details class="role ${st}"><summary><span>${t.label}</span><b>${n}</b><small>${range}</small><em>${t.max >= 99 && !t.min ? '' : st === 'low' ? 'Low' : st === 'high' ? 'High' : 'OK'}</em></summary><p class="hint">${meaning} ${verdict}</p><p>${(a.byRole[k] || []).map(h).join(' · ') || 'None'}</p></details>`;
    }).join('');
    const mana = a.colorRows.map((r) => `<div class="manarow"><span class="cn">${COLOR_NAME[r.color]}</span><div class="mbar"><i class="c-${r.color}" style="width:${Math.min(100, (100 * r.sources) / 40)}%"></i><b style="left:${Math.min(100, (100 * r.want) / 40)}%"></b></div><span class="mnum">${r.sources} sources<small>${r.pips} pips${r.heavy ? `, ${r.heavy} double` : ''} · aim ${r.want}+</small></span></div>`).join('');
    const b = a.bracket;
    return `
      <section class="panel"><h3>Mana curve <small>nonland cards by mana value</small></h3>${curve}
        <p class="hint">${Object.entries(a.types).map(([t, n]) => `${n} ${t === 'sorcery' && n > 1 ? 'sorceries' : n > 1 ? t + 's' : t}`).join(' · ')}</p></section>
      <section class="panel"><h3>Deck roles <small>tap a row to see the cards</small></h3>${roleRows}
        <p class="hint">Ranges are a common casual template (about 37 lands, 10 ramp, 10 draw, 10 removal, 2–4 wipes). Your commander's strategy may call for different numbers.</p></section>
      <section class="panel"><h3>Colour sources <small>lands and cheap mana rocks</small></h3><p class="hint">"Pips" are the coloured symbols in your costs. More pips of a colour means you need more cards that make it.</p>${mana || '<p class="hint">Colourless deck.</p>'}
        <p class="hint">Rule of thumb for 99 cards: ~20 sources for a colour with several double-pip cards, ~16 for a main colour, ~10 for a light splash. The line marks the target.</p></section>
      <section class="panel"><h3>Bracket estimate: ${h(b.bracket)}</h3><p class="hint">Brackets are Commander power levels, from 1 (very casual) to 5 (competitive). "Game Changers" are an official list of especially strong cards.</p>
        <ul>${b.why.map((w) => `<li>${h(w)}</li>`).join('')}</ul>
        ${b.gameChangers.length ? `<p><b>Game Changers:</b> ${b.gameChangers.map(h).join(', ')}</p>` : ''}
        <p class="hint">${b.known ? 'Uses the official Game Changers list from Scryfall.' : 'Card data is still loading Game Changer info; reopen after the next card refresh.'} Brackets also depend on combos, speed and intent, so treat this as a starting point.</p></section>`;
  }

  // ---------- opening hands ----------
  handsHtml() {
    const s = this.hs;
    const hand = this.sample || this.newHand();
    const lands = hand.hand.filter((d) => d.isLand).length;
    return `
      <section class="panel"><h3>Sample hand <small>${hand.mull ? `mulligan ${hand.mull} · ` : ''}${lands} land${lands === 1 ? '' : 's'}</small></h3>
        <div class="cardgrid hand7 sample">${hand.hand.map((d) => this.cardImg(d)).join('')}</div>
        ${hand.drawn.length ? `<p class="hint">Draws: ${hand.drawn.map((d) => h(d.name)).join(', ')}</p>` : ''}
        <div class="acts"><button class="btn go" data-k="newhand">New hand</button><button class="btn ghost" data-k="mull">Mulligan</button><button class="btn ghost" data-k="drawone">Draw a card</button></div></section>
      <section class="panel"><h3>10,000 opening hands</h3>
        ${s ? `<div class="bignums"><div><b>${pct(s.keep7)}</b><span>keep 7 cards</span></div><div><b>${pct(s.commanderOnCurve)}</b><span>commander on curve</span></div><div><b>${pct(s.screw)}</b><span>stuck under 3 lands on turn 4</span></div></div>
          <h4>Lands in your opening hand</h4><div class="hbars">${s.landsIn7.map((v, i) => (v > 0.2 ? `<div><span>${i}</span><i style="width:${v}%"></i><b>${pct(v)}</b></div>` : '')).join('')}</div>
          <h4>Making every land drop</h4><div class="hbars">${Object.entries(s.landDrops).map(([t, v]) => `<div><span>T${t}</span><i style="width:${v}%"></i><b>${pct(v)}</b></div>`).join('')}</div>
          <p class="hint">London mulligan with a free first mulligan; keeps 2–5 landers. Cheap ramp counts toward casting your commander.</p>`
        : '<p class="hint">Simulates thousands of opening hands and early turns to show how consistent your mana is.</p><button class="btn go" data-k="handstats">Run 10,000 hands</button>'}</section>`;
  }
  newHand(mull = 0) {
    const lib = shuffle([...this.defs.cards]);
    this.sample = { hand: lib.slice(0, 7), lib: lib.slice(7), drawn: [], mull };
    return this.sample;
  }
  cardImg(d) {
    const img = this.settings.showArt !== false && d.image?.small;
    return `<div class="card">${img ? `<img src="${h(img)}" alt="${h(d.name)}" loading="lazy">` : `<div class="txt">${manaCost(d.manaCostStr)}<b>${h(d.name)}</b><small>${h(d.typeLine)}</small></div>`}</div>`;
  }

  // ---------- batch testing ----------
  testHtml() {
    const r = this.running; const res = this.result;
    const oppRows = this.opps.map((o, i) => `<div class="opprow" style="--seat:${['#4aa3df', '#c0504d', '#7cb36b'][i]}"><b>Opponent ${i + 1}</b><button class="btn ghost" data-opp="${i}">${h(o.label || 'Random precon')}</button></div>`).join('');
    return `
      <section class="panel"><h3>Test this deck</h3>
        <div class="seg">${[['goldfish', 'Goldfish'], ['ai', 'vs 3 AI decks']].map(([k, l]) => `<button class="${this.simMode === k ? 'on' : ''}" data-mode="${k}">${l}</button>`).join('')}</div>
        <p class="hint">${this.simMode === 'goldfish' ? 'Your deck plays alone against an empty board: how fast does it deal 40 damage, and when does it cast its commander?' : 'The AI pilots your deck against three opponents for many games, then shows win rate and which cards pulled their weight.'}</p>
        ${this.simMode === 'ai' ? `${oppRows}<label class="field">Opponent AI<div class="seg">${['easy', 'normal', 'hard'].map((d) => `<button class="${this.simDiff === d ? 'on' : ''}" data-diff="${d}">${d}</button>`).join('')}</div></label>` : ''}
        <label class="field">Games<div class="seg">${[10, 25, 50, 100].map((n) => `<button class="${this.simGames === n ? 'on' : ''}" data-games="${n}">${n}</button>`).join('')}</div></label>
        ${r && r.kind === 'report' ? '<p class="hint">A report card is being made. See the Report card tab.</p>' : r ? `<div class="progress"><i style="width:${(100 * r.done) / r.total}%"></i></div><p class="hint">Game ${r.done} of ${r.total}${r.msg ? ' · ' + h(r.msg) : ''}</p><button class="btn ghost" data-k="stop">Stop</button>` : '<button class="btn go big" data-k="run">Run games</button>'}
        <p class="hint">Your deck is played by the hard AI, so results reflect the deck plus the AI's skill. Text the engine can't automate is skipped in these test games.</p>
      </section>
      ${res ? this.resultHtml(res) : ''}`;
  }

  resultHtml(s) {
    const cards = (list, f) => `<ul class="cardlines">${list.map((c) => `<li data-hold data-hold-name="${h(c.name)}"><span>${h(c.name)}</span><small>${f(c)}</small></li>`).join('') || '<li><span class="hint">Not enough games yet</span></li>'}</ul>`;
    const hist = s.goldfish ? (() => { const ks = Object.keys(s.killHist).map(Number).sort((a, b) => a - b); const mx = Math.max(1, ...Object.values(s.killHist)); return `<h4>Kill turn</h4><div class="curve small">${ks.map((k) => `<div class="col"><span class="n">${s.killHist[k]}</span><i style="height:${(100 * s.killHist[k]) / mx}%"></i><span class="mv">${k}</span></div>`).join('')}</div>`; })() : '';
    return `<section class="panel"><h3>Results <small>${s.games} games</small></h3>
      <div class="bignums">${s.goldfish
        ? `<div><b>${num1(s.avgKillRound)}</b><span>average kill turn</span></div><div><b>${pct(s.cmdrCastRate)}</b><span>cast commander</span></div><div><b>${num1(s.avgCmdrRound)}</b><span>avg commander turn</span></div>`
        : `<div><b>${pct(s.winRate)}</b><span>win rate (4-player)</span></div><div><b>${num1(s.avgPlace)}</b><span>average finish</span></div><div><b>${num1(s.avgWinRound)}</b><span>avg winning round</span></div>`}</div>
      ${hist}
      ${s.goldfish && s.noKill ? `<p class="warnline">${s.noKill} game(s) didn't finish within 20 turns.</p>` : ''}
      <div class="bignums small"><div><b>${pct(s.screwRate)}</b><span>under 3 lands on turn 4</span></div><div><b>${pct(s.floodRate)}</b><span>9+ lands by turn 7</span></div>${s.goldfish ? '' : `<div><b>${num1(s.avgCmdrRound)}</b><span>avg commander turn</span></div>`}</div>
      ${s.goldfish ? '' : `<h4>Cards that showed up in wins</h4>${cards(s.bestCards, (c) => `won ${Math.round(c.rate * 100)}% of ${c.games} games it was cast`)}`}
      <h4>Most-cast cards</h4>${cards(s.mostCast.slice(0, 8), (c) => `cast in ${c.games} of ${s.games} games`)}
      <h4>Often stuck in hand at the end</h4>${cards(s.deadCards, (c) => `${c.games} games`)}
      ${s.errors.length ? `<p class="warnline">${s.errors.length} game(s) froze or hit an engine error and were skipped. They aren't counted in these numbers.</p>` : ''}
    </section>`;
  }

  runTest(kind = 'test') {
    if (this.running) return;
    const report = kind === 'report';
    const total = report ? this.rcGames : this.simGames; const goldfish = !report && this.simMode === 'goldfish';
    this.running = { done: 0, total, kind, msg: goldfish ? '' : 'loading opponents…' };
    if (!report) this.result = null; this.render();
    const start = async () => {
      const decks = [{ name: this.deck.title, commanders: this.sfCards.commanders, cards: this.sfCards.cards }];
      if (!goldfish) {
        for (const o of this.opps) {
          try { decks.push(await this.loadOpponent(o)); } catch (e) { toast(e.message, 5000); this.running = null; this.render(); return; }
        }
      }
      this.running.msg = '';
      const opts = { games: total, goldfish, difficulty: this.simDiff, seed: Date.now() % 1e6, mulligan: this.settings.mulligan, rotatePersonality: report };
      const finish = (summary) => {
        if (report) {
          this.running = null;
          const card = reportCard(summary.results, this.deckInfo());
          if (card.games) { saveReportCard(this.deck.id, { ...card, difficulty: this.simDiff, opponents: decks.slice(1).map((d) => d.name) }); toast('Report card ready'); }
          else toast('No games finished, so there is no report card.', 5000);
          return this.render();
        }
        this.running = null; this.result = summary; this.render();
        addHistory({ deckId: this.deck.id, kind: goldfish ? 'goldfish' : 'sim', games: summary.games, winRate: summary.winRate, avgKillRound: summary.avgKillRound, avgPlace: summary.avgPlace, opponents: goldfish ? [] : decks.slice(1).map((d) => d.name) });
      };
      // Failsafe (v1.118): the page keeps every game's result as it arrives and watches the worker's heartbeat. If
      // the worker goes quiet for STALL_MS (a game frozen hard enough that it can't stop itself), the worker is
      // replaced and the batch carries on from the next game, keeping everything played so far.
      const results = []; let restarts = 0;
      const launch = (startAt) => {
        let w;
        try { w = new Worker(new URL('../simworker.js', import.meta.url), { type: 'module' }); } catch { return this.runInline(decks, opts, finish); }
        this.worker = w; let lastBeat = Date.now();
        const end = () => { clearInterval(this.simDog); this.simDog = null; w.terminate(); if (this.worker === w) this.worker = null; };
        this.simDog = setInterval(() => {
          if (this.worker !== w) return end();
          if (Date.now() - lastBeat < STALL_MS) return;
          end();
          const i = results.length;
          results.push({ i, error: `Game ${i + 1} got stuck and was skipped`, cast: [], stuck: [], lands: [] });
          if (this.running) { this.running.done = i + 1; this.updateProgress(); }
          if (this.stopFlag || i + 1 >= total || ++restarts > 10) return finish(summarise(results.filter(Boolean), opts));
          launch(i + 1);
        }, 2000);
        w.onmessage = (e) => {
          const m = e.data; lastBeat = Date.now();
          if (m.type === 'game') { results[m.i] = m.r; if (this.running) { this.running.done = m.i + 1; this.updateProgress(); } }
          if (m.type === 'done') { end(); finish(summarise(results.filter(Boolean), opts)); }
          if (m.type === 'error') { end(); this.running = null; toast('Test failed: ' + m.message, 6000); this.render(); }
        };
        w.onerror = (e) => { e.preventDefault?.(); end(); if (!results.length) this.runInline(decks, opts, finish); else finish(summarise(results.filter(Boolean), opts)); };
        w.postMessage({ type: 'run', decks, opts: { ...opts, startAt } });
      };
      this.stopFlag = false;
      launch(0);
    };
    start();
  }
  async runInline(decks, opts, finish) {
    // Fallback for browsers without module workers: run on the page, yielding between games.
    const { runBatch } = await import('../sim.js');
    this.stopFlag = false;
    const s = await runBatch(decks, { ...opts, shouldStop: () => this.stopFlag, onGame: (r, i) => { if (this.running) { this.running.done = i + 1; this.updateProgress(); } } });
    finish(s);
  }
  updateProgress() {
    const bar = $('.progress i', this.root); const t = $('.progress + .hint', this.root);
    if (bar) bar.style.width = `${(100 * this.running.done) / this.running.total}%`;
    if (t) t.textContent = `Game ${this.running.done} of ${this.running.total}`;
  }

  // ---------- Deck Report Card (v1.134) ----------
  deckInfo() {
    return { cards: this.defs.cards.map((d) => ({ name: d.name, land: d.types.includes('land') })), commanders: this.defs.commanders.map((d) => ({ name: d.name, cmc: d.cmc || 0 })) };
  }
  reportHtml() {
    const r = this.running; const rc = getReportCard(this.deck.id);
    const badge = (g) => `<b class="grade g${g || 'none'}">${g || '–'}</b>`;
    const fmt = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const busy = r ? `<div class="progress"><i style="width:${(100 * r.done) / r.total}%"></i></div><p class="hint">Game ${r.done} of ${r.total}${r.msg ? ' · ' + h(r.msg) : ''}</p><button class="btn ghost" data-k="stop">Cancel</button>` : '';
    const setup = `<section class="panel"><h3>Deck report card</h3>
      <p class="hint">The AI plays your deck in many 4-player games, then grades its mana, commander, dead cards and win rate. The three opponents are the ones picked on the Test tab (random precons unless you chose), at the ${h(this.simDiff)} AI level, and they take turns being each AI personality: Balanced, Aggro, Control and Politician.</p>
      <label class="field">Games<div class="seg">${[50, 100].map((n) => `<button class="${this.rcGames === n ? 'on' : ''}" data-rcgames="${n}">${n}</button>`).join('')}</div></label>
      ${busy || `<button class="btn go big" data-k="report">${rc ? 'Make a new report card' : 'Make report card'}</button><p class="hint">Takes a few minutes. You can keep using your phone; the games run in the background.</p>`}
    </section>`;
    if (!rc) return setup;
    const row = (x) => `<div class="rcrow">${badge(x.grade)}<div><b>${h(x.label)}</b><small>${h(x.value)}</small><p class="tip">${h(x.tip)}</p>${x.key === 'wins' ? `<ul class="cardlines">${x.perPersonality.map((p) => `<li><span>vs ${h(p.label)}</span><small>${p.wins}/${p.games} won${p.grade ? ' · ' + p.grade : ''}</small></li>`).join('')}</ul>` : ''}${x.key === 'dead' && x.dead.length ? `<ul class="cardlines">${x.dead.slice(0, 8).map((c) => `<li data-hold data-hold-name="${h(c.name)}"><span>${h(c.name)}</span><small>drawn in ${c.drawn} games, never cast</small></li>`).join('')}</ul>${x.neverDrawn.length ? `<p class="hint">Never drawn: ${h(x.neverDrawn.slice(0, 10).join(', '))}${x.neverDrawn.length > 10 ? ` and ${x.neverDrawn.length - 10} more` : ''}</p>` : ''}` : ''}</div></div>`;
    return `${setup}<section class="panel reportcard"><h3>Report card <small>${fmt(rc.date)} · ${rc.games} games</small></h3>
      <div class="rcrow overall">${badge(rc.overall)}<div><b>Overall</b><p class="tip">${h(rc.tip)}</p></div></div>
      ${rc.rows.map(row).join('')}
      ${rc.skipped ? `<p class="hint">${rc.skipped} game(s) froze and were skipped; they aren't counted.</p>` : ''}
      <p class="hint">How to read it: A is great, C is average, F needs work. Short on lands means 2 or fewer lands at the start of your 4th turn, or 2+ missed land drops in your first 5 turns. Flooded means 7+ lands and 2 or fewer spells in hand on turn 6. An even share of wins in a 4-player game is 25%.</p>
    </section>`;
  }

  // ---------- history ----------
  historyHtml() {
    const list = listHistory(this.deck.id);
    const games = list.filter((x) => x.kind === 'game');
    const w = games.filter((x) => x.won).length;
    const fmt = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `<section class="panel"><h3>Your games with this deck</h3>
      ${games.length ? `<div class="bignums"><div><b>${w}–${games.length - w}</b><span>wins–losses</span></div><div><b>${pct((100 * w) / games.length)}</b><span>win rate</span></div><div><b>${num1(games.reduce((s, x) => s + (x.rounds || 0), 0) / games.length)}</b><span>avg rounds</span></div></div>` : '<p class="hint">Games you finish with this deck show up here.</p>'}
      <ul class="hist">${list.map((x) => `<li><small>${fmt(x.date)}</small> ${x.kind === 'game' ? `<b class="${x.won ? 'ok' : 'warnline'}">${x.won ? 'Won' : x.place ? `${x.place}${['th', 'st', 'nd', 'rd'][x.place] || 'th'} place` : 'Lost'}</b> in ${x.rounds} rounds vs ${h((x.opponents || []).join(', '))}` : x.kind === 'goldfish' ? `Goldfish ×${x.games}: kills on turn ${num1(x.avgKillRound)}` : `Test ×${x.games}: ${pct(x.winRate)} wins vs ${h((x.opponents || []).join(', '))}`}</li>`).join('')}</ul>
      ${list.length ? '<button class="btn ghost danger" data-k="clearhist">Clear history</button>' : ''}</section>`;
  }

  bind() {
    this.root.onkeydown = (e) => { const pk = (e.key === 'Enter' || e.key === ' ') && e.target.closest?.('[data-cmdpeek]'); if (pk) { e.preventDefault(); openHold(pk); } };
    this.root.onclick = this.clickH = (e) => {
      const pk = e.target.closest('[data-cmdpeek]'); if (pk) return openHold(pk);
      const b = e.target.closest('[data-k],[data-tab],[data-mode],[data-games],[data-diff],[data-opp],[data-rcgames]'); if (!b) return;
      const k = b.dataset.k;
      if (b.dataset.tab) { this.tab = b.dataset.tab; return this.render(); }
      if (b.dataset.mode) { this.simMode = b.dataset.mode; return this.render(); }
      if (b.dataset.games) { this.simGames = +b.dataset.games; return this.render(); }
      if (b.dataset.rcgames) { this.rcGames = +b.dataset.rcgames; return this.render(); }
      if (b.dataset.diff) { this.simDiff = b.dataset.diff; return this.render(); }
      if (b.dataset.opp) { const i = +b.dataset.opp; return this.pickOpponents((o) => { this.opps[i] = o; this.render(); }); }
      if (k === 'back') { this.destroy(); this.onBack(); }
      if (k === 'newhand') { this.newHand(); this.render(); }
      if (k === 'mull') { this.newHand((this.sample?.mull || 0) + 1); this.render(); }
      if (k === 'drawone') { const s = this.sample; if (s?.lib.length) { s.drawn.push(s.lib.shift()); this.render(); } }
      if (k === 'handstats') {
        const cmdrCmc = Math.max(...this.defs.commanders.map((c) => c.cmc), 3);
        b.disabled = true; b.textContent = 'Running…';
        setTimeout(() => { this.hs = handStats(this.defs.cards, { trials: 10000, commanderCmc: cmdrCmc, seed: Date.now() % 1e6 }); this.render(); }, 30);
      }
      if (k === 'run') this.runTest();
      if (k === 'report') this.runTest('report');
      if (k === 'stop') { this.stopFlag = true; this.worker?.postMessage({ type: 'stop' }); }
      if (k === 'clearhist') { clearHistory(this.deck.id); this.render(); }
    };
  }
}
