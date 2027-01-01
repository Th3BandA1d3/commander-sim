// Game screen: renders the table and implements the human player's controller.
// The engine awaits promises from HumanController; the UI resolves them from taps and buttons.
import { openDictionary, linkText, linkType } from './dictionary.js';
import { quickActions } from '../quick.js';
import { Game, PHASES, PHASE_LABEL, INF_LIFE, LOOP_CAP, ABILITY_TOKENS, kwLabel, kwName } from '../engine.js';
const lifeTxt = (n) => (n >= INF_LIFE ? '∞' : n);
import { manaSources, tapForMana, planWith, paySources, costLabel } from '../mana.js';
import { CREATURE_TYPES } from '../data/creature-types.js';
import { $, h, sheet, toast, manaSymbols, manaCost, sym } from './dom.js';
import { sleep } from '../util.js';
import { AIController } from '../ai.js';
import { snapshot, restoreInto, gameFromSnapshot, writeSave, clearSave, unstickSnapshot, writePvp, readPvp, clearPvp } from '../save.js';
import { addHistory, listHistory } from '../storage.js';
import { checkAchievements } from '../achievements.js';
import { activeHoliday, tableLook, myLook, cleanLook } from '../holidays.js';
import { winEffect } from './holifx.js';
import { roles } from '../analysis.js';
import { devOn, devUnlocked, recordFound, checkDevCode, cardOverride, APP_VERSION } from '../devfixes.js';
import { fixEditor, devUnlock, cardLab } from './devui.js';
import { reportIssue } from './report.js';
import { posterHtml, bountySheetHtml } from './bountyui.js'; // Bounty mode
import { planeHtml, planeSheetHtml } from './planeui.js'; // Planechase mode
import { schemeHtml, schemeSheetHtml, schemeRevealHtml } from './schemeui.js'; // Archenemy mode
import { archenemyOf } from '../archenemy.js';
import { sigReady } from '../oathbreaker.js'; // Oathbreaker mode
import { ser, deser, netSnapshot, applyNetSnapshot, boardRows, boardDiff, applyBoardDiff } from '../net.js';
import { parseAbilities, protoColor } from '../cards.js';
import { tokenById, rulings } from '../scryfall.js';
import * as fx from './fx.js';
import { HOLD_MS, showPreview, hidePreview, swallowClick } from './hold.js';
import { facesOf, faceIndex } from '../faces.js';
import { buildRecap } from '../recap.js';
import { PREDEFINED, ROLES, COMMON_CREATURES } from '../tokens.js';
import { markTutorialDone, nameIs } from '../tutorials.js';

export const SLEEVES = { gold: '#c9a23c', crimson: '#9b2f35', azure: '#2f6ea8', emerald: '#2f7a4f', onyx: '#2a2d33', violet: '#6a4a9c', pearl: '#d9d4c7' };
export const MATS = { felt: 'Felt', midnight: 'Midnight', ocean: 'Ocean', ember: 'Ember', arcane: 'Arcane', slate: 'Slate' };

const ZONE_LABEL = { hand: 'Hand', graveyard: 'Graveyard', exile: 'Exile', library: 'Library', command: 'Command zone', battlefield: 'Battlefield' };

const TOKEN_CACHE = new Map();
const STUCK_MS = 15000; // no engine activity for this long, with nothing for you to answer = probably stuck
// Is this sheet actually on screen? (v1.120)
const sheetShown = (w) => { const el = w.querySelector('.sheet'); if (!el) return false; const r = el.getBoundingClientRect(); return r.height > 0 && r.top < innerHeight - 24; };
const SCROLL_CLASSES = ['hand', 'opps', 'seat', 'mid', 'row', 'nonland', 'lands', 'cz'];
const scrollKey = (el) => [...el.classList].filter((c) => SCROLL_CLASSES.includes(c)).join('.');

// v1.194: one button of the grouped ☰ menu, and whether this device has a mouse (keyboard shortcuts are only offered there).
const menuBtn = (k, icon, label) => `<button class="gmb" data-k="${k}"><span aria-hidden="true">${icon}</span>${label}</button>`;
const hasKeyboard = () => typeof matchMedia !== 'function' || matchMedia('(hover: hover) and (pointer: fine)').matches;
// Slanted table: the camera angle of the whole-table view. The numbers behind each angle are in styles.css (.tilt).
export const TILTS = { flat: 'Flat', gentle: 'Gentle', steep: 'Steep' };
const tiltOf = (s) => (s?.tilt in TILTS ? s.tilt : 'flat');
const segRow = (label, data, cur, opts) => `<div class="gmrow"><span>${label}</span><div class="seg">${opts.map(([v, l]) => `<button class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}" data-${data}="${v}">${l}</button>`).join('')}</div></div>`;
const viewRows = (s) => segRow('Table slant', 'tilt', tiltOf(s), Object.entries(TILTS)) + segRow('Animations', 'anim', s.animations !== false ? 'on' : 'off', [['on', 'On'], ['off', 'Off']]);
export class GameView {
  constructor(root, { players, snapshot: snap, settings, deckId, onExit, onRematch, guide, watch, onWatchAgain, online, gauntlet, tutorial, bounties, planechase, archenemy, oathbreaker }) {
    this.tutorial = tutorial || null; this.tutWhy = false; // guided Learn tutorial (js/tutorial.js)
    this.gauntlet = gauntlet || null;
    this.online = online || null; // { role: 'host' | 'guest', link, ... } for a game between 2 to 4 phones
    this.guide = guide || null;
    // Watch mode: 2 to 4 AIs play while you spectate. mode 'paced' (auto, pausable) or 'step' (Next before every decision).
    this.watch = watch ? { mode: watch.mode || 'paced', speed: watch.speed || 900, showHands: watch.showHands !== false, paused: false, pending: null, next: null } : null;
    this.onWatchAgain = onWatchAgain;
    this.root = root; this.settings = settings; this.onRematch = onRematch; this.deckId = deckId; this.skipCards = new Set();
    this.onExit = () => { for (const l of this.netLinks()) { l.send({ t: 'bye' }); setTimeout(() => l.close(), 300); } this.destroy(); onExit(); };
    this.mode = null; this.logOpen = false; this.pending = false; this.expanded = new Set();
    this.zoom = null; // null: whole table; a player id: zoomed into that player's board
    this.anim = new Map(); this.fxPrev = null; this.rects = new Map(); this.htmlCache = new Map();
    fx.setFx(settings.animations !== false);
    this.undo = []; this.saveTimer = null; this.ptr = null; this.suppressClick = false;
    this.human = new HumanController(this);
    const io = {
      log: (msg, cls) => { this.beat(); if (cls === 'big' && !this.dead && / is out: | wins!|draw\./.test(msg || '')) toast(msg, 3200); if (!this.dead) this.chatter(msg || ''); this.queueRender(); },
      update: () => { this.beat(); this.queueRender(); },
      pace: async (pl) => { this.beat(); if (this.dead) await new Promise(() => {}); if (this.watch) { this.queueRender(); if (this.watch.mode === 'paced') await this.watchWait(this.watch.speed * 0.5); else await sleep(40); return; } if (pl?.isAI) { this.queueRender(); await sleep(this.settings.aiSpeed); } },
      assist: (info) => { if (info.player?.ctrl?.remote) return info.player.ctrl.assist(info); for (const t of info.texts || []) recordFound({ card: info.source?.def?.name, text: t, oracle: info.source?.def?.oracle, typeLine: info.source?.def?.typeLine, where: 'game' }); return this.human.assist(info); },
      noteUnhandled: (card, texts) => { for (const t of texts) recordFound({ card: card.def.name, text: t, oracle: card.def.oracle, typeLine: card.def.typeLine, where: 'game' }); },
      gameOver: (w) => { if (this.online) clearPvp(); else clearSave(); if (this.online?.role === 'host') this.toGuests((c) => ({ t: 'over', w: w ? w.index : null, snap: this.netSnap(c) })); this.gameOver(w); },
      checkpoint: (g) => this.autosave(g),
      fx: (type, data) => this.playFx(type, data),
      shuffled: (pl) => this.shuffleFx(pl),
      firstRoll: (info) => this.firstRoll(info),
      fetchToken: (id) => (TOKEN_CACHE.has(id) ? TOKEN_CACHE.get(id) : TOKEN_CACHE.set(id, tokenById(id).catch(() => null)).get(id)),
    };
    this.io = io;
    if (online?.role === 'guest') {
      // The guest's phone keeps a mirror of the host's game; it never runs the engine itself.
      this.defCache = new Map();
      this.game = new Game({ players: [], io, settings: online.snap.game.settings });
      applyNetSnapshot(this.game, online.snap, this.defCache);
      const idle = new AIController('normal'); this.game.players.forEach((p) => { p.ctrl = p.index === online.seat ? this.human : idle; });
    } else if (snap) {
      this.game = gameFromSnapshot(snap, { io, makeCtrl: (sp, i) => (online?.remotes?.[i] ? online.remotes[i] : sp.isAI ? new AIController(sp.diff || 'normal', sp.style) : this.human) });
      this.resumed = true;
    } else {
      const sleeves = Object.values(SLEEVES).filter((c) => c !== SLEEVES[settings.sleeve]);
      players.forEach((p, i) => { if (!p.isAI) { const look = p.ctrl?.remote ? cleanLook(p.look, Object.keys(MATS)) : myLook(settings, SLEEVES); if (!p.ctrl?.remote) p.ctrl = this.human; p.sleeve = look.sleeve || SLEEVES.gold; p.mat = online ? look.mat : null; } else p.sleeve = p.color || sleeves[(i - 1) % sleeves.length]; });
      if (this.watch) players.forEach((p) => { p.ctrl = watchProxy(p.ctrl, this); });
      this.game = new Game({ players, settings: { autoCommandZone: settings.autoCommandZone, mulligan: settings.mulligan || 'commander', ...(settings.testSetup ? { testSetup: settings.testSetup } : {}), ...(settings.stacked ? { stacked: settings.stacked } : {}), ...(bounties ? { bounties: true } : {}), ...(planechase ? { planechase: true } : {}), ...(Number.isInteger(archenemy) ? { archenemy } : {}), ...(oathbreaker ? { oathbreaker: true, ...(oathbreaker.signature ? { signature: true } : {}) } : {}) }, io });
      this.game.players.forEach((pl, i) => { pl.sleeve = players[i].sleeve; pl.mat = players[i].mat || null; });
    }
    this.me = this.watch ? this.game.players[0] : online?.role === 'guest' ? this.game.players[online.seat] : this.game.players.find((p) => !p.isAI && !p.ctrl?.remote);
    if (online) this.bindOnline();
    this.onClickH = (e) => this.onClick(e);
    root.addEventListener('click', this.onClickH);
    this.bindPointer();
    this.keyH = (e) => this.onKey(e);
    document.addEventListener('keydown', this.keyH);
    this.lastBeat = performance.now(); this.stuck = false;
    // Failsafe watchdog (v1.117): notices when the game has stopped moving with nothing for you to answer.
    if (!online && !this.watch && !this.tutorial) this.dog = setInterval(() => this.checkStuck(), 2000);
    this.render();
  }

  // ---------- online play ----------
  bindOnline() {
    const o = this.online; const L = o.link;
    if (o.role === 'host') {
      o.code ||= readPvp()?.code;
      for (const p of this.guestSeats()) if (p.ctrl.link) this.bindHostLink(p.ctrl.link, p);
      return;
    }
    this.saveGuestDuel();
    this.netBase = boardRows(this.game);
    L.on('ask', async (m) => {
      this.applySnap(m.snap, true); this.askId = m.id;
      let v;
      try { const args = deser(m.a, this.game); v = await this.human[m.m](...args); } catch (e) { console.error(e); v = m.m === 'mainAction' || m.m === 'instantAction' || m.m === 'respond' ? { type: 'pass' } : null; }
      if (this.askId !== m.id) return; // answered already (conceded)
      this.askId = null;
      this.netFlush();
      L.send({ t: 'answer', id: m.id, v: ser(m.m === 'assist' ? true : v, this.game) });
      this.netTick();
    });
    L.on('snap', (m) => this.applySnap(m.snap));
    L.on('fx', (m) => { if (m.k === 'shuffle') this.shuffleFx(this.game.players[m.p]); }); // the host's shuffles (v1.84)
    L.on('over', (m) => { clearPvp(); this.applySnap(m.snap, true); this.game.over = true; this.gameOver(m.w != null ? this.game.players[m.w] : null); });
    L.on('close', () => { if (!this.dead && !this.game.over && !this.me.lost) { toast('Lost the host. Your duel is saved: tap "Rejoin duel" when they\'re back.', 7000); this.queueRender(); } });
  }
  // ---------- saved duels (v1.120) ----------
  // Host: the seats played on other phones (up to 3, v1.190), and the ones still in the game whose player is gone.
  guestSeats() { return this.online?.role === 'host' ? this.game.players.filter((p) => p.ctrl?.remote) : []; }
  awaySeats() { return this.guestSeats().filter((p) => !p.lost && p.ctrl.away); }
  // Every open connection this phone has: the host's guests, or a guest's host.
  netLinks() { return !this.online ? [] : this.online.role === 'host' ? this.guestSeats().map((p) => p.ctrl.link).filter(Boolean) : [this.online.link]; }
  // Host: send each connected guest its own message (make gets that guest's controller).
  toGuests(make) { for (const p of this.guestSeats()) { const c = p.ctrl; if (!c.away && c.link?.open) c.link.send(make(c)); } }
  // Host: listen to one guest's connection (the first one, or a new one after they rejoin).
  bindHostLink(L, guest) {
    L.on('diff', (m) => { if (guest.ctrl.link !== L) return; try { applyBoardDiff(this.game, m.d); } catch (e) { console.error(e); } this.queueRender(); });
    L.on('concede', async () => { if (guest && !guest.lost) { await this.game.eliminate(guest, 'conceded'); await this.game.checkSBA(); this.queueRender(); } });
    L.on('bye', () => { L.leftOnPurpose = true; });
    L.on('close', () => {
      if (guest.ctrl.link !== L || this.dead || this.game.over || guest.lost) return;
      toast(`${guest.name} disconnected. Waiting for them to rejoin…`, 5000);
      this.game.log(`${guest.name} disconnected. Their seat waits for them (or let an AI play it).`, 'warn');
      this.autosave(this.game, true); this.queueRender();
    });
  }
  // Host: a new connection on our game code. Only the player who left can take their seat back.
  acceptRejoin(link) {
    const refuse = (msg) => { link.send({ t: 'refuse', msg }); setTimeout(() => link.close(), 500); };
    link.on('hello', () => refuse('This game has already started.'));
    link.on('rejoin', (m) => {
      const nm = (a) => String(a || '').trim().toLowerCase(); const seats = this.guestSeats();
      const guest = seats.find((p) => p.index === m.seat && nm(p.name) === nm(m.name)) || seats.find((p) => nm(p.name) === nm(m.name));
      if (this.dead || this.game.over || !seats.some((p) => !p.lost)) return refuse('That duel has ended.');
      if (m.v !== APP_VERSION) return refuse(`Your app is ${m.v} but the host has ${APP_VERSION}. Close the app completely and open it again to update, then rejoin.`);
      if (!guest) return refuse(`This game is waiting for ${seats.filter((p) => !p.lost).map((p) => p.name).join(' or ')}.`);
      if (guest.lost) return refuse('You are out of that game, so it has ended for you.');
      guest.ctrl.known = new Set();
      { const look = cleanLook(m.look, Object.keys(MATS)); if (look.mat) guest.mat = look.mat; if (look.sleeve) guest.sleeve = look.sleeve; }
      link.send({ t: 'start', seat: guest.index, snap: this.netSnap(guest.ctrl), rejoin: true });
      this.bindHostLink(link, guest);
      guest.ctrl.setLink(link); // asks again whatever was waiting for them
      toast(`${guest.name} is back!`); this.game.log(`${guest.name} rejoined the duel.`);
      this.queueRender();
    });
  }
  // Guest: remember how to find this duel again (host's code, our seat) and how it stands, for Home.
  saveGuestDuel() {
    const o = this.online; if (!o.code || this.game.over || this.me.lost || this.conceded) return;
    const host = this.game.players.find((p) => p !== this.me && !p.isAI) || this.game.players[0];
    writePvp({ role: 'guest', code: o.code, seat: o.seat, name: this.me.name, hostName: host.name, deckId: this.deckId, ...this.meta() });
  }
  netSnap(ctrl) { return netSnapshot(this.game, ctrl.known); }
  applySnap(snap, force) {
    if (!snap || this.dead) return;
    if (!force && (this.mode || this.ptr || document.querySelector('.sheet-wrap'))) { this.pendingSnap = snap; return; }
    this.netFlush();
    this.pendingSnap = null;
    applyNetSnapshot(this.game, snap, this.defCache);
    const idle = this.game.players.find((p) => p !== this.me)?.ctrl; this.game.players.forEach((p) => { p.ctrl ||= idle; });
    this.netBase = boardRows(this.game);
    if (!this.guestSaveT) this.guestSaveT = setTimeout(() => { this.guestSaveT = null; if (!this.dead) this.saveGuestDuel(); }, 3000);
    this.queueRender();
  }
  // Guest: send the board changes made by hand on this phone.
  netFlush() {
    if (this.online?.role !== 'guest' || !this.netBase) return;
    const { diff, rows } = boardDiff(this.game, this.netBase);
    this.netBase = rows;
    if (diff) this.online.link.send({ t: 'diff', d: diff });
  }
  netTick() {
    if (this.netT || this.dead) return;
    this.netT = setTimeout(() => {
      this.netT = null; if (this.dead) return;
      const o = this.online;
      if (o.role === 'host') { this.toGuests((c) => ({ t: 'snap', snap: this.netSnap(c) })); return; }
      this.netFlush();
      if (this.pendingSnap && !this.mode && !this.ptr && !document.querySelector('.sheet-wrap')) this.applySnap(this.pendingSnap);
      else if (this.pendingSnap) this.netTick();
    }, this.online.role === 'host' ? 250 : 150);
  }

  destroy() {
    if (this.dead) return;
    this.dead = true;
    clearTimeout(this.saveTimer); clearInterval(this.dog);
    document.querySelectorAll('.peek, .dragghost, .sheet-wrap').forEach((x) => x.remove());
    document.removeEventListener('keydown', this.keyH);
    this.root.removeEventListener('click', this.onClickH);
    for (const [t, ev, fn] of this.ptrHandlers || []) t.removeEventListener(ev, fn);
    this.hidePeek();
    if (!this.game.over) this.saveNow();
  }

  start() {
    const g = this.game;
    g.run({ resume: !!this.resumed }).catch((e) => { if (g !== this.game || this.dead) return; console.error(e); toast('Engine error: ' + e.message, 6000); g.log('Engine error: ' + e.message, 'warn'); if (this.dog) this.stuck = true; this.render(); });
  }

  // ---------- failsafe: a game stuck on "Resolving…" (v1.117) ----------
  // beat(): the engine did something (a log line, a board update, an AI step, a prompt). checkStuck() runs every 2 s:
  // if nothing has happened for STUCK_MS and the game isn't waiting on you, the prompt bar offers "Unstick".
  beat() { this.lastBeat = performance.now(); if (this.stuck) { this.stuck = false; this.queueRender(); } }
  checkStuck() {
    const g = this.game;
    if (this.dead || g.over || !g.turn || this.mode || this.stuck || document.querySelector('.roll-wrap')) return; // the first-player roll is open: the game is waiting on you
    // v1.120: a choice sheet only counts as "waiting on you" if you can see it. A dimmed screen with no sheet showing
    // (the sheet never slid up) used to stop this check for good: first try to slide it up again, then clear it away.
    const wraps = [...document.querySelectorAll('.sheet-wrap')].filter((w) => w.style.pointerEvents !== 'none'); // not one that's closing
    if (wraps.some(sheetShown)) return;
    if (performance.now() - this.lastBeat < STUCK_MS) return;
    const lost = wraps.filter((w) => !sheetShown(w));
    if (lost.some((w) => !w.dataset.revived)) {
      for (const w of lost) { w.dataset.revived = '1'; w.classList.add('open'); const el = w.querySelector('.sheet'); if (el) { el.style.transition = ''; el.style.transform = ''; } }
      return; // look again in 2 s
    }
    lost.forEach((w) => w.remove()); // still hidden: take the dark layer away so the Unstick button can be tapped
    this.stuck = true; this.render();
  }
  unstickSheet() {
    if (this.online || this.watch || this.tutorial || this.game.over) return toast("Unstick isn't available in this game.");
    if (!this.game.turn) return toast('The game is still being set up. If it never starts, use Save & leave and start a new game.', 5000);
    const s = sheet(`<h3>Unstick the game?</h3><p>Use this when the game has stopped moving. The board stays exactly as it is. Anything still waiting on the stack is cancelled (spells go back to their owner's hand) and play carries on from ${['main1', 'main2'].includes(this.game.phase) ? 'the start of this main phase' : 'the next step'}.</p><div class="acts"><button class="btn ghost" data-k="no">Cancel</button><button class="btn go" data-k="yes">Unstick</button></div>`);
    s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; s.close(); if (b.dataset.k === 'yes') this.unstick(); });
  }
  unstick() {
    const old = this.game; const meIdx = this.me?.index ?? 0;
    // 1–2. Clear the stack and save the board with a safe place to carry on from (js/save.js).
    let snap; let resumePoint;
    try { ({ snap, resumePoint } = unstickSnapshot(old, this.meta())); } catch (e) { console.error(e); return toast("Couldn't unstick: " + e.message, 6000); }
    // 3. Build a fresh engine from it (with a fresh controller for you).
    const oldHuman = this.human; const human = new HumanController(this); human.skipToEnd = oldHuman.skipToEnd;
    let fresh;
    try { fresh = gameFromSnapshot(snap, { io: this.io, makeCtrl: (sp) => (sp.isAI ? new AIController(sp.diff || 'normal', sp.style) : human) }); } catch (e) { console.error(e); return toast("Couldn't unstick: " + e.message, 6000); }
    // 4. Freeze the old engine run for good: whatever it was waiting on can never wake it up and touch the new game.
    const never = () => new Promise(() => {});
    old.io = new Proxy({}, { get: () => never });
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(HumanController.prototype))) if (k !== 'constructor' && typeof d.value === 'function') oldHuman[k] = never;
    old.over = true;
    // 5. Swap in the fresh game and start it.
    document.querySelectorAll('.sheet-wrap, .peek, .dragghost').forEach((x) => x.remove());
    this.mode = null; this.stuck = false; this.undo = []; this.coachCard = null; this.fxPrev = null; this.htmlCache.clear(); this.anim.clear();
    this.human = human; this.game = fresh;
    this.me = this.game.players[meIdx];
    this.game.log(`Game unstuck — carrying on from ${PHASE_LABEL[resumePoint.phase] || resumePoint.phase}.`, 'warn');
    this.beat(); this.resumed = true;
    this.autosave(this.game);
    this.render();
    this.start();
    toast('Game unstuck');
  }

  // ---------- autosave & undo ----------
  meta() {
    const g = this.game;
    return { meta: { deckId: this.deckId, round: Math.max(...g.players.map((p) => p.turnsTaken || 0)), players: g.players.map((p) => ({ name: p.name, deck: p.deckName, life: p.life, lost: p.lost })) } };
  }
  autosave(g, now = false) {
    if (this.dead || this.watch || this.gauntlet || this.tutorial || this.online?.role === 'guest') return; // Gauntlet games and tutorials aren't resumable (Resume would lose them); a guest's phone doesn't run the game
    // A save problem must never stop the game: skip this checkpoint and keep playing.
    try { this.saveSnap = snapshot(g, this.meta()); } catch (e) { this.saveFailed(e); return; }
    clearTimeout(this.saveTimer);
    if (now) this.writeSlot(); else this.saveTimer = setTimeout(() => { if (!this.dead && !g.over) this.writeSlot(); }, 400);
  }
  // v1.120: an online game the host runs goes to the PvP slot (with the code the guest rejoins with), anything else to the vs-AI slot.
  writeSlot() {
    if (!this.saveSnap || this.game.over) return;
    const o = this.online;
    if (o?.role === 'host') { const all = this.guestSeats(); const still = all.filter((p) => !p.lost); if (still.length && o.code) writePvp({ role: 'host', code: o.code, seats: all.map((p) => p.index), guestNames: still.map((p) => p.name), guestName: still.map((p) => p.name).join(' & '), deckId: this.deckId, meta: this.saveSnap.meta, snap: this.saveSnap }); else clearPvp(); return; }
    writeSave(this.saveSnap);
  }
  // Save the exact current state when it is safe (your main phase, nothing on the stack);
  // otherwise keep the last automatic checkpoint.
  saveNow() {
    const g = this.game;
    if (g.over || this.watch || this.gauntlet || this.tutorial) return;
    if (this.online?.role === 'guest') return this.saveGuestDuel();
    if (this.mode?.kind === 'main' && !g.stack.length) {
      const rp = g.resumePoint; g.resumePoint = { phase: g.phase, started: true };
      try { this.saveSnap = snapshot(g, this.meta()); } catch (e) { this.saveFailed(e); } finally { g.resumePoint = rp; }
    }
    this.writeSlot();
  }

  saveFailed(e) {
    console.warn('Save skipped', e);
    if (!this.saveWarned) { this.saveWarned = true; this.game?.log(`Couldn't save this moment (${e.message}); the game carries on. Please report it from the menu.`, 'warn'); }
  }
  // Remember the state right now so the next change can be undone (only on your own main phase).
  markUndo() {
    const g = this.game;
    if (this.online) return;
    if (g.activePlayer() !== this.me || !['main1', 'main2'].includes(g.phase) || g.stack.length) return;
    const tag = g.turn + ':' + g.phase;
    this.undo = this.undo.filter((u) => u.tag === tag);
    try { this.undo.push({ tag, snap: snapshot(g) }); } catch (e) { this.saveFailed(e); }
    if (this.undo.length > 30) this.undo.shift();
  }
  canUndo() { const g = this.game; return this.mode?.kind === 'main' && this.undo.some((u) => u.tag === g.turn + ':' + g.phase); }
  doUndo() {
    if (!this.canUndo()) return toast('Nothing to undo in this phase.');
    const u = this.undo.pop();
    restoreInto(this.game, u.snap);
    this.game.log('(Undo)', 'warn');
    toast('Undone');
    this.render();
    this.saveNow();
  }

  queueRender() { if (this.ptr) { this.renderDeferred = true; return; } if (this.pending || this.dead) return; this.pending = true; requestAnimationFrame(() => { this.pending = false; this.render(); }); }

  setMode(m) { if (this.dead) return; this.beat(); this.coachCard = null; this.mode = m; this.modeAt = performance.now(); this.render(); if (m?.kind === 'main' && !this.tipsShown) { this.tipsShown = true; if (this.tutorial) this.tutorialIntro(); else this.firstGameTips(); } }

  findCard(id) {
    for (const p of this.game.players) for (const z of ['battlefield', 'hand', 'graveyard', 'exile', 'command', 'library']) { const c = p[z].find((x) => x.id === id); if (c) return c; }
    for (const s of this.game.stack) if (s.card.id === id) return s.card;
    return null;
  }

  // v1.171: an emblem with an ability has no card to tap, so it gets a button.
  // Planechase mode: the planar die button, while a roll is allowed ("🎲 Roll" free, then "🎲 Roll {1}" and up).
  planeBtn(btn) { const a = (this._acts || []).find((z) => z.type === 'planarDie'); return a ? btn('planardie', a.cost ? `🎲 Roll {${a.cost}}` : '🎲 Roll (free)', 'ghost plane-roll') : ''; }
  emblemBtns(btn) { return (this._acts || []).filter((a) => a.perm?.isEmblem).map((a, i) => btn(`emblem${i}`, `✦ ${h(a.perm.def.name)}`, 'ghost')).join(''); }
  // v1.172: Graveyard, Exile and Library glow like a hand card while a card in them can be played.
  zoneCan(p, zone) { return this.game.playZones(this.me, this._acts).find((z) => z.p === p && z.zone === zone)?.cards || []; }
  zoneGlow(p, zone) { const n = this.zoneCan(p, zone).length; return n ? ` can" title="${n === 1 ? 'A card here can be played now' : `${n} cards here can be played now`}` : ''; }
  // Cards you may play from another player's zones: those buttons aren't on the main table, so they appear next to yours.
  otherZoneBtns() { return this.game.playZones(this.me, this._acts).filter((z) => z.p !== this.me).map((z) => `<button class="zbtn${this.zoneGlow(z.p, z.zone)}" data-pzone="${z.p.id}:${z.zone}">${h(z.p.name)}: ${ZONE_LABEL[z.zone]}</button>`).join(''); }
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
    const an = this.anim.get(c.id); const now = performance.now();
    const anOn = an && now - an.start < an.dur;
    if (anOn) extra += ` style="animation-delay:-${Math.round(now - an.start)}ms"`;
    const cls = ['card', anOn ? an.cls : '', mini ? 'mini' : '', c.tapped ? 'tapped' : '', isTarget ? 'cand' : '', picked || atkSel || blkSel ? 'picked' : '', attacking ? 'attacking' : '', blocking ? 'blocking' : '', canAct ? 'can' : '', c.isCommander ? 'cmdr' : '', this.coachCard === c.id ? 'coach' : ''].join(' ');
    const img = this.settings.showArt === false ? null : d.image?.small;
    const cre = c.zone === 'battlefield' && g.isCreature(c);
    const pt = cre ? `<span class="pt ${g.power(c) !== (parseInt(d.power, 10) || 0) || g.toughness(c) !== (parseInt(d.toughness, 10) || 0) ? 'mod' : ''}">${g.power(c)}/${g.toughness(c) - c.damage}</span>` : '';
    const ctr = Object.entries(c.counters).filter(([, v]) => v).map(([k, v]) => `<span class="ctr ctr-${k}">${k === 'p1p1' ? '+' : k === 'm1m1' ? '−' : k === 'loyalty' ? '◆' : k === 'defense' ? '⛨' : ''}${v}</span>`).join('');
    const sick = c.zone === 'battlefield' && cre && c.sick && !g.hasKw(c, 'haste') && c.controller === g.activePlayer() ? '<span class="sick" title="Summoning sick">z</span>' : '';
    const eq = (c.attachedTo ? '<span class="att" title="Attached">⛓</span>' : '') + (c.flags?.pairedWith && this.game?.pairOf?.(c) ? `<span class="att" title="Paired with ${h(this.game.pairOf(c).def.name)} (soulbond)">⚭</span>` : '') + (c.zone === 'battlefield' && c.flags?.ringBearer ? `<span class="ring" title="Ring-bearer — the Ring has ${c.controller?.ringLevel || 0} of 4 abilities">💍${c.controller?.ringLevel || ''}</span>` : '');
    const mkw = c.zone === 'battlefield' && c.temp?.length ? g.manualKeywords(c) : [];
    const abt = mkw.length ? `<span class="abt" title="Ability tokens: ${h(mkw.map((x) => kwName(x.kw)).join(', '))}">✦${mkw.length > 1 ? mkw.length : ''}</span>` : '';
    const blk = m?.kind === 'block' && m.assign.has(c) ? `<span class="blk">blocks ${h(m.assign.get(c).def.name)}</span>` : '';
    const face = img ? `<img src="${h(img)}" alt="${h(d.name)}" loading="lazy" draggable="false">` : `<div class="txt">${manaCost(d.manaCostStr)}<b>${h(d.name)}</b><small>${h(d.typeLine.replace('Token ', ''))}</small><small>${manaSymbols(h(d.oracle.slice(0, 60).replace(/\{[^}]*$/, '')))}</small></div>`;
    return `<div class="${cls}" data-card="${c.id}" ${extra}>${face}${pt}${ctr}${sick}${eq}${abt}${blk}</div>`;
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

  groupTokens(cards) {
    // Stack identical tokens ("Soldier ×12") so big token boards stay readable. Not while choosing.
    const g = this.game; const m = this.mode;
    if (m && ['target', 'attack', 'block'].includes(m.kind)) return cards.map((c) => this.cardHtml(c, { mini: true }));
    const attached = new Set(g.allPerms().map((a) => a.attachedTo).filter(Boolean));
    const fighting = new Set(g.combat ? g.combat.attackers.flatMap((a) => [a.attacker, ...a.blockers]) : []);
    const out = []; const groups = new Map();
    for (const c of cards) {
      if (c.isToken && !Object.values(c.counters).some(Boolean) && !c.damage && !c.attachedTo && !c.flags?.pairedWith && !attached.has(c) && !fighting.has(c)) {
        const k = [c.def.name, c.def.power, c.tapped, c.sick, g.isCreature(c) ? g.power(c) + '/' + g.toughness(c) : ''].join('|');
        if (groups.has(k)) { groups.get(k).n++; continue; }
        const e = { c, n: 1 }; groups.set(k, e); out.push(e);
      } else out.push({ c, n: 1 });
    }
    return out.map(({ c, n }) => this.cardHtml(c, { mini: true, extra: n > 1 ? `data-n="${n}"` : '' }));
  }

  // Seats in turn order starting with you: you sit bottom-left and play passes clockwise (up, across, down).
  seatOrder() {
    const ps = this.game.players; const i = Math.max(0, ps.indexOf(this.me));
    return [...ps.slice(i), ...ps.slice(0, i)];
  }
  // Does this player have something to pick right now (targets, defenders)? Used to flag their chip when zoomed.
  hasCands(p) {
    const m = this.mode; if (!m) return false;
    if (m.kind === 'target') return m.cands.some((t) => (t.kind === 'player' && t.player === p) || (t.kind === 'perm' && t.perm.controller === p));
    if (m.kind === 'attack') return p !== this.me && !p.lost;
    return false;
  }
  // The whole table (2 seats facing each other, or 4 corners with an empty one for 3 players), or one zoomed board.
  tableHtml(me) {
    const g = this.game; const order = this.seatOrder();
    const zp = this.zoom && g.players.find((p) => p.id === this.zoom);
    if (zp) {
      const nm = (p) => (p === me && !this.watch ? 'You' : p.name);
      const nav = `<nav class="seatnav"><button class="chip tblbtn" data-ui="table" aria-label="Show the whole table">⊞ Table</button>${order.map((p) => `<button class="chip seatchip ${p === zp ? 'on' : ''} ${this.hasCands(p) && p !== zp ? 'cand' : ''} ${p.lost ? 'lost' : ''}" data-zoomto="${p.id}" style="--seat:${p.color}"><b>${h(nm(p))}</b><span class="cl">${p.lost ? '✕' : p.life}</span>${p !== me ? `<small title="Cards in hand">✋${p.hand.length}</small>` : ''}</button>`).join('')}</nav>`;
      return `<div class="table zoomed">${nav}${this.seatHtml(zp, { zoomed: true })}</div>`;
    }
    const four = order.length >= 3;
    const slots = four ? ['bl', 'tl', 'tr', 'br'] : ['b', 't'];
    const cells = slots.map((sl, i) => (order[i] ? this.seatHtml(order[i], { slot: sl }) : `<div class="seat empty slot-${sl}"><span>Empty seat</span></div>`));
    const table = `<div class="table ${four ? 'n4' : 'n2'}">${cells.join('')}</div>`; const tilt = tiltOf(this.settings);
    return tilt === 'flat' ? table : `<div class="tilt tilt-${tilt}">${table}</div>`;
  }
  // The rows of choices in the ☰ menu (slant, animations, AI speed). The table redraws behind the open menu; app.js saves the slant.
  bindRows(el) {
    const pick = (key, fn) => el.querySelectorAll(`[data-${key}]`).forEach((b) => (b.onclick = () => {
      fn(b.dataset[key]); el.querySelectorAll(`[data-${key}]`).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    }));
    pick('tilt', (v) => { this.settings.tilt = v; document.dispatchEvent(new CustomEvent('tabletilt', { detail: v })); this.render(); });
    pick('anim', (v) => { this.settings.animations = v === 'on'; fx.setFx(this.settings.animations); });
    pick('speed', (v) => { this.settings.aiSpeed = +v; });
  }

  seatHtml(p, opts = {}) {
    const g = this.game; const m = this.mode;
    const cand = m?.kind === 'target' && m.cands.some((t) => t.kind === 'player' && t.player === p);
    const picked = m?.kind === 'target' && m.picked.some((t) => t.kind === 'player' && t.player === p);
    const defSel = m?.kind === 'attack' && m.defender === p && !m.pw;
    const active = g.activePlayer() === p;
    const cmdDmg = Math.max(0, ...Object.values(p.commanderDamage));
    const lands = p.battlefield.filter((c) => g.isLand(c) && !g.isCreature(c));
    const others = p.battlefield.filter((c) => !lands.includes(c));
    const open = true;
    const fan = `<span class="handfan" title="${p.hand.length} cards in hand" style="--sl:${p.sleeve || SLEEVES.gold}">${Array.from({ length: Math.min(p.hand.length, 7) }, (_, i) => `<i style="--i:${i}"></i>`).join('')}<b>${p.hand.length}</b></span>`;
    const where = opts.slot ? ` slot-${opts.slot} ${opts.slot[0] === 't' ? 'top' : 'bot'}` : opts.zoomed ? ' zoomed' : '';
    const zoomAttr = opts.slot && !p.lost ? ` data-zoom="${p.id}"` : '';
    return `<section data-seat="${p.id}"${this.online && p !== this.me && p.mat ? ` data-mat="${h(p.mat)}"` : ''}${zoomAttr} class="seat ${p === this.me ? 'me' : 'opp'}${where} ${active ? 'active' : ''} ${p.lost ? 'lost' : ''} ${cand ? 'cand' : ''} ${picked || defSel ? 'picked' : ''}" style="--seat:${p.color}">
      <header data-player="${p.id}">
        <span class="nm">${archenemyOf(g) === p ? '<b class="boss" title="The archenemy: sets a scheme in motion each turn">ARCHENEMY</b>' : ''}${g.monarch === p ? '<b class="crown" title="The monarch">♛</b> ' : ''}${h(p.name)}${p.isAI && p.ctrl?.style && p.ctrl.personality !== 'balanced' ? ` <span class="persona" title="${h(p.ctrl.style.label)}: ${h(p.ctrl.style.blurb)}">${p.ctrl.style.icon}</span>` : ''}${p.isAI ? `<small>${h(p.deckName)}</small>` : ''}</span>
        <span class="stats">
          ${p.poison ? `<span class="stat poison" title="Poison">☣${p.poison}</span>` : ''}
          ${p.energy ? `<span class="stat" title="Energy">⚡${p.energy}</span>` : ''}
          ${p.experience ? `<span class="stat" title="Experience counters">✦${p.experience}</span>` : ''}
          ${p.speed ? `<span class="stat speed" data-speed="${p.id}" title="Speed ${p.speed} of 4${p.speed >= 4 ? ': max speed' : ''}">🏁${p.speed}</span>` : ''}
          ${p.dungeon ? `<span class="stat" title="Dungeon: ${h(p.dungeon.name)} — in ${h(p.dungeon.room)}">🏰</span>` : ''}${p.emblems?.length ? `<span class="stat" title="Emblem${p.emblems.length > 1 ? 's' : ''}: ${h(p.emblems.map((z) => z.text).join(' · '))}">✦${p.emblems.length > 1 ? p.emblems.length : ''}</span>` : ''}
          ${cmdDmg ? `<span class="stat" title="Most commander damage taken">⚔${cmdDmg}</span>` : ''}
          ${p.goldfish ? `<span class="stat">${p.sparring ? 'fights back' : 'target dummy'}</span>` : `${fan}
          <span class="stat" data-lib="${p.id}" title="Library${g.canSeeTop(this.me, p) && p !== this.me ? ` — top card revealed: ${h(p.library[p.library.length - 1].def.name)}` : ''}">📚${p.library.length}${g.canSeeTop(this.me, p) && p !== this.me ? ' 👁' : ''}</span>`}
          <span class="life">${p.lost ? '✕' : lifeTxt(p.life)}</span>
        </span>
      </header>
      ${p.lost ? `<div class="out">Out — ${h(p.lostReason)}</div>` : `
      <div class="field ${open ? 'open' : ''}">
        <div class="row nonland">${this.groupTokens(others).join('') || `<span class="empty">${p.battlefield.some((x) => this.game.isLand(x)) ? 'Only lands in play' : 'Nothing in play yet'}</span>`}</div>
        ${(this.watch?.showHands || this.game.handRevealedTo?.(p, this.me)) && p !== this.me && p.hand.length ? `<div class="row handrow"><span class="lbl">Hand</span>${p.hand.map((c) => this.cardHtml(c, { mini: true })).join('')}</div>` : ''}
        <div class="row lands">${lands.length ? `<span class="landct" title="Untapped lands / total lands">${lands.filter((c) => !c.tapped).length}<small>/${lands.length}</small></span>` : ''}${this.groupLands(lands).join('')}</div>
        ${p.command.length && p !== this.me ? `<div class="row cz"><span class="lbl">Command</span>${p.command.map((c) => this.cardHtml(c, { mini: true, extra: `data-tax="${g.commanderTax(c)}"` })).join('')}</div>` : ''}
      </div>
      ${opts.zoomed && p !== this.me ? this.oppZonesHtml(p) : ''}
      ${p !== this.me && !opts.slot && !opts.zoomed ? `<button class="expand" data-expand="${p.id}">View full board (${p.battlefield.length}) · graveyard ${p.graveyard.length}</button>` : ''}`}
    </section>`;
  }

  // Manual step quick action: tapping queues it (✓, tap again for more); the game does them when you tap Done,
  // so anything they set off (token triggers, life-gain triggers) runs safely in the normal flow.
  runQuick(m, i) {
    if (!m.qa?.[i]) return;
    m.qaUsed = { ...(m.qaUsed || {}), [i]: (m.qaUsed?.[i] || 0) + 1 };
    if (navigator.vibrate) navigator.vibrate(15);
    this.render();
  }

  // Zoomed into an opponent: their hand (card backs and a count) and their other zones.
  oppZonesHtml(p) {
    const n = p.hand.length;
    const backs = Array.from({ length: Math.min(n, 10) }, (_, i) => `<i style="--i:${i}"></i>`).join('');
    return `<div class="oppzones">
      <div class="ohand" style="--sl:${p.sleeve || SLEEVES.gold}"><span class="lbl">Hand</span><span class="backs">${backs}</span><b>${n} card${n === 1 ? '' : 's'}</b></div>
      <div class="zones"><button class="zbtn${this.zoneGlow(p, 'graveyard')}" data-pzone="${p.id}:graveyard">Graveyard ${p.graveyard.length}</button><button class="zbtn${this.zoneGlow(p, 'exile')}" data-pzone="${p.id}:exile">Exile ${p.exile.length}</button><span class="zbtn static">Library ${p.library.length}</span>${this.game.canSeeTop(this.me, p) ? `<span class="peektop" title="Top of ${h(p.name)}'s library (revealed)"><small>Top · revealed</small>${this.cardHtml(p.library[p.library.length - 1], { mini: true })}</span>` : ''}</div>
    </div>`;
  }

  promptHtml() {
    if (this.watch) return this.watchBarHtml();
    const g = this.game; const m = this.mode; const me = this.me;
    const opp = g.activePlayer() !== me;
    if (g.over) return `<div class="prompt"><p>${g.winner ? (g.winner === me ? 'You win!' : h(g.winner.name) + ' wins!') : 'Draw.'}</p><button class="btn" data-ui="gameover">Results</button></div>`;
    const waitFor = this.online?.role === 'host' && g.players.find((p) => p.ctrl?.remote && p.ctrl.waiting.size);
    const away = this.awaySeats(); const gs = away.find((p) => !p.ctrl.ai) || away[0];
    if (!m && gs && !gs.ctrl.ai) return `<div class="prompt warn"><p><b>${h(gs.name)}</b> disconnected. Waiting for them to rejoin${this.online.code ? ` (code <b>${h(this.online.code)}</b>)` : ''}…</p><div class="btns"><button class="btn ghost" data-ui="duelai" data-seat-i="${gs.index}">Let an AI play them</button><button class="btn go" data-ui="duelleave">Save &amp; leave</button></div></div>`;
    if (!m && gs && waitFor == null && opp && g.activePlayer() === gs) return `<div class="prompt warn"><p>${h(gs.name)} disconnected — an AI plays their seat until they rejoin.</p></div>`;
    if (!m && this.online?.role === 'guest' && this.online.link.closed) return `<div class="prompt warn"><p>Lost the connection to the host. Your duel is saved.</p><div class="btns"><button class="btn ghost" data-ui="duelleave">Leave</button><button class="btn go" data-ui="duelrejoin">Rejoin</button></div></div>`;
    if (!m && waitFor) return `<div class="prompt quiet"><p>Waiting for <b>${h(waitFor.name)}</b>…</p></div>`;
    if (!m && this.stuck) return `<div class="prompt warn"><p><b>The game seems stuck.</b> Nothing has happened for a while.</p><div class="btns"><button class="btn ghost" data-ui="menu">Menu</button><button class="btn go" data-ui="unstick">⚡ Unstick</button></div></div>`;
    if (!m) return `<div class="prompt quiet"><p>${opp ? `${h(g.activePlayer().name)} is playing…` : g.turn === 0 ? 'Shuffling and dealing…' : 'Resolving…'}</p></div>`;
    const btn = (id, label, cls = '') => `<button class="btn ${cls}" data-ui="${id}">${label}</button>`;
    switch (m.kind) {
      case 'main': {
        const plays = (this._acts || []).filter((a) => a.type !== 'planarDie'); const n = plays.length;
        const cmdrOnly = n > 0 && plays.every((a) => a.card?.zone === 'command');
        const next = g.phase === 'main1' ? 'Go to combat' : 'End turn';
        return `<div class="prompt"><p>${g.phase === 'main1' ? 'Your main phase' : 'Second main phase'}${cmdrOnly ? ' · <b>Your commander can be cast</b> — tap it in the Commander slot' : n ? ` · <b>${n}</b> play${n > 1 ? 's' : ''} available — tap or drag a glowing card` : ' · nothing to play — tap the gold button to move on'}</p><div class="btns">${this.planeBtn(btn)}${this.emblemBtns(btn)}${this.canUndo() ? btn('undo', '↶ Undo', 'ghost') : ''}${this.coachOn() ? btn('hint', '💡 Hint', 'ghost') : ''}${g.phase === 'main1' ? btn('endturn', 'End turn', 'ghost') : ''}${btn('pass', next, 'go')}</div></div>`;
      }
      case 'instant': return `<div class="prompt"><p>${h(m.msg)}</p><div class="btns">${this.emblemBtns(btn)}${btn('pass', 'Continue', 'go')}</div></div>`;
      case 'attack': {
        const opps = g.opponents(me);
        const pws = opps.flatMap((o) => o.battlefield.filter((c) => c.def.types.includes('planeswalker') && !g.isCreature(c))).concat(g.allPerms().filter((c) => c.def.types.includes('battle') && g.guardOf(c) && g.guardOf(c) !== me && !g.guardOf(c).lost)); // v1.177 (fixer A): battles too, your own included
        const chips = opps.map((o) => `<button class="chip ${m.defender === o && !m.pw ? 'on' : ''}" data-def="${o.id}">${h(o.name)} <small>${lifeTxt(o.life)}</small></button>`).join('')
          + pws.map((c) => `<button class="chip pw ${m.pw === c ? 'on' : ''}" data-def="pw:${c.id}">${c.def.types.includes('battle') ? '⛨' : '◆'} ${h(c.def.name)} <small>${c.def.types.includes('battle') ? `${c.counters.defense || 0} · ${h(g.guardOf(c)?.name || '')} protects it` : c.counters.loyalty || 0}</small></button>`).join('');
        const many = opps.length > 1 || pws.length;
        return `<div class="prompt"><p>Tap creatures to attack${many ? '. New attackers go at:' : ''}</p>${many ? `<div class="chips">${chips}</div>` : ''}<div class="btns">${this.coachOn() ? btn('hint', '💡', 'ghost') : ''}${btn('attackall', 'All', 'ghost')}${btn('noattack', 'No attack', 'ghost')}${btn('attack', `Attack (${m.sel.size})`, 'go')}</div></div>`;
      }
      case 'block': {
        const dmg = m.attackers.reduce((s, a) => s + (m.assignTo(a.attacker).length ? 0 : g.power(a.attacker)), 0);
        return `<div class="prompt warn"><p>${m.picked ? `Now tap the attacker for <b>${h(m.picked.def.name)}</b> to block` : 'You are attacked. Tap your creature, then the attacker it blocks.'} · Unblocked damage: <b>${dmg}</b></p><div class="btns">${this.coachOn() ? btn('hint', '💡 Hint', 'ghost') : ''}${btn('clearblocks', 'Clear', 'ghost')}${btn('block', 'Done blocking', 'go')}</div></div>`;
      }
      case 'target': return `<div class="prompt">${askCardHtml(m.source, this.settings.showArt)}<p>${h(m.msg)} <small>(${m.picked.length}/${m.count})</small></p><div class="btns">${btn('cancel', m.upTo ? 'Skip' : 'Cancel', 'ghost')}${m.count > 1 || m.upTo ? btn('confirm', 'Confirm', 'go') : ''}</div></div>`;
      case 'assist': return `<div class="prompt assist"><p><b>Manual step — ${h(m.source.def.name)}</b>${m.player !== me ? ` <small>(${h(m.player.name)}'s card)</small>` : ''}</p><p class="ot">${manaSymbols(h(m.texts.join(' ')))}</p>${(() => { const qa = m.player === me && !m.player.isAI ? (m.qa ||= quickActions(m.texts)) : []; return qa.length ? `<div class="qa"><small>Quick actions — tap what applies:</small><div class="qabtns">${qa.map((q, i) => `<button class="btn small ${m.qaUsed?.[i] ? 'used' : 'ghost'}" data-qa="${i}">${h(q.label)}${m.qaUsed?.[i] ? ` ✓${m.qaUsed[i] > 1 ? '×' + m.qaUsed[i] : ''}` : ''}</button>`).join('')}${m.qaUsed ? '<button class="btn small ghost" data-ui="qaclear">Clear</button>' : ''}</div><small>${m.qaUsed ? 'These happen when you tap Done.' : ''}</small></div>` : ''; })()}<p><small>The game can't do this part automatically. ${m.qa?.length ? 'Use the quick actions above, or' : 'To apply it, use'} the card menus or Tools, then tap Done. <b>Not sure? Just tap Done</b> — the game continues without it.</small></p><div class="btns">${devUnlocked() ? btn('devfix', '🛠 Fix rule', 'ghost') : ''}${btn('flag', '🚩 Flag', 'ghost')}${btn('skipcard', 'Skip for this card', 'ghost')}${btn('tools', 'Tools', 'ghost')}${btn('done', 'Done', 'go')}</div></div>`;
      default: return '';
    }
  }

  // A drawing error must never leave an old screen up while the game waits for an answer you can't see.
  render() {
    try { this.renderBoard(); } catch (e) {
      console.error(e);
      if (this.renderErr !== e.message) { this.renderErr = e.message; this.game?.log(`Display problem: ${e.message}. If the game stops, use ☰ → Unstick game.`, 'warn'); toast('Display problem — if the game stops, use ☰ → Unstick game', 5000); }
    }
  }
  renderBoard() {
    const g = this.game; const me = this.me;
    if (!me || this.dead) return;
    if (this.online) this.netTick();
    const opps = g.players.filter((p) => p !== me);
    const acts = this._acts = this.currentActs();
    const phaseBar = PHASES.filter((p) => !['untap', 'cleanup'].includes(p)).map((p) => `<span class="${g.phase === p ? 'on' : ''}">${PHASE_LABEL[p]}</span>`).join('');
    const stack = g.stack.length ? `<div class="stack"><span class="lbl">Stack</span>${[...g.stack].reverse().map((s) => `<div class="stack-item ${this.mode?.kind === 'target' && this.mode.cands.some((t) => t.kind === 'spell' && t.item === s) ? 'cand' : ''}" data-stack="${s.id}">${this.cardHtml(s.card, { mini: true })}<span>${h(s.card.def.name)}<small>${h(s.controller.name)}</small></span></div>`).join('')}</div>` : '';
    const pool = me.pool.length ? `<span class="pool">${me.pool.map((c) => sym(c)).join('')}${me.poolSnow?.length ? `<small> (${me.poolSnow.length} snow)</small>` : ''}</span>` : '';
    const hand = me.hand.map((c) => this.cardHtml(c, {})).join('');
    const lastLog = g.logLines.slice(-3).map((l) => `<div class="${l.cls || ''}">${h(l.msg)}</div>`).join('');
    const after = this.diffForFx();
    const keep = new Map();
    this.root.querySelectorAll('.hand, .opps, .seat, .mid, .field .row').forEach((el) => {
      const seat = el.closest('[data-seat]')?.dataset.seat || '';
      keep.set(`${seat}|${scrollKey(el)}`, [el.scrollLeft, el.scrollTop]);
    });
    this.root.innerHTML = `
      <div class="board" data-mat="${h(tableLook(this.settings).mat)}">
        <div class="topbar">
          <button class="icon" data-ui="menu" aria-label="Menu">☰</button>
          <div class="phases">${phaseBar}</div>
          <button class="icon" data-ui="legend" aria-label="What do the symbols mean?">?</button>
          <button class="logbtn" data-ui="log" aria-label="Game log">Log</button>
        </div>
        ${this.tableHtml(me)}
        <div class="mid">
          ${stack}
          ${this.tutHtml()}
          ${this.promptHtml()}
          ${posterHtml(g)}
          ${planeHtml(g)}
          ${schemeHtml(g)}
          <div class="ticker" data-ui="log">${lastLog}</div>
        </div>
        <div class="handbar">
          <div class="zones">
            <button class="zbtn${this.zoneGlow(me, 'graveyard')}" data-zone="graveyard">GY ${me.graveyard.length}</button>
            <button class="zbtn${this.zoneGlow(me, 'exile')}" data-zone="exile">Exile ${me.exile.length}</button>${this.otherZoneBtns()}
            ${g.canSeeTop(me, me) ? `<span class="peektop${acts.some((a) => a.card === me.library[me.library.length - 1]) ? ' castable' : ''}" title="${g.topRevealed(me) ? 'Top of your library (revealed to everyone)' : 'Top of your library (only you can see it)'}"><small>${acts.some((a) => a.card === me.library[me.library.length - 1]) ? 'Cast from library' : g.topRevealed(me) ? 'Top · revealed' : 'Top card'}</small>${this.cardHtml(me.library[me.library.length - 1], { mini: true })}</span>` : ''}
            <button class="zbtn lib${this.zoneGlow(me, 'library')}" data-zone="library" data-lib="${me.id}" style="--sl:${me.sleeve || SLEEVES.gold}"><i></i>Library ${me.library.length}</button>
            ${me.command.some((c) => !c.isSignature) ? `<span class="czlbl">Commander${g.commanderTax(me.command.find((c) => !c.isSignature)) ? `<b>+${g.commanderTax(me.command.find((c) => !c.isSignature))} tax</b>` : ''}</span>${me.command.filter((c) => !c.isSignature).map((c) => this.cardHtml(c, { mini: true, extra: `data-tax="${g.commanderTax(c)}"` })).join('')}` : ''}
            ${me.command.filter((c) => c.isSignature).map((c) => `<span class="czlbl">Signature${g.commanderTax(c) ? `<b>+${g.commanderTax(c)} tax</b>` : ''}${sigReady(g, me) ? '' : '<b>needs walker</b>'}</span>${this.cardHtml(c, { mini: true, extra: `data-tax="${g.commanderTax(c)}"${sigReady(g, me) ? '' : ' style="opacity:.55"'}` })}`).join('')}
            ${pool}
          </div>
          <div class="hand ${acts.length ? 'live' : ''}">${hand || `<span class="empty">${this.watch ? h(me.name) + (me.lost ? ' is out of the game' : '\'s hand is empty') : 'Your hand is empty'}</span>`}</div>
        </div>
      </div>
      ${this.logOpen ? `<div class="logpanel"><header><b>Game log</b><button class="icon" data-ui="log">✕</button></header><div class="lines">${g.logLines.slice(-250).map((l) => `<div class="${l.cls || ''}">${h(l.msg)}</div>`).join('')}</div></div>` : ''}`;
    this.root.querySelectorAll('.hand, .opps, .seat, .mid, .field .row').forEach((el) => {
      const seat = el.closest('[data-seat]')?.dataset.seat || '';
      const v = keep.get(`${seat}|${scrollKey(el)}`);
      if (v) { el.scrollLeft = v[0]; el.scrollTop = v[1]; }
    });
    // Fade the edge of rows that scroll sideways, so it's clear there is more to see.
    this.root.querySelectorAll('.hand, .field .row').forEach((el) => {
      const hint = () => { const more = el.scrollWidth - el.clientWidth > 4; el.classList.toggle('more-r', more && el.scrollLeft < el.scrollWidth - el.clientWidth - 4); el.classList.toggle('more-l', more && el.scrollLeft > 4); };
      hint(); el.addEventListener('scroll', hint, { passive: true });
    });
    const lines = $('.logpanel .lines', this.root); if (lines) lines.scrollTop = lines.scrollHeight;
    this.tutGlow();
    after();
  }

  // ---------- animations ----------
  // Compare the game with the last drawn state: new permanents, tokens, taps, counters, draws,
  // cards leaving play and life changes each get a short animation.
  diffForFx() {
    const g = this.game; const now = performance.now();
    const cur = { zone: new Map(), tapped: new Map(), ctr: new Map(), life: new Map(), owner: new Map() };
    for (const p of g.players) {
      cur.life.set(p.id, p.life);
      for (const z of ['battlefield', 'hand', 'graveyard', 'exile', 'command']) for (const c of p[z]) { cur.zone.set(c.id, z); cur.owner.set(c.id, p); }
      for (const c of p.battlefield) { cur.tapped.set(c.id, c.tapped); cur.ctr.set(c.id, Object.values(c.counters).reduce((a, b) => a + b, 0)); }
    }
    const prev = this.fxPrev; this.fxPrev = cur;
    const leaving = []; const lifeDiffs = [];
    if (prev && fx.fxOn()) {
      for (const [id, z] of cur.zone) {
        const was = prev.zone.get(id);
        const c = z === 'battlefield' || z === 'hand' ? this.findCard(id) : null;
        if (z === 'battlefield' && was !== 'battlefield' && c) this.anim.set(id, { cls: c.isToken ? 'fx-token' : 'fx-enter', start: now, dur: c.isToken ? 700 : 480 });
        else if (z === 'battlefield' && prev.tapped.has(id) && prev.tapped.get(id) !== cur.tapped.get(id)) this.anim.set(id, { cls: cur.tapped.get(id) ? 'fx-tap' : 'fx-untap', start: now, dur: 300 });
        else if (z === 'battlefield' && (cur.ctr.get(id) || 0) > (prev.ctr.get(id) || 0)) this.anim.set(id, { cls: 'fx-counter', start: now, dur: 650 });
        else if (z === 'hand' && was !== 'hand' && c?.owner === this.me) this.anim.set(id, { cls: 'fx-draw', start: now, dur: 420 });
      }
      for (const [id, z] of prev.zone) if (z === 'battlefield' && cur.zone.get(id) !== 'battlefield' && this.rects.has(id)) leaving.push({ id, to: cur.zone.get(id), owner: cur.owner.get(id) || prev.owner.get(id) });
      for (const [pid, l] of cur.life) { const d = l - (prev.life.get(pid) ?? l); if (d) lifeDiffs.push([pid, d]); }
    }
    for (const [id, a] of this.anim) if (now - a.start > a.dur) this.anim.delete(id);
    const oldRects = this.rects; const oldHtml = this.htmlCache;
    return () => {
      for (const l of leaving) {
        const toEl = l.owner === this.me ? this.root.querySelector(`[data-zone=${l.to === 'exile' ? 'exile' : 'graveyard'}]`) : this.root.querySelector(`[data-seat=${l.owner?.id}] header`);
        fx.leave(oldRects.get(l.id), oldHtml.get(l.id), toEl, l.to);
      }
      for (const [pid, d] of lifeDiffs) {
        const el = this.root.querySelector(`[data-seat=${pid}] .life`);
        fx.floatText(el, (d > 0 ? '+' : '') + d, d > 0 ? 'pos' : 'neg');
        if (d < 0) fx.shake(el, 3);
      }
      // Remember where every permanent is drawn, for "leaves the battlefield" animations.
      this.rects = new Map(); this.htmlCache = new Map();
      if (fx.fxOn()) for (const el of this.root.querySelectorAll('.seat [data-card]')) { const r = el.getBoundingClientRect(); if (r.width) { this.rects.set(el.dataset.card, r); this.htmlCache.set(el.dataset.card, el.outerHTML.replace(/ fx-\w+/g, '').replace(/ style="animation-delay:[^"]*"/, '')); } }
    };
  }

  cardEl(c) { return c ? this.root.querySelector(`.seat [data-card="${c.id}"], .stack [data-card="${c.id}"]`) : null; }
  targetEl(t) {
    if (!t) return null;
    if (t.kind === 'player') return this.root.querySelector(`[data-seat=${t.player.id}] .life`);
    if (t.kind === 'perm') return this.cardEl(t.perm);
    return null;
  }

  // Who goes first (v1.77): show each player's d20 rolling, any re-rolls for ties, then the winner. If the winner is
  // the player at this device they pick who goes first (returns that player); otherwise tap or wait to continue.
  async firstRoll({ rounds, winner, players, choose }) {
    if (this.dead) return null;
    const anim = fx.fxOn(); const fast = this.watch?.mode === 'paced' ? this.watch.speed < 500 : this.settings.aiSpeed < 300;
    const name = (p) => (p === this.me && !this.watch ? 'You' : p.name);
    const wrap = document.createElement('div'); wrap.className = 'roll-wrap';
    wrap.innerHTML = `<div class="roll-box" role="dialog" aria-label="Who goes first"><h3>Who goes first?</h3><p class="hint roll-note">Everyone rolls a d20 — highest roll chooses.</p><div class="roll-rows">${players.map((p) => `<div class="roll-row" data-p="${p.id}"><span class="roll-name">${h(name(p))}</span><span class="d20" aria-label="d20">–</span></div>`).join('')}</div><div class="roll-out" aria-live="polite"></div></div>`;
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('open'));
    const row = (p) => wrap.querySelector(`.roll-row[data-p="${p.id}"]`);
    try {
      for (let i = 0; i < rounds.length; i++) {
        if (this.dead) return null;
        const r = rounds[i]; const inRound = new Set(r.map((x) => x.player));
        if (i) wrap.querySelector('.roll-note').textContent = 'Tie for highest — those players roll again.';
        for (const p of players) { const el = row(p); el.classList.toggle('out', !inRound.has(p)); el.classList.remove('top'); }
        const dice = r.map((x) => row(x.player).querySelector('.d20'));
        if (anim) {
          dice.forEach((d) => d.classList.add('spin'));
          const end = Date.now() + (fast ? 500 : 1100);
          while (Date.now() < end && !this.dead) { dice.forEach((d) => { d.textContent = String(1 + Math.floor(Math.random() * 20)); }); await sleep(70); }
          dice.forEach((d) => d.classList.remove('spin'));
        }
        r.forEach((x, k) => { dice[k].textContent = String(x.n); });
        const top = Math.max(...r.map((x) => x.n));
        r.filter((x) => x.n === top).forEach((x) => row(x.player).classList.add('top'));
        await sleep(anim ? (fast ? 350 : 800) : 150);
      }
      for (const p of players) row(p).classList.toggle('out', p !== winner);
      const out = wrap.querySelector('.roll-out');
      if (choose) {
        out.innerHTML = `<p><b>You won the roll!</b> Who goes first?</p><div class="acts col"><button class="btn go" data-first="${winner.id}">I'll go first</button>${players.filter((p) => p !== winner).map((p) => `<button class="btn ghost" data-first="${p.id}">${h(p.name)} goes first</button>`).join('')}</div>`;
        return await new Promise((resolve) => {
          out.addEventListener('click', (e) => { const b = e.target.closest('[data-first]'); if (!b) return; resolve(players.find((p) => p.id === b.dataset.first) || winner); });
        });
      }
      out.innerHTML = `<p><b>${h(winner === this.me && !this.watch ? 'You win' : `${winner.name} wins`)} the roll${winner.isAI ? ' and goes first' : ''}.</b></p><button class="btn go" data-go>Continue</button>`;
      await new Promise((resolve) => { out.querySelector('[data-go]').onclick = resolve; setTimeout(resolve, fast ? 1500 : 3500); });
      return null;
    } finally {
      wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 220);
    }
  }

  // Deck shuffle animation (v1.84): card backs split and riffle back together on that player's library, ~0.75 s
  // (~0.4 s in fast play). Several shuffles in a row for one player (a fetch land, then a tutor) play once. Never
  // blocks the game. Off with Settings → Shuffle animation, with Animations off, or with reduced motion.
  shuffleFx(pl) {
    const o = this.online;
    if (o?.role === 'host' && pl) { try { this.toGuests(() => ({ t: 'fx', k: 'shuffle', p: pl.index })); } catch { /* offline */ } }
    if (this.dead || !fx.fxOn() || this.settings.shuffleAnim === false || !pl) return;
    const now = performance.now(); this.shufAt ||= new Map();
    if (now - (this.shufAt.get(pl.id) ?? -1e9) < 1500) return;
    this.shufAt.set(pl.id, now);
    const fast = this.settings.aiSpeed < 300 || (this.watch && this.settings.aiSpeed < 500);
    requestAnimationFrame(() => {
      if (this.dead) return;
      const el = [...this.root.querySelectorAll(`.zbtn[data-lib="${pl.id}"]`), ...this.root.querySelectorAll(`[data-lib="${pl.id}"]`)].find((x) => x.getClientRects().length) || this.root.querySelector(`[data-seat="${pl.id}"] header`);
      fx.shuffle(el, { ms: fast ? 420 : 760, sleeve: pl.sleeve });
    });
  }

  async playFx(type, data) {
    if (this.dead || !fx.fxOn()) return;
    if (this.pending) { this.pending = false; }
    this.render();
    const fast = this.settings.aiSpeed < 300;
    try {
      if (type === 'attack') {
        await fx.lunge(data.attackers.map((a) => ({ el: this.cardEl(a.attacker), target: a.pw ? this.cardEl(a.pw) : this.root.querySelector(`[data-seat=${a.defender.id}] header`) })));
      } else if (type === 'hits') {
        // One bump per attacker (blocked attackers hit their first blocker; unblocked ones hit the player).
        const seen = new Set(); const jobs = [];
        for (const [src, tgt] of data.hits) {
          if (seen.has(src) || src.controller !== this.game.combat?.attacker) continue;
          seen.add(src);
          jobs.push(fx.bump(this.cardEl(src), this.targetEl(tgt), { sparkColor: tgt.kind === 'player' ? '#ff6b5a' : '#ffd27a' }));
        }
        await Promise.all(jobs);
      } else if (type === 'cast') {
        const { card, player } = data;
        if (player === this.me) return;
        const d = card.def;
        const html = `<b>${h(d.name)}</b>${manaCost(d.manaCostStr)}<small>${h(d.typeLine)}</small><p>${manaSymbols(h(d.oracle.slice(0, 160)))}</p>`;
        await fx.castReveal(this.settings.showArt === false ? null : d.image?.normal, html, this.root.querySelector(`[data-seat=${player.id}] header`), fast ? 300 : 700);
      } else if (type === 'bounty') { // Bounty mode: the poster flips over, gets stamped, or the pile restocks
        const el = this.root.querySelector('.bounty-poster');
        if (el) { el.dataset.fx = data.kind; await sleep(fast ? 450 : 1200); delete el.dataset.fx; }
      } else if (type === 'plane') { // Planechase mode: the die tumbles, or the strip slides to a new plane
        const el = this.root.querySelector('.plane-strip');
        if (el) { el.dataset.fx = data.kind === 'roll' ? `roll-${data.face}` : 'walk'; await sleep(fast ? 400 : data.kind === 'roll' && data.face === 'blank' ? 700 : 1100); delete el.dataset.fx; }
      } else if (type === 'scheme') { // Archenemy mode: the scheme's name flashes up big in the middle of the screen
        const box = document.createElement('div'); box.innerHTML = schemeRevealHtml(data.id); const el = box.firstElementChild;
        if (el) { this.root.appendChild(el); await sleep(fast ? 700 : 1700); el.remove(); }
      } else if (type === 'zap') {
        const from = data.source?.zone === 'battlefield' ? this.cardEl(data.source) : this.root.querySelector(`[data-seat=${(data.source?.controller || data.source?.owner)?.id}] header`);
        await fx.zap(from, this.targetEl(data.target));
      }
    } catch (e) { console.warn('fx', e); }
  }

  // ---------- input ----------
  onClick(e) {
    if (this.suppressClick) { this.suppressClick = false; return; }
    const t = e.target.closest('[data-ui],[data-card],[data-player],[data-def],[data-zone],[data-expand],[data-stack],[data-zoomto],[data-pzone],[data-qa]');
    if (!t) {
      // Tapping an empty part of a seat on the table zooms into that board.
      const z = e.target.closest('[data-zoom]'); if (z) { this.zoom = z.dataset.zoom; this.render(); }
      return;
    }
    const m = this.mode;
    if (t.dataset.qa != null && m?.kind === 'assist' && m.qa) return this.runQuick(m, +t.dataset.qa);
    if (t.dataset.ui === 'askcard') { if (m?.source?.def) this.showPeek(m.source); return; } // v1.162
    if (t.dataset.ui === 'table') { this.zoom = null; return this.render(); }
    if (t.dataset.zoomto) { this.zoom = t.dataset.zoomto; return this.render(); }
    if (t.dataset.pzone) { const [pid, zone] = t.dataset.pzone.split(':'); const p = this.game.players.find((x) => x.id === pid); if (p) this.zoneSheet(p, zone); return; }
    if (t.dataset.ui) return this.onButton(t.dataset.ui, t);
    if (t.dataset.expand) { const p = this.game.players.find((x) => x.id === t.dataset.expand); if (p) this.boardSheet(p); return; }
    if (t.dataset.def) {
      if (m?.kind === 'attack') {
        if (t.dataset.def.startsWith('pw:')) { const c = this.findCard(t.dataset.def.slice(3)); if (c) { m.pw = c; m.defender = this.game.guardOf(c); } }
        else { m.defender = this.game.players.find((p) => p.id === t.dataset.def); m.pw = null; }
        this.render();
      }
      return;
    }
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
      if (m?.kind === 'attack' && c.zone === 'battlefield' && c.def.types.includes('battle') && this.game.guardOf(c) && this.game.guardOf(c) !== this.me) { m.pw = c; m.defender = this.game.guardOf(c); return this.render(); } // v1.177 (fixer A)
      if (m?.kind === 'attack' && c.controller === this.me && c.zone === 'battlefield') {
        if (this.game.canAttack(c)) { m.sel.has(c) ? m.sel.delete(c) : m.sel.set(c, { player: m.defender, pw: m.pw || null }); return this.render(); }
        if (this.game.isCreature(c)) { toast(this.cantAttackReason(c), 3500); return; }
      }
      if (m?.kind === 'attack' && c.zone === 'battlefield' && c.controller !== this.me && c.def.types.includes('planeswalker')) { m.pw = c; m.defender = c.controller; return this.render(); }
      if (m?.kind === 'block' && c.zone === 'battlefield') {
        if (c.controller === this.me && this.game.isCreature(c) && !c.tapped) { m.picked = m.picked === c ? null : c; return this.render(); }
        const atk = m.attackers.find((a) => a.attacker === c);
        if (atk && m.picked) {
          if (!this.game.canBlock(m.picked, c)) { toast(`${m.picked.def.name} can't block ${c.def.name}${this.cantBlockReason(m.picked, c)}.`, 3500); return; }
          m.assign.set(m.picked, c); m.picked = null; return this.render();
        }
      }
      if (this.watch) { this.showPeek(c); return; }
      return this.cardSheet(c);
    }
  }

  cantAttackReason(c) {
    const kw = this.game.keywords(c);
    if (c.tapped) return `${c.def.name} is tapped (sideways) — it was already used this turn.`;
    if (c.sick && !kw.has('haste')) return `${c.def.name} just arrived (the "z" badge) — it can attack from your next turn.`;
    if (kw.has('defender')) return `${c.def.name} has defender, so it can only block.`;
    if (kw.has('pacified')) return `${c.def.name} is stopped from attacking by another card.`;
    return `${c.def.name} can't attack right now.`;
  }
  cantBlockReason(b, a) {
    const ak = this.game.keywords(a); const bk = this.game.keywords(b);
    if (ak.has('flying') && !bk.has('flying') && !bk.has('reach')) return ' (it has flying — only flyers or reach can block it)';
    if (ak.has('unblockable')) return " (it can't be blocked)";
    if (this.game.protFrom(a, b)) return ' (it has protection from that blocker)';
    if (bk.has('pacified') || bk.has('cantblock')) return ' (something stops it from blocking)';
    if (ak.has('fear') || ak.has('intimidate') || ak.has('skulk') || ak.has('shadow')) return ` (${[...ak].find((k) => ['fear', 'intimidate', 'skulk', 'shadow'].includes(k))} limits who can block it)`;
    if ([...ak].some((k) => /walk$/.test(k))) return ' (landwalk — you control that land type)';
    return '';
  }

  pickTarget(cand) {
    const m = this.mode;
    // Check before aiming something harmful at your own card or yourself.
    const NEG = ['damage', 'destroy', 'exile', 'bounce', 'tap', 'loseLife', 'discard', 'mill', 'edict', 'counter', 'chaosWarp', 'minus', 'fight'];
    const mine = (cand.kind === 'perm' && cand.perm.controller === this.me) || (cand.kind === 'player' && cand.player === this.me);
    if (mine && NEG.includes(m.effect?.type) && !m.picked.includes(cand) && !m.warned) {
      this.human.yesNo(this.game, this.me, `That's ${cand.kind === 'player' ? 'you' : 'your own ' + cand.perm.def.name}. Target it anyway?`).then((y) => { if (y && this.mode === m) { m.warned = true; this.pickTarget(cand); } });
      return;
    }
    const i = m.picked.indexOf(cand);
    if (i >= 0) m.picked.splice(i, 1); else if (m.picked.length < m.count) m.picked.push(cand);
    if (m.count === 1 && !m.upTo && m.picked.length === 1) { const r = m.resolve; this.mode = null; r(m.picked); }
    this.render();
  }

  onButton(id, el) {
    if (this.watch && /^w(next|play|mode|speed|summary)$/.test(id)) return this.watchButton(id, el);
    const m = this.mode; const g = this.game;
    // A fast double tap would otherwise answer the next prompt too (e.g. skip combat).
    if (['pass', 'endturn', 'attack', 'attackall', 'noattack', 'block', 'done', 'confirm', 'cancel'].includes(id) && performance.now() - (this.modeAt || 0) < 350) return;
    const done = (v) => { const r = m.resolve; this.mode = null; this.render(); r(v); };
    if (/^emblem\d+$/.test(id) && m?.resolve) { const a = this.currentActs().filter((z) => z.perm?.isEmblem)[+id.slice(6)]; if (a) done(a); return; }
    switch (id) {
      case 'menu': return this.menuSheet();
      case 'unstick': return this.unstickSheet();
      case 'duelai': { const gs = this.game.players[+el?.dataset?.seatI]; if (gs?.ctrl?.away) { gs.ctrl.letAI(); this.game.log(`An AI plays ${gs.name}'s seat until they rejoin.`, 'warn'); } return this.render(); }
      case 'duelleave': return this.onExit();
      case 'duelrejoin': { const rec = readPvp(); this.onExit(); if (rec) document.dispatchEvent(new CustomEvent('duelrejoin', { detail: rec })); return; }
      case 'undo': return this.doUndo();
      case 'legend': return this.legendSheet();
      case 'bounty': return sheet(bountySheetHtml(this.game), { tall: true });
      case 'plane': return sheet(planeSheetHtml(this.game, this.me), { tall: true });
      case 'scheme': return sheet(schemeSheetHtml(this.game, this.me), { tall: true });
      case 'planardie': { const a = this.currentActs().find((z) => z.type === 'planarDie'); if (a && m?.resolve) done(a); return; }
      case 'log': this.logOpen = !this.logOpen; return this.render();
      case 'tools': return this.toolsSheet();
      case 'gameover': return this.gameOver(g.winner);
      case 'pass': if (m) done({ type: 'pass' }); return;
      case 'endturn': this.human.skipToEnd = g.turn; if (m) done({ type: 'pass' }); return;
      case 'hint': return this.coachHint();
      case 'tutwhy': this.tutWhy = !this.tutWhy; return this.render();
      case 'tutok': this.tutorial?.ack(this._tut?.note); return this.render();
      case 'tutmenu': return this.tutMenu();
      case 'devfix': if (m?.kind === 'assist') { const open = () => fixEditor(m.texts, { card: m.source.def.name, oracle: m.source.def.oracle, typeLine: m.source.def.typeLine }, () => this.reparseAll()); if (devUnlocked()) open(); else devUnlock(checkDevCode, open); } return;
      case 'attack': if (m) done([...m.sel].map(([attacker, t]) => ({ attacker, defender: t.player, pw: t.pw && t.pw.zone === 'battlefield' ? t.pw : undefined }))); return;
      case 'attackall': if (m) { for (const c of this.me.battlefield) if (g.canAttack(c)) m.sel.set(c, { player: m.defender, pw: m.pw || null }); this.render(); } return;
      case 'noattack': if (m) done([]); return;
      case 'block': if (m) done([...m.assign].map(([blocker, attacker]) => ({ blocker, attacker }))); return;
      case 'clearblocks': if (m) { m.assign.clear(); m.picked = null; this.render(); } return;
      case 'cancel': if (m) done([]); return;
      case 'confirm': if (m) done(m.picked); return;
      case 'qaclear': if (m?.kind === 'assist') { m.qaUsed = null; this.render(); } return;
      case 'done': if (m) done(m.kind === 'assist' && m.qaUsed ? { quick: m.qa, used: m.qaUsed } : true); return;
      case 'flag': if (m?.kind === 'assist') reportIssue({ game: this.game, card: m.source.def.name, texts: m.texts, oracle: m.source.def.oracle }); return;
      case 'skipcard': if (m) { this.skipCards.add(m.source.def.name); toast(`Won't stop for ${m.source.def.name} again this game.`); done(true); } return;
    }
  }

  // ---------- sheets ----------
  cardSheet(c) {
    const g = this.game; const d = c.def; const me = this.me;
    const acts = this.currentActs().filter((a) => (a.card || a.perm) === c);
    const onBf = c.zone === 'battlefield';
    const mine = c.owner === me || c.controller === me;
    const src = onBf && c.controller === me ? manaSources(g, me).find((s2) => s2.perm === c) : null;
    const big = this.settings.showArt === false ? null : d.image?.normal;
    const zones = ['hand', 'battlefield', 'graveyard', 'exile', 'library', 'library-bottom', ...(c.isCommander || c.isSignature ? ['command'] : [])].filter((z) => z !== c.zone);
    const PROTN = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', all: 'everything', creatures: 'creatures' };
    const kwSet = onBf ? g.keywords(c) : new Set();
    const fromOthers = onBf && g.effectSourcesFor ? g.effectSourcesFor(c) : [];
    const kw = [...kwSet].filter((k) => !['pacified', 'noabilities', 'protection'].includes(k) && !k.startsWith('prot:')).map((k) => (k === 'cantblock' ? "can't block" : k));
    const prots = [...kwSet].filter((k) => k.startsWith('prot:')).map((k) => (k.startsWith('prot:sub:') ? `${k[9].toUpperCase()}${k.slice(10)}s` : PROTN[k.slice(5)]));
    if (prots.length) kw.push(`protection from ${prots.join(', ')}`);
    if (kwSet.has('noabilities')) kw.push('has lost its abilities');
    const CN = { p1p1: '+1/+1', m1m1: '−1/−1', loyalty: 'Loyalty', defense: 'Defense' };
    const counters = Object.entries(c.counters).filter(([, v]) => v > 0);
    const myKw = onBf ? g.manualKeywords(c) : [];
    const tokens = (d.tokenParts || []).filter((t) => t.id);
    const legal = d.legal ? `<span class="legal ${d.legal}">Commander: ${h(d.legal.replace('_', ' '))}</span>` : '';
    const s = sheet(`
      <div class="cardsheet">
        ${big ? `<img class="big" src="${h(big)}" alt="${h(d.name)}">` : ''}
        <div class="info">
          <h3>${h(d.name)} ${manaCost(d.manaCostStr)}</h3>
          <p class="type">${linkType(d.typeLine)}${onBf && g.isCreature(c) ? ` · <b>${g.power(c)}/${g.toughness(c)}</b>${c.damage ? ` (${c.damage} damage)` : ''}` : ''}</p>
          ${onBf && d.types.includes('battle') ? `<p class="kw">Defense ${c.counters.defense || 0}${g.guardOf(c) ? ` · protected by ${h(g.guardOf(c) === me ? 'you' : g.guardOf(c).name)}` : ''}</p>` : ''}
          ${kw.length ? `<p class="kw">${linkText(kw.join(' · '))}</p>` : ''}
          <p class="oracle">${linkText(d.oracle, d.name)}</p>${secondHalf(d)}${protoLine(d)}
          ${fromOthers.length ? `<p class="kw from-others"><b>From other cards:</b><br>${fromOthers.map((x) => `${h(x.src.def.name)}${x.src.controller !== c.controller ? ` <small>(${h(x.src.controller === me ? 'you' : x.src.controller.name)})</small>` : ''}: ${linkText(x.text, x.src.def.name)}`).join('<br>')}</p>` : ''}
          ${c.zone === 'command' ? `<p class="kw">Commander tax: +${g.commanderTax(c)}</p>` : ''}
          ${d.artist ? `<p class="artist">Illustrated by ${h(d.artist)}</p>` : ''}
          ${onBf && g.pairOf?.(c) ? `<p class="kw">Paired with ${h(g.pairOf(c).def.name)} (soulbond)</p>` : ''}
          ${c.attachedTo ? `<p class="kw">Attached to ${h(c.attachedTo.def.name)}</p>` : ''}
          ${d.unhandledStatic?.length ? `<p class="warnline">Not automated: ${h(d.unhandledStatic.join(' ').slice(0, 220))}</p>` : ''}
        </div>
        ${acts.length ? `<div class="acts">${acts.map((a, i) => `<button class="btn go" data-a="${i}">${h(a.label)}</button>`).join('')}</div>` : ''}
        ${src && !c.tapped ? `<div class="acts">${[...new Set(src.units.flat())].map((col) => `<button class="btn ghost" data-mana="${col}">Tap for ${sym(col)}</button>`).join('')}</div>` : ''}
        ${onBf ? `<div class="ctrrow">${counters.map(([k, v]) => `<span class="ctrchip"><button data-ctr="${h(k)}" data-v="-1" aria-label="Remove">−</button><b>${v}</b> ${h(CN[k] || k)}<button data-ctr="${h(k)}" data-v="1" aria-label="Add">+</button></span>`).join('')}
          <select class="addctr" aria-label="Add a counter"><option value="">+ Counter…</option>${['p1p1', 'm1m1', 'loyalty', 'charge', 'shield', 'stun', 'lore', 'time', 'oil', 'other'].map((k) => `<option value="${k}">${CN[k] || k[0].toUpperCase() + k.slice(1)}</option>`).join('')}</select></div>` : ''}
        ${onBf ? `<div class="ctrrow kwrow">${myKw.map((x) => `<span class="ctrchip kwchip">✦ ${h(kwName(x.kw))}${x.eot ? ' <small>this turn</small>' : ''}<button data-unkw="${h(x.kw)}" aria-label="Remove ${h(kwLabel(x.kw))}">✕</button></span>`).join('')}
          <select class="addkw" aria-label="Add an ability token"><option value="">+ Ability…</option>${ABILITY_TOKENS.filter(([k]) => !myKw.some((x) => x.kw === k)).map(([k, l]) => `<option value="${h(k)}">${h(l)}</option>`).join('')}</select>
          <select class="kwdur" aria-label="How long"><option value="eot">Until end of turn</option><option value="stay"${this.kwDur === 'stay' ? ' selected' : ''}>Stays</option></select></div>` : ''}
        ${onBf && tokens.length ? `<div class="acts">${tokens.map((t) => `<button class="btn ghost" data-tok="${h(t.id)}">Create ${h(t.name)} token</button>`).join('')}</div>` : ''}
        ${mine || onBf ? `<details class="manual"><summary>Manual adjustments</summary>
          <div class="grid">
            ${onBf ? `<button class="btn ghost" data-t="tap">${c.tapped ? 'Untap' : 'Tap'}</button>
            <button class="btn ghost" data-t="dmg+">1 damage</button>
            <button class="btn ghost" data-t="attach">${c.attachedTo ? 'Move attachment' : 'Attach to…'}</button>
            ${c.attachedTo ? '<button class="btn ghost" data-t="detach">Detach</button>' : ''}
            <button class="btn ghost" data-t="steal">${c.controller === me ? 'Give to opponent' : 'Gain control'}</button>` : ''}
            ${zones.map((z) => `<button class="btn ghost" data-move="${z}">→ ${z === 'library-bottom' ? 'Library bottom' : z === 'library' ? 'Library top' : ZONE_LABEL[z]}</button>`).join('')}
          </div></details>` : ''}
        <details class="manual rulings"><summary>Rulings &amp; legality</summary><div class="rul">${legal}<p class="hint">Loading…</p></div></details>
        <div class="acts"><button class="btn ghost" data-flagcard>🚩 Report a problem with this card</button>${devUnlocked() && !c.isToken ? '<button class="btn ghost" data-devcard>🛠 Edit this card (Dev)</button>' : ''}</div>
      </div>`, { tall: true });
    s.el.querySelector('.rulings').addEventListener('toggle', async (e) => {
      if (!e.target.open || e.target.dataset.done) return;
      e.target.dataset.done = 1;
      const box = e.target.querySelector('.rul');
      try {
        const rs = d.sfId ? await rulings(d.sfId) : [];
        box.innerHTML = legal + (rs.length ? `<ul>${rs.map((r) => `<li><small>${h(r.published_at)}</small> ${manaSymbols(h(r.comment))}</li>`).join('')}</ul>` : '<p class="hint">No rulings for this card.</p>');
      } catch { box.innerHTML = legal + '<p class="hint">Couldn\'t load rulings (offline?).</p>'; }
    });
    s.el.querySelector('.addctr')?.addEventListener('change', (e) => {
      let k = e.target.value; if (!k) return;
      if (k === 'other') k = 'counter';
      this.markUndo(); g.adjustCounter(c, k, 1); g.checkSBA(); s.close(); this.render(); this.cardSheet(c);
    });
    s.el.querySelector('.kwdur')?.addEventListener('change', (e) => { this.kwDur = e.target.value; }); // remembered for the next token
    s.el.querySelector('.addkw')?.addEventListener('change', (e) => {
      const k = e.target.value; if (!k) return;
      const eot = s.el.querySelector('.kwdur')?.value !== 'stay';
      this.markUndo(); g.addManualKeyword(c, k, eot); s.close(); this.render(); this.cardSheet(c);
    });
    s.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.word) { openDictionary({ query: b.dataset.word }); return; } // v1.193: on top of this screen; closing it comes back here
      if (b.dataset.flagcard != null) { s.close(); reportIssue({ game: this.game, card: c.isToken ? '' : c.def.name, oracle: c.def.oracle }); return; }
      if (b.dataset.devcard != null) { s.close(); cardLab(c.def.name, { onSaved: () => this.applyCardEdit(c.def.name) }); return; }
      if (b.dataset.a != null) { const a = acts[+b.dataset.a]; s.close(); const m = this.mode; if (m && (m.kind === 'main' || m.kind === 'instant')) { this.mode = null; this.render(); m.resolve(a); } return; }
      if (b.dataset.unkw) { this.markUndo(); g.removeManualKeyword(c, b.dataset.unkw); s.close(); this.render(); if (c.zone === 'battlefield') this.cardSheet(c); return; }
      if (b.dataset.ctr) { this.markUndo(); g.adjustCounter(c, b.dataset.ctr, +b.dataset.v); await g.checkSBA(); s.close(); this.render(); if (c.zone === 'battlefield') this.cardSheet(c); return; }
      if (b.dataset.tok) {
        b.disabled = true;
        try { const sf = await tokenById(b.dataset.tok); if (sf) { this.markUndo(); await g.createTokenFromSf(c.controller, sf); } else toast('Token not found on Scryfall.'); }
        catch { toast("Couldn't load the token (offline?). Use Tools → Create token."); }
        s.close(); this.render(); return;
      }
      if (b.dataset.mana) { this.markUndo(); await tapForMana(g, me, c, b.dataset.mana); s.close(); this.render(); return; }
      if (b.dataset.move) { s.close(); this.markUndo(); await g.manualMove(c, b.dataset.move); g.log(`(Manual) ${d.name} → ${b.dataset.move}.`); this.render(); return; }
      const t = b.dataset.t;
      if (!t) return;
      this.markUndo();
      if (t === 'tap') c.tapped = !c.tapped;
      else if (t === 'dmg+') { c.damage++; await g.checkSBA(); }
      else if (t === 'detach') { g.log(`(Manual) ${d.name} is detached.`); c.attachedTo = null; }
      else if (t === 'attach') { s.close(); return this.attachSheet(c); }
      else if (t === 'steal') {
        const opps = g.opponents(me);
        if (c.controller === me && opps.length > 1) { s.close(); const pick = await this.human.pickPlayer('Give control to…', opps); if (!pick) return; this.moveControl(c, pick); return; }
        this.moveControl(c, c.controller === me ? opps[0] : me);
      }
      s.close(); this.render();
    });
  }

  attachSheet(c) {
    const g = this.game;
    const targets = g.allPerms().filter((p) => p !== c);
    const s = sheet(`<h3>Attach ${h(c.def.name)} to…</h3><div class="cardgrid">${targets.map((p) => this.cardHtml(p, { mini: true })).join('')}</div>`, { tall: true });
    s.el.addEventListener('click', (e) => {
      const el = e.target.closest('[data-card]'); if (!el) return;
      const t = targets.find((p) => p.id === el.dataset.card);
      c.attachedTo = t; g.log(`(Manual) ${c.def.name} is attached to ${t.def.name}.`);
      s.close(); this.render();
    });
  }

  // ---------- drag & drop, long-press preview ----------
  bindPointer() {
    const root = this.root;
    const down = (e) => {
      const el = e.target.closest('.card[data-card]');
      if (!el || el.closest('.sheet') || e.button > 0) return;
      if (this.ptr?.drag) return; // ignore a second finger during a drag
      const c = this.findCard(el.dataset.card); if (!c) return;
      const st = { el, c, x: e.clientX, y: e.clientY, id: e.pointerId, drag: false };
      this.ptr = st;
      // WebKit keeps sending touch events to the touched element even if it leaves the page.
      el.addEventListener('pointerup', (ev) => end(ev), { once: true });
      el.addEventListener('pointercancel', (ev) => end(ev, true), { once: true });
      el.classList.add('holding');
      st.timer = setTimeout(() => { el.classList.remove('holding'); if (this.ptr === st && !st.drag) { st.peek = true; this.showPeek(c); } }, HOLD_MS);
    };
    const move = (e) => {
      const st = this.ptr; if (!st || e.pointerId !== st.id) return;
      const dx = e.clientX - st.x; const dy = e.clientY - st.y;
      if (!st.drag) {
        if (Math.hypot(dx, dy) < 10) return;
        clearTimeout(st.timer); st.el.classList.remove('holding');
        if (st.peek) return;
        const me = this.me; const c = st.c;
        const draggable = (['hand', 'command'].includes(c.zone) && c.owner === me) || (c.zone === 'battlefield' && c.controller === me);
        // Mostly-horizontal swipes scroll the hand/rows instead.
        if (!draggable || Math.abs(dx) > Math.abs(dy) * 1.2) { this.releasePtr(); return; }
        st.drag = true;
        st.ghost = st.el.cloneNode(true); st.ghost.classList.add('dragghost'); st.ghost.classList.remove('tapped');
        document.body.appendChild(st.ghost);
        st.el.classList.add('dragging');
        try { st.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      }
      e.preventDefault();
      st.ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -70%) rotate(-4deg)`;
      const t = this.dropTarget(e.clientX, e.clientY);
      this.root.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop'));
      t?.el?.classList.add('drop');
    };
    const end = async (e, cancel) => {
      const st = this.ptr; if (!st || e.pointerId !== st.id) return;
      this.releasePtr(); clearTimeout(st.timer); st.el.classList.remove('holding');
      // The preview stays open after a hold; it closes with its ✕.
      if (st.peek) { this.swallowNextClick(); swallowClick(); return; }
      if (!st.drag) return;
      this.swallowNextClick();
      st.ghost.remove(); st.el.classList.remove('dragging');
      this.root.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop'));
      if (cancel) return;
      const t = this.dropTarget(e.clientX, e.clientY);
      if (t) await this.drop(st.c, t);
    };
    const ctx = (e) => {
      const el = e.target.closest('.card[data-card]'); if (!el || el.closest('.sheet')) return;
      e.preventDefault();
      if (this.ptr?.peek) return;
      const c = this.findCard(el.dataset.card); if (c && e.pointerType !== 'touch') this.cardSheet(c);
    };
    // Move/up/cancel are watched on the whole window: the board redraws while a finger is down
    // (AI actions, timers), which removes the touched element, so its own release event would be lost.
    const hideAll = () => { if (this.ptr) { clearTimeout(this.ptr.timer); this.ptr.el?.classList.remove('holding'); this.ptr.ghost?.remove(); this.ptr.el?.classList.remove('dragging'); this.releasePtr(); } this.hidePeek(); };
    const vis = () => { if (document.hidden) hideAll(); };
    this.ptrHandlers = [
      [root, 'pointerdown', down], [window, 'pointermove', move], [window, 'pointerup', (e) => end(e)],
      [window, 'pointercancel', (e) => end(e, true)], [root, 'contextmenu', ctx], [window, 'blur', hideAll], [document, 'visibilitychange', vis],
    ];
    for (const [t, ev, fn] of this.ptrHandlers) t.addEventListener(ev, fn, ev === 'pointermove' ? { passive: false } : undefined);
  }

  dropTarget(x, y) {
    const el = document.elementFromPoint(x, y); if (!el) return null;
    const z = el.closest('[data-zone]'); if (z) return { zone: z.dataset.zone, el: z };
    const me = el.closest('.seat.me'); if (me) return { zone: 'battlefield', el: me };
    const hand = el.closest('.hand'); if (hand) return { zone: 'hand', el: hand };
    const opp = el.closest('.seat.opp');
    // A card from your hand dropped anywhere on the table (even a zoomed opponent's board) is played to your battlefield.
    if (opp && this.ptr?.c?.zone === 'hand' && this.ptr.c.owner === this.me) return { zone: 'battlefield', el: opp };
    if (opp) return { zone: 'opp', id: opp.dataset.seat, el: opp };
    return null;
  }

  async drop(c, t) {
    const g = this.game;
    if (t.zone === c.zone) return;
    if (t.zone === 'battlefield') {
      const m = this.mode;
      const acts = this.currentActs().filter((a) => a.card === c && (a.type === 'land' || a.type === 'cast'));
      if (acts.length && m) { const a = acts.find((x) => !x.back) || acts[0]; this.mode = null; this.render(); m.resolve(a); return; }
      toast(c.def.isLand ? "You can't play a land right now." : "You can't cast that right now. Tap the card → Manual adjustments to put it in play anyway.", 4000);
      return;
    }
    if (t.zone === 'opp') {
      if (c.zone !== 'battlefield') return;
      const p = g.players.find((x) => x.id === t.id);
      if (p && !p.lost) { this.markUndo(); this.moveControl(c, p); }
      return;
    }
    if (['graveyard', 'exile', 'library', 'hand'].includes(t.zone)) {
      this.markUndo();
      await g.manualMove(c, t.zone);
      g.log(`(Manual) ${c.def.name} → ${t.zone}.`);
      this.render();
    }
  }

  // A double-faced card's preview has ⟲ to flip it, and starts on the face the card shows now (transformed, or an
  // MDFC played as its land side) (v1.70).
  showPeek(c) {
    const whole = c.frontDef || c.def; const faces = facesOf(whole);
    showPreview({ def: whole, face: faces && faceIndex(faces, c.def.name) === 1 ? 1 : 0, showArt: this.settings.showArt !== false });
  }
  hidePeek() { hidePreview(); }

  releasePtr() { this.ptr = null; if (this.renderDeferred) { this.renderDeferred = false; this.queueRender(); } }

  // Eat the synthetic click that follows a long-press or drag, but only briefly so a later real tap still works.
  swallowNextClick() {
    this.suppressClick = true;
    clearTimeout(this.swallowT);
    this.swallowT = setTimeout(() => { this.suppressClick = false; }, 400);
  }

  // ---------- keyboard shortcuts ----------
  onKey(e) {
    if (this.dead || e.target.closest?.('input, textarea, select')) return;
    const k = e.key;
    const click = (sel) => { const b = document.querySelector(sel); if (b && !b.disabled) { b.click(); return true; } return false; };
    const openSheet = [...document.querySelectorAll('.sheet-wrap.open')].at(-1); // the one on top
    if (k === 'Escape') { if (openSheet) { openSheet.click(); return; } if (this.logOpen) { this.logOpen = false; this.render(); return; } click('[data-ui=cancel]'); return; }
    if (openSheet) {
      if (k === 'Enter' || k === ' ') { if (click('.sheet-wrap.open .btn.go')) e.preventDefault(); }
      return;
    }
    if ((k === 'z' || k === 'Z') && (e.ctrlKey || e.metaKey || !e.altKey)) { e.preventDefault(); this.doUndo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === ' ' || k === 'Enter') { e.preventDefault(); click('.prompt .btn.go'); return; }
    if (this.watch && (k === 's' || k === 'S')) { this.watchSummary(false); return; }
    const map = { e: '[data-ui=endturn]', a: '[data-ui=attackall]', n: '[data-ui=noattack]', l: '[data-ui=log]', t: '[data-ui=tools]', m: '[data-ui=menu]', c: '[data-ui=clearblocks]' };
    if (map[k.toLowerCase()]) { if (k.toLowerCase() === 't') this.toolsSheet(); else click(map[k.toLowerCase()]); return; }
    if (k === 'g') return this.zoneSheet(this.me, 'graveyard');
    if (k === 'x') return this.zoneSheet(this.me, 'exile');
    if (k === '?') return this.keysSheet();
    if (/^[1-9]$/.test(k)) { const c = this.me.hand[+k - 1]; if (c) this.cardSheet(c); }
  }

  // Everything an opponent has: commander, creatures, other permanents and lands, with tapped state.
  boardSheet(p) {
    const g = this.game;
    const lands = p.battlefield.filter((c) => g.isLand(c) && !g.isCreature(c));
    const cre = p.battlefield.filter((c) => g.isCreature(c));
    const other = p.battlefield.filter((c) => !cre.includes(c) && !lands.includes(c));
    const sec = (title, list) => (list.length ? `<h4>${title} <small>${list.length}${list.some((c) => c.tapped) ? ` · ${list.filter((c) => c.tapped).length} tapped` : ''}</small></h4>
      <div class="cardgrid boardview">${list.map((c) => `<div class="bvwrap ${c.tapped ? 'is-tapped' : ''}">${this.cardHtml(c)}${c.tapped ? '<span class="tapbadge">Tapped</span>' : ''}${c.attachedTo ? `<span class="attbadge">on ${h(c.attachedTo.def.name)}</span>` : ''}${c.zone === 'command' && g.commanderTax(c) ? `<span class="attbadge">+${g.commanderTax(c)} tax</span>` : ''}</div>`).join('')}</div>` : '');
    const cmdDmg = Object.entries(p.commanderDamage).filter(([, v]) => v > 0);
    const s = sheet(`<h3 style="color:${p.color || 'inherit'}">${h(p.name)}'s board</h3>
      <p class="hint">${p.goldfish ? '' : `${h(p.deckName)} · `}<b>${lifeTxt(p.life)}</b> life · ${p.hand.length} in hand · ${p.library.length} in library${p.poison ? ` · ${p.poison} poison` : ''}${cmdDmg.length ? ` · commander damage taken: ${cmdDmg.map(([id, v]) => `${h(g.allPerms().concat(g.players.flatMap((q) => q.command)).find((c) => c.id === id)?.def.name || 'a commander')} ${v}`).join(', ')}` : ''}</p>
      ${p.dungeon || p.dungeonsDone?.length ? `<p class="hint">🏰 ${p.dungeon ? `In <b>${h(p.dungeon.room)}</b> (${h(p.dungeon.name)})` : 'Not in a dungeon'}${p.dungeonsDone?.length ? ` · completed: ${p.dungeonsDone.map(h).join(', ')}` : ''}</p>` : ''}
      ${p.emblems?.length ? `<p class="hint">✦ Emblem${p.emblems.length > 1 ? 's' : ''}: ${p.emblems.map((z) => h(z.text)).join(' · ')}</p>` : ''}
      ${sec('Command zone', p.command)}${sec('Creatures', cre)}${sec('Other permanents', other)}${sec('Lands', lands)}
      ${p.battlefield.length ? '' : '<p class="hint">Nothing in play yet.</p>'}
      <div class="acts"><button class="btn ghost" data-z="graveyard">Graveyard (${p.graveyard.length})</button><button class="btn ghost" data-z="exile">Exile (${p.exile.length})</button></div>
      <p class="hint">Tap a card to read it.</p>`, { tall: true });
    s.el.addEventListener('click', (e) => {
      const z = e.target.closest('[data-z]'); if (z) { s.close(); this.zoneSheet(p, z.dataset.z); return; }
      const cEl = e.target.closest('[data-card]'); if (!cEl) return;
      const c = p.battlefield.concat(p.command).find((x) => x.id === cEl.dataset.card);
      if (c) this.showPeek(c);
    });
  }

  // After a rule fix is saved mid-game, re-read every card so the fix applies right away.
  // A Dev card edit made mid-game: update that card's text and P/T everywhere and re-read its abilities.
  // (A changed type line only takes effect in new games.)
  applyCardEdit(name) {
    const g = this.game; const ov = cardOverride(name);
    for (const p of g.players) for (const z of ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command']) for (const c of p[z]) {
      if (c.def.name !== name) continue;
      const d = c.def; const orig = d._orig || (d._orig = { oracle: d.oracle, power: d.power, toughness: d.toughness });
      d.oracle = ov?.oracle_text ?? orig.oracle; if (ov?.power) d.power = ov.power; else d.power = orig.power; if (ov?.toughness) d.toughness = ov.toughness; else d.toughness = orig.toughness;
    }
    this.reparseAll(); toast('Card updated in this game');
  }
  reparseAll() {
    const g = this.game; const defs = new Set();
    for (const p of g.players) for (const z of ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command']) for (const c of p[z]) defs.add(c.def);
    for (const s of g.stack) defs.add(s.card.def);
    for (const d of defs) { try { parseAbilities(d); } catch (e) { console.warn('reparse', d.name, e); } }
    this.render();
  }

  coachOn() { return this.settings.coach !== false; }

  // ---------- guided Learn tutorial ----------
  // The guide box above the prompt: what to do now, a Why? with the rule behind it, and ⋯ (plan, restart, skip).
  tutHtml() {
    const tu = this.tutorial; this._tut = null;
    if (!tu || tu.skipped || this.watch || this.game.over) return '';
    if (!tu.onHold) tu.onHold = () => { if (!this.dead) this.render(); }; // v1.211: the partner waits on Got it
    let cur;
    try {
      const g = this.game; const m = this.mode;
      const kind = ['main', 'attack', 'block', 'instant', 'target'].includes(m?.kind) ? m.kind : null;
      const acts = m?.kind === 'main' ? this._acts : m?.kind === 'instant' ? g.legalActions(this.me, { instantOnly: true }) : null;
      // v1.211 one tap at a time: what you've picked so far while attacking or blocking.
      const sub = m?.kind === 'attack' ? { selected: [...m.sel.keys()] } : m?.kind === 'block' ? { picked: m.picked, assign: m.assign } : null;
      cur = tu.current(g, this.me, kind, { top: g.stack[g.stack.length - 1] || null, acts, sub });
    } catch (e) { return this.tutSnag(e); }
    if (!cur) return '';
    const r = this.me.turnsTaken || 0; const lesson = tu.lessonLine();
    const menu = '<button class="chip" data-ui="tutmenu" aria-label="Tutorial options">⋯</button>';
    const lessonHtml = lesson ? `<small class="tut-lesson">${h(lesson)}</small>` : '';
    // v1.211 "what just happened": a note waits for Got it before the next step shows.
    if (cur.note) {
      const nt = cur.note; this._tut = { ...cur, hl: nt.hl || [] };
      if (nt.text !== this.tutLastHint) { this.tutLastHint = nt.text; this.tutScroll = true; }
      return `<div class="tut note${nt.partner ? ' partner' : ''}" role="status">
      <div class="tut-h"><b>🎓 ${nt.partner ? 'Your partner' : 'See what happened'}</b>${menu}</div>${lessonHtml}
      <p>${manaSymbols(h(nt.text))}</p><div class="tut-ok"><button class="btn go small" data-ui="tutok">Got it</button></div></div>`;
    }
    this._tut = cur;
    if (cur.hint !== this.tutLastHint) { this.tutLastHint = cur.hint; this.tutWhy = false; this.tutScroll = true; }
    // v1.211 the reason is always visible: its first sentence shows under the hint, More shows the rest.
    const why = cur.why || ''; const cut = why.match(/^(.+?[.!?])\s+(\S.*)$/s);
    const first = cut ? cut[1] : why; const rest = cut ? cut[2] : '';
    return `<div class="tut${cur.off ? ' off' : ''}${cur.partner ? ' partner' : ''}" role="status">
      <div class="tut-h"><b>🎓 ${cur.partner ? 'Your partner' : `Tutorial · turn ${r}`}</b>${rest ? `<button class="chip" data-ui="tutwhy" aria-expanded="${this.tutWhy}">${this.tutWhy ? 'Less' : 'More'}</button>` : ''}${menu}</div>${cur.partner ? '' : lessonHtml}
      <p>${manaSymbols(h(cur.hint))}</p>${first ? `<p class="why">${manaSymbols(h(first))}${this.tutWhy && rest ? ` ${manaSymbols(h(rest))}` : ''}</p>` : ''}</div>`;
  }
  tutSnag(e) {
    console.error(e);
    if (this.tutorial) this.tutorial.skipped = true;
    toast('The guide hit a snag — keep playing!', 4000);
    return '';
  }
  // Glow on what the guide suggests: cards (hand, commander slot, your board, your partner's board), buttons, your partner.
  tutGlow() {
    const cur = this._tut; if (!cur?.hl?.length) return;
    try {
      const g = this.game; const me = this.me; const opp = g.players.find((p) => p !== me);
      for (const x of cur.hl) {
        const i = x.indexOf(':'); const k = x.slice(0, i); const name = x.slice(i + 1);
        const zone = { hand: me.hand, cz: me.command, bf: me.battlefield, opp: opp?.battlefield }[k];
        // v1.102: while choosing attackers, only glow the ones that can attack (e.g. the older of two Thopters).
        if (zone) { for (const c of zone.filter((y) => nameIs(y, name) && !(k === 'bf' && this.mode?.kind === 'attack' && (!g.canAttack(y) || this.mode.sel?.has(y))))) this.root.querySelectorAll(`[data-card="${c.id}"]`).forEach((el) => el.classList.add('tut-glow')); continue; }
        if (k === 'stack') for (const it of g.stack.filter((y) => nameIs(y.card, name))) this.root.querySelectorAll(`[data-stack="${it.id}"]`).forEach((el) => el.classList.add('tut-glow'));
        if (k === 'btn') this.root.querySelectorAll(`[data-ui="${name}"]`).forEach((el) => el.classList.add('tut-glow'));
        if (k === 'player' && opp) this.root.querySelectorAll(`[data-seat="${opp.id}"] > header, [data-def="${opp.id}"], [data-zoomto="${opp.id}"]`).forEach((el) => el.classList.add('tut-glow'));
      }
      if (this.tutScroll) {
        this.tutScroll = false;
        const el = this.root.querySelector('.hand .tut-glow, .zones .tut-glow');
        if (el?.scrollIntoView) el.scrollIntoView({ inline: 'center', block: 'nearest' });
      }
    } catch (e) { console.error(e); }
  }
  tutorialIntro() {
    const tu = this.tutorial; if (!tu?.t) return;
    const t = tu.t; const st = this.guide;
    const s = sheet(`<h3>🎓 ${h(st?.deckName || 'Tutorial')}</h3><p class="hint">${h(st?.commander || '')} · guided tutorial</p>
      <p>${manaSymbols(h(t.intro.plan))}</p>
      <h4>You'll learn</h4><ul class="tips">${t.intro.learn.map((x) => `<li>${h(x)}</li>`).join('')}</ul>
      <p class="hint">The guide box above the buttons says what to do and glows on the card to tap. Under it, a short line says why (tap <b>More</b> for the rest). After the big moments, a note shows what just happened: tap <b>Got it</b> to go on. You can always play something else: the guide adapts, and your practice partner stays easy to beat.</p>
      <div class="acts"><button class="btn go" data-k="ok">Start</button></div>`, { tall: true });
    s.el.addEventListener('click', (e) => { if (e.target.closest('[data-k=ok]')) s.close(); });
  }
  tutMenu() {
    const tu = this.tutorial; if (!tu) return;
    const s = sheet(`<h3>Tutorial</h3><div class="acts col">
      <button class="btn ghost" data-k="plan">Show the game plan</button>
      <button class="btn ghost" data-k="restart">Restart the tutorial</button>
      ${tu.skipped ? '' : '<button class="btn ghost" data-k="skip">Skip tutorial (turn the guide off)</button>'}</div>`);
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      s.close();
      if (b.dataset.k === 'plan') this.tutorialIntro();
      if (b.dataset.k === 'restart') { this.destroy(); this.onRematch?.(); }
      if (b.dataset.k === 'skip') { tu.skipped = true; tu.releaseAll(); this.render(); toast('Guide off. Your partner keeps playing its easy script.'); }
    });
  }
  // End of a tutorial: what you learned, then the usual summary.
  tutorialRecap(w) {
    this.render();
    const tu = this.tutorial; const t = tu.t; const me = this.me; const won = w === me;
    if (won) markTutorialDone(tu.key, { rounds: me.turnsTaken || 0, onScript: !tu.offScript && !tu.skipped });
    const conceded = won && this.game.players.some((p) => p !== me && p.lostReason === 'conceded');
    const s = sheet(`<h3>${won ? h(t.recap.title) : 'Tutorial over'}</h3>
      ${conceded ? '<p class="hint">Your practice partner conceded. Try the suggested plays next time to see the whole lesson.</p>' : ''}
      ${won ? `<h4>What you learned</h4><ul class="tips">${t.recap.points.map((x) => `<li>${manaSymbols(h(x))}</li>`).join('')}</ul>` : '<p>Tap Replay tutorial to try again.</p>'}
      <h4>How this deck plays</h4><p>${manaSymbols(h(t.recap.plan))}</p>
      <div class="acts col">${tu.onPlayReal ? '<button class="btn go" data-k="real">Play this deck for real <small>vs 1 Easy AI</small></button>' : ''}
        <button class="btn ghost" data-k="again">Replay tutorial</button><button class="btn ghost" data-k="sum">Game summary</button><button class="btn ghost" data-k="learn">Back to Learn</button></div>`, { dismissable: false, tall: true });
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      s.close();
      if (b.dataset.k === 'real') { this.destroy(); tu.onPlayReal(); }
      if (b.dataset.k === 'again') { this.destroy(); this.onRematch?.(); }
      if (b.dataset.k === 'sum') this.gameOver(w);
      if (b.dataset.k === 'learn') this.onExit();
    });
  }

  // Light table talk from the AI seats, reacting to big moments.
  chatter(msg) {
    if (this.settings.chatter === false || !this.game) return;
    const g = this.game; const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const byName = (n) => g.players.find((p) => p.name === n);
    // Personality-flavoured lines win half the time when the AI has a style.
    const STYLE = {
      aggro: { cmdr: ['Swing time!', 'No brakes on this one.', 'Hope you brought blockers.'], target: ['Out of my way!', 'Clearing a path.'], win: ['Too fast for you!', 'Should have blocked.'], out: ['Live fast, lose fast.', 'Next time I go even faster.'], hit: ['That just makes me angrier.'] },
      control: { cmdr: ['Everything is going to plan.', 'Now I have the answers.'], target: ['I was saving that for you.', 'Answered.'], win: ['Patience wins games.', 'All according to plan.'], out: ['I ran out of answers.', 'Hm. Miscalculated.'], hit: ['Noted. You\'re next.'] },
      politician: { cmdr: ['Let\'s keep this friendly, shall we?', 'Don\'t worry — I\'m not after you. Yet.'], target: ['You\'re winning, so you\'re the problem.', 'Nothing personal, it\'s politics.'], win: ['A fine alliance while it lasted.', 'Democracy has spoken.'], out: ['Et tu?', 'I thought we had a deal!'], hit: ['I won\'t forget that.', 'Remember who started this.'] },
    };
    const say = (p, ev, lines) => { const L = STYLE[p?.ctrl?.personality]?.[ev]; return pick(L && Math.random() < 0.5 ? L : lines); };
    let m; let who = null; let line = null;
    if ((m = /^(.+) is out: |^(You) are out: /.exec(msg))) {
      const p = m[2] ? this.me : byName(m[1]);
      if (p?.isAI && !p.goldfish) { who = p; line = say(p, 'out', ['GG, well played.', 'I\'ll get you next time!', 'Ouch. Good game.', 'Tell my deck I loved it.']); }
      else if (p === this.me) { who = g.alive.find((q) => q.isAI && !q.goldfish); line = pick(['One down!', 'Nothing personal.', 'Better luck next game.']); }
    } else if ((m = /^(.+) wins!$/.exec(msg))) { const p = byName(m[1]); if (p?.isAI) { who = p; line = p.sparring ? 'Keep training. Rematch?' : say(p, 'win', ['Good game!', 'That was close.', 'Rematch?']); } }
    else if ((m = /^(.+?) casts (.+?)(?: \(X=| targeting|\.$)/.exec(msg))) {
      const p = byName(m[1]);
      if (p?.isAI && p.command.concat(p.battlefield).some((c) => c.isCommander && c.def.name === m[2]) && Math.random() < 0.7) { who = p; line = say(p, 'cmdr', ['Behold my champion!', 'Here comes trouble.', 'Let\'s get this party started.', 'Back again!']); }
      else if (p?.isAI && / targeting (.+)\.$/.test(msg) && msg.includes(this.me.name) && Math.random() < 0.35) { who = p; line = say(p, 'target', ['Sorry, not sorry.', 'That one had to go.', 'Nothing personal!']); }
    } else if ((m = /^Sparring partner (casts removal|counters|casts a board wipe)/.exec(msg))) { who = g.players.find((p) => p.sparring); line = m[1] === 'counters' ? pick(['Not today!', 'Denied.']) : m[1].includes('wipe') ? 'Too many eggs in one basket!' : pick(['Not so fast!', 'Gotcha.', 'Play around that!']); }
    else if ((m = /deals (\d+) to (AI \d)/.exec(msg)) && +m[1] >= 7) { who = byName(m[2]); if (Math.random() < 0.5) line = say(who, 'hit', ['Ouch!', 'Hey, that hurt!', 'Noted.']); }
    if (!who || !line) return;
    const now = Date.now(); this.lastChat = this.lastChat || {};
    if (now - (this.lastChat[who.id] || 0) < 5000) return;
    this.lastChat[who.id] = now;
    setTimeout(() => this.bubble(who, line), 250);
  }
  bubble(p, text) {
    if (this.dead) return;
    const seat = this.root.querySelector(`[data-seat="${p.id}"] header`) || this.root.querySelector(`[data-seat="${p.id}"]`);
    if (!seat) return;
    const r = seat.getBoundingClientRect();
    const b = document.createElement('div'); b.className = 'bubble'; b.textContent = text; b.style.setProperty('--bc', p.color || '#888');
    b.style.left = Math.max(8, Math.min(window.innerWidth - 220, r.left + 40)) + 'px'; b.style.top = Math.max(8, r.top + 4) + 'px';
    document.body.appendChild(b);
    setTimeout(() => b.classList.add('out'), 2600); setTimeout(() => b.remove(), 3100);
  }

  // Coach: ask a strong AI what it would do in your seat, then explain it in plain words.
  async coachHint() {
    const g = this.game; const me = this.me; const m = this.mode; if (!m) return;
    const tc = this.tutorial && !this.tutorial.skipped ? this._tut : null;
    if (tc && !tc.off && tc.hint) { this.tutWhy = true; this.render(); toast('Guide: ' + tc.hint, 5000); return; }
    const ai = new AIController('hard'); ai.profile = { ...ai.profile, randomness: 0 };
    if (m.kind === 'main') {
      const a = await ai.mainAction(g, me, this._acts || g.legalActions(me));
      if (!a || a.type === 'pass') { toast(g.phase === 'main1' ? (me.battlefield.some((c) => g.canAttack(c)) ? 'Coach: nothing worth casting right now — head to combat.' : 'Coach: nothing worth casting right now — end your turn.') : 'Coach: you\'re done for this turn — end it.', 4500); return; }
      const c = a.card || a.perm; this.coachCard = c?.id || null; this.render();
      toast('Coach: ' + this.coachReason(a), 6000);
      return;
    }
    if (m.kind === 'attack') {
      const list = await ai.declareAttackers(g, me);
      m.sel.clear();
      for (const x of list) m.sel.set(x.attacker, { player: x.defender, pw: x.pw || null });
      this.render();
      if (!list.length) { toast('Coach: hold back this turn — their blockers would trade badly with your creatures.', 5000); return; }
      const targets = [...new Set(list.map((x) => x.defender.name))];
      toast(`Coach picked ${list.length} attacker${list.length > 1 ? 's' : ''} at ${targets.join(' and ')}${list.some((x) => x.defender.life <= 15) ? ' (low on life)' : ''}. Change anything, then tap Attack.`, 6000);
      return;
    }
    if (m.kind === 'block') {
      const bl = await ai.declareBlockers(g, me, m.attackers);
      m.assign.clear(); m.picked = null;
      for (const b of bl) m.assign.set(b.blocker, b.attacker);
      this.render();
      const dmg = m.attackers.reduce((s2, a) => s2 + (m.assignTo(a.attacker).length ? 0 : g.power(a.attacker)), 0);
      toast(bl.length ? `Coach set up ${bl.length} block${bl.length > 1 ? 's' : ''}; you'd take ${dmg}. Tap Done blocking to confirm.` : `Coach: no good blocks — take the ${dmg} damage (you're at ${me.life}).`, 6000);
    }
  }

  coachReason(a) {
    const g = this.game; const me = this.me;
    if (a.type === 'land') return `play ${a.card.def.name} first — you get one land a turn, and more mana means bigger plays.`;
    if (a.type === 'planarDie') return a.cost ? `roll the planar die again for {${a.cost}} — you have mana to spare.` : "roll the planar die — your first roll each turn is free, and it might set off the plane's chaos ability or move everyone to a new plane.";
    if (a.type === 'cycle') return `cycle ${a.card.def.name} — it isn't useful right now, so swap it for a fresh card.`;
    if (a.type === 'equip' && a.unattach) return `unattach ${a.perm.def.name}: it's a creature again.`;
    if (a.type === 'equip') return `equip ${a.perm.def.name} to make a creature stronger.`;
    if (a.type === 'activate' || a.type === 'loyalty') return `use ${a.perm.def.name}'s ability: "${String((a.type === 'loyalty' ? g.loyaltyOf(a.perm)[a.index] : (a.perm.zone === 'battlefield' ? g.activatedOf(a.perm) : a.perm.def.activated)[a.index])?.text || '').slice(0, 90)}".`;
    if (a.type === 'crew') return `crew ${a.perm.def.name} so it can attack.`;
    if (a.type === 'saddle') return `saddle ${a.perm.def.name}, then attack with it for its bonus.`;
    if (a.type !== 'cast') return 'this is the strongest play right now.';
    const d = a.card.def; const r = roles(d);
    if (a.card.zone === 'command' && a.card.isSignature) return `cast ${d.name}, your Signature Spell — it goes back to your command zone afterwards, so you can cast it again.`;
    if (a.card.zone === 'command') return `cast your commander, ${d.name} — it's the heart of your deck, and you can recast it if it dies.`;
    if (r.has('wipes')) return `cast ${d.name} — you're behind on the board, and it resets everything.`;
    if (r.has('removal')) return `cast ${d.name} to deal with an opponent's best threat.`;
    if (r.has('ramp')) return `cast ${d.name} — extra mana now lets you cast big spells sooner.`;
    if (r.has('draw')) return `cast ${d.name} to draw more cards so you don't run out of things to do.`;
    if (d.isCreature) return `cast ${d.name} (${d.power}/${d.toughness}) to build your board.`;
    return `cast ${d.name} — it's the best use of your ${me.battlefield.filter((c) => g.isLand(c)).length} lands this turn.`;
  }

  // v1.191: the Dictionary. "In this game" only uses cards this player can see: face-down cards and other hands are left out.
  dictSheet() {
    const open = this.game.players.flatMap((p) => [...p.battlefield, ...p.command, ...p.graveyard]).filter((c) => !c.flags?.faceDown && !c.faceDown);
    const cards = [...open, ...(this.watch && !this.watch.showHands ? [] : this.me.hand)].filter((c) => c.def).map((c) => ({ name: c.def.name, text: `${c.def.oracle || ''}\n${[...(c.def.keywords || [])].join(', ')}`, subtypes: c.def.types?.includes('creature') ? c.def.subtypes : [] }));
    return openDictionary({ cards });
  }
  legendSheet() {
    const rows = [
      ['Gold glow', 'You can play or use this now. Tap it, or drag it up from your hand.'],
      ['Sideways card', '"Tapped" — already used this turn. Your cards stand back up at the start of your turn.'],
      ['z', 'Just arrived. Creatures can\'t attack (or use ↷ abilities) until your next turn.'],
      ['4/3', 'Power / toughness: deals 4 combat damage, and is destroyed by 3 damage in one turn.'],
      ['+1 · ◆', '+1/+1 counters · loyalty on a planeswalker.'],
      ['Mana symbols', 'What a card costs. Lands make mana. When you pay, the app picks which to tap and you confirm (change this in Settings).'],
      ['♛ on a card', 'A commander — your leader. If it leaves play it goes back to the Commander slot and costs 2 more each time ("tax").'],
      ['♛ by a name', 'The monarch draws an extra card each turn. Deal them combat damage to take it.'],
      ['⚔ 8', 'Most damage that player has taken from one commander. 21 knocks them out.'],
      ['☣', 'Poison counters. 10 knocks a player out.'],
      ['Card fan · 📚', 'Cards in that player\'s hand · library (draw pile).'],
      ['GY · Exile', 'Graveyard (used and destroyed cards) · exile (removed from the game). They glow like your hand when a card in them can be played.'],
      ['⛓', 'Attached to another card (Equipment or Aura).'],
      ...(archenemyOf(this.game) ? [['SCHEME strip', 'Archenemy mode. The player marked ARCHENEMY sets a scheme in motion at the start of each of their turns, and goes first. Tap the strip for the whole card and the schemes so far.']] : []),
      ...(this.game.settings?.planechase ? [['PLANE strip', 'Planechase mode. The plane changes the game for everyone. On your turn, tap 🎲 Roll to roll the planar die: ✦ moves everyone to the next plane, ✺ sets off the plane\'s chaos ability. Tap the strip for the whole card.']] : []),
      ...(this.game.settings?.oathbreaker ? [['Signature', 'Oathbreaker mode. A Signature Spell waits in the command zone. Cast it while your planeswalker commander is on the battlefield; it comes back afterwards, +2 tax each time.']] : []),
      ...(this.game.settings?.bounties ? [['WANTED poster', 'Bounty mode. Do what the poster says on your turn to capture the Bounty and collect Treasure or a card. Tap the poster for the details.']] : []),
      ['Phase bar', 'Upkeep → Draw → Main 1 (play cards) → Combat (attack) → Main 2 → End. The gold one is now.'],
    ];
    const s = sheet(`<h3>What the symbols mean</h3><table class="keys legend">${rows.map(([a, b]) => `<tr><td><b>${a}</b></td><td>${b}</td></tr>`).join('')}</table><p class="hint">More in the 📖 <b>Guide</b> tab.</p><div class="acts"><button class="btn ghost" data-k="dict">📖 Look up a word</button></div>`, { tall: true });
    s.el.querySelector('[data-k=dict]').onclick = () => { s.close(); this.dictSheet(); };
  }

  guideSheet() {
    const st = this.guide; if (!st) return;
    const gd = st.guide;
    sheet(`<h3>${h(st.deckName)} — strategy</h3><section class="guide">
      <h4>Your commander</h4><p>${h(gd.commander)}</p>
      <h4>The plan</h4><ol>${gd.plan.map((x) => `<li>${h(x)}</li>`).join('')}</ol>
      <h4>Turn by turn</h4><dl class="turns">${gd.turns.map(([a, b]) => `<dt>${h(a)}</dt><dd>${h(b)}</dd>`).join('')}</dl>
      <h4>Cards to look for</h4><ul class="keycards">${gd.keyCards.map(([n, w]) => `<li><b>${h(n)}</b><span>${h(w)}</span></li>`).join('')}</ul>
      <h4>Tips</h4><ul class="tips">${gd.tips.map((x) => `<li>${h(x)}</li>`).join('')}</ul></section>`, { tall: true });
  }

  firstGameTips() {
    if (this.guide && !this.planShown) {
      this.planShown = true;
      const gd = this.guide.guide;
      const s = sheet(`<h3>Your game plan</h3><p class="hint">${h(this.guide.deckName)} · ${h(this.guide.commander)}</p>
        <ol class="tips">${gd.plan.map((x) => `<li>${h(x)}</li>`).join('')}</ol>
        <p class="hint">Your commander starts in the <b>Commander</b> slot next to your library. Full guide: ☰ → Strategy guide.</p>
        <div class="acts"><button class="btn go" data-k="ok">Got it</button></div>`, { onClose: () => setTimeout(() => this.firstGameTips(), 250) });
      s.el.addEventListener('click', (e) => { if (e.target.closest('[data-k=ok]')) s.close(); });
      return;
    }
    try { if (localStorage.getItem('edhsim.tips.v1')) return; localStorage.setItem('edhsim.tips.v1', '1'); } catch { return; }
    const s = sheet(`<h3>Quick tips</h3><ul class="tips">
      <li><b>Gold glow = playable.</b> Tap a glowing card, or drag it up from your hand onto the table.</li>
      <li><b>The gold button</b> in the bar above your hand moves the game along (to combat, end of turn…).</li>
      <li><b>Press and hold</b> any card for 1 second to read it (✕ closes it). Tap it for its menu.</li>
      <li><b>Sideways</b> means used this turn; <b>z</b> means it just arrived and can't attack yet.</li>
      <li>Stuck? Tap <b>💡 Hint</b> and the coach suggests a play and explains why.</li>
      <li>Tap <b>?</b> at the top any time to see what the symbols mean.</li></ul>
      <div class="acts"><button class="btn go" data-k="ok">Let's play</button></div>`);
    s.el.addEventListener('click', (e) => { if (e.target.closest('[data-k=ok]')) s.close(); });
  }

  keysSheet() {
    const rows = [['Space / Enter', 'Main button (pass, attack, confirm, done)'], ['Esc', 'Close a menu or cancel targeting'], ['Z', 'Undo (your main phase)'], ['E', 'End turn'], ['A', 'Attack with everything'], ['N', 'No attack'], ['1–9', 'Open a card in your hand'], ['G / X', 'Your graveyard / exile'], ['T', 'Tools'], ['L', 'Game log'], ['M', 'Menu'], ['Right-click', 'Card menu'], ['?', 'This list']];
    sheet(`<h3>Keyboard shortcuts</h3><table class="keys">${rows.map(([a, b]) => `<tr><td><kbd>${a}</kbd></td><td>${b}</td></tr>`).join('')}</table><p class="hint">On a phone: drag a card up from your hand to play it, drag a permanent onto Graveyard, Exile or Library, and press and hold any card for 1 second to see it large.</p>`);
  }

  moveControl(c, to) {
    const g = this.game;
    g.remove(c); c.controller = to; c.zoneOwner = to; to.battlefield.push(c); c.sick = true;
    g.log(`(Manual) ${to.name} gains control of ${c.def.name}.`); this.render();
  }

  zoneSheet(p, zone) {
    const list = p[zone];
    const shown = zone === 'library' ? this.zoneCan(p, 'library') : [...list].reverse();
    const s = sheet(`<h3>${h(p.name)} — ${ZONE_LABEL[zone]} (${list.length})</h3>
      ${zone === 'library' && p === this.me ? `<div class="acts"><button class="btn ghost" data-l="draw">Draw a card</button><button class="btn ghost" data-l="shuffle">Shuffle</button><button class="btn ghost" data-l="search">Search (move a card)</button><button class="btn ghost" data-l="mill">Mill 1</button><button class="btn ghost" data-l="top">Look at top 3</button></div>` : ''}
      <div class="cardgrid zonegrid">${shown.map((c) => (c.flags?.faceDown && c.owner !== this.me && c.flags.playBy !== this.me ? '<div class="card mini"><p class="empty">Face-down card</p></div>' : this.cardHtml(c, { mini: true }))).join('') || (zone === 'library' ? '' : '<p class="empty">Empty</p>')}</div>`, { tall: true });
    s.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-l]');
      const cardEl = e.target.closest('[data-card]');
      const g = this.game;
      if (cardEl) { const c = this.findCard(cardEl.dataset.card); s.close(); if (c) this.cardSheet(c); return; }
      if (!b) return;
      s.close();
      this.markUndo();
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
      <p>${p.isAI ? `AI · ${h(p.deckName)} · ${h(p.ctrl.difficulty)}` : p === this.me ? 'You' : `Online player · ${h(p.deckName)}`}</p>
      <div class="lifeadj"><button class="btn ghost" data-d="-5">−5</button><button class="btn ghost" data-d="-1">−1</button><span class="life big">${lifeTxt(p.life)}</span><button class="btn ghost" data-d="1">+1</button><button class="btn ghost" data-d="5">+5</button></div>
      <div class="acts"><button class="btn ghost" data-pz="poison">+1 poison</button><button class="btn ghost" data-z="graveyard">Graveyard (${p.graveyard.length})</button><button class="btn ghost" data-z="exile">Exile (${p.exile.length})</button>${p === this.me ? '<button class="btn ghost" data-z="library">Library</button>' : ''}</div>
      ${p.speed ? `<h4>Speed: ${p.speed} of 4${p.speed >= 4 ? ' (max speed)' : ''}</h4><p>Speed goes up by 1 once on each of ${p === this.me ? 'your turns when an opponent loses' : `${h(p.name)}'s turns when one of their opponents loses`} life. At speed 4, abilities that say "Max speed" work. Speed never goes away.</p>` : ''}
      ${cmd ? `<h4>Commander damage taken</h4><ul>${cmd}</ul>` : ''}`);
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.d) { this.markUndo(); g.adjustLife(p, +b.dataset.d); s.el.querySelector('.life').textContent = p.life; g.checkSBA(); }
      if (b.dataset.pz) { p.poison++; g.log(`(Manual) ${p.name} gets a poison counter.`); g.checkSBA(); s.close(); }
      if (b.dataset.z) { s.close(); this.zoneSheet(p, b.dataset.z); }
    });
  }

  toolsSheet() {
    const g = this.game; const me = this.me;
    const s = sheet(`<h3>Tools</h3><p class="hint">For doing something by hand, when a card needs it.</p><div class="gmenu">
      <h4>Cards</h4><div class="gm">${menuBtn('draw', '🃏', 'Draw a card')}${menuBtn('search', '🔍', 'Search my library')}${menuBtn('shuffle', '🔀', 'Shuffle my library')}${menuBtn('gy', '🪦', 'My graveyard')}</div>
      <h4>Table</h4><div class="gm">${menuBtn('tokens', '🪙', 'Make tokens…')}${menuBtn('mana', '💧', 'Add mana')}${menuBtn('untap', '⤴️', 'Untap all mine')}</div></div>
      <p class="hint">For anything else, tap a card or a player to move it, add counters, or change life totals.</p>`);
    s.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      s.close();
      const k = b.dataset.k;
      if (['draw', 'untap', 'shuffle', 'mana'].includes(k)) this.markUndo();
      if (k === 'tokens') return this.tokenSheet();
      if (k === 'draw') { await g.draw(me, 1); g.log('(Manual) You draw a card.'); }
      if (k === 'untap') me.battlefield.forEach((c) => (c.tapped = false));
      if (k === 'search') this.zoneSheet(me, 'library');
      if (k === 'shuffle') g.shuffleLibrary(me);
      if (k === 'gy') this.zoneSheet(me, 'graveyard');
      if (k === 'mana') { const c = await this.human.chooseColor(g, me, ['W', 'U', 'B', 'R', 'G', 'C']); me.pool.push(c); }
      this.render();
    });
  }

  // The token maker: tokens your deck makes, predefined tokens, Roles, common creatures, copies and custom tokens.
  async tokenSheet() {
    const g = this.game; const me = this.me;
    const mine = [...me.command, ...me.battlefield, ...me.hand, ...me.library, ...me.graveyard, ...me.exile];
    const parts = new Map();
    for (const c of mine) for (const t of c.def.tokenParts || []) if (!parts.has(t.id) && !/^(treasure|food|clue|blood|map|gold|powerstone|junk|lander|mutagen|shard|incubator)$/i.test(t.name)) parts.set(t.id, t);
    const deckToks = [...parts.values()].slice(0, 24);
    const chip = (k, label, sub = '') => `<button class="tchip" data-t="${k}">${label}${sub ? `<small>${sub}</small>` : ''}</button>`;
    const preHelp = { treasure: 'sac: any mana', food: '{2}: gain 3', clue: '{2}: draw', blood: 'rummage', map: 'explore', powerstone: '{C} for artifacts', junk: 'impulse draw', lander: '{2}: fetch a basic', mutagen: '+1/+1 counter', gold: 'sac: any mana', shard: 'scry & draw', incubator: 'becomes a creature', walker: '2/2 Zombie' };
    const s = sheet(`<h3>Make tokens</h3>
      <div class="tokrow"><label>How many <input type="number" name="n" min="1" max="30" value="1"></label><label>For <select name="who">${g.alive.map((p) => `<option value="${p.id}">${h(p.name)}</option>`).join('')}</select></label></div>
      ${deckToks.length ? `<h4>Your deck's tokens</h4><div class="tchips">${deckToks.map((t) => chip('sf:' + t.id, h(t.name))).join('')}</div>` : ''}
      <h4>Predefined</h4><div class="tchips">${Object.keys(PREDEFINED).map((k) => chip('pre:' + k, PREDEFINED[k].name, preHelp[k])).join('')}</div>
      <h4>Roles <small>(attach to a creature)</small></h4><div class="tchips">${Object.keys(ROLES).map((k) => chip('role:' + k, ROLES[k].name.replace(' Role', ''))).join('')}</div>
      <h4>Creatures</h4><div class="tchips">${COMMON_CREATURES.map((c, i) => chip('cr:' + i, c.name.replace(' Token', ''), `${c.power}/${c.toughness}${c.keywords.length ? ' ' + c.keywords.join(', ') : ''}`)).join('')}</div>
      <h4>Copies</h4><div class="tchips">${chip('copy', 'Copy a permanent')}${chip('populate', 'Populate')}</div>
      <details class="custom"><summary>Custom token</summary>
        <form class="tokform"><input name="name" placeholder="Name (e.g. Beast)" value="Beast"><input name="pt" placeholder="P/T" value="3/3" size="4">
        <select name="col"><option value="">Colourless</option><option>W</option><option>U</option><option>B</option><option>R</option><option selected>G</option></select>
        <input name="kw" placeholder="Keywords (flying, trample)"><input name="text" placeholder='Ability text (optional, e.g. "When this creature dies, draw a card.")'><button class="btn go">Create</button></form></details>`, { tall: true });
    const opts = () => ({ n: Math.max(1, Math.min(30, +s.el.querySelector('[name=n]').value || 1)), who: g.players.find((p) => p.id === s.el.querySelector('[name=who]').value) || me });
    const make = async (label, fn) => {
      const { n, who } = opts();
      this.markUndo(); s.close();
      for (let i = 0; i < n; i++) await fn(who);
      g.log(`(Manual) ${who.name} creates ${n} ${label}${n > 1 ? ' tokens' : ' token'}.`);
      toast(`${n} ${label} token${n > 1 ? 's' : ''} created`);
      this.render();
    };
    s.el.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const [pw, tg] = String(f.get('pt')).split('/');
      const kw = String(f.get('kw') || '').toLowerCase().split(/,\s*/).filter(Boolean);
      const name = String(f.get('name') || 'Token').trim();
      make(name, (who) => g.createToken(who, { name, subtypes: name.toLowerCase().split(/\s+/), p: pw || '1', t: tg || '1', colors: f.get('col') ? [f.get('col')] : [], keywords: kw, text: String(f.get('text') || '').replace(/^"|"$/g, '').toLowerCase() }));
    });
    s.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-t]'); if (!b) return;
      const [kind, key] = b.dataset.t.split(/:(.*)/s);
      if (kind === 'pre') return make(PREDEFINED[key].name, (who) => g.createToken(who, { kind: key, name: PREDEFINED[key].name }));
      if (kind === 'cr') { const c = COMMON_CREATURES[+key]; return make(c.name.replace(' Token', ''), (who) => g.createToken(who, { sf: c, name: c.name })); }
      if (kind === 'sf') {
        b.disabled = true; b.textContent = 'Loading…';
        const sf = await this.game.io.fetchToken?.(key);
        if (!sf) { toast('Could not load that token (offline?) — use Custom token'); b.disabled = false; return; }
        return make(sf.name.replace(/ Token$/, ''), (who) => g.createToken(who, { sf, name: sf.name }));
      }
      if (kind === 'role') {
        const { who } = opts();
        const cands = g.allPerms().filter((c) => g.isCreature(c));
        if (!cands.length) { toast('No creatures to attach a Role to'); return; }
        s.close();
        const [tgt] = await this.human.chooseCards(g, me, { title: `Attach a ${ROLES[key].name} to…`, cards: cands, min: 1, max: 1 });
        if (!tgt) return;
        this.markUndo();
        await g.runEffects([{ type: 'role', role: key, who: 'subject' }], { source: tgt, controller: who, targets: [], subject: tgt });
        this.render(); return;
      }
      if (kind === 'copy' || kind === 'populate') {
        const { n, who } = opts();
        const cands = kind === 'copy' ? g.allPerms().filter((c) => c.def.sf) : who.battlefield.filter((c) => c.isToken && g.isCreature(c));
        if (!cands.length) { toast(kind === 'copy' ? 'Nothing to copy' : 'No creature tokens to populate'); return; }
        s.close();
        const [src] = await this.human.chooseCards(g, me, { title: kind === 'copy' ? 'Copy which permanent?' : 'Populate: copy which token?', cards: cands, min: 1, max: 1 });
        if (!src) return;
        this.markUndo();
        for (let i = 0; i < n; i++) await g.createTokenFromSf(who, src.def.sf, src.def);
        this.render();
      }
    });
  }

  // ---------- watch mode ----------
  watchBarHtml() {
    const g = this.game; const w = this.watch;
    const btn = (id, label, cls = '') => `<button class="btn ${cls}" data-ui="${id}">${label}</button>`;
    if (g.over) return `<div class="prompt watchbar"><p>${g.winner ? `<b style="color:${g.winner.color}">${h(g.winner.name)}</b> (${h(g.winner.deckName)}) wins!` : 'Draw.'}</p><div class="btns">${btn('wsummary', 'Match summary', 'go')}</div></div>`;
    const who = w.pending?.pl || g.activePlayer();
    const now = w.pending ? `<b style="color:${who.color}">${h(who.name)}</b> ${w.pending.text}` : w.paused ? '<b>Paused</b> — tap Play or Summary' : `${h(g.activePlayer().name)}'s turn · ${PHASE_LABEL[g.phase] || g.phase}${g.stack.length ? ' · resolving' : ''}`;
    const speeds = [[1600, '½×'], [900, '1×'], [450, '2×'], [150, '4×']];
    const ctrl = w.mode === 'step'
      ? `${btn('wsummary', 'Summary', 'ghost')}${btn('wmode', 'Auto-play', 'ghost')}${w.pending ? btn('wnext', 'Next ▶', 'go') : '<button class="btn go" disabled>Next ▶</button>'}`
      : `${btn('wsummary', 'Summary', 'ghost')}${btn('wmode', 'Step', 'ghost')}<span class="speedseg">${speeds.map(([v, l]) => `<button class="${w.speed === v ? 'on' : ''}" data-ui="wspeed" data-v="${v}">${l}</button>`).join('')}</span>${btn('wplay', w.paused ? '▶ Play' : '⏸ Pause', 'go')}`;
    return `<div class="prompt watchbar ${w.pending ? 'decision' : ''}"><p class="wmode">${w.mode === 'step' ? 'Step by step — tap Next for each decision' : 'Watching'} · Round ${Math.max(1, ...g.players.map((p) => p.turnsTaken || 0))}</p><p class="now">${now}</p><div class="btns">${ctrl}</div></div>`;
  }

  // Pacing delay that respects pause.
  async watchWait(ms) {
    const w = this.watch; let t = 0;
    while (t < ms || w.paused) {
      if (this.dead) await new Promise(() => {});
      if (w.mode === 'step' && !w.paused) return;
      await sleep(50); if (!w.paused) t += 50;
    }
  }

  // Called after an AI decides, before the decision is carried out.
  async watchGate(pl, text, card) {
    if (this.dead) await new Promise(() => {});
    const w = this.watch;
    w.pending = { pl, text }; this.coachCard = card?.id || null; this.render();
    if (w.mode === 'paced') await this.watchWait(w.speed);
    if (w.mode === 'step') await new Promise((r) => { w.next = r; });
    w.pending = null; w.next = null; this.coachCard = null;
  }

  watchButton(id, el) {
    const w = this.watch;
    if (id === 'wnext') { w.next?.(); return; }
    if (id === 'wplay') { w.paused = !w.paused; this.render(); return; }
    if (id === 'wmode') { w.mode = w.mode === 'step' ? 'paced' : 'step'; w.paused = false; if (w.mode === 'paced') w.next?.(); this.render(); return; }
    if (id === 'wspeed') { w.speed = +el.dataset.v; this.render(); return; }
    if (id === 'wsummary') { this.watchSummary(this.game.over); }
  }

  // What has happened so far: totals per player, life chart, key moments and spells by round.
  watchSummary(final) {
    const g = this.game; const st = g.stats; const w = this.watch;
    const wasPaused = w.paused; if (!final) { w.paused = true; this.render(); }
    const rounds = Math.max(1, ...g.players.map((p) => p.turnsTaken || 0));
    if (final && !this.recorded) { this.recorded = true; st.life.push({ turn: g.turn, p: -1, round: rounds, lives: g.players.map((q) => Math.max(0, q.life)) }); }
    const card = (p) => {
      const casts = st.cast.filter((c) => c.p === p.index);
      const cre = p.battlefield.filter((c) => g.isCreature(c));
      const lands = p.battlefield.filter((c) => g.isLand(c));
      const cmdr = [...p.command, ...p.battlefield, ...p.graveyard, ...p.exile].find((c) => c.isCommander);
      const k = st.kills.find((x) => x.p === p.index);
      return `<div class="wcard" style="--seat:${p.color}"><h4>${h(p.name)} <small>${h(p.deckName)}</small></h4>
        <div class="bignums small"><div><b>${p.lost ? '✕' : lifeTxt(p.life)}</b><span>life</span></div><div><b>${st.dmg[p.index] || 0}</b><span>damage dealt</span></div><div><b>${casts.length}</b><span>spells cast</span></div><div><b>${st.tokens?.[p.index] || 0}</b><span>tokens made</span></div></div>
        <p class="hint">${lands.length} lands (${lands.filter((c) => !c.tapped).length} untapped) · ${cre.length} creatures · ${p.hand.length} in hand · ${p.library.length} in library${cmdr ? ` · commander ${cmdr.zone === 'battlefield' ? 'in play' : 'in ' + (cmdr.zone === 'command' ? 'the command zone' : cmdr.zone)}${st.cmdrCast[p.index] != null ? `, first cast round ${st.cmdrCast[p.index]}` : ''}` : ''}${(st.bigHit?.[p.index] || 0) ? ` · biggest attack ${st.bigHit[p.index]}` : ''}${k ? ` · <b>out in round ${k.round}</b> (${h(k.why)})` : ''}</p></div>`;
    };
    const byRound = new Map();
    for (const c of st.cast) { const r = Math.max(1, c.round); if (!byRound.has(r)) byRound.set(r, []); byRound.get(r).push(c); }
    const roundsHtml = [...byRound].sort((a, b) => b[0] - a[0]).map(([r, list]) => `<li><b>Round ${r}</b>${g.players.map((p) => { const mine = list.filter((c) => c.p === p.index); return mine.length ? `<div><i style="background:${p.color}"></i>${h(p.name)}: ${mine.map((c) => (c.cmdr ? `<b>${h(c.name)}</b>` : h(c.name))).join(', ')}</div>` : ''; }).join('')}</li>`).join('');
    const moments = g.logLines.filter((l) => l.cls === 'big' || (l.cls === 'combat' && /deals \d+ to (AI|You)|blocks:/.test(l.msg))).slice(-18).reverse().map((l) => `<li>${h(l.msg)}</li>`).join('');
    const s = sheet(`<h3>${final ? (g.winner ? `${h(g.winner.name)} wins` : 'Game over') : 'Match so far'} <small>round ${rounds}</small></h3>
      ${final && g.winner ? `<p class="hint">${h(g.winner.deckName)} beat ${g.players.filter((p) => p !== g.winner).map((p) => h(p.deckName)).reduce((s2, n, i, all) => s2 + (i === all.length - 1 ? ' and ' : ', ') + n)} in ${rounds} rounds.</p>` : ''}
      <div class="wcards">${g.players.map(card).join('')}</div>
      ${this.lifeChart()}
      ${moments ? `<h4>Key moments <small>latest first</small></h4><ul class="moments">${moments}</ul>` : ''}
      ${roundsHtml ? `<h4>Spells cast by round <small>commanders in bold</small></h4><ul class="byround">${roundsHtml}</ul>` : ''}
      <div class="acts">${final ? `<button class="btn go" data-k="again">Watch again</button><button class="btn ghost" data-k="new">New matchup</button><button class="btn ghost" data-k="home">Home</button>` : `<button class="btn go" data-k="resume">${wasPaused ? 'Close' : 'Resume watching'}</button><button class="btn ghost" data-k="log">Full log</button>`}</div>`,
      { tall: true, onClose: () => { if (!final && !wasPaused) { w.paused = false; this.render(); } } });
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      const k = b.dataset.k; s.close();
      if (k === 'again') { this.destroy(); this.onRematch(); }
      if (k === 'new') { this.destroy(); this.onWatchAgain?.(); }
      if (k === 'home') this.onExit();
      if (k === 'log') { this.logOpen = true; this.render(); }
    });
  }

  menuSheet() {
    if (this.watch) {
      const s = sheet(`<h3>Watching</h3><div class="gmenu">
        <h4>Look something up</h4><div class="gm">${menuBtn('dict', '📖', 'Dictionary')}${menuBtn('legend', '🔣', 'Symbols')}</div>
        <h4>This match</h4><div class="gm">${menuBtn('sum', '📊', 'Summary so far')}${menuBtn('log', '📜', 'Game log')}
          ${menuBtn('hands', '🖐️', `${this.watch.showHands ? 'Hide' : 'Show'} ${this.game.players.length > 2 ? 'other hands' : `${h(this.game.players[1].name)}'s hand`}`)}</div>
        <h4>View</h4>${viewRows(this.settings)}
        <button class="btn ghost danger" data-k="exit">Stop watching</button></div>`);
      this.bindRows(s.el);
      s.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-k]'); if (!b) return; s.close();
        const k = b.dataset.k;
        if (k === 'dict') this.dictSheet();
        if (k === 'sum') this.watchSummary(this.game.over);
        if (k === 'hands') { this.watch.showHands = !this.watch.showHands; this.render(); }
        if (k === 'log') { this.logOpen = true; this.render(); }
        if (k === 'legend') this.legendSheet();
        if (k === 'exit') this.onExit();
      });
      return;
    }
    const spd = this.settings.aiSpeed < 300 ? 150 : this.settings.aiSpeed < 900 ? 650 : 1200;
    const s = sheet(`<h3>Menu</h3><div class="gmenu">
      <h4>This game</h4><div class="gm">${this.canUndo() ? menuBtn('undo', '↶', 'Undo') : ''}${menuBtn('log', '📜', 'Game log')}${menuBtn('tools', '🧰', 'Tools')}</div>
      <h4>View &amp; speed</h4>${viewRows(this.settings)}${segRow('AI speed', 'speed', spd, [[150, 'Fast'], [650, 'Normal'], [1200, 'Slow']])}
      <h4>Look something up</h4><div class="gm">${menuBtn('dict', '📖', 'Dictionary')}${menuBtn('legend', '🔣', 'Symbols')}
        ${this.guide ? menuBtn('guide', '🎓', `${h(this.guide.deckName)} guide`) : ''}${hasKeyboard() ? menuBtn('keys', '⌨️', 'Shortcuts') : ''}</div>
      <h4>Something wrong?</h4><div class="gm">${menuBtn('report', '🚩', 'Report an issue')}${this.tutorial ? '' : menuBtn('unstick', '🔧', 'Unstick game')}</div>
      <div class="gmleave"><button class="btn ghost danger" data-k="concede">Concede</button><button class="btn go" data-k="exit">Save &amp; leave</button></div>
      <p class="hint">Games save automatically. Resume from the home screen.</p></div>`);
    this.bindRows(s.el);
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      s.close();
      const k = b.dataset.k;
      if (k === 'dict') this.dictSheet();
      if (k === 'tools') this.toolsSheet();
      if (k === 'undo') this.doUndo();
      if (k === 'keys') this.keysSheet();
      if (k === 'legend') this.legendSheet();
      if (k === 'guide') this.guideSheet();
      if (k === 'log') { this.logOpen = true; this.render(); }
      if (k === 'report') reportIssue({ game: this.game });
      if (k === 'unstick') this.unstickSheet();
      if (k === 'concede') this.human.yesNo(this.game, this.me, 'Concede this game? The AIs will finish it without you.').then((y) => { if (y) this.concede(); });
      if (k === 'exit' && this.gauntlet && !this.game.over) {
        // Leaving a Gauntlet game part-way counts as losing the round (otherwise it would be a free retry).
        this.human.yesNo(this.game, this.me, 'Leave this Gauntlet game? It counts as losing the round.').then((y) => {
          if (!y) return;
          if (!this.gauntletResult) this.gauntletResult = this.gauntlet.record({ won: false, gameRounds: Math.max(...this.game.players.map((p) => p.turnsTaken || 0)), life: this.me.life });
          clearSave(); this.onExit();
        });
        return;
      }
      if (k === 'exit') { this.onExit(); toast('Game saved — resume it from Home'); }
    });
  }

  async concede() {
    this.conceded = true;
    if (this.online) clearPvp(); else clearSave();
    if (this.online?.role === 'guest') { const m = this.mode; this.mode = null; this.online.link.send({ t: 'concede' }); if (m) { this.netFlush(); this.online.link.send({ t: 'answer', id: this.askId, v: ser(m.kind === 'main' || m.kind === 'instant' ? { type: 'pass' } : m.kind === 'assist' ? true : [], this.game) }); } this.render(); return; }
    const m = this.mode; this.mode = null;
    await this.game.eliminate(this.me, 'conceded');
    await this.game.checkSBA();
    // Release whatever the engine was waiting on so the game carries on without you.
    if (m) m.resolve(m.kind === 'main' || m.kind === 'instant' ? { type: 'pass' } : m.kind === 'assist' ? true : []);
    this.render();
  }

  lifeChart() {
    const g = this.game; const pts = g.stats.life;
    if (pts.length < 2) return '';
    const W = 320; const H = 140; const maxL = Math.max(40, ...pts.flatMap((p) => p.lives));
    const x = (i) => 8 + (i / (pts.length - 1)) * (W - 16);
    const y = (v) => H - 14 - (Math.max(0, v) / maxL) * (H - 28);
    const lines = g.players.filter((p) => !p.goldfish || true).map((p) => `<polyline fill="none" stroke="${p.color || '#ccc'}" stroke-width="2.2" stroke-linejoin="round" points="${pts.map((q, i) => `${x(i).toFixed(1)},${y(q.lives[p.index]).toFixed(1)}`).join(' ')}"/>`).join('');
    const legend = g.players.map((p) => `<span><i style="background:${p.color || '#ccc'}"></i>${h(p.name)}</span>`).join('');
    return `<h4>Life totals</h4><svg class="lifechart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Life totals over the game"><line x1="8" x2="${W - 8}" y1="${y(0)}" y2="${y(0)}" class="axis"/><line x1="8" x2="${W - 8}" y1="${y(40)}" y2="${y(40)}" class="grid"/>${lines}</svg><div class="legend">${legend}</div>`;
  }

  gameOver(w) {
    if (this.tutorial && !this.tutRecapShown && !this.watch) { this.tutRecapShown = true; return this.tutorialRecap(w); }
    this.render();
    if (this.watch) { this.watch.pending = null; this.render(); setTimeout(() => this.watchSummary(true), 700); return; }
    const g = this.game; const me = this.me; const st = g.stats;
    const rounds = Math.max(...g.players.map((p) => p.turnsTaken || 0));
    if (!this.recorded) st.life.push({ turn: g.turn, p: -1, round: rounds, lives: g.players.map((q) => Math.max(0, q.life)) });
    const order = st.kills.map((k) => k.p);
    const place = w === me ? 1 : me.lost ? g.players.length - order.indexOf(me.index) : 1;
    const goldfish = g.players.some((p) => p.goldfish);
    const myCasts = st.cast.filter((c) => c.p === me.index);
    const killedBy = (k) => (k.by != null ? g.players[k.by].name : '—');
    const rows = g.players.map((p) => { const k = st.kills.find((x) => x.p === p.index); return `<li><b style="color:${p.color || 'inherit'}">${h(p.name)}</b> ${p.goldfish ? '' : `<small>${h(p.deckName)}</small>`} — ${p.lost ? `out in round ${k?.round ?? '?'} (${h(p.lostReason)}${k && k.by != null && !/concede/i.test(p.lostReason || '') ? `, last hit by ${h(killedBy(k))}` : ''})` : p === w ? 'winner' : `${p.life} life`}</li>`; }).join('');
    if (this.deckId && !this.recorded) {
      this.recorded = true;
      addHistory({ deckId: this.deckId, kind: goldfish ? 'goldfish-play' : 'game', won: w === me, place, rounds, opponents: g.players.filter((p) => p !== me && !p.goldfish).map((p) => p.deckName) });
      this.newAch = checkAchievements({ g, me, won: w === me, goldfish, sparring: g.players.some((p) => p.sparring), rounds, gauntletRound: this.gauntlet ? this.gauntlet.round : undefined, opps: g.players.filter((p) => p !== me && !p.goldfish).map((p) => ({ diff: p.ctrl?.difficulty })), gamesPlayed: listHistory().filter((x) => x.kind === 'game' || x.kind === 'goldfish-play').length });
    }
    // Gauntlet: report this game's result once (a concession counts as a loss).
    if (this.gauntlet && !this.gauntletResult) this.gauntletResult = this.gauntlet.record({ won: w === me, gameRounds: rounds, life: me.life });
    const gl = this.gauntletResult;
    const rc = buildRecap(g, me, w);
    const recap = `<div class="recap"><h4>Game recap</h4>
      <div class="recap-top">${rc.mvp ? `<div class="mvp"><span>⭐ MVP</span><b>${h(rc.mvp.name)}</b><small>${h(rc.mvp.why)}</small></div>` : ''}${rc.bigTurn ? `<div class="mvp"><span>💥 Biggest turn</span><b>Round ${rc.bigTurn.round}</b><small>${rc.bigTurn.dmg} damage dealt</small></div>` : ''}</div>
      ${rc.vs.length ? `<table class="vs"><thead><tr><th>Opponent</th><th>You dealt</th><th>You took</th></tr></thead><tbody>${rc.vs.map((v) => `<tr><td><b style="color:${v.color || 'inherit'}">${h(v.name)}</b>${v.style ? ` <span title="${h(v.style.label)}">${v.style.icon}</span>` : ''}${v.out ? ' <small>out</small>' : ''}</td><td>${v.dealt}</td><td>${v.taken}</td></tr>`).join('')}</tbody></table>` : ''}
      ${rc.schemes ? `<div class="recap-bounty recap-schemes"><b>😈 Schemes set in motion</b><p>${rc.schemes.map(h).join(', ')}</p></div>` : ''}
      ${rc.planes ? `<div class="recap-bounty recap-planes"><b>🌀 Planes visited</b><p>${rc.planes.map(h).join(' → ')}</p></div>` : ''}
      ${rc.bounties ? `<div class="recap-bounty"><b>🤠 Bounties captured</b><ul>${rc.bounties.map((x) => `<li><b style="color:${x.color || 'inherit'}">${h(x.me ? 'You' : x.name)}</b> ${x.caught.length}${x.caught.length ? ` <small>${x.caught.map(h).join(', ')}</small>` : ''}</li>`).join('')}</ul></div>` : ''}
      <button class="btn ghost small" data-k="share">📤 Share recap</button></div>`;
    const ach = (this.newAch || []).length ? `<div class="achnew"><b>Achievement${this.newAch.length > 1 ? 's' : ''} unlocked!</b>${this.newAch.map((a) => `<div class="ach"><span>${a.icon}</span><div><b>${h(a.name)}</b><small>${h(a.desc)}</small></div></div>`).join('')}</div>` : '';
    const s = sheet(`<h3>${goldfish ? (w === me ? (g.players.some((p) => p.sparring) ? `Sparring partner beaten on round ${rounds} 🥊` : `Goldfish killed on round ${rounds}`) : g.players.some((p) => p.sparring) ? 'The Sparring partner wins this one' : 'Game over') : w ? (w === me ? 'You win! 🏆' : `${h(w.name)} wins`) : 'Game over'}</h3>
      <div class="bignums small"><div><b>${rounds}</b><span>rounds</span></div>${goldfish ? '' : `<div><b>${place}</b><span>your place</span></div>`}<div><b>${myCasts.length}</b><span>spells you cast</span></div><div><b>${st.cmdrCast[me.index] ?? '—'}</b><span>commander first cast (round)</span></div><div><b>${st.dmg[me.index] || 0}</b><span>damage you dealt</span></div></div>
      ${ach}
      ${recap}
      ${this.lifeChart()}
      <ul class="results">${rows}</ul>
      ${gl ? `<div class="gauntlet-result ${gl.outcome}"><b>${({ next: `Round ${this.gauntlet.round + 1} won! +${gl.points} points`, champion: `🐉 Gauntlet champion! +${gl.points} points`, retry: 'Round lost — one second chance used. You can replay this round.', out: 'Round lost — the gauntlet run is over.' })[gl.outcome] || ''}</b><small>Gauntlet score: ${gl.run?.score ?? 0}</small></div>` : ''}
      <div class="acts">${gl ? `<button class="btn go" data-k="home">${gl.outcome === 'next' ? 'Next round' : gl.outcome === 'retry' ? 'Back to the gauntlet' : 'See the result'}</button>` : '<button class="btn go" data-k="again">Rematch</button><button class="btn ghost" data-k="home">Home</button>'}<button class="btn ghost" data-k="stay">Look at the board</button></div>`, { dismissable: false, tall: true });
    if (w === me && !this.wonFx) { this.wonFx = true; winEffect(activeHoliday(this.settings), this.settings); } // v1.175
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      if (b.dataset.k === 'share') { shareRecap(rc.text); return; }
      s.close();
      if (b.dataset.k === 'again') { this.destroy(); this.onRematch(); }
      if (b.dataset.k === 'home') this.onExit();
    });
  }
}

async function shareRecap(text) {
  try { if (navigator.share) { await navigator.share({ title: 'Commander Realms recap', text }); return; } } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Recap copied — paste it anywhere'); } catch { sheet(`<h3>Game recap</h3><textarea class="sharebox" readonly rows="8">${h(text)}</textarea><p class="hint">Copy the text above to share it.</p>`); }
}

// ---------- Watch mode: wrap an AI so each decision is shown (and can be stepped) before it happens ----------
function watchProxy(ai, view) {
  const g = () => view.game;
  const name = (c) => c?.def?.name || '?';
  const describe = {
    mainAction: (pl, a) => {
      if (!a || a.type === 'pass') return null;
      if (a.type === 'planarDie') return [`rolls the planar die${a.cost ? ` (paying {${a.cost}})` : ''}`, null];
      if (a.type === 'land') return [`plays a land: <b>${h(name(a.card))}</b>`, a.card];
      if (a.type === 'cast') return [`casts <b>${h(name(a.card))}</b>${a.card.zone === 'command' ? (a.card.isSignature ? ' (their Signature Spell!)' : ' (their commander!)') : ''}`, a.card];
      if (a.type === 'activate') return [`uses <b>${h(name(a.perm))}</b>: <small>${h(String((a.perm.zone === 'battlefield' ? view.game.activatedOf(a.perm) : a.perm.def.activated)[a.index]?.text || '').slice(0, 80))}</small>`, a.perm];
      if (a.type === 'loyalty') return [`activates <b>${h(name(a.perm))}</b> (${g().loyCost(a.perm.controller, g().loyaltyOf(a.perm)[a.index] || {})})`, a.perm];
      if (a.type === 'equip' && a.unattach) return [`unattaches <b>${h(name(a.perm))}</b>`, a.perm];
      if (a.type === 'equip') return [`equips <b>${h(name(a.perm))}</b>`, a.perm];
      if (a.type === 'cycle') return [`cycles <b>${h(name(a.card))}</b>`, a.card];
      if (a.type === 'saddle') return [`saddles <b>${h(name(a.perm))}</b>`, a.perm];
      if (a.type === 'crew') return [`crews <b>${h(name(a.perm))}</b>`, a.perm];
      return [`takes an action (${h(a.type)})`, null];
    },
    declareAttackers: (pl, list) => {
      if (!list?.length) return g().phase === 'combat' && pl.battlefield.some((c) => g().canAttack(c)) ? ['decides not to attack', null] : null;
      const total = list.reduce((s2, x) => s2 + Math.max(0, g().power(x.attacker)), 0);
      const tgts = [...new Set(list.map((x) => (x.pw ? x.pw.def.name : x.defender.name)))];
      return [`attacks with <b>${list.map((x) => h(name(x.attacker))).join(', ')}</b> → ${h(tgts.join(' & '))} <small>(${total} power)</small>`, list[0].attacker];
    },
    declareBlockers: (pl, list) => (list?.length ? [`blocks: ${list.map((b) => `<b>${h(name(b.blocker))}</b> blocks ${h(name(b.attacker))}`).join('; ')}`, list[0].blocker] : ['takes the hit (no blocks)', null]),
    instantAction: (pl, a) => (a && a.type !== 'pass' ? [`responds at instant speed: <b>${h(name(a.card || a.perm))}</b>`, a.card || a.perm] : null),
    respond: (pl, a) => (a && a.type !== 'pass' ? [`responds with <b>${h(name(a.card || a.perm))}</b>!`, a.card || a.perm] : null),
    keepHand: (pl, keep, args) => [keep ? `keeps their opening hand (${args[2]?.filter((c) => c.def.isLand).length ?? '?'} lands)` : 'mulligans', null],
  };
  return new Proxy(ai, {
    get(t, k) {
      const v = t[k];
      if (typeof v !== 'function') return v;
      if (!describe[k]) return v.bind(t);
      return async (...args) => {
        const r = await v.apply(t, args);
        const pl = args[1];
        if (pl && !view.dead) { const d = describe[k](pl, r, args); if (d) await view.watchGate(pl, d[0], d[1]); }
        return r;
      };
    },
  });
}

// ---------- Human controller ----------
// v1.162: the card a question is about, big enough to read (picture and rules text; tap it for the full-size preview). Shown with
// "choose target", yes/no questions, modes and X, because the card may be somewhere you can't see (a cascade, a trigger).
// v1.173: the Adventure or Omen half of a card: its name, cost, type and text, so it can be read before it is cast.
function secondHalf(d) { const o = d?.omen; return o ? `<div class="half2"><b>${h(o.name)}</b> ${manaCost(o.manaCostStr)}<small>${linkType(o.typeLine)}</small><p class="oracle">${linkText(o.oracle, o.name)}</p></div>` : ''; }
// ---- v1.178 (fixer A, part 1) ---- Prototype: which of the two sizes this card is now.
function protoLine(d) { const n = d?.sf?.prototyped; return n ? `<p class="kw">Cast as a prototype: ${h(`${d.power}/${d.toughness} ${protoColor(d)}, mana value ${d.cmc}`)}. Anywhere but on the stack or the battlefield it is ${h(`${n.power}/${n.toughness}`)} again.</p>` : d?.proto ? `<p class="kw">Can also be cast as a prototype for ${manaCost(d.proto.cost)} as ${h(`${d.proto.p}/${d.proto.t}`)}.</p>` : ''; }
export function askCardHtml(card, showArt = true) {
  const d = card?.def; if (!d?.name) return '';
  const img = showArt === false ? null : d.image?.normal || d.image?.large || d.image?.small;
  const text = String(d.oracle || '').trim();
  return `<div class="askcard" data-ui="askcard" role="button" tabindex="0" aria-label="Read ${h(d.name)}">${img ? `<img src="${h(img)}" alt="">` : ''}<div class="asktext"><b>${h(d.name)}</b> <span class="askcost">${manaSymbols(h(d.manaCostStr || ''))}</span><small>${h(d.typeLine || '')}${d.power != null && d.isCreature ? ` · ${h(String(d.power))}/${h(String(d.toughness))}` : ''}</small>${text ? `<p>${manaSymbols(h(text)).replace(/\n/g, '<br>')}</p>` : ''}</div></div>`;
}
export class HumanController {
  constructor(view) { this.view = view; this.skipToEnd = -1; this.difficulty = 'human'; }
  get g() { return this.view.game; }
  ask(mode) { return new Promise((resolve) => this.view.setMode({ ...mode, resolve })); }

  async keepHand(g, pl, hand, n) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const lands = hand.filter((c) => c.def.isLand || c.def.types?.includes('land')).length;
      const s = sheet(`<h3>Opening hand${n ? ` (mulligan ${n})` : ''}</h3>
        <p class="hint"><b>${lands} land${lands === 1 ? '' : 's'}.</b> Most players keep a hand with 2–4 lands. <b>Mulligan</b> shuffles this hand away and draws a new one. Tap a card to read it.</p>
        <div class="cardgrid hand7">${hand.map((c) => this.view.cardHtml(c)).join('')}</div>
        <p class="hint">${g.settings.mulligan === 'unlimited' ? 'Casual mulligans: redraw 7 as often as you like.' : n ? `If you keep, you'll put ${Math.max(0, n - (g.settings.mulligan === 'london' ? 0 : 1))} card(s) on the bottom.` : g.settings.mulligan === 'london' ? 'London mulligan: each mulligan puts one card on the bottom.' : 'Your first mulligan is free.'}</p>
        <div class="acts"><button class="btn ghost" data-k="mull">Mulligan</button><button class="btn go" data-k="keep">Keep this hand</button></div>`, { dismissable: false, tall: true });
      s.el.addEventListener('click', (e) => {
        const cEl = e.target.closest('[data-card]');
        if (cEl) { const c = hand.find((x) => x.id === cEl.dataset.card); if (c) this.view.showPeek(c); return; }
        const b = e.target.closest('[data-k]'); if (!b) return; s.close(); resolve(b.dataset.k === 'keep');
      });
    });
  }

  async chooseCards(g, pl, { title, cards, min = 0, max = 1 }) {
    if (this.view.dead) return new Promise(() => {});
    if (!cards.length) return [];
    return new Promise((resolve) => {
      // Identical cards off the battlefield (e.g. 30 Forests in a library) show once with a count.
      const groups = [];
      for (const c of cards) {
        const gr = c.zone !== 'battlefield' && groups.find((x) => x.key === c.def.name && x.cards[0].zone === c.zone);
        if (gr) gr.cards.push(c); else groups.push({ key: c.def.name, cards: [c] });
      }
      const picked = [];
      const s = sheet(`<h3>${h(title)}</h3><p class="hint">${min === max ? `Choose ${min}` : `Choose ${min ? min + '–' : 'up to '}${max}`}. Tap to select, tap again to remove. Press and hold a card for 1 second to read it.</p>
        <div class="cardgrid pick">${groups.map((gr, i) => `<div class="pickwrap" data-g="${i}" data-hold>${this.view.cardHtml(gr.cards[0])}${gr.cards.length > 1 ? `<span class="gcount">×${gr.cards.length}</span>` : ''}<span class="gsel"></span></div>`).join('')}</div>
        <div class="acts pinned"><button class="btn go" data-k="ok">Confirm</button></div>`, { dismissable: false, tall: true });
      // Guided tutorial: glow on the card the guide suggests (e.g. the creature to sacrifice to Gisa).
      { const tu = this.view.tutorial; const la = !tu?.skipped && tu?.lastStep?.act; const want = la && (la.sac || la.respond?.sac || (la.tap && la.tap.join(' and ')));
        // v1.102: { tap: [names] } (Whirler Rogue) glows each named artifact.
        const names = la?.tap && !la.sac && !la.respond?.sac ? la.tap : want ? [want] : [];
        let any = false;
        for (const nm of names) { const gi = groups.findIndex((gr) => gr.key === nm); if (gi >= 0) { any = true; s.el.querySelector(`[data-g="${gi}"] .card`)?.classList.add('tut-glow'); } }
        if (any) s.el.querySelector('.hint')?.insertAdjacentHTML('beforeend', ` <b>Guide: choose ${h(want)}.</b>`); }
      const upd = () => {
        s.el.querySelectorAll('[data-g]').forEach((el) => {
          const gr = groups[+el.dataset.g]; const n = gr.cards.filter((c) => picked.includes(c)).length;
          el.querySelector('.card').classList.toggle('picked', n > 0);
          el.querySelector('.gsel').textContent = n && gr.cards.length > 1 ? `${n} chosen` : '';
        });
        const ok = s.el.querySelector('[data-k=ok]'); ok.disabled = picked.length < min;
        ok.textContent = picked.length < min ? `Choose ${min - picked.length} more` : `Confirm (${picked.length})`;
      };
      s.el.addEventListener('cardhold', (e) => { const gEl = e.target.closest('[data-g]'); if (gEl) this.view.showPeek(groups[+gEl.dataset.g].cards[0]); });
      s.el.addEventListener('click', (e) => {
        const gEl = e.target.closest('[data-g]');
        if (gEl) {
          const gr = groups[+gEl.dataset.g];
          const free = gr.cards.find((c) => !picked.includes(c));
          const mineN = gr.cards.filter((c) => picked.includes(c)).length;
          if (free && picked.length < max && (gr.cards.length > 1 || !mineN)) picked.push(free);
          else if (mineN) picked.splice(picked.findIndex((c) => gr.cards.includes(c)), 1);
          else if (max === 1) { picked.length = 0; picked.push(gr.cards[0]); }
          upd(); return;
        }
        if (e.target.closest('[data-k=ok]') && picked.length >= min) { s.close(); resolve([...picked]); }
      });
      upd();
    });
  }

  async pickPlayer(title, players, card = null) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const s = sheet(`${card?.def ? this.askCard(card) : ''}<h3>${h(title)}</h3><div class="acts col">${players.map((p) => `<button class="btn ghost" data-p="${p.id}">${h(p.name)}</button>`).join('')}</div>`, { onClose: () => resolve(null) });
      if (card?.def) s.el.querySelector('.askcard')?.addEventListener('click', () => this.view.showPeek(card));
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (!b) return; resolve(players.find((p) => p.id === b.dataset.p)); s.close(); });
    });
  }

  async mainAction(g, pl, acts) {
    if (pl.lost) return { type: 'pass' };
    if (this.skipToEnd === g.turn) return { type: 'pass' };
    const a = await this.ask({ kind: 'main' });
    if (a && a.type !== 'pass') this.view.markUndo();
    return a;
  }

  async instantAction(g, pl, acts, when) {
    if (pl.lost) return { type: 'pass' };
    if (this.view.dead) return new Promise(() => {});
    if (!this.view.settings.stopForInstants || this.skipToEnd === g.turn && g.activePlayer() === pl) return { type: 'pass' };
    const usable = acts.filter((a) => a.type === 'cast' || a.type === 'activate');
    if (!usable.length) return { type: 'pass' };
    const who = g.activePlayer();
    const names = [...new Set(usable.map((a) => (a.card || a.perm)?.def?.name).filter(Boolean))];
    const list = names.length > 2 ? `${names.slice(0, 2).join(', ')} or more` : names.join(' or ');
    const when2 = when === 'combat' ? 'before combat damage' : when === 'attackers' ? 'after attackers are declared, before blocks' : who === pl ? 'before your turn ends' : `at the end of ${who.name}'s turn`;
    return this.ask({ kind: 'instant', msg: `You could use ${list} now (${when2}). Tap it, or Continue.` });
  }

  async respond(g, pl, acts, top) {
    if (pl.lost) return { type: 'pass' };
    if (this.view.dead) return new Promise(() => {});
    if (!this.view.settings.stopForInstants) return { type: 'pass' };
    // Responding with an ability: in a tutorial, or one that sacrifices something as a cost (Ghoulcaller Gisa saving a
    // creature that's about to be destroyed). Other abilities (pumps) don't stop the game for every spell.
    const useful = acts.filter((a) => a.type === 'cast' || (a.type === 'activate' && (this.view.tutorial || g.activatedOf(a.perm)[a.index]?.cost?.sac)));
    if (!useful.length) return { type: 'pass' };
    const names = [...new Set(useful.map((a) => (a.card || a.perm).def.name))];
    return this.ask({ kind: 'instant', msg: `${top.controller.name} is casting ${top.card.def.name}${g.describeTargets(top.chosen?.targets)}. You could respond with ${names.slice(0, 2).join(' or ')}${names.length > 2 ? ' or more' : ''} — or Continue.` });
  }

  async declareAttackers(g, pl) {
    if (pl.lost) return [];
    if (this.view.dead) return new Promise(() => {});
    if (this.skipToEnd === g.turn) return [];
    if (!pl.battlefield.some((c) => g.canAttack(c))) return [];
    const opps = g.opponents(pl);
    return this.ask({ kind: 'attack', sel: new Map(), defender: opps[0] });
  }

  async declareBlockers(g, pl, attackers) {
    if (pl.lost) return [];
    if (this.view.dead) return new Promise(() => {});
    if (!pl.battlefield.some((c) => g.isCreature(c) && !c.tapped && attackers.some((a) => g.canBlock(c, a.attacker)))) {
      await sleep(this.view.settings.aiSpeed);
      return [];
    }
    const assign = new Map();
    return this.ask({ kind: 'block', attackers, assign, picked: null, assignTo: (att) => [...assign].filter(([, a]) => a === att).map(([b]) => b) });
  }

  askCard(c) { return askCardHtml(c, this.view.settings?.showArt); }

  async chooseTargets(g, pl, spec, cands, effect, source) {
    if (this.view.dead) return new Promise(() => {});
    const count = Math.min(spec.count || 1, cands.length);
    const what = effect?.type === 'equip' ? 'creature to equip' : effect?.type === 'aura' ? 'what to enchant' : effect?.type === 'counter' ? 'spell to counter' : effect?.type === 'fightMine' ? 'your creature' : effect?.type === 'reselectAttack' ? 'the player or planeswalker it attacks now' : 'target';
    return this.ask({ kind: 'target', source, cands, count, upTo: !!spec.upTo, picked: [], effect, msg: `${source.def.name}: choose ${what}${count > 1 ? `s` : ''}` });
  }

  // #170: two piles side by side. A face-down pile shows only how many cards it has. Resolves to 0 or 1.
  async choosePile(g, pl, piles, title, source) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const s = sheet(`${this.askCard(source)}<h3>${h(title)}</h3><p class="hint">Press and hold a card for 1 second to read it.</p>${piles.map((p, i) => `<div class="pile170"><p><b>Pile ${i + 1}</b> · ${p.n} card${p.n === 1 ? '' : 's'}${p.hidden ? ' face down' : ''}</p>${p.hidden || !p.cards.length ? `<p class="hint">${p.hidden && p.n ? '🂠 '.repeat(Math.min(p.n, 12)) : 'Empty'}</p>` : `<div class="cardgrid pick">${p.cards.map((c, k) => `<div class="pickwrap" data-c="${i}:${k}" data-hold>${this.view.cardHtml(c)}</div>`).join('')}</div>`}<div class="acts"><button class="btn go" data-pile="${i}">Choose pile ${i + 1}</button></div></div>`).join('')}`, { dismissable: false, tall: true });
      s.el.querySelector('.askcard')?.addEventListener('click', () => this.view.showPeek(source));
      s.el.addEventListener('cardhold', (e) => { const c = e.target.closest('[data-c]'); if (c) { const [i, k] = c.dataset.c.split(':'); this.view.showPeek(piles[i].cards[k]); } });
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-pile]'); if (b) { s.close(); resolve(+b.dataset.pile); } });
    });
  }

  async chooseModes(g, pl, modes, pick, source) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const max = pick === -1 ? modes.length : pick; const sel = new Set();
      const s = sheet(`${this.askCard(source)}<p class="hint">Choose ${pick === -1 ? 'one or more' : pick}</p><div class="acts col">${modes.map((m, i) => `<button class="btn ghost mode" data-m="${i}">${h(m.text)}</button>`).join('')}</div><div class="acts"><button class="btn go" data-k="ok">Confirm</button></div>`, { dismissable: false });
      s.el.querySelector('.askcard')?.addEventListener('click', () => this.view.showPeek(source));
      s.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]');
        if (b) { const i = +b.dataset.m; if (sel.has(i)) sel.delete(i); else if (sel.size < max) sel.add(i); else if (max === 1) { sel.clear(); sel.add(i); } s.el.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('on', sel.has(+x.dataset.m))); if (max === 1) { s.close(); resolve([modes[i]]); } return; }
        if (e.target.closest('[data-k=ok]') && sel.size) { s.close(); resolve([...sel].map((i) => modes[i])); }
      });
    });
  }

  async chooseX(g, pl, card, max, opts = {}) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const s = sheet(`<h3>${opts.title ? h(opts.title) : `${h(card.def.name)}: choose X`}</h3>${this.askCard(card)}<div class="xrow"><input type="range" min="0" max="${max}" value="${max}"><b>${max}</b></div><div class="acts"><button class="btn go">${opts.verb ? h(opts.verb) : 'Cast with X ='} <span>${max}</span></button></div>`, { dismissable: false });
      s.el.querySelector('.askcard')?.addEventListener('click', () => this.view.showPeek(card));
      const r = s.el.querySelector('input');
      r.addEventListener('input', () => { s.el.querySelector('.xrow b').textContent = r.value; s.el.querySelector('.btn span').textContent = r.value; });
      s.el.querySelector('.btn').addEventListener('click', () => { s.close(); resolve(+r.value); });
    });
  }

  // v1.172: divided damage — how much this target gets (at least 1).
  async divideUp(g, pl, card, max, title) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const s = sheet(`<h3>${h(title)}</h3>${card ? this.askCard(card) : ''}<div class="xrow"><input type="range" min="1" max="${max}" value="1"><b>1</b></div><div class="acts"><button class="btn go">Deal <span>1</span></button></div>`, { dismissable: false });
      s.el.querySelector('.askcard')?.addEventListener('click', () => this.view.showPeek(card));
      const r = s.el.querySelector('input');
      r.addEventListener('input', () => { s.el.querySelector('.xrow b').textContent = r.value; s.el.querySelector('.btn span').textContent = r.value; });
      s.el.querySelector('.btn').addEventListener('click', () => { s.close(); resolve(+r.value); });
    });
  }

  // Infinite combo: how many more times should it repeat? A number, ∞, or stop now.
  async chooseLoop(g, pl, info) {
    if (this.view.dead) return new Promise(() => {});
    const ch = info.players.filter((q) => info.delta[q.index]).map((q) => `${h(q.name)} ${info.delta[q.index] > 0 ? '+' : ''}${info.delta[q.index]} life`).join(', ');
    return new Promise((resolve) => {
      const s = sheet(`<h3>♾️ Infinite combo</h3>
        <p><b>${info.names.map(h).join(' ↔ ')}</b> ${info.names.length > 1 ? 'keep triggering each other' : 'keeps triggering itself'} and could go on forever.${ch ? ` Each time round: ${ch}.` : ''}</p>
        <p class="hint">Choose how many more times it repeats, or ∞ to play it out (it ends by itself when a player dies; otherwise the result is worked out for you).</p>
        <div class="loopn"><input type="number" inputmode="numeric" min="1" max="${LOOP_CAP}" value="10" aria-label="Number of repeats"><button class="btn ghost" data-v="n">Repeat</button></div>
        <div class="acts"><button class="btn ghost" data-v="0">Stop now</button><button class="btn go" data-v="inf">∞ Infinite</button></div>`, { dismissable: false });
      s.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]'); if (!b) return;
        const v = b.dataset.v === 'inf' ? Infinity : b.dataset.v === '0' ? 0 : Math.min(LOOP_CAP, Math.max(1, parseInt(s.el.querySelector('input').value, 10) || 1));
        s.close(); resolve(v);
      });
    });
  }

  async yesNo(g, pl, msg, source = null) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const s = sheet(`${this.askCard(source)}<p>${h(msg)}</p><div class="acts"><button class="btn ghost" data-v="0">No</button><button class="btn go" data-v="1">Yes</button></div>`, { dismissable: false });
      s.el.querySelector('.askcard')?.addEventListener('click', () => this.view.showPeek(source));
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; s.close(); resolve(b.dataset.v === '1'); });
    });
  }

  async chooseColor(g, pl, colors) {
    if (this.view.dead) return new Promise(() => {});
    return new Promise((resolve) => {
      const s = sheet(`<h3>Choose a colour</h3><div class="acts">${colors.map((c) => `<button class="btn ghost" data-c="${c}">${sym(c)}</button>`).join('')}</div>`, { dismissable: false });
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; s.close(); resolve(b.dataset.c); });
    });
  }

  // "Choose a creature type" (v1.52): your deck's types first, then every type, with a search box.
  async chooseCreatureType(g, pl, { title, suggestions = [], names = false } = {}) {
    if (this.view.dead) return new Promise(() => {});
    const cap = (t) => t.replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
    const top = suggestions.slice(0, 12);
    const all = [...new Set([...suggestions, ...(names ? [] : CREATURE_TYPES)])].sort();
    return new Promise((resolve) => {
      const s = sheet(`<h3>${h(title || 'Choose a creature type')}</h3>
        ${top.length ? `<p class="hint">${names ? "Your opponents' cards" : "Types in your deck"}</p><div class="typechips">${top.map((t) => `<button class="btn ghost chip" data-t="${h(t)}">${h(cap(t))}</button>`).join('')}</div>` : ''}
        <input type="search" class="typesearch" placeholder="${names ? "Type any card name…" : "Search every creature type…"}" autocomplete="off" aria-label="${names ? "Card name" : "Search creature types"}">
        <div class="typechips typeall"></div>`, { dismissable: false, tall: true });
      const box = s.el.querySelector('.typeall'); const inp = s.el.querySelector('.typesearch');
      const draw = () => {
        const q = inp.value.trim().toLowerCase();
        const list = q ? all.filter((t) => t.toLowerCase().includes(q)) : all;
        const extra = q && !all.some((t) => t.toLowerCase() === q) ? `<button class="btn go chip" data-t="${h(q)}">Use “${h(cap(q))}”</button>` : '';
        box.innerHTML = extra + list.map((t) => `<button class="btn ghost chip" data-t="${h(t)}">${h(cap(t))}</button>`).join('');
      };
      inp.addEventListener('input', draw); draw();
      s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (!b) return; s.close(); resolve(b.dataset.t); });
    });
  }

  // Choose which permanents pay a cost (v1.52). Setting "payChoice": 'always' (default) asks for every payment that taps
  // something, lands included (unless every source you have is needed anyway); 'creatures' asks only when the automatic
  // payment would tap a creature, sacrifice a permanent or cost life; 'auto' never asks.
  async choosePayment(g, pl, plan) {
    if (this.view.dead) return new Promise(() => {});
    const mode = this.view.settings.payChoice || 'always';
    if (mode === 'auto' || this.view.tutorial || pl.lost) return plan;
    const all = paySources(g, pl, plan.req);
    if (!all.length) return plan;
    const special = (src) => g.isCreature(src.perm) || src.ability?.cost?.sacSelf || src.ability?.cost?.life;
    if (mode === 'creatures' && !plan.sources.some(special)) return plan;
    // Nothing to choose: every source that can help is already needed.
    if (mode === 'always' && all.length === plan.sources.length) return plan;
    const auto = plan.sources.map((x) => x.perm);
    const sel = new Set(auto);
    const unitText = (src) => (src.infinite ? '∞' : src.units.map((u) => (u.length >= 5 ? '<span class="ms ms-n" title="any colour"><b>★</b></span>' : u.length > 1 ? sym(u.join('/')) : sym(u[0]))).join(''));
    const note = (src) => (src.ability?.cost?.sacSelf ? 'sacrificed' : src.ability?.cost?.life ? `costs ${src.ability.cost.life} life` : src.convoke ? 'convoke' : g.isCreature(src.perm) ? 'creature' : plan.req?.cost?.snow && src.snowN ? 'snow' : '');
    return new Promise((resolve) => {
      const pool = pl.pool.length ? `<p class="hint">Floating mana used first: ${pl.pool.map((c) => sym(c)).join('')}</p>` : '';
      const s = sheet(`<h3>Pay ${manaSymbols(costLabel(plan.req))}</h3>
        <p class="hint">Choose what to tap. The highlighted ones are the automatic choice. Tap to add or remove; press and hold to read a card.</p>${pool}
        <div class="paylist">${all.map((src, i) => `<button class="payrow" data-i="${i}" data-hold><span class="pname">${h(src.perm.def.name)}<small>${h(note(src))}</small></span><span class="punits">${unitText(src)}</span></button>`).join('')}</div>
        <p class="hint paystat"></p>
        <div class="acts pinned"><button class="btn ghost" data-k="auto">Automatic</button><button class="btn go" data-k="ok">Pay</button></div>`, { dismissable: false, tall: true });
      let cur = plan;
      const upd = () => {
        cur = planWith(g, pl, plan.req, sel);
        const using = new Set((cur?.sources || []).map((x) => x.perm));
        s.el.querySelectorAll('[data-i]').forEach((el) => { const p = all[+el.dataset.i].perm; el.classList.toggle('on', sel.has(p)); el.classList.toggle('spare', sel.has(p) && !!cur && !using.has(p)); });
        const ok = s.el.querySelector('[data-k=ok]'); ok.disabled = !cur;
        const spare = [...sel].filter((p) => cur && !using.has(p)).length;
        s.el.querySelector('.paystat').textContent = !cur ? 'Not enough mana from these — add another source.' : spare ? `Enough mana. ${spare} chosen source${spare === 1 ? ' isn’t' : 's aren’t'} needed and will stay untapped.` : cur.lifePaid ? `Enough mana (and ${cur.lifePaid} life).` : 'Enough mana.';
      };
      s.el.addEventListener('cardhold', (e) => { const r = e.target.closest('[data-i]'); if (r) this.view.showPeek(all[+r.dataset.i].perm); });
      s.el.addEventListener('click', (e) => {
        const r = e.target.closest('[data-i]');
        if (r) { const p = all[+r.dataset.i].perm; if (sel.has(p)) sel.delete(p); else sel.add(p); upd(); return; }
        const b = e.target.closest('[data-k]'); if (!b) return;
        if (b.dataset.k === 'auto') { sel.clear(); auto.forEach((p) => sel.add(p)); upd(); return; }
        if (b.dataset.k === 'ok' && cur) { s.close(); resolve(cur); }
      });
      upd();
    });
  }

  async commanderToCommandZone(g, card, zone) { return this.yesNo(g, card.owner, `Move ${card.def.name} to the command zone instead of the ${zone}?`); }

  async assist({ player, source, texts }) {
    if (this.view.dead) return new Promise(() => {});
    if (this.view.me?.lost) return; // you've conceded: don't stop the AIs' game for you
    const mode = this.view.settings.aiAssist || 'notice';
    if (player.isAI) {
      if (mode === 'skip') return;
      if (mode === 'notice') { toast(`${player.name}'s ${source.def.name}: not automated — see log`, 2200); return; }
    }
    if (this.view.skipCards.has(source.def.name)) return;
    if (this.view.settings.myAssist === 'notice') { toast(`${source.def.name}: part of its text isn't automated — see log`, 2600); return; }
    const r = await this.ask({ kind: 'assist', player, source, texts });
    // Quick actions chosen in the Manual step box run now, in order, each as many times as it was tapped.
    if (r && r.quick) for (const [i, times] of Object.entries(r.used)) for (let k = 0; k < times; k++) {
      const q = r.quick[i]; if (!q || this.view.dead) break;
      this.view.game.log(`${player.name} (by hand, ${source.def.name}): ${q.label}.`);
      try { await this.view.game.runEffects([q.effect], { source, controller: player, targets: [] }); } catch (err) { console.error(err); }
    }
  }
}
