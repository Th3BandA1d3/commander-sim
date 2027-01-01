// App shell: home, deck library, import, deck detail, game setup, settings.
import { ACHIEVEMENTS, unlocked } from './achievements.js';
import { STARTERS, starterByKey, loadStarterDeck } from './starters.js';
import { devOn, devUnlocked, lockDev, checkDevCode, recordFound, APP_VERSION } from './devfixes.js';
import { hostRoom, joinRoom, newCode, cleanCode, RemoteController } from './net.js';
import { readFriends, writeFriends, addFriend, removeFriend, isFriend, isActive, agoText, sortPlayers, startFriends, friendsNet, cleanName as cleanPlayerName } from './friends.js';
import { reportIssue, flags, reportSettingsHtml, bindReportSettings, importFromHash, COMMUNITY_URL } from './ui/report.js';
import { devScreen, devUnlock } from './ui/devui.js';
import { parseDeckText, deckToText, deckCount } from './deckparse.js';
import { loadPublishedFixes } from './devfixes.js';
import { fetchCards, fuzzy, cachedSync, printsByNum, getCached } from './scryfall.js';
import { openBook, binderPages, deckPages, miniCover, miniPage, closeBooks, pullOut, cardImg } from './ui/flipbook.js';
import { STYLE_GROUPS, styleName, isHex, comboKey, PAGE_STYLES, pageName } from './binderstyles.js';
import { withArt, hasArt, artChoice, setArt, sameCard, pendingArtFromImport, artToResolve, isPreconDeck, rememberPrecon, usePreconArt, useDefaultArt, useCollectorArt, preconSets } from './art.js';
import { facesOf, FLIP_BADGE } from './faces.js';
import { makeDef, partnerInfo, pairProblem, canBeSecondCommander, unhandledOf, commanderKind, canLeadDeck } from './cards.js';
import { validateDeck, deckSizeRule } from './engine.js';
import { isWalker, oathLeader, isOathDeck, sigProblem } from './oathbreaker.js'; // Oathbreaker mode (Dev menu only for now)
import { commanderSuggest, cardSuggest } from './scryfall.js';
import { planFill, cleanName, nameKey, mergeNameVariants } from './fill.js';
import { commanderOnly, seedCustomDecks } from './custom.js';
import * as edhrec from './edhrec.js';
import { AIController, PERSONALITIES, randomPersonality, GoldfishController } from './ai.js';
import { DeckLab } from './ui/lab.js';
import { listDecks, getDeck, saveDeck, deleteDeck, getSettings, saveSettings, listHistory, listBinders, addBinder, renameBinder, setBinderOpen, setBinderStyle, setDeckStyle, setBinderPages, setDeckPages, moveBinder, deleteBinder, binderOf, moveDeckToBinder, duplicateDeck, DECK_SORTS, sortDecks, deckOrder, saveDeckOrder, setDeckBinder, orderBinders, sortBindersAZ } from './storage.js';
import { $, h, sheet, toast, pips, download, manaCost, sym, manaSymbols } from './ui/dom.js';
import { GameView, TILTS, SLEEVES, MATS } from './ui/board.js';
import { readSave, clearSave, readPvp, clearPvp, duelLine } from './save.js';
import { Scanner } from './ui/scanner.js';
import { installHold, openHold, setArtLookup } from './ui/hold.js';
import { applyTheme, CUSTOM_DEFAULT, CUSTOM_PRESETS } from './theme.js';
import { activeHoliday, tableKey, myLook } from './holidays.js';
import { holidaySky, holidayCard, runCountdown } from './ui/holifx.js';
import { LADDER, currentRun, startRun, abandonRun, recordResult, bestScores, pastRuns } from './gauntlet.js';
import { TUTORIALS, hasTutorial, learnProgress } from './tutorials.js';
import { GUIDE, GUIDE_GROUPS } from './guide.js';
import { openDictionary } from './ui/dictionary.js';
import { startStats, track } from './stats.js';
import { Tutorial, TutorialPartner, partnerDeck, stackedSettings } from './tutorial.js';
import { TUTORIAL_CARDS } from './data/tutorial-cards.js';
import { backupData, backupSummary, parseBackup, restoreBackup, backupToken, setBackupToken, backupMeta, connectGitHub, pushBackup, fetchBackup, startAutoBackup, noteFileBackup, needsBackupNudge, BACKUP_FILE } from './backup.js';

const app = $('#app');
let settings = getSettings();
document.addEventListener('tabletilt', (e) => { settings.tilt = e.detail; saveSettings(settings); }); // the ☰ menu's Table slant
applyTheme(settings);
edhrec.setProxy(settings.edhrecProxy);
const SEAT_COLORS = ['#d8a842', '#4aa3df', '#c0504d', '#7cb36b'];

// ---------- deck size ----------
// Exactly 100 cards (commanders included) unless a card in the deck changes that.
const sizeCheck = (deck, defs) => deckSizeRule(defs ? [...defs.commanders, ...defs.cards] : [], deckCount(deck));
function needLegalSize(deck, defs, who = 'Your deck') {
  const r = sizeCheck(deck, defs);
  const only = deck.cards.find((c) => commanderOnly(c.name));
  if (only) throw new Error(`${who} "${deck.title || 'Untitled'}" can't be played yet: ${only.name} can only be your commander. Open My decks → the deck → Set commander.`);
  if (!r.ok) throw new Error(`${who} "${deck.title || 'Untitled'}" can't be played yet: ${r.msg.replace(/^This deck has/, 'it has')} Open My decks → the deck → Edit cards.`);
}

// ---------- card loading ----------
async function loadDefs(deck, progress) {
  const entries = [...deck.commanders, ...deck.cards];
  const { found, missing } = await fetchCards(entries, progress);
  // v1.63: typed names become the card's real spelling ("Sol ring" → "Sol Ring"). Callers that save the deck
  // (deckView) check deck.renamed.
  for (const e of entries) {
    const c = found.get(e.name); if (!c) continue;
    const real = cleanName(c.name);
    if (real !== e.name && nameKey(real) === nameKey(e.name)) { found.set(real, c); e.name = real; deck.renamed = true; }
  }
  // v1.84: imported "(SET) 123" printings are looked up once (unknown ones keep the default art, no error).
  // v1.106: a precon deck remembers each card's precon printing, so its original art can come back (Deck art).
  if (rememberPrecon(deck)) deck.artResolved = true;
  // v1.105: entries that name a printing (EDHREC / precon decks) show it too, not only imported "(SET) 123" lines.
  const pending = artToResolve(entries);
  if (pending.length) {
    try {
      const got = await printsByNum(pending.map((e) => e.art));
      for (const e of pending) { const p = got.get(`${e.art.set}:${e.art.num}`); if (p && hasArt(p) && (nameKey(cleanName(p.name || '')) === nameKey(e.name) || sameCard(nameKey(cleanName(p.name || '')), nameKey(e.name)))) { e.art = artChoice(p); deck.artResolved = true; } else if (got.has(`${e.art.set}:${e.art.num}`)) { e.art.missing = true; } }
    } catch { /* offline: default art for now */ }
  }
  // Alternate art is cosmetic: the same card data with another printing's pictures (js/art.js).
  const sfOf = (e) => { const c = found.get(e.name); return c ? withArt(c, e.art) : null; };
  const toDefs = (list) => list.flatMap((e) => { const c = sfOf(e); return c ? Array.from({ length: e.qty }, () => makeDef(c)) : []; });
  const toSf = (list) => list.flatMap((e) => { const c = sfOf(e); return c ? Array.from({ length: e.qty }, () => c) : []; });
  return { commanders: toDefs(deck.commanders), cards: toDefs(deck.cards), missing, sf: { commanders: toSf(deck.commanders), cards: toSf(deck.cards) } };
}

function busy(msg) {
  const s = sheet(`<div class="busy"><div class="spin"></div><p>${h(msg)}</p><div class="bar"><i></i></div></div>`, { dismissable: false });
  return { set: (m, frac) => { s.el.querySelector('p').textContent = m; if (frac != null) s.el.querySelector('.bar i').style.width = `${Math.round(frac * 100)}%`; }, close: s.close };
}

// ---------- routing ----------
const routes = { gauntlet: () => gauntletView(), dev: () => devScreen(app, { screen, go, scanDecks, testCard, decks: deckChecker }), watch: watchSetup, learn: learnView, home, decks, deck: deckView, import: importView, scan, setup, settings: settingsView, online: onlineView, friends: friendsView, deckedit: deckEdit, lab: labView, help: guideView, guide: guideView, achievements: achView };

function achView() {
  const have = unlocked(); const n = ACHIEVEMENTS.filter((a) => have[a.id]).length;
  screen('Achievements', `<p class="hint">${n} of ${ACHIEVEMENTS.length} unlocked. They're checked at the end of every game.</p>
    <div class="achlist">${ACHIEVEMENTS.map((a) => `<div class="ach ${have[a.id] ? 'got' : ''}"><span>${have[a.id] ? a.icon : '🔒'}</span><div><b>${h(a.name)}</b><small>${h(a.desc)}${have[a.id] ? ` · ${new Date(have[a.id]).toLocaleDateString()}` : ''}</small></div></div>`).join('')}</div>`);
}
// The current game or scanner screen, so it can be shut down cleanly when you navigate away.
let active = null;
function setActive(x) { active = x; globalThis.__activeView = x; friendsNet()?.setStatus(x && x.game ? 'playing' : 'online'); }
function go(name, arg) {
  app.onclick = null; closeBooks();
  if (online && name !== 'online') closeOnline();
  clearInterval(friendsTimer); friendsTimer = null;
  const a = active; active = null; if (a) friendsNet()?.setStatus('online');
  if (a) { try { a.destroy ? a.destroy() : a.stop(); } catch (e) { console.error(e); } }
  curRoute = routes[name] ? name : 'home';
  window.scrollTo(0, 0); (routes[name] || home)(arg);
}
// v1.100: bottom navigation tabs on the main screens (not in games, sheets or deep screens).
let curRoute = 'home';
const TABS = [['home', '🏠', 'Home'], ['decks', '🃏', 'Decks'], ['setup', '▶', 'Play'], ['guide', '📖', 'Guide'], ['settings', '⚙', 'Settings']];
const TAB_ROUTES = new Set(['home', 'decks', 'setup', 'guide', 'help', 'settings', 'achievements', 'learn', 'gauntlet', 'watch', 'friends', 'online', 'scan', 'import']);
const tabOf = (r) => (r === 'help' ? 'guide' : r);
function tabBar() {
  if (!TAB_ROUTES.has(curRoute)) return '';
  const on = tabOf(curRoute);
  return `<nav class="tabbar" aria-label="Main">${TABS.map(([k, i, l]) => `<button class="tab${on === k ? ' on' : ''}" data-go="${k}"${on === k ? ' aria-current="page"' : ''}><span>${i}</span><small>${l}</small></button>`).join('')}</nav>`;
}
window.addEventListener('popstate', () => go('home'));

function screen(title, body, { back = 'home' } = {}) {
  const tabs = tabBar();
  app.innerHTML = `<div class="screen${tabs ? ' hastabs' : ''}"><header class="bar">${back ? `<button class="icon" data-go="${back}" aria-label="Back">‹</button>` : '<span></span>'}<h2>${title}</h2><span></span></header>${body}</div>${tabs}`;
  app.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go, b.dataset.arg)));
}

// ---------- home ----------
function home() {
  const hol = activeHoliday(settings);
  // Custom decks (v1.67): added once to My decks for their owner (Settings → Your name).
  for (const d of seedCustomDecks(listDecks, saveDeck)) toast(`Added "${d.title}" to My decks`, 4000);
  const ds = listDecks();
  const sv = readSave();
  const resume = sv && !sv.game?.over ? `<button class="btn go big resume" data-k="resume">Resume game vs AI<small>${h(duelLine(sv.meta))}</small></button>` : '';
  // v1.120: one saved online duel too (host: reopen it; guest: rejoin the host).
  const pv = readPvp();
  const duel = pv ? `<button class="btn go big resume" data-k="duel">${pv.role === 'host' ? `Resume duel vs ${h(pv.guestName)}` : `Rejoin duel vs ${h(pv.hostName)}`}<small>${h(duelLine(pv.meta))}</small></button>` : '';
  const tile = (go, icon, label, sub, cls = '') => `<button class="tile ${cls}" data-go="${go}"><span class="ti">${icon}</span><b>${label}</b><small>${sub}</small></button>`;
  const run = currentRun(); const unsent = flags().filter((f) => !f.sent).length;
  const achN = ACHIEVEMENTS.filter((a) => unlocked()[a.id]).length;
  app.innerHTML = `<div class="screen home hastabs${hol ? ' holi' : ''}">${holidaySky(hol)}
    <div class="hero">
      <svg viewBox="0 0 200 120" class="emblem" aria-hidden="true"><defs><linearGradient id="gg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f2cf78"/><stop offset="1" stop-color="#a87a22"/></linearGradient></defs>
        ${[-40, -20, 0, 20, 40].map((r, i) => `<rect x="80" y="16" width="40" height="58" rx="4" transform="rotate(${r} 100 125)" fill="${['#e8dcb5', '#2c6a8f', '#4b3768', '#8f3a32', '#2f6b45'][i]}" stroke="url(#gg)" stroke-width="2"/>`).join('')}
        <circle cx="100" cy="84" r="15" fill="url(#gg)"/><path d="M93 84l7-9 7 9-7 9z" fill="#2b2113"/></svg>
      <h1>Commander Realms</h1>
      <p>Play your decks against AI opponents in a quick game of Commander.</p>
    </div>
    ${holidayCard(hol, settings, hol && unlocked()[hol.challenge.id])}
    <div class="menu">
      ${resume}${duel}
      <button class="btn ${resume || duel ? 'ghost' : 'go'} big" data-go="setup">${resume || duel ? 'New game' : '▶ Play'}</button>
      ${needsBackupNudge(ds.length) ? '<button class="btn ghost warnbtn" data-k="backup">⚠ Back up your decks <small>deleting the app deletes them</small></button>' : ''}
    </div>
    <h3 class="sub">Game modes</h3>
    <div class="tiles">
      ${tile('learn', '🎓', 'Learn', 'starter decks &amp; guides', 'learnbtn')}
      ${tile('gauntlet', '🏆', 'Gauntlet', run && !run.over ? `round ${run.round + 1} of ${LADDER.length}` : 'climb a ladder of precons')}
      ${tile('online', '🌐', 'Play friends', '2 to 4 players · beta')}
      ${tile('watch', '👀', 'Watch', '2 to 4 AIs play each other')}
    </div>
    <h3 class="sub">More</h3>
    <div class="tiles">
      ${tile('scan', '🔍', 'Search cards', 'by name or camera')}
      <button class="tile" data-k="dict"><span class="ti">📖</span><b>Dictionary</b><small>keywords, steps &amp; more</small></button>
      ${tile('friends', '👥', 'Friends', friendsCache.active ? `<b class="ondot">${friendsCache.active} active</b>` : 'find &amp; invite players')}
      ${tile('achievements', '🏅', 'Achievements', `${achN} / ${ACHIEVEMENTS.length}`)}
    </div>
    ${ds.length ? `<h3 class="sub">Recent decks</h3><div class="decklist">${ds.slice(0, 3).map(deckRow).join('')}</div>${ds.length > 3 ? `<button class="linkbtn alldecks" data-go="decks">All ${ds.length} decks ›</button>` : ''}` : `<p class="hint center">Start by building a deck from scratch, importing a list from ManaBox, Moxfield or Archidekt, or scanning your cards. New to Commander? Try <b>Learn</b>.</p>`}
    <div class="homefoot">
      <a class="linkbtn" href="${COMMUNITY_URL}" target="_blank" rel="noopener">💬 r/CommanderRealms</a>
      <button class="linkbtn" data-k="report">🚩 Report an issue${unsent ? ` (${unsent} not sent)` : ''}</button>
      ${devUnlocked() ? '<button class="linkbtn" data-go="dev">🛠 Dev</button>' : ''}
    </div>
  </div>${tabBar()}`;
  bindNav();
  app.querySelector('[data-k=dict]').addEventListener('click', () => openDictionary());
  app.querySelector('[data-k=holitable]')?.addEventListener('click', () => { const on = settings.holidayTable === tableKey(hol); settings = { ...settings, holidayTable: on ? '' : tableKey(hol) }; saveSettings(settings); toast(on ? 'Your own playmat and sleeves are back' : `${hol.matName} is on until the holiday ends`); const y = app.scrollTop; home(); app.scrollTop = y; });
  if (hol) runCountdown(app, hol, () => go('home'));
  app.querySelector('[data-k=resume]')?.addEventListener('click', () => resumeGame(sv));
  app.querySelector('[data-k=duel]')?.addEventListener('click', () => (pv.role === 'host' ? resumeDuel(pv) : rejoinDuel(pv)));
  app.querySelector('[data-k=report]')?.addEventListener('click', () => (flags().some((f) => !f.sent) ? go('settings', 'reports') : reportIssue({ onDone: () => go('home') })));
  app.querySelector('[data-k=backup]')?.addEventListener('click', () => go('settings', 'backup'));
}

function resumeGame(snap) {
  app.innerHTML = '';
  try {
    const view = new GameView(app, { snapshot: snap, settings, deckId: snap.meta?.deckId, onExit: () => go('home'), onRematch: () => { clearSave(); go('setup'); } });
    setActive(view);
    view.start();
  } catch (e) { console.error(e); toast("Couldn't resume that game: " + e.message, 6000); clearSave(); go('home'); }
}

// ---------- saved duels (v1.120): one vs AI and one online duel can wait to be finished later ----------
// Starting a new game of the same kind replaces the saved one, so ask first.
function okToReplaceAi() {
  const sv = readSave(); if (!sv || sv.game?.over) return true;
  if (!confirm(`You have a saved game vs AI (${duelLine(sv.meta)}). Only one can be saved: starting a new game replaces it. Start anyway?`)) return false;
  clearSave(); return true;
}
function okToReplaceDuel() {
  const pv = readPvp(); if (!pv) return true;
  if (!confirm(`You have a saved duel vs ${pv.role === 'host' ? pv.guestName : pv.hostName} (${duelLine(pv.meta)}). Only one online duel can be saved: a new one replaces it. Start a new one anyway?`)) return false;
  clearPvp(); return true;
}
// Host: the controller for one guest's seat. holder.view is filled in once the board exists.
const remoteFor = (link, holder) => new RemoteController(link, { game: () => holder.view.game, onSnap: (c) => holder.view.netSnap(c), onChange: () => holder.view?.queueRender() });
// Host: reopen the duel on the same game code and wait for the other player to rejoin.
async function resumeDuel(rec) {
  closeOnline();
  const b = busy('Reopening the duel…');
  const holder = {};
  let peer = null;
  // The online service can hold on to the code for up to a minute after the app was closed: keep trying.
  for (let i = 0; i < 12 && !peer; i++) {
    try { peer = await hostRoom(rec.code, (link) => holder.view?.acceptRejoin(link)); } catch (e) {
      if (!/taken/.test(e.message)) { b.close(); toast(e.message, 6000); return; }
      b.set(`Reopening the duel… (the code is still being released, ${i + 1}/12)`, (i + 1) / 12); await new Promise((r) => setTimeout(r, 5000));
    }
  }
  if (!peer) { b.close(); toast('Couldn\'t reopen the duel yet. Try again in a minute.', 6000); return; }
  b.close(); app.innerHTML = '';
  try {
    const remotes = {}; // seat → that guest's controller (saves from before v1.190 have one seat)
    for (const i of rec.seats || [rec.seat]) remotes[i] = remoteFor(null, holder);
    const leave = () => { try { peer.destroy(); } catch { /* ignore */ } };
    const view = holder.view = new GameView(app, { snapshot: rec.snap, settings, deckId: rec.deckId, online: { role: 'host', peer, code: rec.code, remotes }, onExit: () => { leave(); go('home'); }, onRematch: () => { leave(); go('online'); } });
    setActive(view);
    view.start();
    toast(`Waiting for ${rec.guestName} to rejoin. Code: ${rec.code}`, 6000);
    inviteBack(rec);
  } catch (e) { console.error(e); try { peer.destroy(); } catch { /* ignore */ } toast("Couldn't reopen that duel: " + e.message, 6000); clearPvp(); go('home'); }
}
// Host: if the other player is a Friends contact who's online, send them an invite back to the same code.
async function inviteBack(rec) {
  try {
    const net = friendsNet(); if (!net) return;
    const low = (s) => String(s).trim().toLowerCase();
    for (const nm of rec.guestNames || [rec.guestName]) { const p = (friendsCache.list || []).find((x) => low(x.name) === low(nm) && isActive(x)); if (p) { await net.invite(p.pk, rec.code); toast(`Invite sent to ${p.name}`); } }
  } catch { /* they can still rejoin from Home */ }
}
// Guest: connect to the host's code again and take our seat back.
async function rejoinDuel(rec) {
  closeOnline();
  const b = busy(`Looking for ${rec.hostName}'s duel…`);
  let link;
  try { link = await joinRoom(rec.code); } catch { b.close(); toast(`${rec.hostName} hasn't reopened the duel yet. Ask them to tap "Resume duel" on Home, then try again.`, 7000); return; }
  link.send({ t: 'rejoin', seat: rec.seat, look: myLook(settings, SLEEVES), name: rec.name, v: APP_VERSION });
  const tm = setTimeout(() => { b.close(); link.close(); toast('The host didn\'t answer. Try again in a moment.', 6000); }, 15000);
  link.on('refuse', (m) => { clearTimeout(tm); b.close(); link.close(); toast(m.msg, 7000); if (/ended/.test(m.msg)) { clearPvp(); if (!active) go('home'); } });
  link.on('start', (m) => {
    clearTimeout(tm); b.close(); link.handlers.start = [];
    startGuestView(link, m, rec.code, rec.deckId);
  });
}
// Guest: show the host's game (a new one, or a duel we rejoined).
function startGuestView(link, m, code, deckId) {
  app.innerHTML = ''; const prev = active; active = null; prev?.destroy?.();
  const view = new GameView(app, { settings, deckId, online: { role: 'guest', link, seat: m.seat, snap: m.snap, code }, onExit: () => go('home'), onRematch: () => go('online') });
  setActive(view);
  if (m.rejoin) toast('Back in the duel!');
}
// The "Rejoin" button on a game screen that lost the host.
document.addEventListener('duelrejoin', (e) => rejoinDuel(e.detail));
function bindNav() {
  app.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go, b.dataset.arg)));
}
function deckRow(d, drag = false) {
  return `<button class="deckrow${drag ? ' hasdrag' : ''}" data-go="deck" data-arg="${d.id}">${drag ? '<span class="dhandle" aria-label="Drag to move" title="Drag to move">⠿</span>' : ''}<span class="dn">${h(d.title || 'Untitled deck')}</span><span class="dc">${h(d.commanders.map((c) => c.name).join(' + ') || 'No commander')}</span>${pips(d.ci || [])}<span class="cnt ${deckCount(d) === 100 ? '' : 'bad'}" title="${deckCount(d) === 100 ? '' : 'Not 100 cards'}">${deckCount(d)}</span></button>`;
}

// ---------- deck library ----------
function confirmDeleteDeck(deck, after) {
  const s = sheet(`<p>Delete <b>${h(deck.title || 'Untitled deck')}</b>? This can't be undone.</p><div class="acts"><button class="btn ghost" data-k="n">Cancel</button><button class="btn danger" data-k="y">Delete</button></div>`);
  s.el.onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b) return; s.close(); if (b.dataset.k === 'y') { deleteDeck(deck.id); toast(`Deleted ${deck.title || 'deck'}`); after?.(true); } else after?.(false); };
}
// Swipe a deck to the left to show Delete.
function bindSwipeDelete(list) {
  const W = 96; let cur = null; let open = null;
  const shut = (row) => { if (row) { row.style.transform = ''; row.closest('.swiperow')?.classList.remove('open'); } };
  list.addEventListener('pointerdown', (e) => {
    const row = e.target.closest('.deckrow'); if (!row || e.button > 0 || e.target.closest('.dhandle')) return;
    if (open && open !== row) { shut(open); open = null; }
    cur = { row, x: e.clientX, y: e.clientY, base: open === row ? -W : 0, dx: 0, horiz: null };
  });
  list.addEventListener('pointermove', (e) => {
    if (!cur) return;
    const dx = e.clientX - cur.x; const dy = e.clientY - cur.y;
    if (cur.horiz == null && Math.abs(dx) + Math.abs(dy) > 8) cur.horiz = Math.abs(dx) > Math.abs(dy);
    if (!cur.horiz) return;
    cur.dx = dx; cur.row.style.transition = 'none';
    cur.row.style.transform = `translateX(${Math.max(-W - 30, Math.min(0, cur.base + dx))}px)`;
  });
  const end = () => {
    if (!cur) return; const { row, dx, base, horiz } = cur; cur = null; row.style.transition = '';
    if (!horiz) return;
    row.dataset.swiped = '1'; setTimeout(() => delete row.dataset.swiped, 50);
    if (base + dx < -W / 2) { row.style.transform = `translateX(-${W}px)`; row.closest('.swiperow').classList.add('open'); open = row; } else { shut(row); if (open === row) open = null; }
  };
  list.addEventListener('pointerup', end); list.addEventListener('pointercancel', end);
  // A swipe isn't a tap; tapping an open row just closes it.
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.deckrow'); if (!row) return;
    if (row.dataset.swiped || open === row) { e.stopImmediatePropagation(); e.preventDefault(); if (open === row && !row.dataset.swiped) { shut(row); open = null; } }
  }, true);
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    const d = getDeck(b.dataset.del); if (!d) return;
    confirmDeleteDeck(d, (gone) => { if (gone) { const r = b.closest('.swiperow'); r.style.height = r.offsetHeight + 'px'; requestAnimationFrame(() => { r.classList.add('gone'); setTimeout(() => decks(), 220); }); } else { shut(open); open = null; } });
  });
}
// v1.87 drag and drop on My decks. Press the ⠿ handle and drag:
//  • a deck onto another deck → it goes there (sort switches to "My order" if it stayed in the same place group)
//  • a deck onto a binder (even a closed one) → it moves into that binder; onto "Not in a binder" → it moves out
//  • a binder onto another binder → the binders swap order
// The handle has touch-action: none, so dragging it doesn't scroll the page; the page scrolls when you drag near the top or bottom.
function bindDeckDrag(list, sortBy) {
  let d = null;
  // A tap on a handle shouldn't open the deck or fold the binder.
  list.addEventListener('click', (e) => { if (e.target.closest('.dhandle, .bhandle')) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  list.addEventListener('pointerdown', (e) => {
    const hd = e.target.closest('.dhandle, .bhandle'); if (!hd || e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    const kind = hd.classList.contains('dhandle') ? 'deck' : 'binder';
    const item = kind === 'deck' ? hd.closest('.swiperow') : hd.closest('.binder');
    const r = item.getBoundingClientRect();
    const ghost = (kind === 'deck' ? item.querySelector('.deckrow') : item.querySelector('summary')).cloneNode(true);
    ghost.classList.add('deckghost');
    Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' });
    const mark = document.createElement('div'); mark.className = 'dropmark'; mark.hidden = true;
    document.body.append(ghost, mark); item.classList.add('deckdragging');
    try { hd.setPointerCapture(e.pointerId); } catch {}
    d = { kind, item, id: kind === 'deck' ? item.dataset.id : item.dataset.binder, ghost, mark, offY: e.clientY - r.top, x: e.clientX, y: e.clientY, drop: null, raf: 0 };
    navigator.vibrate?.(8);
    const tick = () => { if (!d) return; const edge = 70; const v = d.y < edge ? -(edge - d.y) / 5 : d.y > innerHeight - edge ? (d.y - innerHeight + edge) / 5 : 0; if (v) { scrollBy(0, v); aim(); } d.raf = requestAnimationFrame(tick); };
    d.raf = requestAnimationFrame(tick);
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
  });
  const line = (r, top) => { Object.assign(d.mark.style, { left: r.left + 'px', width: r.width + 'px', top: (top - 2) + 'px' }); d.mark.hidden = false; };
  const lit = (el) => { list.querySelectorAll('.deckdrop').forEach((x) => x !== el && x.classList.remove('deckdrop')); el?.classList.add('deckdrop'); if (el) d.mark.hidden = true; };
  // Work out where the item would land under the finger.
  function aim() {
    d.ghost.style.top = (d.y - d.offY) + 'px';
    const el = document.elementFromPoint(Math.min(Math.max(d.x, 4), innerWidth - 4), d.y);
    d.drop = null; d.mark.hidden = true; lit(null);
    if (!el || !list.contains(el)) return;
    if (d.kind === 'binder') {
      const b = el.closest('.binder'); const bs = [...list.querySelectorAll('.binder')];
      if (b && b !== d.item) { const r = b.getBoundingClientRect(); const before = d.y < r.top + r.height / 2; d.drop = { before: before ? b.dataset.binder : bs[bs.indexOf(b) + 1]?.dataset.binder || null }; line(r, before ? r.top - 4 : r.bottom + 4); }
      else if (!b && bs.length) { const last = bs[bs.length - 1]; if (last !== d.item) { const r = last.getBoundingClientRect(); if (d.y > r.bottom - 4) { d.drop = { before: null }; line(r, r.bottom + 4); } } }
      return;
    }
    const row = el.closest('.swiperow');
    const box = el.closest('.binder, .loose');
    const binder = box?.classList.contains('binder') ? box.dataset.binder : null;
    if (row && row !== d.item) {
      const r = row.getBoundingClientRect(); const before = d.y < r.top + r.height / 2;
      let next = row; if (!before) { next = row.nextElementSibling; while (next && (!next.classList.contains('swiperow') || next === d.item)) next = next.nextElementSibling; }
      d.drop = { binder, before: next?.dataset.id || null, place: true };
      line(r, before ? r.top - 4 : r.bottom + 4);
    } else if (box && !row) { d.drop = { binder, before: null, place: false }; lit(box); }
    else if (!row && !list.querySelector('.binder')) { d.drop = { binder: null, before: null, place: false }; }
  }
  function move(e) { if (!d) return; d.x = e.clientX; d.y = e.clientY; aim(); }
  function stop() { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); cancelAnimationFrame(d.raf); d.ghost.remove(); d.mark.remove(); d.item.classList.remove('deckdragging'); lit(null); const x = d; d = null; return x; }
  function cancel() { if (d) stop(); }
  function up() {
    if (!d) return; const { kind, id, drop } = stop(); if (!drop) return;
    if (kind === 'binder') {
      const ids = [...list.querySelectorAll('.binder')].map((b) => b.dataset.binder).filter((x) => x !== id);
      const at = drop.before ? ids.indexOf(drop.before) : ids.length; ids.splice(at < 0 ? ids.length : at, 0, id);
      orderBinders(ids); return decks();
    }
    const deck = getDeck(id); if (!deck) return;
    const from = binderOf(deck) || null; const to = drop.binder || null;
    // Save what's on screen as "My order", with the dragged deck in its new place.
    const ids = [...list.querySelectorAll('.swiperow[data-id]')].map((r) => r.dataset.id).filter((x) => x !== id);
    let at = drop.before ? ids.indexOf(drop.before) : -1;
    if (at < 0) { const inBox = ids.filter((x) => (binderOf(getDeck(x)) || null) === to); at = inBox.length ? ids.indexOf(inBox[inBox.length - 1]) + 1 : ids.length; }
    ids.splice(at, 0, id); saveDeckOrder(ids);
    if (from !== to) setDeckBinder(id, to);
    const bname = to ? listBinders().find((b) => b.id === to)?.name : null;
    if (sortBy !== 'custom' && (from === to || drop.place)) { saveSettings({ ...getSettings(), deckSort: 'custom' }); toast(from === to ? 'Sorted by My order — your drag order is saved' : `Moved to ${bname || 'Not in a binder'} · sorted by My order`, 3500); }
    else if (from !== to) toast(bname ? `Moved to ${bname}` : 'Moved out of the binders');
    decks();
  }
}
function decks() {
  const sortBy = getSettings().deckSort || 'recent'; const fb = settings.flipbook !== false;
  const ds = sortDecks(listDecks(), sortBy); const bs = listBinders();
  // v1.86 binders: named, collapsible sections; each deck sits in one binder or outside them all.
  // v1.87: sort menu, and drag the ⠿ handle to reorder decks, move them between binders, or reorder binders.
  const rows = (list) => list.map((d) => `<div class="swiperow" data-id="${h(d.id)}"><button class="swipe-del" data-del="${h(d.id)}" tabindex="-1">Delete</button>${deckRow(d, true)}</div>`).join('');
  const loose = ds.filter((d) => !binderOf(d));
  const binderHtml = bs.map((b, i) => { const mine = ds.filter((d) => d.binder === b.id); return `<details class="binder" data-binder="${h(b.id)}"${b.open !== false ? ' open' : ''}><summary><span class="bhandle" aria-label="Drag to move binder" title="Drag to move binder">⠿</span><span class="bn">${fb ? miniCover(b.style) : '📁'} ${h(b.name)}</span><small>${mine.length} deck${mine.length === 1 ? '' : 's'}</small>${fb ? `<button type="button" class="icon bbook" data-book="${h(b.id)}" aria-label="Open as a book" title="Open as a book">📖</button>` : ''}<button type="button" class="icon bmenu" data-bmenu="${h(b.id)}" data-i="${i}" aria-label="Binder options">⋯</button></summary><div class="bdecks">${rows(mine) || '<p class="empty small">Empty. Drag a deck here by its ⠿ handle.</p>'}</div></details>`; }).join('');
  screen('My decks', `
    <div class="acts"><button class="btn go" id="scratch">From scratch</button><button class="btn ghost" data-go="import">Import list</button><button class="btn ghost" data-go="scan">Search / scan</button><button class="btn ghost" id="avg">From EDHREC</button><button class="btn ghost" id="pcimport">📦 Precon</button><button class="btn ghost" id="newbinder">＋ New binder</button></div>
    ${ds.length ? `<label class="sortbar">Sort decks <select id="dsort">${DECK_SORTS.map(([k, t]) => `<option value="${k}"${k === sortBy ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <p class="hint">Drag ⠿ to move a deck or binder. Swipe a deck to the left to delete it.</p>` : ''}
    <div class="decklist">${binderHtml}${bs.length ? `<div class="loose" data-loose="1"><h4 class="grp loosehead">Not in a binder${fb && loose.length ? ' <button type="button" class="icon bbook" data-book="" aria-label="Open as a book" title="Open as a book">📖</button>' : ''}</h4>${rows(loose) || '<p class="empty small">Drag a deck here to take it out of its binder.</p>'}</div>` : rows(loose)}${ds.length ? '' : '<p class="empty">No decks yet.</p>'}</div>`);
  bindSwipeDelete($('.decklist'));
  bindDeckDrag($('.decklist'), sortBy);
  const sel = $('#dsort'); if (sel) sel.onchange = () => { saveSettings({ ...getSettings(), deckSort: sel.value }); decks(); };
  // v1.107: save any precon (EDHREC's precon list) to My decks; it keeps the art from the precon box (Deck art).
  $('#pcimport').onclick = () => preconPicker(async (pc) => {
    const b = busy(`Loading ${pc.deckName}…`);
    try { const d = await loadPreconDeck(pc); const saved = saveDeck({ title: d.title || pc.deckName, commanders: d.commanders, cards: d.cards, source: pc.starter ? 'starter' : 'precon' }); b.close(); toast(`${saved.title} saved to My decks`); go('deck', saved.id); }
    catch (e) { b.close(); toast(`Couldn't load the precon: ${e.message}`, 6000); }
  }, () => {});
  $('#avg').onclick = () => edhrecAverageSheet(async (deck) => { const d = saveDeck({ ...deck, source: 'edhrec' }); go('deck', d.id); });
  $('#scratch').onclick = () => scratchSheet();
  $('#newbinder').onclick = () => binderNameSheet('New binder', '', (n) => { addBinder(n); decks(); });
  app.querySelectorAll('details.binder').forEach((el) => el.addEventListener('toggle', () => setBinderOpen(el.dataset.binder, el.open)));
  app.querySelectorAll('[data-bmenu]').forEach((btn) => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); binderMenu(btn.dataset.bmenu); }));
  app.querySelectorAll('[data-book]').forEach((btn) => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openBinderBook(btn.dataset.book || null); }));
}
function binderNameSheet(title, cur, done) {
  const s = sheet(`<h3>${h(title)}</h3><form><input name="n" value="${h(cur)}" placeholder="Binder name, e.g. Tested decks" maxlength="40" autocomplete="off" required><button class="btn go">Save</button></form>`);
  const f = s.el.querySelector('form'); setTimeout(() => f.querySelector('input').focus(), 50);
  f.onsubmit = (e) => { e.preventDefault(); const n = String(new FormData(f).get('n') || '').trim(); if (!n) return; s.close(); done(n); };
}
function binderMenu(id) {
  const bs = listBinders(); const i = bs.findIndex((b) => b.id === id); const b = bs[i]; if (!b) return;
  const n = listDecks().filter((d) => d.binder === id).length;
  const s = sheet(`<h3>📁 ${h(b.name)}</h3><p class="hint">${n} deck${n === 1 ? '' : 's'}</p><div class="acts col">${settings.flipbook !== false ? `<button class="btn go" data-k="book">📖 Open as a book</button><button class="btn ghost" data-k="style">🎨 Cover style: ${h(styleName(b.style))}</button>` : ''}<button class="btn ghost" data-k="rename">Rename</button>${i > 0 ? '<button class="btn ghost" data-k="up">Move up</button>' : ''}${i < bs.length - 1 ? '<button class="btn ghost" data-k="down">Move down</button>' : ''}${bs.length > 1 ? '<button class="btn ghost" data-k="az">Sort all binders A–Z</button>' : ''}<button class="btn ghost danger" data-k="del">Delete binder</button></div><p class="hint">Tip: drag a binder by its ⠿ handle to move it. Deleting a binder keeps its decks: they move out of the binders.</p>`);
  s.el.onclick = (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return; s.close();
    if (k === 'book') return openBinderBook(id);
    if (k === 'style') return binderStyleSheet(id);
    if (k === 'rename') return binderNameSheet('Rename binder', b.name, (nm) => { renameBinder(id, nm); decks(); });
    if (k === 'up' || k === 'down') { moveBinder(id, k === 'up' ? -1 : 1); return decks(); }
    if (k === 'az') { sortBindersAZ(); toast('Binders sorted A–Z'); return decks(); }
    if (k === 'del') { deleteBinder(id); toast(n ? `Deleted ${b.name}; its ${n} deck${n === 1 ? '' : 's'} moved out of the binders` : `Deleted ${b.name}`, 4000); decks(); }
  };
}
// ---------- flip-book view (v1.93, js/ui/flipbook.js) ----------
// A binder as a book: its cover, then 9-pocket pages of its decks (commander pictures). binderId null = decks outside the binders.
async function openBinderBook(binderId) {
  const b = binderId ? listBinders().find((x) => x.id === binderId) : null;
  if (binderId && !b) return;
  const list = sortDecks(listDecks(), getSettings().deckSort || 'recent').filter((d) => (binderOf(d) || null) === (binderId || null));
  const art = (d0) => { const d = getDeck(d0.id) || d0; const e = d.commanders?.[0]; if (!e) return null; const c = cachedSync(e.name) || cachedSync(e.name.split(' // ')[0]); const card = c ? withArt(c, e.art) : null; return cardImg(card, e.face) ? { img: cardImg(card, e.face) } : null; };
  // Commander pictures: from this phone's card cache first (quick), then Scryfall for any still missing.
  const cmds = list.map((d) => d.commanders?.[0]).filter(Boolean);
  await Promise.all(cmds.map((e) => getCached(e.name).catch(() => null)));
  const fresh = () => (b ? listBinders().find((x) => x.id === b.id) || b : null);
  const pagesFor = () => binderPages({ name: b ? b.name : 'Loose decks', style: fresh()?.style || 'theme', pageStyle: fresh()?.pages, decks: list, art, showArt: settings.showArt !== false });
  const book = openBook({
    title: b ? b.name : 'Not in a binder', animate: settings.animations !== false,
    pages: pagesFor(),
    // v1.96: change the cover from inside the binder; the book redraws with each pick.
    foot: b ? '<div class="acts"><button class="btn ghost" type="button" data-k="style">🎨 Cover style</button><button class="btn ghost" type="button" data-k="pages">📄 Page colour</button></div>' : '',
    onClick: (e) => {
      if (e.target.closest('[data-k=style]')) return binderStyleSheet(b.id, () => book.setPages(pagesFor()));
      if (e.target.closest('[data-k=pages]')) { const f = fresh(); return pageStyleSheet({ title: `Pages of ${b.name}`, cur: f.pages || 'black', cover: f.style || 'theme', save: (k) => setBinderPages(b.id, k), onPick: () => book.setPages(pagesFor()) }); }
      const p = e.target.closest('[data-deck]'); if (p) openDeckBook(p.dataset.deck, { fromBinder: true, onClose: () => book.go(book.page) });
    },
  });
  const missing = cmds.filter((e) => !cachedSync(e.name));
  if (missing.length && settings.showArt !== false) fetchCards(missing).then(() => { if (book.el.isConnected) book.go(book.page); }).catch(() => {});
}
// A deck as a book: the commander on the cover, then its cards nine to a page. defs: already loaded (deck page) or loaded here.
async function openDeckBook(id, { defs = null, fromBinder = false, onClose } = {}) {
  const deck = getDeck(id); if (!deck) return;
  if (!defs) {
    const b = busy('Opening the deck…');
    try { defs = await loadDefs(deck, (d, t) => b.set(`Opening the deck… ${d}/${t}`, d / t)); } catch (e) { b.close(); return toast(`Couldn't load the cards: ${e.message}`, 5000); }
    b.close();
    if (deck.artResolved) { delete deck.artResolved; saveDeck(deck); }
  }
  const ci = [...new Set(defs.commanders.flatMap((c) => c.ci || []))];
  const pagesFor = (style) => { const d = getDeck(id) || deck; return deckPages({ deck: d, defs, style: style || deckStyleOf(d, ci), pageStyle: d.pages, showArt: settings.showArt !== false }); };
  const book = openBook({
    title: deck.title || 'Deck', animate: settings.animations !== false,
    pages: pagesFor(deckStyleOf(deck, ci)), onClose,
    foot: `<div class="acts"><button class="btn ghost" type="button" data-k="style">🎨 Cover style</button><button class="btn ghost" type="button" data-k="pages">📄 Page colour</button>${isPreconDeck(deck) ? '<button class="btn ghost" type="button" data-k="deckart">🖼 Deck art</button>' : ''}${fromBinder ? '<button class="btn ghost" type="button" data-k="page">Open deck page</button><button class="btn go" type="button" data-k="play">Play this deck</button>' : ''}</div>`,
    onClick: (e) => { if (e.target.closest('[data-k=deckart]')) return deckArtSheet(id, async () => { try { defs = await loadDefs(getDeck(id)); book.setPages(pagesFor()); } catch (err) { toast(`Couldn't load the cards: ${err.message}`, 5000); } });
      if (e.target.closest('[data-k=style]')) return deckStyleSheet(id, ci, (key) => book.setPages(pagesFor(key)));
      if (e.target.closest('[data-k=pages]')) { const d = getDeck(id) || deck; return pageStyleSheet({ title: `Pages of ${d.title || 'this deck'}`, cur: d.pages || 'black', cover: deckStyleOf(d, ci), save: (k) => setDeckPages(id, k), onPick: () => book.setPages(pagesFor()) }); } const card = e.target.closest('.fb-page [data-hold]'); if (card) return pullOut(card, () => openHold(card), { animate: settings.animations !== false }); const k = e.target.closest('[data-k]')?.dataset.k; if (k === 'page') go('deck', id); else if (k === 'play') { const size = sizeCheck(deck, defs); if (size.ok) go('setup', id); else toast(size.msg, 5000); } },
  });
}
// Cover style picker: every colour combination, My theme (follows the app theme), or a custom colour.
// v1.97: shared by binders and decks. inherit = an extra "Same as binder" choice (key 'inherit') for decks.
function coverStyleSheet({ title, hint, cur, save, onPick, inherit = null, auto = null, after }) {
  const btn = (key, name, extra = '') => `<button type="button" class="stylebtn${cur === key ? ' on' : ''}" data-style="${h(key)}">${miniCover(key === 'inherit' ? inherit : key === 'auto' ? auto : key)}<span>${h(name)}${extra}</span></button>`;
  const s = sheet(`<h3>🎨 ${h(title)}</h3><p class="hint">${h(hint)}</p>
    <div class="stylegrid">${auto ? btn('auto', `Commander colours`, `<small>${styleName(auto)}</small>`) : ''}${inherit ? btn('inherit', 'Same as binder') : ''}${btn('theme', 'My theme')}</div>
    ${STYLE_GROUPS.map(([g, list]) => `<h4 class="grp">${h(g)}</h4><div class="stylegrid">${list.map(([k, n]) => btn(k, n, `<small>${[...k].map((c) => sym(c)).join('')}</small>`)).join('')}</div>`).join('')}
    <h4 class="grp">Custom colour</h4><label class="field stylecustom">${miniCover(isHex(cur) ? cur : '#6b3fa0')}<input type="color" id="stylecol" value="${isHex(cur) ? cur : '#6b3fa0'}"> Pick any leather colour</label>
    <div class="acts"><button class="btn go" type="button" data-done="1">Done</button></div>`, { tall: true });
  const pick = (key) => { save(key); onPick?.(key); s.el.querySelectorAll('.stylebtn').forEach((x) => x.classList.toggle('on', x.dataset.style === key)); toast(key === 'inherit' ? 'Same cover as its binder' : key === 'auto' ? `Commander colours: ${styleName(auto)} cover` : `${styleName(key)} cover`); };
  s.el.onclick = (e) => { if (e.target.closest('[data-done]')) { s.close(); return after?.(); } const x = e.target.closest('[data-style]'); if (x) pick(x.dataset.style); };
  const col = s.el.querySelector('#stylecol');
  col.oninput = () => { const m = s.el.querySelector('.stylecustom .fb-mini'); m.outerHTML = miniCover(col.value); };
  col.onchange = () => pick(col.value);
}
// v1.98: page colour picker (Match cover, presets, or a custom colour).
function pageStyleSheet({ title, cur, cover, save, onPick }) {
  const btn = (key, name) => `<button type="button" class="stylebtn${cur === key ? ' on' : ''}" data-page="${h(key)}">${miniPage(key, cover)}<span>${h(name)}</span></button>`;
  const s = sheet(`<h3>📄 ${h(title)}</h3><p class="hint">The colour of the pages the cards sit on. Pages start black; Match cover uses a dark shade of the cover's colours.</p>
    <div class="stylegrid">${PAGE_STYLES.map(([k, n]) => btn(k, n)).join('')}</div>
    <h4 class="grp">Custom colour</h4><label class="field stylecustom">${miniPage(isHex(cur) ? cur : '#2a2a30', cover)}<input type="color" id="pagecol" value="${isHex(cur) ? cur : '#2a2a30'}"> Pick any page colour</label>
    <div class="acts"><button class="btn go" type="button" data-done="1">Done</button></div>`, { tall: true });
  const pick = (key) => { save(key); onPick?.(key); s.el.querySelectorAll('.stylebtn').forEach((x) => x.classList.toggle('on', x.dataset.page === key)); toast(`${pageName(key)} pages`); };
  s.el.onclick = (e) => { if (e.target.closest('[data-done]')) return s.close(); const x = e.target.closest('[data-page]'); if (x) pick(x.dataset.page); };
  const col = s.el.querySelector('#pagecol');
  col.oninput = () => { s.el.querySelector('.stylecustom .fb-minipage').outerHTML = miniPage(col.value, cover); };
  col.onchange = () => pick(col.value);
}
function binderStyleSheet(id, onPick) {
  const b = listBinders().find((x) => x.id === id); if (!b) return;
  coverStyleSheet({ title: `Cover for ${b.name}`, hint: 'How this binder and its decks look in the flip-book view.', cur: b.style || 'theme', save: (k) => setBinderStyle(id, k), onPick, after: decks });
}
// v1.97: a deck's own cover. No style (the default) = its commander's colours ('auto', e.g. Rakdos);
// 'inherit' = its binder's cover (My theme outside the binders); otherwise a style key like the binders'.
const binderStyleOf = (deck) => listBinders().find((x) => x.id === binderOf(deck))?.style || 'theme';
const deckStyleOf = (deck, ci = deck?.ci) => (!deck?.style || deck.style === 'auto' ? comboKey(ci || []) : deck.style === 'inherit' ? binderStyleOf(deck) : deck.style);
function deckStyleSheet(id, ci, onPick) {
  const deck = getDeck(id); if (!deck) return;
  const auto = comboKey(ci || deck.ci || []);
  coverStyleSheet({ title: `Cover for ${deck.title || 'this deck'}`, hint: 'How this deck looks in the flip-book view. New decks start in their commander\'s colours.', cur: deck.style || 'auto', auto, inherit: binderStyleOf(deck), save: (k) => setDeckStyle(id, k), onPick: (k) => onPick?.(k === 'auto' ? auto : k === 'inherit' ? binderStyleOf(deck) : k) });
}
// Deck page: put the deck in a binder (or take it out). A deck is in one place at a time.
function binderPicker(deck, after) {
  const bs = listBinders(); const cur = binderOf(deck);
  const s = sheet(`<h3>Move ${h(deck.title || 'deck')}</h3><div class="acts col">${bs.map((b) => `<button class="btn ghost mode ${cur === b.id ? 'on' : ''}" data-b="${h(b.id)}">📁 ${h(b.name)}</button>`).join('')}<button class="btn ghost mode ${cur ? '' : 'on'}" data-b="">Not in a binder</button><button class="btn ghost" data-new="1">＋ New binder…</button></div>`);
  s.el.onclick = (e) => {
    if (e.target.closest('[data-new]')) { s.close(); return binderNameSheet('New binder', '', (n) => { const b = addBinder(n); moveDeckToBinder(deck.id, b.id); toast(`Moved to ${b.name}`); after(); }); }
    const btn = e.target.closest('[data-b]'); if (!btn) return; s.close();
    const id = btn.dataset.b || null; moveDeckToBinder(deck.id, id);
    toast(id ? `Moved to ${listBinders().find((b) => b.id === id)?.name}` : 'Moved out of the binders'); after();
  };
}

// Build a deck from nothing: pick a commander, then add the other 99 cards in the deck editor.
function scratchSheet() {
  const s = sheet(`<h3>New deck from scratch</h3><p class="hint">Choose your commander. You'll add the other 99 cards next, one at a time — basic lands in your colours are one tap each.</p>
    <input class="title" name="t" placeholder="Deck name (optional)" autocomplete="off">
    <form><input name="c" placeholder="Commander name — start typing" autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false" required><button class="btn go">Start</button></form>`);
  const form = s.el.querySelector('form');
  attachCommanderSuggest(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const name = String(new FormData(form).get('c') || '').trim(); if (!name) return;
    const b = busy('Finding the commander…');
    try {
      const c = await fuzzy(name); b.close();
      if (!c) return toast(`No card called "${name}"`, 4000);
      const canLead = !!commanderKind(c.type_line, c.oracle_text || c.card_faces?.[0]?.oracle_text, (c.power ?? c.card_faces?.[0]?.power) != null) || /legendary/i.test(c.type_line || '') && /background/i.test(c.type_line || '') || (devUnlocked() && isWalker({ typeLine: c.type_line })); // Oathbreaker mode: any planeswalker
      if (!canLead) return toast(`${c.name} can't be a commander — pick a legendary creature.`, 4500);
      const title = s.el.querySelector('input[name=t]').value.trim() || `${c.name.split(',')[0]} deck`;
      const d = saveDeck({ title, commanders: [{ name: c.name, qty: 1 }], cards: [], source: 'scratch' });
      s.close(); go('deckedit', d.id);
    } catch (err) { b.close(); toast(err.message, 5000); }
  };
}

// A scrolling list of matching commanders under a name box (Scryfall search: every typed word in the name, most
// played first). Tapping one fills the box and submits the form.
function attachCommanderSuggest(form) {
  const inp = form.querySelector('input[name=c]');
  const box = document.createElement('div'); box.className = 'suggest'; box.hidden = true; box.setAttribute('role', 'listbox');
  form.after(box);
  let tm = 0; let seq = 0;
  const show = (html) => { box.innerHTML = html; box.hidden = !html; };
  inp.addEventListener('input', () => {
    clearTimeout(tm);
    const q = inp.value.trim();
    if (q.length < 2) { seq++; return show(''); }
    tm = setTimeout(async () => {
      const my = ++seq;
      show('<p class="hint">Searching…</p>');
      let list = [];
      try { list = await commanderSuggest(q); } catch { if (my === seq) show('<p class="hint">Couldn\'t search right now — type the full name and tap the button.</p>'); return; }
      if (my !== seq) return;
      show(list.length ? list.map((c) => `<button type="button" class="sugrow" role="option" data-name="${h(c.name)}">${c.img && settings.showArt !== false ? `<img src="${h(c.img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}<span><b>${h(c.name)}</b><small>${h(c.type)}</small></span></button>`).join('') : `<p class="hint">No commanders match "${h(q)}".</p>`);
    }, 280);
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-name]'); if (!b) return;
    inp.value = b.dataset.name; seq++; show('');
    form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
  });
}

function edhrecAverageSheet(onDeck) {
  const s = sheet(`<h3>EDHREC average deck</h3><p class="hint">Builds the most common 100 cards played with a commander, so brand-new commanders work too.</p>
    <form><input name="c" placeholder="Commander name — start typing" autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false" required><button class="btn go">Load</button></form>`);
  attachCommanderSuggest(s.el.querySelector('form'));
  s.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const name = new FormData(e.target).get('c');
    const b = busy('Loading from EDHREC…');
    try { const { fuzzy } = await import('./scryfall.js'); const c = await fuzzy(String(name)); const deck = await edhrec.getAverageDeck(c ? c.name : String(name)); b.close(); s.close(); onDeck(deck); }
    catch (err) { b.close(); toast(err.message, 5000); }
  };
}

// ---------- import ----------
function importView() {
  screen('Import a deck', `
    <p class="hint">Paste a list or open a file exported from ManaBox, Moxfield, Archidekt, MTG Arena or a CSV. In ManaBox: open the deck → ⋮ → Export → Text.</p>
    <input class="title" placeholder="Deck name" id="dname">
    <textarea id="dtext" rows="12" placeholder="Commander&#10;1 Atraxa, Praetors' Voice&#10;&#10;Deck&#10;1 Sol Ring&#10;1 Arcane Signet&#10;…"></textarea>
    <div class="acts"><label class="btn ghost">Open file<input type="file" accept=".txt,.csv,.dek,.dck,text/*" hidden id="dfile"></label><button class="btn ghost" id="paste">Paste</button><button class="btn go" id="save">Import</button></div>
    <div id="preview"></div>`, { back: 'decks' });
  const ta = $('#dtext');
  const preview = () => {
    const d = parseDeckText(ta.value);
    $('#preview').innerHTML = ta.value.trim() ? `<div class="card-note"><b>${deckCount(d)}</b> cards · Commander: <b>${h(d.commanders.map((c) => c.name).join(' + ') || 'not found — you can pick it next')}</b>${d.warnings.length ? `<br><small>${h(d.warnings.slice(0, 3).join(' · '))}</small>` : ''}</div>` : '';
    if (d.title && !$('#dname').value) $('#dname').value = d.title;
  };
  ta.oninput = preview;
  $('#dfile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; ta.value = await f.text(); if (!$('#dname').value) $('#dname').value = f.name.replace(/\.[^.]+$/, ''); preview(); };
  $('#paste').onclick = async () => { try { ta.value = await navigator.clipboard.readText(); preview(); } catch { toast('Long-press the box and choose Paste.'); } };
  $('#save').onclick = () => {
    const d = parseDeckText(ta.value);
    if (!d.cards.length && !d.commanders.length) return toast('No cards found in that list.');
    pendingArtFromImport([...d.commanders, ...d.cards]);
    const saved = saveDeck({ title: $('#dname').value.trim() || d.title || (d.commanders[0] ? `${d.commanders[0].name.split(',')[0]} deck` : 'Imported deck'), commanders: d.commanders, cards: d.cards, source: 'import', ...(d.commanders.length ? {} : { pickCommander: true }) });
    go('deck', saved.id);
  };
}

// ---------- deck detail ----------
async function deckView(id) {
  const deck = getDeck(id);
  if (!deck) return go('decks');
  // v1.63: merge "X // X" spellings and drop extra copies Fill the rest added by mistake before v1.63.
  { const before = JSON.stringify(deck.cards); const gone = mergeNameVariants(deck); if (JSON.stringify(deck.cards) !== before) { saveDeck(deck); if (gone) toast(`Removed ${gone} extra cop${gone === 1 ? 'y' : 'ies'} of cards already in this deck — it now has ${deckCount(deck)} cards.`, 5000); } }
  screen(h(deck.title || 'Deck'), '<div class="busy inline"><div class="spin"></div><p>Loading cards…</p></div>', { back: 'decks' });
  let defs;
  try {
    defs = await loadDefs(deck, (d, t) => { const p = $('.busy p'); if (p) p.textContent = `Loading cards… ${d}/${t}`; });
    if (deck.renamed) { delete deck.renamed; const gone = mergeNameVariants(deck); saveDeck(deck); if (gone) { toast(`Removed ${gone} extra cop${gone === 1 ? 'y' : 'ies'} of cards already in this deck — it now has ${deckCount(deck)} cards.`, 5000); return deckView(id); } }
    if (deck.artResolved) { delete deck.artResolved; saveDeck(deck); }
  }
  catch (e) {
    // Card data couldn't load. The deck itself is fine: show the list from what's saved and offer to retry.
    const lines = [...deck.commanders.map((c) => ({ ...c, cmd: true })), ...deck.cards];
    screen(h(deck.title || 'Deck'), `
      <p class="warnline"><b>Couldn't load the card data.</b> ${h(e.message)}.${e.network ? ' This is a connection problem, not a problem with the deck — try again on Wi-Fi or in a moment.' : ''}</p>
      <p class="hint">${deckCount(deck)} cards saved${deck.commanders.length ? '' : ' · no commander set yet'}. Cards you've opened before load without a connection; this deck has some the app hasn't downloaded yet.</p>
      <div class="acts"><button class="btn go" id="retry">Try again</button><button class="btn ghost" id="edit">✎ Edit cards</button><button class="btn ghost danger" id="del">Delete</button></div>
      <ul class="cardlines">${lines.map((c) => `<li data-hold data-hold-name="${h(c.name)}"><span>${c.qty > 1 ? c.qty + '× ' : ''}${h(c.name)}</span><small>${c.cmd ? 'commander' : ''}</small></li>`).join('')}</ul>`, { back: 'decks' });
    $('#retry').onclick = () => deckView(id);
    $('#edit').onclick = () => go('deckedit', id);
    $('#del').onclick = () => confirmDeleteDeck(deck, () => go('decks'));
    return;
  }
  // Oathbreaker mode: a deck led by a planeswalker that couldn't lead it otherwise, and its Signature Spell (a card in the 100).
  const oath = isOathDeck(defs.commanders) && oathLeader(defs.commanders[0]);
  if (oath !== !!deck.oath) { if (oath) deck.oath = true; else delete deck.oath; saveDeck(deck); }
  const sigDef = oath && deck.signature ? defs.cards.find((d) => d.name === deck.signature) : null;
  const warns = validateDeck(defs.commanders, defs.cards, { oath: oath && devUnlocked(), signature: sigDef });
  const size = sizeCheck(deck, defs);
  if (defs.missing.length) warns.unshift(`Not found on Scryfall: ${defs.missing.join(', ')}`);
  const ci = [...new Set(defs.commanders.flatMap((c) => c.ci))];
  if (JSON.stringify(ci) !== JSON.stringify(deck.ci)) { deck.ci = ci; saveDeck(deck); }
  const groups = {};
  const order = ['creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'battle', 'land'];
  for (const d of defs.cards) { const t = order.find((o) => d.types.includes(o)) || 'other'; (groups[t] ||= new Map()).set(d.name, { d, n: (groups[t].get(d.name)?.n || 0) + 1 }); }
  // One commander with a partner-style ability: say a second one can be added.
  if (defs.commanders.length === 1 && canBeSecondCommander(defs.commanders[0]) && !partnerInfo(defs.commanders[0]).isBackground) {
    const c = defs.commanders[0]; const mates = [...new Map(defs.cards.filter((d) => d.isLegendary && !pairProblem(c, d)).map((d) => [d.name, d])).values()];
    if (mates.length) warns.push(`${c.name} can share the command zone: ${mates.slice(0, 4).map((d) => d.name).join(', ')} ${mates.length === 1 ? 'is' : 'are'} in this list. Tap Set commander to add one.`);
  }
  // v1.70: the commander picture and a Commander row at the top of the list open the card preview (tap or hold).
  // v1.96: a double-faced card shows the side the deck chose (entry face: 1 = back).
  const faceMap = new Map([...deck.commanders, ...deck.cards].map((e) => [e.name, e.face || 0])); const fc = (n) => faceMap.get(n) || 0;
  const cmdImg = defs.commanders.map((c, i) => settings.showArt !== false && cardImg(c, fc(c.name)) ? `<img src="${h(cardImg(c, fc(c.name)))}" alt="${h(c.name)} — tap to see the card" data-hold data-hold-for="cmdrow${i}" role="button" tabindex="0">` : '').join('');
  const badge = (d) => (facesOf(d) ? FLIP_BADGE : '');
  const cmdRows = defs.commanders.length ? `<h4 class="grp">Commander${defs.commanders.length > 1 ? 's' : ''} <small>${defs.commanders.length}</small></h4><ul class="cardlines cmdlines" data-hold-deck="${h(deck.id)}">${defs.commanders.map((d, i) => `<li id="cmdrow${i}" class="cmdrow" data-hold data-hold-name="${h(d.name)}"${fc(d.name) ? ' data-hold-face="1"' : ''}${cardImg(d, fc(d.name)) ? ` data-hold-img="${h(cardImg(d, fc(d.name)))}"` : ''}><span>${h(d.name)}${badge(d)}</span><small>${manaCost(d.manaCostStr)}</small></li>`).join('')}</ul>` : '';
  screen(h(deck.title || 'Deck'), `
    <div class="deckhead">${cmdImg ? `<div class="cmdimgs">${cmdImg}</div>` : ''}<div><p class="dc">${h(defs.commanders.map((c) => c.name).join(' + ') || 'No commander')}</p>${pips(ci)}<p>${defs.commanders.length + defs.cards.length} cards</p></div></div>
    ${size.ok ? '' : `<p class="warnline"><b>Can't be played yet.</b> ${h(size.msg)}</p>`}
    ${warns.length ? `<ul class="warns">${warns.map((w) => `<li>${h(w)}</li>`).join('')}</ul>` : '<p class="ok">✓ Looks like a legal Commander deck.</p>'}
    <div class="acts"><button class="btn go" id="play" ${size.ok ? '' : 'disabled'}>Play this deck</button>${settings.flipbook !== false ? '<button class="btn go" id="flip">📖 Flip through</button>' : ''}<button class="btn ${size.ok ? 'ghost' : 'go'}" id="edit">✎ Edit cards</button><button class="btn go" id="lab">Deck Lab</button><button class="btn ghost" id="cmdr">Set commander</button>${isPreconDeck(deck) ? '<button class="btn ghost" id="deckart">🖼 Deck art</button>' : ''}<button class="btn ghost" id="binder">📁 Binder${binderOf(deck) ? `: ${h(listBinders().find((b) => b.id === binderOf(deck))?.name || '')}` : ''}</button><button class="btn ghost" id="dup">Duplicate</button><button class="btn ghost" id="rename">Rename</button><button class="btn ghost" id="export">Export .txt</button><button class="btn ghost" id="copy">Copy list</button><button class="btn ghost" id="sugg">EDHREC ideas</button><button class="btn ghost danger" id="del">Delete</button></div>
    ${oath && devUnlocked() ? `<p class="hint"><b>Oathbreaker deck:</b> ${h(defs.commanders[0].name)} leads it, so play it with Oathbreaker on in New game.<br>Signature Spell: <b>${sigDef ? h(sigDef.name) : 'none yet'}</b> <button class="linkbtn" id="sigspell">${sigDef ? 'Change' : 'Choose one'}</button><br>With the Signature Spell switch on in New game, it starts in your command zone and you can cast it while ${h(defs.commanders[0].name)} is on the battlefield.</p>` : ''}
    ${cmdRows}
    ${Object.entries(groups).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([t, m]) => `<h4 class="grp">${{ creature: 'Creatures', planeswalker: 'Planeswalkers', instant: 'Instants', sorcery: 'Sorceries', artifact: 'Artifacts', enchantment: 'Enchantments', battle: 'Battles', land: 'Lands' }[t] || 'Other'} <small>${[...m.values()].reduce((s, x) => s + x.n, 0)}</small></h4><ul class="cardlines" data-hold-deck="${h(deck.id)}">${[...m.values()].sort((a, b) => a.d.cmc - b.d.cmc).map(({ d, n }) => `<li data-img="${h(cardImg(d, fc(d.name)) || '')}" data-hold data-hold-name="${h(d.name)}"${fc(d.name) ? ' data-hold-face="1"' : ''}${cardImg(d, fc(d.name)) ? ` data-hold-img="${h(cardImg(d, fc(d.name)))}"` : ''}><span>${n > 1 ? n + '× ' : ''}${h(d.name)}${badge(d)}</span><small>${manaCost(d.manaCostStr)}</small></li>`).join('')}</ul>`).join('')}`, { back: 'decks' });
  $('#play').onclick = () => (size.ok ? go('setup', deck.id) : toast(size.msg, 5000));
  $('#edit').onclick = () => go('deckedit', deck.id);
  $('#lab').onclick = () => go('lab', deck.id);
  $('#flip')?.addEventListener('click', () => openDeckBook(deck.id, { defs }));
  const hist = listHistory(deck.id).filter((x) => x.kind === 'game');
  if (hist.length) { const w = hist.filter((x) => x.won).length; $('.deckhead p:last-child').insertAdjacentHTML('afterend', `<p class="hint">Record: ${w}–${hist.length - w}</p>`); }
  $('#deckart')?.addEventListener('click', () => deckArtSheet(deck.id, () => deckView(id)));
  $('#binder').onclick = () => binderPicker(deck, () => deckView(id));
  $('#dup').onclick = () => { const c = duplicateDeck(deck.id); if (c) { toast(`Made ${c.title} — it's outside the binders`, 4000); go('deck', c.id); } };
  $('#rename').onclick = () => {
    const s = sheet(`<h3>Rename deck</h3><form><input name="n" value="${h(deck.title || '')}"><button class="btn go">Save</button></form>`);
    s.el.querySelector('form').onsubmit = (e) => { e.preventDefault(); deck.title = new FormData(e.target).get('n') || deck.title; saveDeck(deck); s.close(); deckView(id); };
  };
  $('#export').onclick = () => download(`${(deck.title || 'deck').replace(/[^\w-]+/g, '_')}.txt`, deckToText(deck));
  $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(deckToText(deck)); toast('Copied'); } catch { toast('Copy not allowed here — use Export.'); } };
  $('#del').onclick = () => confirmDeleteDeck(deck, () => go('decks'));
  $('#sigspell')?.addEventListener('click', () => { // Oathbreaker mode: pick the Signature Spell (an instant or sorcery in the walker's colours)
    const spells = [...new Map(defs.cards.filter((d) => !sigProblem(d, defs.commanders)).map((d) => [d.name, d])).values()].sort((a, b) => a.name.localeCompare(b.name));
    const s = sheet(`<h3>Signature Spell</h3><p class="hint">One instant or sorcery from this deck, in ${h(defs.commanders[0].name)}'s colours. It still counts as one of the 100 cards.</p><div class="acts col">${spells.map((d) => `<button class="btn ghost mode ${deck.signature === d.name ? 'on' : ''}" data-sig="${h(d.name)}">${h(d.name)}</button>`).join('') || '<p>No instants or sorceries in this deck fit.</p>'}${deck.signature ? '<button class="btn ghost" data-sig="">No Signature Spell</button>' : ''}</div>`);
    s.el.onclick = (e) => { const b = e.target.closest('[data-sig]'); if (!b) return; if (b.dataset.sig) deck.signature = b.dataset.sig; else delete deck.signature; saveDeck(deck); s.close(); deckView(id); };
  });
  $('#cmdr').onclick = () => {
    const legends = [...new Map([...defs.commanders, ...defs.cards].filter((d) => (canLeadDeck(d) || partnerInfo(d).isBackground || (devUnlocked() && isWalker(d)))).map((d) => [d.name, d])).values()];
    const byN = new Map(legends.map((d) => [d.name, d]));
    const cur = new Set(deck.commanders.map((c) => c.name));
    const tag = (d) => { if (oathLeader(d)) return 'Oathbreaker'; const p = partnerInfo(d); return p.variant ? `Partner—${p.variant}` : p.with ? 'Partner with' : p.partner ? 'Partner' : p.friends ? 'Friends forever' : p.background ? 'Choose a Background' : p.isBackground ? 'Background' : p.companion ? "Doctor's companion" : p.isDoctor ? 'Doctor' : ''; };
    const s = sheet(`<h3>Choose commander(s)</h3><p class="hint">Pick one, or two that can share the command zone (matching Partner abilities, Friends forever, a Background, a Doctor and companion).</p><div class="acts col">${legends.map((d) => `<button class="btn ghost mode ${cur.has(d.name) ? 'on' : ''}" data-n="${h(d.name)}">${h(d.name)}${tag(d) ? ` <small>${h(tag(d))}</small>` : ''}</button>`).join('') || '<p>No legendary creatures in this list.</p>'}</div><p class="hint" id="pairmsg"></p><div class="acts"><button class="btn go" data-k="ok">Save</button></div>`, { tall: true });
    const pairMsg = () => {
      const on = [...s.el.querySelectorAll('[data-n].on')].map((x) => byN.get(x.dataset.n)).filter(Boolean);
      const one = on.length === 1 ? on[0] : null;
      // With one chosen, show which others can join it.
      s.el.querySelectorAll('[data-n]').forEach((x) => { const d = byN.get(x.dataset.n); x.style.opacity = one && d !== one && pairProblem(one, d) ? '0.55' : ''; });
      $('#pairmsg', s.el).textContent = on.length === 2 ? pairProblem(on[0], on[1]) || '✓ These two can be commanders together.' : on.length > 2 ? 'Choose at most two.' : '';
    };
    pairMsg();
    s.el.onclick = (e) => {
      const b = e.target.closest('[data-n]');
      if (b) { b.classList.toggle('on'); pairMsg(); return; }
      if (e.target.closest('[data-k=ok]')) {
        const chosen = [...s.el.querySelectorAll('[data-n].on')].map((x) => x.dataset.n).slice(0, 2);
        const all = [...deck.commanders, ...deck.cards];
        deck.commanders = chosen.map((n) => ({ ...(all.find((e2) => e2.name === n) || { name: n }), qty: 1 }));
        deck.cards = all.filter((e2) => !chosen.includes(e2.name)).map((e2) => (deck.commanders.some((c) => c.name === e2.name) ? null : e2)).filter(Boolean);
        // A former commander moves back into the main deck.
        saveDeck(deck); s.close(); deckView(id);
      }
    };
  };
  // A new import with no commander found: ask straight away.
  if (deck.pickCommander) { delete deck.pickCommander; saveDeck(deck); $('#cmdr').onclick(); }
  $('#sugg').onclick = async () => {
    if (!defs.commanders.length) return toast('Set a commander first.');
    const b = busy('Asking EDHREC…');
    try {
      const top = await edhrec.getCommanderTopCards(defs.commanders[0].name, 60);
      const have = new Set(defs.cards.map((d) => d.name));
      const ideas = top.filter((t) => !have.has(t.name)).slice(0, 25);
      b.close();
      sheet(`<h3>Popular with ${h(defs.commanders[0].name)}</h3><p class="hint">Cards EDHREC players often run that aren't in your list.</p><p class="hint">Press and hold a card for 1 second to see it.</p><ul class="cardlines">${ideas.map((t) => `<li data-hold data-hold-name="${h(t.name)}"><span>${h(t.name)}</span><small>${t.inclusion ? `${t.inclusion} decks` : ''}${t.synergy ? ` · ${Math.round(t.synergy * 100)}% synergy` : ''}</small></li>`).join('')}</ul>`, { tall: true });
    } catch (e) { b.close(); toast(e.message, 5000); }
  };
  app.querySelectorAll('.cardlines li[data-hold]').forEach((li) => li.addEventListener('click', () => openHold(li)));
  app.querySelectorAll('.cmdimgs img[data-hold]').forEach((im) => { im.addEventListener('click', () => openHold(im)); im.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openHold(im); } }); });
}

// ---------- deck editor: take cards out, add cards ----------
// ---------- alternate art (v1.84) ----------
// A chosen printing's picture for a deck entry's hold preview.
const artImg = (e) => (e.art?.image?.normal || e.art?.faces?.[0]?.normal ? ` data-hold-img="${h(e.art.image?.normal || e.art.faces[0].normal)}"` : '');
// The card preview's "Use this art in my deck" / "Default art" (js/ui/hold.js) fire 'artchoice' on the row. Rows in the
// deck editor (data-hold-deck="edit") change the editor's working copy (saved with Save deck); rows on a deck's page
// save straight away.
let artEditHook = null; let artEditDeck = null;
document.addEventListener('artchoice', (e) => {
  const { deckId, name, art } = e.detail || {};
  if (deckId === 'edit') { artEditHook?.(name, art); return; }
  const deck = getDeck(deckId); if (!deck) return;
  if (!setArt(deck, name, art)) return;
  saveDeck(deck);
  toast(art ? `${name.split(' // ')[0]}: ${art.setName || art.set.toUpperCase()} art saved to this deck` : `${name.split(' // ')[0]}: default art`);
  // v1.94: an open flip book shows the new art in the card's pocket straight away.
  // v1.104: a flip card shows the new art on the side the deck shows (front or back).
  const entry = [...deck.commanders, ...deck.cards].find((x) => sameCard(x.name, name));
  const card = cachedSync(name) || cachedSync(name.split(' // ')[0]); const img = cardImg(card ? withArt(card, entry?.art) : null, entry?.face || 0) || (art ? art.image?.normal || art.faces?.[0]?.normal : null);
  if (img) document.querySelectorAll(`.fbook [data-hold-deck="${CSS.escape(deckId)}"] [data-hold-name="${CSS.escape(entry?.name || name)}"]`).forEach((p) => { p.dataset.holdImg = img; const im = p.querySelector('img'); if (im) im.src = img; });
  // The deck page redraws once the card preview is closed (double-tapping arts keeps the preview open).
  if (document.querySelector(`.cardlines[data-hold-deck="${CSS.escape(deckId)}"]`)) {
    const redraw = () => { if (document.querySelector('.peek')) return setTimeout(redraw, 200); if (document.querySelector(`.cardlines[data-hold-deck="${CSS.escape(deckId)}"]`) && !document.querySelector('.fbook')) deckView(deckId); };
    redraw();
  }
});
// v1.94: the card preview's Other art strip marks the art a deck uses now with ✓ (js/ui/hold.js).
setArtLookup((deckId, name) => {
  const deck = deckId === 'edit' ? artEditDeck : getDeck(deckId); if (!deck) return null;
  const e = [...(deck.commanders || []), ...(deck.cards || [])].find((x) => sameCard(x.name, name));
  const def = cachedSync(name) || cachedSync(name.split(' // ')[0]);
  const defaultId = def?.id || null; const face = e?.face || 0;
  if (e?.art && !e.art.missing && (e.art.id || e.art.set)) return { id: e.art.id, set: e.art.set, num: e.art.num, defaultId, face };
  if (e?.set && e?.num && !e.art?.missing) return { set: e.set, num: e.num, defaultId, face };
  return def ? { id: def.id, set: def.set, num: def.collector_number, defaultId, face } : { face };
});
// v1.96: a double-faced card's preview offers "Show this side in my deck" (deck entry face: 1 = back).
document.addEventListener('facechoice', (e) => {
  const { deckId, name, face } = e.detail || {};
  const deck = deckId === 'edit' ? artEditDeck : getDeck(deckId); if (!deck) return;
  let n = 0;
  for (const x of [...(deck.commanders || []), ...(deck.cards || [])]) if (x.name === name) { if (face) x.face = 1; else delete x.face; n++; }
  if (!n) return;
  if (deckId === 'edit') { toast('Side chosen — tap Save deck to keep it'); return; }
  saveDeck(deck); const short = name.split(' // ')[0]; toast(face ? `${short}: your deck shows the back side` : `${short}: your deck shows the front side`);
  const entry = [...deck.commanders, ...deck.cards].find((x) => x.name === name);
  const c = cachedSync(name) || cachedSync(name.split(' // ')[0]); const img = cardImg(c ? withArt(c, entry?.art) : null, face);
  if (img) document.querySelectorAll(`.fbook [data-hold-deck="${CSS.escape(deckId)}"] [data-hold-name="${CSS.escape(name)}"]`).forEach((p) => { p.dataset.holdImg = img; if (face) p.dataset.holdFace = '1'; else delete p.dataset.holdFace; const im = p.querySelector('img'); if (im) im.src = img; });
  if (document.querySelector(`.cardlines[data-hold-deck="${CSS.escape(deckId)}"]`)) {
    const redraw = () => { if (document.querySelector('.peek')) return setTimeout(redraw, 200); if (document.querySelector(`.cardlines[data-hold-deck="${CSS.escape(deckId)}"]`) && !document.querySelector('.fbook')) deckView(deckId); };
    redraw();
  }
});

// v1.106: precon decks pick the art of every card at once. Single cards can still be changed with Other art.
function deckArtSheet(id, after) {
  const deck = getDeck(id); if (!deck) return;
  const cur = deck.artStyle || 'precon';
  const opt = (k, icon, name, sub) => `<button type="button" class="precon${cur === k ? ' on' : ''}" data-art="${k}"><b>${icon} ${h(name)}${cur === k ? ' ✓' : ''}</b><small>${h(sub)}</small></button>`;
  const s = sheet(`<h3>🖼 Deck art</h3><p class="hint">Changes the picture of every card in ${h(deck.title || 'this deck')}. The cards play the same. You can still change any single card: press and hold it, then 🎨 Other art.</p>
    ${opt('precon', '📦', 'Original precon art', 'The art each card has in the precon box.')}
    ${opt('collector', '✨', "Collector's edition art", "The foil-etched, borderless or extended-art version from the precon's collector's edition. Cards without one keep their precon art.")}
    ${opt('default', '🃏', 'Default art', 'The usual printing of every card.')}`);
  s.el.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-art]')?.dataset.art; if (!k) return;
    const d = getDeck(id); if (!d) return s.close();
    s.close();
    if (k === 'precon') { usePreconArt(d); saveDeck(d); toast('Original precon art'); return after?.(); }
    if (k === 'default') { useDefaultArt(d); saveDeck(d); toast('Default art for every card'); return after?.(); }
    const sets = preconSets(d);
    if (!sets.length) return toast("This deck doesn't know its precon printings, so there's no collector's edition art to find.", 5000);
    const b = busy("Finding the collector's edition art…");
    try {
      const { setPrints } = await import('./scryfall.js');
      const bySet = new Map();
      for (let i = 0; i < sets.length; i++) { b.set(`Finding the collector's edition art… ${i + 1}/${sets.length}`, (i + 1) / sets.length); bySet.set(sets[i], await setPrints(sets[i])); }
      const n = useCollectorArt(d, bySet);
      b.close();
      if (!n) return toast("No collector's edition art found for this precon — it keeps its original art.", 5000);
      saveDeck(d); toast(`Collector's edition art on ${n} card${n === 1 ? '' : 's'}`); after?.();
    } catch (err) { b.close(); toast(`Couldn't reach Scryfall: ${err.message}`, 5000); }
  });
}

function deckEdit(id) {
  const deck = getDeck(id); if (!deck) return go('decks');
  const work = { commanders: deck.commanders.map((c) => ({ ...c })), cards: deck.cards.map((c) => ({ ...c })) };
  mergeNameVariants(work);
  const removed = new Map(); // name → entry, so a removed card can be put back before saving
  let mode = 'list';
  // One-tap basic lands in the commander's colours (Wastes for a colourless commander).
  let basics = [];
  let ciLetters = null; // the commander's colour identity for the card search ('rg'), once known
  // Card search (v1.61): results stay on screen after adding, so you can keep adding from them.
  let q = ''; let found = null; let searchMsg = ''; let seq = 0; let tm = 0;
  const BASIC = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
  Promise.all(work.commanders.map((c) => fuzzy(c.name).catch(() => null))).then((cs) => {
    if (!cs.some(Boolean)) return;
    const ci = new Set(cs.flatMap((c) => c?.color_identity || []));
    ciLetters = 'WUBRG'.split('').filter((k) => ci.has(k)).join('').toLowerCase();
    basics = ci.size ? 'WUBRG'.split('').filter((k) => ci.has(k)).map((k) => BASIC[k]) : ['Wastes'];
    if (mode === 'list' && app.querySelector('.addcard')) draw();
  });
  const total = () => deckCount(work);
  artEditDeck = work;
  artEditHook = (name, art) => { if (setArt(work, name, art)) { toast(art ? `${name.split(' // ')[0]}: ${art.setName || art.set.toUpperCase()} art — tap Save deck to keep it` : `${name}: default art — tap Save deck to keep it`); if (mode === 'list') draw(); } };
  const inDeck = (n) => work.cards.find((x) => nameKey(x.name) === nameKey(n))?.qty || (work.commanders.some((x) => nameKey(x.name) === nameKey(n)) ? 1 : 0);
  // Search results: tap a row to add it; hold it to see the card, with "Add to deck" and ✕ in the preview.
  const sugHtml = () => {
    if (searchMsg) return `<p class="hint">${h(searchMsg)}</p>`;
    if (!found) return '';
    if (!found.length) return `<p class="hint">No cards match "${h(q)}"${ciLetters != null ? ' in your commander\'s colours' : ''}.</p>`;
    return `<p class="hint sughead">Tap to add · hold to see the card${ciLetters != null ? ' · only your commander\'s colours' : ''}</p>` + found.map((c) => {
      const n = inDeck(c.name);
      return `<div class="sugrow" role="button" tabindex="0" data-sugadd="${h(c.name)}" data-hold data-hold-name="${h(c.name)}"${c.big ? ` data-hold-img="${h(c.big)}"` : ''} data-hold-act="${n ? 'Add another' : 'Add to deck'}" data-hold-act-cls="go">${c.img && settings.showArt !== false ? `<img src="${h(c.img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}<span><b>${h(c.name)}</b><small>${h(c.type)}</small></span>${n ? `<em class="have">✓${n > 1 ? ' ' + n : ''}</em>` : ''}</div>`;
    }).join('');
  };
  const showSug = () => { const box = app.querySelector('.cardsug'); if (!box) return; box.innerHTML = sugHtml(); box.hidden = q.trim().length < 2; };
  const search = () => {
    clearTimeout(tm);
    const my = ++seq;
    if (q.trim().length < 2) { found = null; searchMsg = ''; return showSug(); }
    tm = setTimeout(async () => {
      searchMsg = 'Searching…'; found = null; showSug();
      try { const list = await cardSuggest(q, ciLetters); if (my !== seq) return; searchMsg = ''; found = list; }
      catch { if (my !== seq) return; searchMsg = 'Couldn\'t search right now — type the full name and tap Add.'; }
      showSug();
    }, 300);
  };
  // Fill the rest (v1.62): EDHREC's average deck + top cards for the commander, planned by js/fill.js, shown
  // as a preview to accept or cancel. Nothing is saved until "Save deck".
  const fillRest = async () => {
    const need = 100 - total(); if (need <= 0) return toast('The deck already has 100 cards.');
    const cmdr = work.commanders[0]?.name; if (!cmdr) return toast('Set a commander first.');
    const b = busy(`Finding cards for ${cmdr.split(',')[0]}…`);
    try {
      const [avg, top] = await Promise.all([
        edhrec.getAverageDeck(cmdr).then((d) => d.cards).catch(() => []),
        edhrec.getCommanderTopCards(cmdr, 300).catch(() => []),
      ]);
      if (!avg.length && !top.length) throw new Error(`EDHREC has no suggestions for ${cmdr} (a brand-new commander, or no connection). Try again later, or add cards with the search box.`);
      const names = [...new Set([...avg.map((c) => c.name), ...top.map((t) => t.name), ...work.cards.map((c) => c.name)])];
      const { found } = await fetchCards(names.map((name) => ({ name })), (d, t) => { const p = $('.busy p'); if (p) p.textContent = `Checking cards… ${d}/${t}`; });
      const cs = await Promise.all(work.commanders.map((c) => fuzzy(c.name).catch(() => null)));
      const ci = [...new Set(cs.flatMap((c) => c?.color_identity || []))].join('');
      const have = new Map(); for (const c of [...work.commanders, ...work.cards]) have.set(c.name, (have.get(c.name) || 0) + c.qty);
      const typeOf = (n) => found.get(n)?.type_line;
      const plan = planFill({ have, need, avg, top, typeOf, ci });
      b.close();
      if (!plan.total) return toast('No suggestions to add.');
      const row = (n) => `<li data-hold data-hold-name="${h(n)}"><span>${h(n)}</span><small>${h(front(typeOf(n)))}</small></li>`;
      const front = (t) => String(t || '').split(' // ')[0].replace(/^Legendary /, '');
      const basicTxt = Object.entries(plan.basics).map(([n2, k2]) => `${k2} ${n2}`).join(', ');
      const s2 = sheet(`<h3>Fill the rest: ${plan.total} card${plan.total === 1 ? '' : 's'}</h3>
        <p class="hint">The most played cards with ${h(cmdr)} on EDHREC that aren't in your deck yet, plus lands to reach ${100} cards. Hold a card to see it. You can take any of them out afterwards.</p>
        ${plan.spells.length ? `<h4 class="grp">Spells <small>${plan.spells.length}</small></h4><ul class="cardlines">${plan.spells.map(row).join('')}</ul>` : ''}
        ${plan.lands.length || basicTxt ? `<h4 class="grp">Lands <small>${plan.lands.length + Object.values(plan.basics).reduce((x, y) => x + y, 0)}</small></h4><ul class="cardlines">${plan.lands.map(row).join('')}${basicTxt ? `<li><span>Basic lands</span><small>${h(basicTxt)}</small></li>` : ''}</ul>` : ''}
        <div class="acts pinned"><button class="btn ghost" data-f="no">Cancel</button><button class="btn go" data-f="yes">Add ${plan.total} card${plan.total === 1 ? '' : 's'}</button></div>`, { tall: true });
      s2.el.addEventListener('click', (e) => {
        const f = e.target.closest('[data-f]')?.dataset.f; if (!f) return;
        s2.close(); if (f !== 'yes') return;
        const add = (n2, k2 = 1) => { const x = work.cards.find((c) => nameKey(c.name) === nameKey(n2)); if (x) { if (/^(snow-covered )?(plains|island|swamp|mountain|forest|wastes)$/i.test(x.name)) x.qty += k2; } else work.cards.push({ name: n2, qty: k2 }); removed.delete(n2); };
        plan.spells.forEach((n2) => add(n2)); plan.lands.forEach((n2) => add(n2)); for (const [n2, k2] of Object.entries(plan.basics)) add(n2, k2);
        q = ''; found2reset();
        toast(`Added ${plan.total} — ${total()} cards. Tap Save deck to keep them.`, 4000); draw();
      });
    } catch (err) { b.close(); toast(err.message, 6000); }
  };
  const found2reset = () => { found = null; searchMsg = ''; };
  // Add one copy by exact or rough name. Returns true if added.
  const addByName = async (name) => {
    const b = busy('Finding the card…');
    try {
      const c = await fuzzy(name); b.close();
      if (!c) { toast(`No card called "${name}"`); return false; }
      const nm = cleanName(c.name); const k = nameKey(nm);
      if (work.commanders.some((x) => nameKey(x.name) === k)) { toast(`${nm} is your commander`); return false; }
      if (commanderOnly(nm)) { toast(`${nm} can only be a commander — use Set commander, or start a deck from scratch with it.`, 4500); return false; }
      const have = work.cards.find((x) => nameKey(x.name) === k);
      const basicOrAny = /^basic\b/i.test(c.type_line || '') || /(any number of|up to \w+) cards named/i.test(c.oracle_text || '');
      if (have && !basicOrAny) { toast(`${nm} is already in the deck — Commander allows one copy`, 3500); return false; }
      if (have) have.qty++; else { const old = removed.get(nm); removed.delete(nm); work.cards.push({ ...(old || {}), name: nm, qty: 1 }); }
      toast(`Added ${nm}`); return true;
    } catch (err) { b.close(); toast(err.message, 4000); return false; }
  };
  const dfc = (name) => (facesOf(cachedSync(name)) ? FLIP_BADGE : ''); // ⟲ badge when the card is loaded (v1.70)
  const draw = () => {
    const n = total();
    const sorted = [...work.cards].sort((a, b) => a.name.localeCompare(b.name));
    screen('Edit cards', `
      <div class="deckcount ${n === 100 ? 'ok' : 'bad'}"><b>${n}</b> / 100 cards <small>${n === 100 ? '✓ ready to play' : n < 100 ? `add ${100 - n}` : `take out ${n - 100}`}</small></div>
      <div class="seg two"><button class="btn ${mode === 'list' ? 'go' : 'ghost'}" data-m="list">Cards</button><button class="btn ${mode === 'text' ? 'go' : 'ghost'}" data-m="text">Edit as text</button></div>
      ${mode === 'list' ? `
      <form class="addcard"><input name="q" value="${h(q)}" placeholder="Search for a card to add" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"><button class="btn go">Add</button></form>
      <div class="suggest cardsug" data-hold-group ${q.trim().length > 1 ? '' : 'hidden'}>${sugHtml()}</div>
      ${basics.length ? `<div class="basics"><span>Basic lands</span>${basics.map((b2) => `<button class="btn ghost small" data-basic="${b2}">+ ${b2}${(() => { const q = work.cards.find((x) => x.name === b2)?.qty; return q ? ` <b>${q}</b>` : ''; })()}</button>`).join('')}</div>` : ''}
      ${n < 100 && work.commanders.length ? `<button class="btn ghost fillbtn" data-k="fill">✨ Fill the rest <small>${100 - n} card${100 - n === 1 ? '' : 's'} that suit ${h(work.commanders[0].name.split(',')[0])}, from EDHREC</small></button>` : ''}
      <p class="hint">Press and hold a card's name for 1 second to see it — you can take it out from there.</p>
      <h4 class="grp">Commander${work.commanders.length > 1 ? 's' : ''} <small>${work.commanders.length}</small></h4>
      <ul class="editlines cmdlines" data-hold-deck="edit">${work.commanders.map((c) => `<li class="cmdrow" role="button" tabindex="0" data-hold data-hold-name="${h(c.name)}"${artImg(c)}><span>${h(c.name)}${dfc(c.name)}</span><small>tap to see · change with Set commander</small></li>`).join('') || '<li><span>None yet</span></li>'}</ul>
      <h4 class="grp">Deck <small>${n - work.commanders.reduce((s2, c) => s2 + c.qty, 0)}</small></h4>
      <ul class="editlines" data-hold-deck="edit">${sorted.map((c) => `<li data-n="${h(c.name)}" data-hold data-hold-name="${h(c.name)}"${artImg(c)} data-hold-act="${c.qty > 1 ? `Remove one (${c.qty} in deck)` : 'Remove from deck'}" data-hold-act-cls="danger"><span>${h(c.name)}${dfc(c.name)}</span><span class="qty"><button class="btn ghost small" data-d="-1" aria-label="One fewer">−</button><b>${c.qty}</b><button class="btn ghost small" data-d="1" aria-label="One more">+</button><button class="btn ghost small" data-d="x" aria-label="Remove">✕</button></span></li>`).join('')}</ul>
      ${removed.size ? `<h4 class="grp">Taken out <small>tap to put back</small></h4><ul class="editlines out">${[...removed.values()].map((c) => `<li data-back="${h(c.name)}" data-hold data-hold-name="${h(c.name)}" data-hold-act="Put back in deck" data-hold-act-cls="go"><span>${h(c.name)}</span><small>${c.qty}×</small></li>`).join('')}</ul>` : ''}` : `
      <p class="hint">One card per line, like <code>1 Sol Ring</code>. Keep the commander under a "Commander" line.</p>
      <textarea id="dtext" rows="16">${h(deckToText({ ...deck, ...work }))}</textarea>
      <div class="acts"><button class="btn ghost" data-k="apply">Use this list</button></div>`}
      <div class="acts pinned"><button class="btn ghost" data-k="cancel">Cancel</button><button class="btn go" data-k="save">Save deck (${n})</button></div>`, { back: null });
    // The commander: tap (or hold) to see it (v1.70).
    app.querySelectorAll('.editlines li.cmdrow').forEach((li) => { li.addEventListener('click', () => openHold(li)); li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openHold(li); } }); });
    // Hold a card to read it, then take it out (or put it back) straight from the preview (v1.52).
    app.querySelectorAll('.editlines li[data-hold-act]').forEach((li) => li.addEventListener('holdaction', () => {
      if (li.dataset.back) { const c = removed.get(li.dataset.back); if (!c) return; removed.delete(c.name); work.cards.push(c); toast(`Put back ${c.name}`); return draw(); }
      const c = work.cards.find((x) => x.name === li.dataset.n); if (!c) return;
      if (c.qty > 1) { c.qty--; toast(`${c.name}: ${c.qty} left`); }
      else { work.cards = work.cards.filter((x) => x !== c); removed.set(c.name, { ...c }); toast(`Took out ${c.name} — it's under "Taken out" if you change your mind`, 3200); }
      draw();
    }));
    const f = app.querySelector('.addcard');
    if (f) {
      const inp = f.querySelector('input');
      inp.oninput = () => { q = inp.value; search(); };
      f.onsubmit = async (e) => {
        e.preventDefault(); const name = inp.value.trim(); if (!name) return;
        inp.blur();
        if (await addByName(name)) { q = ''; found = null; searchMsg = ''; draw(); }
      };
      // Hold a search result → "Add to deck" in the preview.
      app.querySelectorAll('.cardsug [data-sugadd]').forEach((row) => row.addEventListener('holdaction', async () => { if (await addByName(row.dataset.sugadd)) draw(); }));
    }
  };
  app.onclick = (e) => {
    const sa = e.target.closest('[data-sugadd]');
    if (sa) { addByName(sa.dataset.sugadd).then((ok) => { if (ok) draw(); }); return; }
    const m = e.target.closest('[data-m]'); if (m) { mode = m.dataset.m; return draw(); }
    const bl = e.target.closest('[data-basic]');
    if (bl) { const n2 = bl.dataset.basic; const have = work.cards.find((x) => x.name === n2); if (have) have.qty++; else work.cards.push({ name: n2, qty: 1 }); removed.delete(n2); return draw(); }
    const d = e.target.closest('[data-d]');
    if (d) {
      const name = d.closest('[data-n]').dataset.n; const c = work.cards.find((x) => x.name === name);
      if (d.dataset.d === 'x' || (d.dataset.d === '-1' && c.qty <= 1)) { work.cards = work.cards.filter((x) => x !== c); removed.set(name, { ...c, qty: c.qty }); }
      else c.qty += +d.dataset.d;
      return draw();
    }
    const bk = e.target.closest('[data-back]');
    if (bk) { const c = removed.get(bk.dataset.back); removed.delete(c.name); work.cards.push(c); return draw(); }
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'fill') return fillRest();
    if (k === 'apply') {
      const p = parseDeckText($('#dtext').value);
      if (!p.cards.length && !p.commanders.length) { toast('No cards found in that list'); return; }
      pendingArtFromImport([...p.commanders, ...p.cards]); work.cards = p.cards; if (p.commanders.length) work.commanders = p.commanders; mode = 'list'; removed.clear(); toast(`${deckCount(work)} cards`); return draw();
    }
    if (k === 'cancel') { app.onclick = null; go('deck', id); return; }
    if (k === 'save') {
      if (mode === 'text') { const p = parseDeckText($('#dtext').value); pendingArtFromImport([...p.commanders, ...p.cards]); if (p.cards.length || p.commanders.length) { work.cards = p.cards; if (p.commanders.length) work.commanders = p.commanders; } }
      deck.commanders = work.commanders; deck.cards = work.cards; saveDeck(deck);
      const n = deckCount(deck);
      toast(n === 100 ? 'Saved — 100 cards ✓' : `Saved with ${n} cards. It needs exactly 100 to be played (unless a card in it allows more).`, 4500);
      app.onclick = null; go('deck', id);
    }
  };
  draw();
}

// ---------- scanner ----------
function scan() {
  setActive(new Scanner(app, {
    onBack: () => go('home'),
    onSaveDeck: (d) => { const saved = saveDeck({ ...d, source: 'scan' }); toast('Deck saved — check the commander'); go('deck', saved.id); },
  }));
}

// ---------- game setup ----------
const DIFF = ['easy', 'normal', 'hard'];
let setupState = null;
// AI personality picker for an opponent row; 'random' picks one when the game starts.
const styleSelect = (o, i) => `<select class="stylepick" data-style="${i}" aria-label="AI ${i + 1} play style"><option value="random" ${!o.style || o.style === 'random' ? 'selected' : ''}>🎲 Random style</option>${Object.entries(PERSONALITIES).map(([k, p]) => `<option value="${k}" ${o.style === k ? 'selected' : ''}>${p.icon} ${p.label}</option>`).join('')}</select>`;
const styleHint = () => `<details class="hint styles"><summary>What do the play styles do?</summary>${Object.values(PERSONALITIES).map((p) => `<p>${p.icon} <b>${p.label}</b> — ${h(p.blurb)}</p>`).join('')}<p>🎲 <b>Random</b> picks one when the game starts. The style shows as an icon next to the AI's name.</p></details>`;
const pickStyle = (s) => (!s || s === 'random' ? randomPersonality() : s);

function setup(deckId) {
  const ds = listDecks();
  setupState ||= { deckId: ds[0]?.id, n: 3, opps: [0, 1, 2].map(() => ({ src: 'random', diff: 'normal' })) };
  if (deckId) { setupState.deckId = deckId; setupState.mySrc = 'deck'; }
  if (!ds.some((d) => d.id === setupState.deckId)) setupState.deckId = ds[0]?.id;
  const st = setupState;
  if (!ds.length && st.mySrc !== 'precon') st.mySrc = 'precon';
  const myPc = st.mySrc === 'precon' ? st.myPrecon : null;
  const oathOn = st.oathbreaker ?? !!(st.mySrc !== 'precon' && getDeck(st.deckId)?.oath); // Oathbreaker mode: on by default for a planeswalker-led deck
  const oppRow = (o, i) => `<div class="opprow" style="--seat:${SEAT_COLORS[i + 1]}"><b>AI ${i + 1}</b>
    <select data-o="${i}" data-f="src">
      <option value="random" ${o.src === 'random' ? 'selected' : ''}>Random precon</option>
      <option value="precon" ${o.src === 'precon' ? 'selected' : ''}>${o.src === 'precon' && o.precon ? h(o.precon.deckName) : 'Choose a precon…'}</option>
      ${STARTERS.map((s2) => `<option value="starter:${s2.key}" ${o.src === 'starter:' + s2.key ? 'selected' : ''}>Starter: ${h(s2.deckName)}</option>`).join('')}
      <option value="average" ${o.src === 'average' ? 'selected' : ''}>${o.src === 'average' && o.commander ? h(o.commander) + ' (EDHREC)' : 'EDHREC deck for a commander…'}</option>
      ${ds.map((d) => `<option value="deck:${d.id}" ${o.src === 'deck:' + d.id ? 'selected' : ''}>My deck: ${h(d.title)}</option>`).join('')}
    </select>
    <div class="seg">${DIFF.map((d) => `<button class="${o.diff === d ? 'on' : ''}" data-o="${i}" data-diff="${d}">${d}</button>`).join('')}</div>
    ${styleSelect(o, i)}</div>`;
  screen('New game', `
    <label class="field">Your deck<select id="mydeck">
      ${ds.length ? `<optgroup label="My decks">${ds.map((d) => `<option value="${d.id}" ${st.mySrc !== 'precon' && d.id === st.deckId ? 'selected' : ''}>${h(d.title)} — ${h(d.commanders.map((c) => c.name).join(' + '))}</option>`).join('')}</optgroup>` : ''}
      <optgroup label="Precons">
        ${myPc ? `<option value="pc:cur" selected>${h(myPc.deckName)} — ${h(myPc.commander)}</option>` : ''}
        ${STARTERS.map((s2) => `<option value="starter:${s2.key}">Starter: ${h(s2.deckName)} (${h(s2.commander)})</option>`).join('')}
        <option value="pc:pick" ${!myPc && st.mySrc === 'precon' ? 'selected' : ''}>Choose any precon…</option>
      </optgroup></select></label>
    ${myPc ? `<p class="hint">You'll play the <b>${h(myPc.deckName)}</b> precon. <button class="linkbtn" id="savepc">Save a copy to My decks</button></p>` : !ds.length ? '<p class="hint">Pick a precon to play, or import your own deck from My decks.</p>' : ''}
    <div class="field">Opponents<div class="seg">${[0, 1, 2, 3].map((n) => `<button class="${st.n === n ? 'on' : ''}" data-n="${n}">${n === 0 ? 'Goldfish' : n}</button>`).join('')}</div></div>
    ${st.n === 0 ? `<div class="field">Goldfish style<div class="seg"><button class="${!st.spar ? 'on' : ''}" data-spar="0">Sitting duck</button><button class="${st.spar ? 'on' : ''}" data-spar="1">Sparring partner</button></div></div>
      <p class="hint">${st.spar ? 'Sparring partner: a goldfish that fights back. Expect spot removal from round 3, the odd counterspell on big spells, a possible board wipe once you overextend, and a growing clock from round 4. Can you win before it wins?' : 'Sitting duck: play your deck against a target dummy with 40 life that never acts. Great for checking speed and sequencing.'}</p>` : ''}
    ${st.opps.slice(0, st.n).map(oppRow).join('')}
    ${styleHint()}
    <label class="field">Mulligans<select id="mull">${[['commander', 'Commander (first mulligan free)'], ['london', 'London (no free mulligan)'], ['unlimited', 'Casual (redraw 7 freely)']].map(([k, l]) => `<option value="${k}" ${(settings.mulligan || 'commander') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${st.n > 0 && devUnlocked() ? `<div class="field">Bounties<div class="seg"><button class="${!st.bounties ? 'on' : ''}" data-bounty="0">Off</button><button class="${st.bounties ? 'on' : ''}" data-bounty="1">On</button></div></div>
      <p class="hint">Race to capture wanted outlaws for Treasure and cards. Starts on round 3.</p>` : ''}
    ${st.n > 0 && devUnlocked() ? `<div class="field">Planechase<div class="seg"><button class="${!st.planechase ? 'on' : ''}" data-planechase="0">Off</button><button class="${st.planechase ? 'on' : ''}" data-planechase="1">On</button></div></div>
      <p class="hint">Travel between strange planes that change the game. Roll the planar die on your turn for chaos or a new plane.</p>` : ''}
    ${st.n === 1 && devUnlocked() ? `<div class="field">Archenemy<div class="seg">${[['', 'Off'], ['boss', 'Boss fight'], ['me', 'Be the boss']].map(([k, l]) => `<button class="${(st.archenemy || '') === k ? 'on' : ''}" data-archenemy="${k}">${l}</button>`).join('')}</div></div>
      <p class="hint">${st.archenemy === 'me' ? 'You are the archenemy: you go first, and a scheme goes off at the start of each of your turns.' : st.archenemy === 'boss' ? 'The AI is the archenemy: it goes first, and a scheme goes off at the start of each of its turns. Can you beat the boss?' : 'A boss fight: one player sets a wicked scheme in motion every turn. One opponent only.'}</p>` : ''}
    ${devUnlocked() ? `<div class="field">Oathbreaker<div class="seg"><button class="${!oathOn ? 'on' : ''}" data-oath="0">Off</button><button class="${oathOn ? 'on' : ''}" data-oath="1">On</button></div></div>
      <p class="hint">${oathOn ? 'Any planeswalker can lead a 100-card deck. Set one as the commander in My decks → the deck → Set commander.' : 'A planeswalker leads your deck instead of a legendary creature.'}</p>
      ${oathOn ? `<div class="field">Signature Spell<div class="seg"><button class="${!st.signature ? 'on' : ''}" data-sig="0">Off</button><button class="${st.signature ? 'on' : ''}" data-sig="1">On</button></div></div>
      <p class="hint">${st.signature ? 'Each planeswalker deck\'s Signature Spell starts in the command zone. Cast it while your planeswalker is out, then it comes back (+2 tax each time).' : 'Off: a Signature Spell is shuffled into the deck like any other card.'}</p>` : ''}` : ''}
    <button class="btn go big" id="start">Start game</button>
    <p class="hint">Precons come from EDHREC's precon list, so new Commander decks show up as soon as EDHREC adds them.</p>`);
  $('#mydeck').onchange = (e) => {
    const v = e.target.value;
    if (v === 'pc:pick') return preconPicker((p) => { st.mySrc = 'precon'; st.myPrecon = p; setup(); }, () => setup());
    if (v.startsWith('starter:')) { const s2 = starterByKey(v.slice(8)); st.mySrc = 'precon'; st.myPrecon = { deckName: s2.deckName, commander: s2.commander, slug: s2.slug, starter: s2.key }; return setup(); }
    if (v === 'pc:cur') return;
    st.mySrc = 'deck'; st.deckId = v; delete st.oathbreaker; setup();
  };
  $('#savepc')?.addEventListener('click', async () => {
    const b = busy('Loading precon…');
    try { const d = await loadPreconDeck(st.myPrecon); const saved = saveDeck({ title: d.title, commanders: d.commanders, cards: d.cards, source: 'precon' }); st.mySrc = 'deck'; st.deckId = saved.id; b.close(); toast('Saved to My decks'); setup(); }
    catch (e2) { b.close(); toast(e2.message, 5000); }
  });
  $('#mull').onchange = (e) => { settings.mulligan = e.target.value; saveSettings(settings); };
  app.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { st.n = +b.dataset.n; setup(); }));
  app.querySelectorAll('[data-spar]').forEach((b) => (b.onclick = () => { st.spar = b.dataset.spar === '1'; setup(); }));
  app.querySelectorAll('[data-bounty]').forEach((b) => (b.onclick = () => { st.bounties = b.dataset.bounty === '1'; setup(); })); // Bounty mode
  app.querySelectorAll('[data-planechase]').forEach((b) => (b.onclick = () => { st.planechase = b.dataset.planechase === '1'; setup(); })); // Planechase mode
  app.querySelectorAll('[data-archenemy]').forEach((b) => (b.onclick = () => { st.archenemy = b.dataset.archenemy; setup(); })); // Archenemy mode
  app.querySelectorAll('[data-oath]').forEach((b) => (b.onclick = () => { st.oathbreaker = b.dataset.oath === '1'; setup(); })); // Oathbreaker mode
  app.querySelectorAll('[data-sig]').forEach((b) => (b.onclick = () => { st.signature = b.dataset.sig === '1'; setup(); }));
  app.querySelectorAll('[data-diff]').forEach((b) => (b.onclick = () => { st.opps[+b.dataset.o].diff = b.dataset.diff; setup(); }));
  app.querySelectorAll('select[data-style]').forEach((sl) => (sl.onchange = () => { st.opps[+sl.dataset.style].style = sl.value; }));
  app.querySelectorAll('select[data-f=src]').forEach((s) => (s.onchange = () => {
    const o = st.opps[+s.dataset.o];
    if (s.value === 'precon') return preconPicker((p) => { o.src = 'precon'; o.precon = p; setup(); }, () => setup());
    if (s.value === 'average') return edhrecCommanderPick((name) => { o.src = 'average'; o.commander = name; setup(); });
    o.src = s.value; setup();
  }));
  $('#start').onclick = () => startGame();
}

function edhrecCommanderPick(cb) {
  const s = sheet(`<h3>Opponent commander</h3><p class="hint">The AI will play EDHREC's average deck for this commander.</p><form><input name="c" placeholder="e.g. The Ur-Dragon — start typing" required autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false"><button class="btn go">Use</button></form>`);
  attachCommanderSuggest(s.el.querySelector('form'));
  s.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const { fuzzy } = await import('./scryfall.js');
    const q = String(new FormData(e.target).get('c'));
    const c = await fuzzy(q).catch(() => null);
    s.close(); cb(c ? c.name : q);
  };
}

async function preconPicker(cb, onCancel) {
  const b = busy('Loading precon list from EDHREC…');
  let list;
  try { list = await edhrec.listPrecons(); } catch (e) { b.close(); toast(e.message, 6000); onCancel(); return; }
  b.close();
  const render = (q = '') => {
    const ql = q.toLowerCase();
    const groups = new Map();
    for (const p of list) if (!ql || (p.deckName + p.commander + p.group).toLowerCase().includes(ql)) (groups.get(p.group) || groups.set(p.group, []).get(p.group)).push(p);
    return [...groups].slice(0, 40).map(([g, ps]) => `<h4 class="grp">${h(g)}</h4>${ps.map((p) => `<button class="precon" data-slug="${h(p.slug)}"><b>${h(p.deckName)}</b><small>${h(p.commander)}</small></button>`).join('')}`).join('') || '<p class="empty">No match.</p>';
  };
  const s = sheet(`<h3>Choose a precon</h3><input class="search" placeholder="Search by set, deck or commander"><div class="preconlist">${render()}</div>`, { tall: true, onClose: () => {} });
  s.el.querySelector('.search').oninput = (e) => { s.el.querySelector('.preconlist').innerHTML = render(e.target.value); };
  s.el.addEventListener('click', (e) => { const p = e.target.closest('[data-slug]'); if (!p) return; const pc = list.find((x) => x.slug === p.dataset.slug); s.close(); cb(pc); });
}

async function oppDeck(o, used) {
  if (o.src.startsWith('deck:')) { const d = getDeck(o.src.slice(5)); return { deck: d, name: d.title }; }
  if (o.src.startsWith('starter:')) { const s2 = starterByKey(o.src.slice(8)); return { deck: await loadStarterDeck(s2, edhrec), name: s2.deckName }; }
  if (o.src === 'average') return { deck: await edhrec.getAverageDeck(o.commander), name: `${o.commander}` };
  let pc = o.precon;
  if (o.src === 'random') { const list = await edhrec.listPrecons(); const pool = list.slice(0, 80).filter((p) => !used.has(p.slug)); pc = pool[Math.floor(Math.random() * pool.length)]; }
  used.add(pc.slug);
  return { deck: await edhrec.getPrecon(pc.slug, pc.deckName), name: pc.deckName };
}

function loadPreconDeck(pc) {
  if (pc.starter) return loadStarterDeck(starterByKey(pc.starter), edhrec);
  return edhrec.getPrecon(pc.slug, pc.deckName).then((d) => ({ ...d, title: pc.deckName }));
}

// ---------- learn ----------
const COLOR_NAME = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
function learnView(key) {
  const st = key && starterByKey(key);
  if (!st) {
    screen('Learn', `
      <p class="lead">New to Commander? Pick a <b>starter deck</b>. Each is a single colour with one clear plan, so you can learn the rules without a complicated deck.</p>
      <button class="btn ghost guidebtn" data-go="guide" data-arg="learn">📖 Guide <small>how the app works, plus a glossary of Magic words</small></button>
      <div class="starters">${STARTERS.map((s2) => `<button class="starter" data-starter="${s2.key}" style="--sc:var(--ms-${s2.color.toLowerCase()})">
        ${pips([s2.color])}<span class="sn"><b>${h(s2.deckName)}</b><small>${COLOR_NAME[s2.color]} · ${h(s2.commander)}</small><em>${h(s2.tagline)}</em>${hasTutorial(s2.key) ? (learnProgress()[s2.key]?.done ? '<span class="done">✓ Tutorial done</span>' : '<span class="tutbadge">🎓 Guided tutorial</span>') : ''}</span>
        <span class="diff ${s2.difficulty === 1 ? 'd1' : 'd2'}" title="How easy it is to learn">${s2.difficulty === 1 ? 'Easiest' : 'Easy'}</span></button>`).join('')}</div>
      <p class="hint">These are the five Foundations Commander decks (October 2026), made by Wizards of the Coast for new Commander players. Not sure? <b>Tramplesaurus Rex</b> (green) is the most straightforward.</p>
      <h3>How a learning game works</h3>
      <ul class="tips">
        <li>Decks marked <b>🎓 Guided tutorial</b> have a step-by-step lesson: you play the cards yourself, a guide box says what to do and why, and your practice partner is easy to beat.</li>
        <li>You play the starter deck against one <b>Easy</b> AI playing another starter deck.</li>
        <li>The <b>💡 Hint</b> coach is on, the quick tips come back, and your deck's game plan is one tap away in the ☰ menu.</li>
        <li>New words are explained in the <b>📖 Guide</b> and the <b>?</b> button during a game.</li>
      </ul>`);
    app.querySelectorAll('[data-starter]').forEach((b) => (b.onclick = () => go('learn', b.dataset.starter)));
    return;
  }
  const gd = st.guide;
  screen(st.deckName, `
    <div class="guidehead" style="--sc:var(--ms-${st.color.toLowerCase()})">${pips([st.color])}<div><b>${h(st.commander)}</b><small>${COLOR_NAME[st.color]} · ${h(st.style)}</small></div></div>
    <div class="acts col">${hasTutorial(st.key) ? `<button class="btn go big" data-tut="1">${learnProgress()[st.key]?.done ? '✓ Replay the guided tutorial' : '🎓 Guided tutorial'} <small>learn the deck step by step</small></button>` : ''}<button class="btn ${hasTutorial(st.key) ? 'ghost' : 'go'} big" data-play="ai">Play a learning game <small>vs 1 Easy AI</small></button>
      <div class="acts"><button class="btn ghost" data-play="spar">Practise vs Sparring partner</button><button class="btn ghost" data-play="fish">Goldfish (no opponent)</button></div></div>
    ${guideHtml(st)}
    <div class="acts"><button class="btn ghost" id="savestarter">Save this deck to My decks</button></div>`, { back: 'learn' });
  app.querySelectorAll('[data-play]').forEach((b) => (b.onclick = () => startLearnGame(st.key, b.dataset.play)));
  app.querySelectorAll('[data-tut]').forEach((b) => (b.onclick = () => startTutorial(st.key)));
  $('#savestarter').onclick = async () => {
    const b = busy('Loading deck…');
    try { const d = await loadStarterDeck(st, edhrec); saveDeck({ title: d.title, commanders: d.commanders, cards: d.cards, source: 'starter' }); b.close(); toast('Saved — find it in My decks'); }
    catch (e) { b.close(); toast(e.message, 5000); }
  };
}

export function guideHtml(st) {
  const gd = st.guide;
  const t = (x) => manaSymbols(h(x)); // v1.102: {G}, {1}, {T} in the text show as mana symbols
  return `<section class="guide">
      <h3>Your commander</h3><p>${t(gd.commander)}</p>
      <h3>The plan</h3><ol>${gd.plan.map((x) => `<li>${t(x)}</li>`).join('')}</ol>
      <h3>Turn by turn</h3><dl class="turns">${gd.turns.map(([a, b2]) => `<dt>${h(a)}</dt><dd>${t(b2)}</dd>`).join('')}</dl>
      <h3>Cards to look for</h3><ul class="keycards">${gd.keyCards.map(([n, w]) => `<li><b>${h(n)}</b><span>${t(w)}</span></li>`).join('')}</ul>
      <h3>Tips</h3><ul class="tips">${gd.tips.map((x) => `<li>${t(x)}</li>`).join('')}</ul>
    </section>`;
}

async function startLearnGame(key, mode) {
  if (!okToReplaceAi()) return;
  const st = starterByKey(key);
  const b = busy('Shuffling your starter deck…');
  try {
    const mine = await loadStarterDeck(st, edhrec);
    const myDefs = await loadDefs(mine, (d, t) => b.set(`Loading ${st.deckName}… ${d}/${t}`, d / t / 2));
    if (!myDefs.commanders.length) throw new Error('Could not load the commander — check your connection.');
    let opp = null;
    if (mode === 'ai') {
      const others = STARTERS.filter((s2) => s2.key !== key);
      const os = others[Math.floor(Math.random() * others.length)];
      const od = await loadStarterDeck(os, edhrec);
      opp = { st: os, defs: await loadDefs(od, (d, t) => b.set(`Loading opponent (${os.deckName})… ${d}/${t}`, 0.5 + d / t / 2)) };
    }
    const build = () => [
      { name: settings.name || 'You', isAI: false, deck: myDefs, deckName: st.deckName, color: SEAT_COLORS[0] },
      ...(opp ? [{ name: 'AI 1', isAI: true, ctrl: new AIController('easy'), deck: opp.defs, deckName: opp.st.deckName, color: SEAT_COLORS[1] }]
        : [{ name: mode === 'spar' ? 'Sparring partner' : 'Goldfish', isAI: true, goldfish: true, sparring: mode === 'spar', ctrl: new GoldfishController(), deck: { commanders: [], cards: [] }, deckName: mode === 'spar' ? 'Fights back' : 'Target dummy', color: '#8a8f96' }]),
    ];
    b.close();
    clearSave();
    try { localStorage.removeItem('edhsim.tips.v1'); } catch { /* ignore */ }
    app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const learnSettings = { ...settings, coach: true, myAssist: 'notice', stopForInstants: true };
    const view = new GameView(app, { players: build(), settings: learnSettings, deckId: null, guide: st, onExit: () => go('learn', key), onRematch: () => startLearnGame(key, mode) });
    setActive(view);
    view.start();
    track(again ? 'game-rematch' : 'game-start');
  } catch (e) { b.close(); toast(e.message, 6000); console.error(e); }
}

// Guided tutorial (js/tutorial.js): the starter's built-in list (no EDHREC, so it's the same every time) against the
// scripted Practice partner. Card data comes from Scryfall when online, else from the bundled tutorial cards.
async function startTutorial(key) {
  const st = starterByKey(key); const t = TUTORIALS[key];
  if (!st || !t) return;
  const b = busy('Setting up the tutorial…');
  try {
    const p = t.partner;
    const names = [...new Set([st.commander, ...st.fallback.cards.map((e) => e.name), ...p.hand, ...(p.commander ? [p.commander] : []), p.basic])];
    let found = new Map();
    try { ({ found } = await fetchCards(names.map((name) => ({ name, qty: 1 })), (d, n) => b.set(`Loading cards… ${d}/${n}`, d / n))); } catch (e) { console.warn('Tutorial: using bundled cards', e); }
    for (const c of TUTORIAL_CARDS) if (!found.has(c.name)) found.set(c.name, c);
    const defOf = (n) => (found.get(n) ? makeDef(found.get(n)) : null);
    const myDefs = { commanders: [defOf(st.commander)].filter(Boolean), cards: st.fallback.cards.flatMap((e) => Array.from({ length: e.qty }, () => defOf(e.name))).filter(Boolean) };
    if (!myDefs.commanders.length) throw new Error('Could not load the commander — check your connection.');
    const tut = new Tutorial(key);
    tut.onPlayReal = () => startLearnGame(key, 'ai');
    const players = [
      { name: settings.name || 'You', isAI: false, deck: myDefs, deckName: st.deckName, color: SEAT_COLORS[0] },
      { name: p.name, isAI: true, ctrl: new TutorialPartner(tut), deck: partnerDeck(t, defOf), deckName: p.deckName, color: SEAT_COLORS[1] },
    ];
    b.close();
    // (v1.120: a tutorial isn't saved, so it leaves your saved game vs AI alone)
    app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const tutSettings = { ...settings, coach: true, myAssist: 'notice', stopForInstants: true, aiSpeed: Math.max(settings.aiSpeed || 0, 900), mulligan: 'none', stacked: stackedSettings(t) };
    const view = new GameView(app, { players, settings: tutSettings, deckId: null, guide: st, tutorial: tut, onExit: () => go('learn', key), onRematch: () => startTutorial(key) });
    setActive(view);
    view.start();
    track('tutorial-start');
  } catch (e) { b.close(); toast(e.message, 6000); console.error(e); }
}

// ---------- dev: test table for one card ----------
// You (with the card in hand, lands on the battlefield and more copies in the library) vs a dummy that never acts but
// has a few creatures out to target, block and fight.
async function testCard(name) {
  if (!okToReplaceAi()) return;
  const b = busy('Setting up the test table…');
  try {
    const sf = await fuzzy(name); if (!sf) throw new Error(`Couldn't find ${name}.`);
    const BASIC = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
    const ci = (sf.color_identity || []).filter((c) => BASIC[c]); const lands = ci.length ? ci.map((c) => BASIC[c]) : ['Wastes'];
    const mine = { commanders: [], cards: [{ name: sf.name, qty: 4 }, ...lands.map((n) => ({ name: n, qty: Math.ceil(40 / lands.length) }))] };
    const dummy = { commanders: [], cards: ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Ornithopter', 'Sol Ring'].map((n) => ({ name: n, qty: 1 })).concat([{ name: 'Plains', qty: 34 }]) };
    const me = await loadDefs(mine); const them = await loadDefs(dummy);
    b.close();
    const isLand = /\bLand\b/.test(sf.type_line || '');
    const testSetup = async (g) => {
      const [p0, p1] = g.players; g.active = 0;
      const take = (pl, pred, n, zone) => { for (let i = 0; i < n; i++) { const c = pl.library.find(pred) || pl.hand.find(pred); if (!c) return; g.remove(c); g.put(c, pl, zone); } };
      // Lands out (untapped), the card in hand; the dummy gets its creatures and artifacts onto the battlefield.
      for (const c of [...p0.hand]) { g.remove(c); g.put(c, p0, 'library'); }
      for (let i = 0; i < 8; i++) { const land = p0.library.find((c) => c.def.isLand && c.def.name !== sf.name); if (!land) break; g.remove(land); g.put(land, p0, 'library'); await g.moveCard(land, 'battlefield', { controller: p0 }); }
      take(p0, (c) => c.def.name === sf.name, isLand ? 1 : 2, 'hand');
      take(p0, (c) => c.def.isLand, 3, 'hand');
      for (const c of [...p1.library].filter((c) => !c.def.isLand)) { g.remove(c); g.put(c, p1, 'library'); await g.moveCard(c, 'battlefield', { controller: p1 }); }
      for (const p of [...p0.battlefield, ...p1.battlefield]) { p.sick = false; p.tapped = false; }
      g.log(`Test table: ${sf.name} is in your hand with 8 lands out. The dummy never acts.`, 'big');
    };
    const players = [
      { name: settings.name || 'You', isAI: false, deck: me, deckName: `Test: ${sf.name}`, color: SEAT_COLORS[0] },
      { name: 'Test dummy', isAI: true, goldfish: true, ctrl: new GoldfishController(), deck: them, deckName: 'Test dummy', color: SEAT_COLORS[1] },
    ];
    clearSave(); app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const view = new GameView(app, { players, settings: { ...settings, mulligan: 'none', testSetup }, onExit: () => go('dev'), onRematch: () => testCard(name) });
    setActive(view); view.start();
  } catch (e) { b.close(); toast(e.message, 6000); console.error(e); }
}

// ---------- dev: Decks tab — check one deck card by card, then test it ----------
// sel: { kind: 'deck', id } | { kind: 'precon', pc } (an EDHREC precon or a starter: { starter: key }).
const deckChecker = {
  list: () => [...listDecks().map((d) => ({ sel: { kind: 'deck', id: d.id }, label: d.title, group: 'My decks' })),
    ...STARTERS.map((s2) => ({ sel: { kind: 'precon', pc: { deckName: s2.deckName, commander: s2.commander, slug: s2.slug, starter: s2.key } }, label: s2.deckName, group: 'Starter decks' }))],
  pickPrecon: () => new Promise((res) => preconPicker((pc) => res({ kind: 'precon', pc }), () => res(null))),
  label: (sel) => (sel.kind === 'deck' ? getDeck(sel.id)?.title : sel.pc?.deckName) || 'Deck',
  async check(sel) {
    const b = busy('Loading the deck…');
    try {
      const deck = await deckForSel(sel);
      const defs = await loadDefs(deck, (d, t) => b.set(`Checking ${deck.title || 'the deck'}… ${d}/${t}`, d / t));
      const rows = []; const by = new Map();
      [...defs.commanders, ...defs.cards].forEach((d, i) => {
        const r = by.get(d.name); if (r) { r.qty++; return; }
        const row = { name: d.name, qty: 1, commander: i < defs.commanders.length, sf: d.sf, oracle: d.oracle, typeLine: d.typeLine, texts: unhandledOf(d) };
        for (const t of row.texts) recordFound({ card: d.name, text: t, oracle: d.oracle, typeLine: d.typeLine, where: 'deck' });
        by.set(d.name, row); rows.push(row);
      });
      return { title: deck.title || this.label(sel), rows, missing: defs.missing, count: deckCount(deck) };
    } finally { b.close(); }
  },
  recheck: (rows) => { for (const r of rows) if (r.sf) { const d = makeDef(r.sf); r.texts = unhandledOf(d); r.oracle = d.oracle; } return rows; },
  test: (sel, mode) => testDeck(sel, mode),
};
async function deckForSel(sel) {
  const d = sel.kind === 'deck' ? getDeck(sel.id) : await loadPreconDeck(sel.pc);
  if (!d) throw new Error('That deck is gone.');
  return d;
}
// "Test this deck": a practice table (you vs a goldfish that never acts) or a quick game against one normal AI.
async function testDeck(sel, mode = 'table') {
  if (!okToReplaceAi()) return;
  const b = busy('Setting up the game…');
  try {
    const deck = await deckForSel(sel);
    const myDefs = await loadDefs(deck, (d, t) => b.set(`Loading ${deck.title || 'your deck'}… ${d}/${t}`, d / t / (mode === 'ai' ? 2 : 1)));
    if (!myDefs.commanders.length) throw new Error('That deck has no commander. Open it in My decks and tap "Set commander".');
    let opp;
    if (mode === 'ai') {
      const { deck: od, name } = await oppDeck({ src: 'random' }, new Set());
      const odefs = await loadDefs(od, (d, t) => b.set(`Loading ${name}… ${d}/${t}`, 0.5 + d / t / 2));
      opp = { name: 'AI 1', isAI: true, ctrl: new AIController('normal'), deck: odefs, deckName: name, color: SEAT_COLORS[1] };
    } else opp = { name: 'Goldfish', isAI: true, goldfish: true, ctrl: new GoldfishController(), deck: { commanders: [], cards: [] }, deckName: 'Target dummy', color: '#8a8f96' };
    const players = [{ name: settings.name || 'You', isAI: false, deck: myDefs, deckName: deck.title, color: SEAT_COLORS[0] }, opp];
    b.close();
    clearSave(); app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const view = new GameView(app, { players, settings, deckId: sel.kind === 'deck' ? sel.id : null, onExit: () => go('dev'), onRematch: () => testDeck(sel, mode) });
    setActive(view); view.start();
  } catch (e) { b.close(); toast(e.message, 6000); console.error(e); }
}

// ---------- dev: scan saved decks for text the game can't automate ----------
async function scanDecks() {
  const ds = listDecks(); let n = 0;
  const b = busy('Scanning your decks…');
  try {
    for (let i = 0; i < ds.length; i++) {
      const defs = await loadDefs(ds[i], (d, t) => b.set(`Scanning ${ds[i].title}… ${d}/${t}`, (i + d / t) / ds.length));
      const seen = new Set();
      for (const d of [...defs.commanders, ...defs.cards]) {
        if (seen.has(d.name)) continue; seen.add(d.name);
        const texts = unhandledOf(d);
        for (const t of texts) { recordFound({ card: d.name, text: t, oracle: d.oracle, typeLine: d.typeLine, where: 'deck' }); n++; }
      }
    }
  } finally { b.close(); }
  return n;
}

// ---------- watch: 2 to 4 AIs (v1.189) ----------
const WATCH_MAX = 4;
// AI 1–3 keep the colours they have in a normal game; AI 4 takes the gold that is yours there.
const watchColor = (i) => SEAT_COLORS[(i + 1) % SEAT_COLORS.length];
let watchState = null;
function watchSetup() {
  const ds = listDecks();
  watchState ||= { mode: 'paced', speed: 900, showHands: true, n: 2, seats: Array.from({ length: WATCH_MAX }, () => ({ src: 'random', diff: 'normal' })) };
  const ws = watchState;
  const seatRow = (o, i) => `<div class="opprow" style="--seat:${watchColor(i)}"><b>AI ${i + 1}</b>
    <select data-o="${i}" data-f="src">
      <option value="random" ${o.src === 'random' ? 'selected' : ''}>Random precon</option>
      <option value="precon" ${o.src === 'precon' ? 'selected' : ''}>${o.src === 'precon' && o.precon ? h(o.precon.deckName) : 'Choose a precon…'}</option>
      ${STARTERS.map((s2) => `<option value="starter:${s2.key}" ${o.src === 'starter:' + s2.key ? 'selected' : ''}>Starter: ${h(s2.deckName)}</option>`).join('')}
      <option value="average" ${o.src === 'average' ? 'selected' : ''}>${o.src === 'average' && o.commander ? h(o.commander) + ' (EDHREC)' : 'EDHREC deck for a commander…'}</option>
      ${ds.map((d) => `<option value="deck:${d.id}" ${o.src === 'deck:' + d.id ? 'selected' : ''}>My deck: ${h(d.title)}</option>`).join('')}
    </select>
    <div class="seg">${DIFF.map((d) => `<button class="${o.diff === d ? 'on' : ''}" data-o="${i}" data-diff="${d}">${d}</button>`).join('')}</div>
    ${styleSelect(o, i)}</div>`;
  screen('Watch', `
    <p class="lead">Pick two to four decks and watch the AIs play them out — a good way to learn how decks work, or to see how your deck does against a precon.</p>
    <div class="field">AI players<div class="seg">${[2, 3, 4].map((n) => `<button class="${ws.n === n ? 'on' : ''}" data-wn="${n}">${n}</button>`).join('')}</div></div>
    ${ws.n > 2 ? '<p class="hint">Bigger tables take longer. Tap a player during the game to zoom in on their board.</p>' : ''}
    ${ws.seats.slice(0, ws.n).map(seatRow).join('')}
    ${styleHint()}
    <div class="field">How to watch<div class="seg"><button class="${ws.mode === 'paced' ? 'on' : ''}" data-wm="paced">Auto-play</button><button class="${ws.mode === 'step' ? 'on' : ''}" data-wm="step">Step by step</button></div></div>
    <p class="hint">${ws.mode === 'paced' ? 'Auto-play: the game runs at the speed you pick, showing each decision as it happens. Pause any time and open the match summary.' : 'Step by step: the game stops before every decision (each land, spell, attack, block and response) and shows what the AI chose. Tap Next to carry it out.'}</p>
    ${ws.mode === 'paced' ? `<div class="field">Speed<div class="seg">${[[1600, 'Slow'], [900, 'Normal'], [450, 'Fast'], [150, 'Very fast']].map(([v, l]) => `<button class="${ws.speed === v ? 'on' : ''}" data-ws="${v}">${l}</button>`).join('')}</div></div>` : ''}
    <label class="check"><input type="checkbox" id="whands" ${ws.showHands ? 'checked' : ''}> Show ${ws.n === 2 ? "both players' hands" : "every player's hand"}</label>
    <button class="btn go big" id="wstart">Start watching</button>
    <p class="hint">You can switch between auto-play and step by step during the game. Spectator games don't affect your deck history or achievements.</p>`);
  app.querySelectorAll('[data-wn]').forEach((b) => (b.onclick = () => { ws.n = +b.dataset.wn; watchSetup(); }));
  app.querySelectorAll('[data-wm]').forEach((b) => (b.onclick = () => { ws.mode = b.dataset.wm; watchSetup(); }));
  app.querySelectorAll('[data-ws]').forEach((b) => (b.onclick = () => { ws.speed = +b.dataset.ws; watchSetup(); }));
  app.querySelectorAll('[data-diff]').forEach((b) => (b.onclick = () => { ws.seats[+b.dataset.o].diff = b.dataset.diff; watchSetup(); }));
  app.querySelectorAll('select[data-style]').forEach((sl) => (sl.onchange = () => { ws.seats[+sl.dataset.style].style = sl.value; }));
  $('#whands').onchange = (e) => { ws.showHands = e.target.checked; };
  app.querySelectorAll('select[data-f=src]').forEach((s) => (s.onchange = () => {
    const o = ws.seats[+s.dataset.o];
    if (s.value === 'precon') return preconPicker((p) => { o.src = 'precon'; o.precon = p; watchSetup(); }, () => watchSetup());
    if (s.value === 'average') return edhrecCommanderPick((name) => { o.src = 'average'; o.commander = name; watchSetup(); });
    o.src = s.value; watchSetup();
  }));
  $('#wstart').onclick = () => startWatch();
}

let lastWatch = null;
async function startWatch(again = false) {
  const ws = watchState;
  const b = busy('Loading decks…');
  try {
    if (!again || !lastWatch) {
      const picked = ws.seats.slice(0, ws.n);
      // Precons you chose yourself are taken first, so a random seat never gets the same deck.
      const used = new Set(picked.filter((o) => o.src === 'precon' && o.precon).map((o) => o.precon.slug)); const seats = [];
      for (let i = 0; i < ws.n; i++) {
        b.set(`Loading deck ${i + 1} of ${ws.n}…`, i / ws.n);
        const { deck, name } = await oppDeck(ws.seats[i], used);
        const defs = await loadDefs(deck, (d, t) => b.set(`Loading ${name}… ${d}/${t}`, (i + d / t) / ws.n));
        if (!defs.commanders.length) throw new Error(`${name} has no commander.`);
        seats.push({ name: `AI ${i + 1}`, deckName: name, defs, diff: ws.seats[i].diff, style: pickStyle(ws.seats[i].style) });
      }
      lastWatch = () => seats.map((s2, i) => ({ name: s2.name, isAI: true, ctrl: new AIController(s2.diff, s2.style), deck: s2.defs, deckName: s2.deckName, color: watchColor(i) }));
    }
    b.close();
    app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const view = new GameView(app, { players: lastWatch(), settings: { ...settings, chatter: settings.chatter }, deckId: null, watch: { mode: ws.mode, speed: ws.speed, showHands: ws.showHands },
      onExit: () => go('watch'), onRematch: () => startWatch(true), onWatchAgain: () => go('watch') });
    setActive(view);
    view.start();
  } catch (e) { b.close(); toast(e.message, 6000); console.error(e); }
}

let lastGame = null; let lastOath = false;
// Oathbreaker mode: a planeswalker-led deck needs the mode on; with the Signature Spell switch on, the deck's Signature Spell leaves the
// 100 cards and starts in the command zone (defs.signature). A spell that doesn't fit stays in the deck, with a message.
function oathCheck(deck, defs, on, sig, who) {
  const walker = isOathDeck(defs.commanders) && oathLeader(defs.commanders[0]);
  if (walker && !on) throw new Error(`${who} is led by ${defs.commanders[0].name}, a planeswalker. Turn on Oathbreaker in New game to play it.`);
  if (!on || !sig || !deck.signature || !isOathDeck(defs.commanders)) return;
  const i = defs.cards.findIndex((d) => d.name === deck.signature); if (i < 0) return;
  const why = sigProblem(defs.cards[i], defs.commanders); if (why) { toast(`${why} It stays in the deck.`, 5000); return; }
  defs.signature = defs.cards.splice(i, 1)[0];
}
async function startGame(again = false) {
  if (!again && !okToReplaceAi()) return;
  const st = setupState;
  const b = busy('Preparing decks…');
  // Oathbreaker mode (Dev menu only for now): on by default when your deck is led by a planeswalker.
  const oathOn = devUnlocked() && !!(st.oathbreaker ?? (st.mySrc !== 'precon' && getDeck(st.deckId)?.oath)); const sigOn = oathOn && !!st.signature;
  try {
    let players;
    if (again && lastGame) players = lastGame();
    else {
      if (st.mySrc === 'precon' && !st.myPrecon) throw new Error('Choose a precon for yourself first.');
      const mine = st.mySrc === 'precon' ? await loadPreconDeck(st.myPrecon) : getDeck(st.deckId);
      if (!mine) throw new Error('Choose a deck first.');
      b.set('Loading your deck…', 0);
      const myDefs = await loadDefs(mine, (d, t) => b.set(`Loading your deck… ${d}/${t}`, d / t / (st.n + 1)));
      if (myDefs.missing.length) toast(`Not found on Scryfall (skipped): ${myDefs.missing.slice(0, 4).join(', ')}`, 5000);
      if (!myDefs.commanders.length) throw new Error('Your deck has no commander. Open it in My decks and tap "Set commander".');
      if (st.mySrc !== 'precon') needLegalSize(mine, myDefs);
      oathCheck(mine, myDefs, oathOn, sigOn, 'Your deck');
      const used = new Set(); const seats = [];
      for (let i = 0; i < st.n; i++) {
        const o = st.opps[i];
        b.set(`Loading opponent ${i + 1}…`, (i + 1) / (st.n + 1));
        const { deck, name } = await oppDeck(o, used);
        const defs = await loadDefs(deck, (d, t) => b.set(`Loading ${name}… ${d}/${t}`, (i + 1 + d / t) / (st.n + 1)));
        if (o.src.startsWith('deck:')) needLegalSize(deck, defs, `AI ${i + 1}'s deck`);
        if (defs.missing.length) console.warn('Missing cards', name, defs.missing);
        if (!defs.commanders.length) throw new Error(`${name} has no commander.`);
        oathCheck(deck, defs, oathOn, sigOn, `AI ${i + 1}'s deck`);
        seats.push({ name: `AI ${i + 1}`, deckName: name, defs, diff: o.diff, style: pickStyle(o.style) });
      }
      const build = () => [
        { name: settings.name || 'You', isAI: false, deck: myDefs, deckName: mine.title, color: SEAT_COLORS[0] },
        ...seats.map((s, i) => ({ name: s.name, isAI: true, ctrl: new AIController(s.diff, s.style), deck: s.defs, deckName: s.deckName, color: SEAT_COLORS[i + 1] })),
        ...(st.n === 0 ? [{ name: st.spar ? 'Sparring partner' : 'Goldfish', isAI: true, goldfish: true, sparring: !!st.spar, ctrl: new GoldfishController(), deck: { commanders: [], cards: [] }, deckName: st.spar ? 'Fights back' : 'Target dummy', color: '#8a8f96' }] : []),
      ];
      lastGame = build;
      players = build();
    }
    b.close();
    clearSave();
    app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const view = new GameView(app, { players, settings, oathbreaker: again ? lastOath : (lastOath = oathOn && { signature: sigOn }), bounties: !!(st.bounties && st.n > 0 && devUnlocked()), planechase: !!(st.planechase && st.n > 0 && devUnlocked()), archenemy: st.n === 1 && devUnlocked() ? { boss: 1, me: 0 }[st.archenemy] : undefined, /* Bounty, Planechase and Archenemy modes: Dev menu only until they're fully released. Archenemy: the AI (seat 1) or you (seat 0) */ deckId: st.mySrc === 'precon' ? null : st.deckId, onExit: () => go('home'), onRematch: () => startGame(true) });
    setActive(view);
    view.start();
  } catch (e) { b.close(); toast(e.message, 6000); console.error(e); }
}

// ---------- Gauntlet: your deck vs a ladder of precons ----------
function gauntletView() {
  const run = currentRun(); const best = bestScores(); const ds = listDecks();
  const ladder = (r) => `<ol class="ladder">${LADDER.map((L, i) => {
    const res = r ? r.results.filter((x) => x.round === i) : [];
    const won = res.some((x) => x.won); const here = r && !r.over && r.round === i;
    return `<li class="${won ? 'won' : here ? 'here' : r && i > r.round ? 'locked' : res.length ? 'lost' : ''}"><span class="rn">${won ? '✓' : i + 1}</span><div><b>${h(L.name)}</b><small>${L.opps} ${L.diff} opponent${L.opps > 1 ? 's' : ''} · ${h(L.blurb)}</small>${won ? `<small class="pts">+${res.find((x) => x.won).points} points</small>` : ''}</div></li>`;
  }).join('')}</ol>`;
  if (run && !run.over) {
    const L = LADDER[run.round];
    screen('Gauntlet', `
      <div class="gauntlet-head"><div><small>Deck</small><b>${h(run.deckTitle)}</b></div><div><small>Score</small><b>${run.score}</b></div><div><small>Second chances</small><b>${run.continues ? '❤️'.repeat(run.continues) : '—'}</b></div></div>
      ${ladder(run)}
      <button class="btn go big" data-k="play">▶ Play round ${run.round + 1}: ${h(L.name)}</button>
      <p class="hint">Opponents are random precons. Win to move up. Lose and you can replay the round once; a second loss ends the run.</p>
      <button class="btn ghost small" data-k="quit">Give up this run</button>`, 'home');
  } else {
    const last = run?.over ? run : null;
    screen('Gauntlet', `
      ${last ? `<div class="gauntlet-end ${last.how}"><h3>${last.how === 'champion' ? '🐉 Gauntlet champion!' : last.how === 'out' ? 'The run is over' : 'Run ended'}</h3><p><b>${last.score}</b> points with ${h(last.deckTitle)}${last.how === 'champion' ? ' — all five rounds won.' : `, reached round ${last.round + 1} (${h(LADDER[last.round].name)}).`}</p></div>` : ''}
      <p class="hint">Take one of your decks through five games that get harder each time, from one easy opponent to a boss table of three hard AIs. Score points for every win (faster wins with more life left score more).</p>
      ${ds.length ? `<label class="field">Your deck<select name="gdeck">${ds.map((d) => `<option value="${h(d.id)}">${h(d.title)}${best[d.id] ? ` — best ${best[d.id].score}` : ''}</option>`).join('')}</select></label>
      <button class="btn go big" data-k="start">Start a gauntlet</button>` : `<p class="lead">Add a deck in My decks first.</p><button class="btn go" data-go="decks">My decks</button>`}
      ${ladder(null)}
      ${pastRuns().length ? `<h3>Recent runs</h3><ul class="runs">${pastRuns().slice(0, 6).map((r) => `<li><b>${r.score}</b> <span>${h(r.deckTitle)}</span><small>${r.how === 'champion' ? '🐉 champion' : r.how === 'abandoned' ? 'given up' : `out in round ${r.reached + 1}`} · ${new Date(r.at).toLocaleDateString()}</small></li>`).join('')}</ul>` : ''}`, 'home');
  }
  app.querySelector('.screen').addEventListener('click', async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
    if (k === 'start') { const d = getDeck($('[name=gdeck]').value); if (!d) return; abandonRun(); startRun(d); return gauntletView(); }
    if (k === 'quit') { if (confirm('Give up this gauntlet run? Your score so far is saved in Recent runs.')) { abandonRun(); gauntletView(); } return; }
    if (k === 'play') return playGauntletRound();
  });
}

async function playGauntletRound() {
  const run = currentRun(); if (!run || run.over) return gauntletView();
  const L = LADDER[run.round];
  const b = busy('Preparing the gauntlet…');
  try {
    const mine = getDeck(run.deckId);
    if (!mine) throw new Error('That deck is gone. Give up this run and start a new one.');
    const myDefs = await loadDefs(mine, (d, t) => b.set(`Loading your deck… ${d}/${t}`, d / t / (L.opps + 1)));
    if (!myDefs.commanders.length) throw new Error('Your deck has no commander. Open it in My decks and tap "Set commander".');
    needLegalSize(mine, myDefs);
    const used = new Set(); const seats = [];
    for (let i = 0, tries = 0; i < L.opps; i++) {
      b.set(`Loading opponent ${i + 1}…`, (i + 1) / (L.opps + 1));
      const { deck, name } = await oppDeck({ src: 'random', diff: L.diff }, used);
      const defs = await loadDefs(deck, (d, t) => b.set(`Loading ${name}… ${d}/${t}`, (i + 1 + d / t) / (L.opps + 1)));
      if (!defs.commanders.length) { if (++tries > 3) throw new Error("Couldn't load opponent decks. Check your connection and try again."); i--; continue; }
      seats.push({ name: `AI ${i + 1}`, deckName: name, defs, style: randomPersonality() });
    }
    const players = [
      { name: settings.name || 'You', isAI: false, deck: myDefs, deckName: mine.title, color: SEAT_COLORS[0] },
      ...seats.map((s2, i) => ({ name: s2.name, isAI: true, ctrl: new AIController(L.diff, s2.style), deck: s2.defs, deckName: s2.deckName, color: SEAT_COLORS[i + 1] })),
    ];
    b.close(); app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const view = new GameView(app, {
      players, settings, deckId: mine.id, onExit: () => go('gauntlet'), onRematch: () => playGauntletRound(),
      gauntlet: { round: run.round, total: LADDER.length, name: L.name, record: (r) => recordResult({ ...r, opponents: seats.map((s2) => s2.deckName) }) },
    });
    setActive(view); view.start();
  } catch (err) { b.close(); toast(err.message, 6000); console.error(err); }
}

// ---------- friends (v1.83) ----------
// Find players, see who's active and invite them to an online game. The network side is js/friends.js.
const friendsCache = { list: null, at: 0, active: 0 };
let friendsTimer = null;
const dot = (p) => (isActive(p) ? `<i class="fdot ${p.status === 'playing' ? 'busy' : 'on'}"></i>` : '<i class="fdot"></i>');
const statusText = (p) => (!p ? 'not seen yet' : isActive(p) ? (p.status === 'playing' ? 'in a game' : 'active now') : `seen ${agoText(p.seenAt)}`);

function friendsView() {
  const fs = readFriends();
  if (!fs.name) {
    screen('Friends', `
      <p class="hint">Find other Commander Realms players, see who's on right now and invite them to a game.</p>
      <label class="field">Your player name<input name="pname" maxlength="24" value="${h(settings.name === 'You' ? '' : settings.name || '')}" placeholder="How friends will find you"></label>
      <p class="hint">Your player name and whether you're online are <b>public</b>: they're shared through free public relays (Nostr) so other players can find you, the same way online games already use a free public service to connect phones. No account, email or phone number is needed. Invites are private (encrypted). You can hide yourself any time.</p>
      <div class="acts"><button class="btn go" data-k="goonline">Go online</button></div>`);
    $('[data-k=goonline]').onclick = () => {
      const n = cleanPlayerName($('[name=pname]').value); if (n.length < 2) { toast('Pick a name with at least 2 letters'); return; }
      writeFriends({ ...readFriends(), name: n, visible: true });
      if (settings.name === 'You' || !settings.name) { settings = { ...settings, name: n }; saveSettings(settings); }
      bootFriends().then(() => go('friends')); go('friends');
    };
    return;
  }
  const st = (friendsView.st ||= { q: '' });
  screen('Friends', `
    <div class="frhead"><span>${fs.visible === false ? '<i class="fdot"></i> Hidden' : '<i class="fdot on"></i> You\'re online'} as <b>${h(fs.name)}</b></span><button class="btn ghost small" data-k="me">Edit</button></div>
    <label class="field"><input name="fq" type="search" value="${h(st.q)}" placeholder="Search players by name" autocomplete="off"></label>
    <div class="frbody"><p class="hint">Connecting…</p></div>
    <p class="hint">Invite someone who's active: your phone hosts the game and they get a message to join. Players need the same app version (${APP_VERSION}).</p>`);
  const body = $('.frbody');
  const row = (p, f) => {
    const pk = p?.pk || f.pk; const name = p?.name || f?.name || 'Player'; const friend = isFriend(pk);
    return `<div class="frrow" data-pk="${h(pk)}">${dot(p)}<div class="frn"><b>${h(name)}</b><small>${h(statusText(p))}${p?.v && p.v !== APP_VERSION && isActive(p) ? ` · ${h(p.v)}` : ''}</small></div>
      ${isActive(p) ? `<button class="btn ${p.status === 'playing' ? 'ghost' : 'go'} small" data-inv="${h(pk)}">Invite</button>` : ''}
      <button class="btn ghost small" data-fr="${h(pk)}" aria-label="${friend ? 'Remove friend' : 'Add friend'}">${friend ? '★' : '☆'}</button></div>`;
  };
  const draw = () => {
    const list = friendsCache.list; const net = friendsNet();
    if (!net) { body.innerHTML = '<p class="hint">Connecting…</p>'; return; }
    if (!list) { body.innerHTML = '<p class="hint">Looking for players…</p>'; return; }
    const by = new Map(list.map((p) => [p.pk, p])); const friends = readFriends().friends;
    const q = st.q.trim();
    if (q) {
      const hits = sortPlayers(list, q).slice(0, 40);
      body.innerHTML = `<h3 class="frh">Players named “${h(q)}”</h3>${hits.map((p) => row(p)).join('') || '<p class="empty">Nobody by that name yet. They need to open Friends once to be findable.</p>'}`;
    } else {
      const fr = friends.map((f) => ({ f, p: by.get(f.pk) })).sort((a, b) => (isActive(b.p) - isActive(a.p)) || ((b.p?.seenAt || 0) - (a.p?.seenAt || 0)));
      const others = sortPlayers(list).filter((p) => isActive(p) && !isFriend(p.pk)).slice(0, 30);
      body.innerHTML = `<h3 class="frh">Your friends <small>${fr.filter((x) => isActive(x.p)).length} active</small></h3>
        ${fr.map(({ f, p }) => row(p, f)).join('') || '<p class="empty">No friends yet. Search for a name, or tap ☆ on someone below.</p>'}
        <h3 class="frh">Active now <small>${others.length}</small></h3>
        ${others.map((p) => row(p)).join('') || '<p class="empty">Nobody else is on right now.</p>'}`;
    }
    body.querySelectorAll('[data-fr]').forEach((b) => (b.onclick = () => { const pk = b.dataset.fr; const p = by.get(pk); if (isFriend(pk)) { if (confirm(`Remove ${p?.name || 'this player'} from your friends?`)) removeFriend(pk); } else { addFriend(pk, p?.name); toast(`${p?.name || 'Player'} added to your friends`); } draw(); }));
    body.querySelectorAll('[data-inv]').forEach((b) => (b.onclick = () => { const p = by.get(b.dataset.inv); if (p) go('online', { invite: p }); }));
  };
  const refresh = async () => {
    const net = friendsNet() || await bootFriends().catch((e) => { body.innerHTML = `<p class="status hint">${h(e.message)}</p>`; return null; });
    if (!net) return; draw();
    try { friendsCache.list = await net.players(); friendsCache.at = Date.now(); friendsCache.active = friendsCache.list.filter((p) => isActive(p)).length; } catch (e) { if (!friendsCache.list) { body.innerHTML = `<p class="status hint">${h(e.message || "Couldn't reach the Friends service.")}</p>`; return; } }
    if ($('.frbody') === body) draw();
  };
  $('[name=fq]').oninput = (e) => { st.q = e.target.value; draw(); };
  $('[data-k=me]').onclick = () => {
    const cur = readFriends();
    const s2 = sheet(`<h3>You in Friends</h3>
      <label class="field">Player name<input name="pn" maxlength="24" value="${h(cur.name)}"></label>
      <label class="check"><input type="checkbox" name="vis" ${cur.visible === false ? '' : 'checked'}> Show me as online so players can see and invite me</label>
      <p class="hint">Turned off, you still see others and can invite them, but you show as offline.</p>
      <div class="acts"><button class="btn go" data-k="save">Save</button></div>`);
    s2.el.querySelector('[data-k=save]').onclick = () => {
      const n = cleanPlayerName(s2.el.querySelector('[name=pn]').value); if (n.length < 2) { toast('Pick a name with at least 2 letters'); return; }
      writeFriends({ ...readFriends(), name: n, visible: s2.el.querySelector('[name=vis]').checked });
      friendsNet()?.announce().catch(() => {}); s2.close(); go('friends');
    };
  };
  draw(); refresh();
  friendsTimer = setInterval(refresh, 30_000);
}

// Started at launch once the player has a Friends name, so invites reach them anywhere in the app.
async function bootFriends() {
  const net = await startFriends(APP_VERSION); if (!net || net.wired) return net;
  net.wired = true; net.setStatus(active?.game ? 'playing' : 'online');
  net.on('invite', (m) => {
    if (active?.game) { net.answer(m, 'busy').catch(() => {}); toast(`${m.name} invited you to a game — you're in a game, so they were told you're busy.`, 6000); return; }
    const old = $('.invsheet'); if (old) old.closest('.sheet')?.querySelector('[data-k=no]')?.click();
    const s = sheet(`<div class="invsheet"><h3>🎲 Game invite</h3><p><b>${h(m.name)}</b> invites you to play Commander online.${m.v && m.v !== APP_VERSION ? `<br><small class="warn">They have ${h(m.v)} and you have ${APP_VERSION}; you both need the same version. Close the app completely and reopen it to update.</small>` : ''}</p>
      <div class="acts"><button class="btn go" data-k="yes">Pick a deck &amp; join</button><button class="btn ghost" data-k="no">No thanks</button></div></div>`, { onClose: () => { if (!s.answered) { s.answered = true; net.answer(m, 'no').catch(() => {}); } } });
    s.el.querySelector('[data-k=yes]').onclick = () => { s.answered = true; net.answer(m, 'yes').catch(() => {}); s.close(); go('online', { join: m.code, from: m.name }); };
    s.el.querySelector('[data-k=no]').onclick = () => { s.answered = true; net.answer(m, 'no').catch(() => {}); s.close(); };
    s.invFrom = m.from; (bootFriends.open ||= []).push(s);
  });
  net.on('cancel', (m) => { for (const s of bootFriends.open || []) if (s.invFrom === m.from && !s.answered) { s.answered = true; s.close(); toast('The invite was withdrawn.'); } });
  net.on('answer', (m) => {
    if (online?.role !== 'host' || online.code !== m.code) return;
    toast(m.answer === 'yes' ? `${m.name} accepted — they're picking a deck and joining…` : m.answer === 'busy' ? `${m.name} is in a game right now.` : `${m.name} said no thanks.`, 5000);
    online.invited?.delete(m.from); online.render?.();
  });
  return net;
}

// ---------- play with a friend (online) ----------
let online = null; // { role, code, peer, link, guest, ... } while on the lobby screen
function closeOnline() { for (const pk of online?.invited?.keys() || []) friendsNet()?.cancelInvite(pk).catch(() => {}); for (const l of [online?.link, ...(online?.guests || []).map((x) => x.link)]) try { l?.close(); } catch { /* ignore */ } try { online?.peer?.destroy(); } catch { /* ignore */ } online = null; }
const deckPick = (sel) => { const ds = listDecks(); return `<select name="deck">${ds.map((d) => `<option value="${h(d.id)}" ${sel === d.id ? 'selected' : ''}>${h(d.title)}</option>`).join('')}<option value="random" ${sel === 'random' || !ds.length ? 'selected' : ''}>Random precon</option></select>`; };
const onlineDeck = (id) => { if (id === 'random') return null; const d = getDeck(id); return d ? { title: d.title, commanders: d.commanders, cards: d.cards } : null; };
// v1.190: up to 4 people. A person joining always takes a seat before an AI does.
const MAX_GUESTS = 3;
const lobbyAis = (o) => Math.min(onlineView.st.ais, MAX_GUESTS - o.guests.length);
const lobbySeats = (players = [], ais = 0) => `<ul class="lobbyseats">${Array.from({ length: 4 }, (_, i) => { const p = players[i]; const ai = !p && i < players.length + ais; return `<li class="${p ? '' : ai ? 'ai' : 'open'}" style="--seat:${SEAT_COLORS[i]}"><b>${p ? h(p.name) : ai ? `AI ${i - players.length + 1}` : 'Open seat'}</b><small>${p ? h(p.deck || '') : ai ? 'computer player' : ''}</small></li>`; }).join('')}</ul>`;
function onlineView(arg) {
  closeOnline();
  const st = (onlineView.st ||= { deck: listDecks()[0]?.id || 'random', ais: 0, diff: 'normal' });
  // arg: a code (invite link), { join, from } (accepted a Friends invite) or { invite: player } (inviting from Friends).
  const inv = arg && typeof arg === 'object' ? arg : null;
  const code0 = cleanCode(inv ? inv.join : arg || (/[#&]join=([A-Za-z0-9]+)/.exec(location.hash) || [])[1]);
  if (code0) history.replaceState(null, '', location.pathname + location.search);
  screen('Play with friends', `
    <p class="hint">Play with 2 to 4 people over the internet, each on their own phone with their own deck. One phone hosts and runs the game; the others join with a code. If seats are left over, the host decides whether AI players fill them.</p>
    <p class="hint"><b>Beta:</b> games with 3 or 4 people are new. If something goes wrong, tell us what happened and how many of you were playing.</p>
    <label class="field">Your name<input name="name" value="${h(settings.name === 'You' ? '' : settings.name || '')}" placeholder="Your name"></label>
    <label class="field">Your deck${deckPick(st.deck)}</label>
    <div class="seg two"><button class="btn ${code0 ? 'ghost' : 'go'}" data-k="host">Host a game</button><button class="btn ${code0 ? 'go' : 'ghost'}" data-k="join">Join a game</button></div>
    <div class="online-body"></div>
    <p class="hint">All phones need the same app version (${APP_VERSION}). Works best on Wi-Fi; some mobile networks block direct connections between phones. The game runs on the host's phone, so the host should keep the app open.</p>`);
  const body = $('.online-body');
  const nameOf = () => { const v = $('[name=name]').value.trim(); if (v) { settings = { ...settings, name: v }; saveSettings(settings); } return v || (settings.name !== 'You' && settings.name) || 'Player'; };
  $('[name=deck]').onchange = (e) => { st.deck = e.target.value; };
  const showJoin = () => {
    body.innerHTML = `<label class="field">Game code<input name="code" value="${h(code0)}" placeholder="e.g. K7Q2M" autocapitalize="characters" autocomplete="off" style="text-transform:uppercase;letter-spacing:.15em;font-size:1.3em"></label><div class="acts"><button class="btn go" data-k="connect">Join</button></div><p class="status hint"></p>`;
    body.querySelector('[data-k=connect]').onclick = async () => {
      const code = cleanCode(body.querySelector('[name=code]').value); const stEl = body.querySelector('.status');
      if (code.length < 4) { toast('Enter the code from the host\'s screen'); return; }
      const pv = readPvp(); if (pv?.role === 'guest' && pv.code === code) { rejoinDuel(pv); return; } // that's our saved duel: take our seat back
      if (!okToReplaceDuel()) return;
      const myDeck = onlineDeck(st.deck); if (myDeck && deckCount(myDeck) !== 100 && !confirm(`Your deck has ${deckCount(myDeck)} cards, not 100. The host's game will refuse it unless a card in it allows that size. Join anyway?`)) return;
      stEl.textContent = 'Connecting…';
      try {
        const link = await joinRoom(code); online = { role: 'guest', link, code };
        link.send({ t: 'hello', name: nameOf(), deck: onlineDeck(st.deck), deckTitle: st.deck === 'random' ? 'Random precon' : getDeck(st.deck)?.title, look: myLook(settings, SLEEVES), v: APP_VERSION });
        stEl.innerHTML = `<b>Connected!</b> Waiting for the host to start…`;
        link.on('lobby', (m) => { stEl.innerHTML = `<b>Connected to ${h(m.host)}.</b> Waiting for the host to start…${lobbySeats(m.players, m.ais)}`; });
        link.on('refuse', (m) => { toast(m.msg, 7000); stEl.textContent = m.msg; });
        link.on('loading', (m) => { stEl.textContent = m.msg; });
        link.on('start', (m) => {
          link.handlers.start = []; online = null;
          startGuestView(link, m, code, st.deck === 'random' ? null : st.deck);
        });
        link.on('close', () => { if (online?.link === link) { stEl.textContent = 'The host closed the game.'; online = null; } });
      } catch (e) { stEl.textContent = e.message; }
    };
    if (inv?.join) { body.querySelector('.status').innerHTML = `Invited by <b>${h(inv.from || 'a friend')}</b>. Pick your deck above, then tap <b>Join</b>.`; body.querySelector('[data-k=connect]').classList.add('pulse'); }
    else if (code0) body.querySelector('[data-k=connect]').click();
  };
  const showHost = async () => {
    if (!okToReplaceDuel()) return;
    const code = newCode();
    body.innerHTML = `<p class="status hint">Opening a game…</p>`;
    try {
      const o = online = { role: 'host', code, guests: [], invited: new Map() };
      const tellLobby = () => { for (const x of o.guests) x.link.send({ t: 'lobby', host: nameOf(), ais: lobbyAis(o), players: [{ name: nameOf(), deck: 'host' }, ...o.guests.map((y) => ({ name: y.name, deck: y.deckTitle }))] }); };
      o.peer = await hostRoom(code, (link) => {
        if (o.view) { o.view.acceptRejoin(link); return; } // the duel has started: only a rejoin is welcome
        if (online !== o) { link.close(); return; }
        link.on('hello', (m) => {
          if (m.v !== APP_VERSION) { link.send({ t: 'refuse', msg: `Your app is ${m.v} but the host has ${APP_VERSION}. Close the app completely and open it again to update, then rejoin.` }); toast(`${m.name} has an older version (${m.v}) — they need to reopen the app.`, 6000); return; }
          const old = o.guests.find((x) => x.link === link);
          if (o.starting) { link.send({ t: 'refuse', msg: 'This game is already starting.' }); return; }
          if (!old && o.guests.length >= MAX_GUESTS) { link.send({ t: 'refuse', msg: 'This game is full: it already has 4 players.' }); return; }
          const taken = [nameOf(), ...o.guests.filter((x) => x !== old).map((x) => x.name)].map((x) => x.toLowerCase());
          let name = String(m.name || 'Player').trim().slice(0, 24) || 'Player'; // names must differ: a rejoin finds its seat by name
          for (let k = 2, base = name; taken.includes(name.toLowerCase()); k++) name = `${base} ${k}`;
          const g = { link, name, deck: m.deck, deckTitle: m.deckTitle, look: m.look };
          if (old) o.guests[o.guests.indexOf(old)] = g; else o.guests.push(g);
          if (!old) toast(`${name} joined`);
          tellLobby(); render();
        });
        link.on('close', () => { const g = o.guests.find((x) => x.link === link); if (!g) return; o.guests.splice(o.guests.indexOf(g), 1); if (online === o) { toast(`${g.name} left the lobby`); tellLobby(); render(); } });
      });
      if (online !== o) { o.peer.destroy(); return; }
      const render = () => {
        const n = o.guests.length; const open = MAX_GUESTS - n; const ais = lobbyAis(o);
        body.innerHTML = `<div class="joincode"><small>Game code</small><b>${code}</b></div>
          <div class="acts col"><button class="btn ghost" data-k="invite">Send the invite</button>${readFriends().name ? '<button class="btn ghost" data-k="finv">Invite a friend in the app</button>' : ''}</div>
          ${open && o.invited.size ? `<p class="hint">📨 Invited ${[...o.invited.values()].map((x) => `<b>${h(x)}</b>`).join(', ')}, waiting for an answer…</p>` : ''}
          ${lobbySeats([{ name: nameOf(), deck: 'you' }, ...o.guests.map((x) => ({ name: x.name, deck: x.deckTitle }))], ais)}
          ${open ? `<div class="field">Fill open seats with AI players?<div class="seg">${Array.from({ length: open + 1 }, (_, i) => `<button class="${ais === i ? 'on' : ''}" data-ais="${i}">${i === 0 ? 'No AI' : `${i} AI${i > 1 ? 's' : ''}`}</button>`).join('')}</div></div>` : ''}
          ${ais ? `<label class="field">AI decks<select name="aideck"><option value="random">Random precons</option>${listDecks().map((d) => `<option value="${h(d.id)}" ${st.aiDeck === d.id ? 'selected' : ''}>${h(d.title)}</option>`).join('')}</select></label>` : ''}
          ${ais ? `<label class="field">AI difficulty<select name="diff">${['easy', 'normal', 'hard'].map((d) => `<option ${st.diff === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>` : ''}
          <p class="hint">${!n ? 'Waiting for a friend to join with the code…' : open ? `You can start now with ${n + 1 + ais} players, or wait for more friends.` : 'The table is full. Ready to start!'}</p>
          <div class="acts"><button class="btn go" data-k="start" ${n ? '' : 'disabled'}>Start game${n ? ` (${n + 1 + ais} players)` : ''}</button></div>`;
        body.querySelectorAll('[data-ais]').forEach((b) => (b.onclick = () => { st.ais = +b.dataset.ais; tellLobby(); render(); }));
        body.querySelector('[name=diff]')?.addEventListener('change', (e) => { st.diff = e.target.value; });
        body.querySelector('[name=aideck]')?.addEventListener('change', (e) => { st.aiDeck = e.target.value; });
        body.querySelector('[data-k=invite]').onclick = async () => {
          const url = `${location.origin}${location.pathname}#join=${code}`;
          const text = `Join my Commander Realms game! Code: ${code}\n${url}`;
          if (navigator.share) { try { await navigator.share({ title: 'Commander Realms', text }); } catch { /* cancelled */ } } else { try { await navigator.clipboard.writeText(text); toast('Invite copied'); } catch { toast(text, 6000); } }
        };
        body.querySelector('[data-k=start]').onclick = () => startOnline(o, nameOf());
        body.querySelector('[data-k=finv]')?.addEventListener('click', () => pickInvitee(o));
      };
      o.render = () => { if (online === o) render(); };
      render();
      if (inv?.invite) sendInvite(o, inv.invite);
    } catch (e) { body.innerHTML = `<p class="status hint">${h(e.message)}</p>`; online = null; }
  };
  app.querySelector('[data-k=host]').onclick = () => showHost();
  app.querySelector('[data-k=join]').onclick = () => showJoin();
  if (code0) showJoin(); else if (inv?.invite) showHost();
}

// Friends invites from the host lobby (v1.83).
async function sendInvite(o, p) {
  try {
    const net = friendsNet() || await bootFriends(); if (!net) { toast('Open Friends first to pick your player name.'); return; }
    await net.invite(p.pk, o.code); o.invited.set(p.pk, p.name); toast(`Invite sent to ${p.name}`); o.render?.();
  } catch (e) { toast(e.message || "Couldn't send the invite", 5000); }
}
async function pickInvitee(o) {
  const net = friendsNet() || await bootFriends().catch(() => null); if (!net) { toast("Couldn't reach the Friends service."); return; }
  const s = sheet('<h3>Invite a friend</h3><div class="frbody"><p class="hint">Looking for players…</p></div>', { tall: true });
  let list = friendsCache.list; try { list = await net.players(); friendsCache.list = list; } catch { /* use cached */ }
  const act = sortPlayers(list || []).filter((p) => isActive(p));
  const fr = act.filter((p) => isFriend(p.pk)); const rest = act.filter((p) => !isFriend(p.pk));
  const row = (p) => `<div class="frrow">${dot(p)}<div class="frn"><b>${h(p.name)}</b><small>${h(statusText(p))}</small></div><button class="btn ${o.invited.has(p.pk) ? 'ghost' : 'go'} small" data-inv="${h(p.pk)}">${o.invited.has(p.pk) ? 'Invited' : 'Invite'}</button></div>`;
  s.el.querySelector('.frbody').innerHTML = act.length ? `${fr.length ? `<h3 class="frh">Friends</h3>${fr.map(row).join('')}` : ''}${rest.length ? `<h3 class="frh">Active now</h3>${rest.map(row).join('')}` : ''}` : '<p class="empty">Nobody is active right now. Use “Send the invite” to text them the code instead.</p>';
  s.el.querySelectorAll('[data-inv]').forEach((b) => (b.onclick = () => { const p = act.find((x) => x.pk === b.dataset.inv); s.close(); if (p) sendInvite(o, p); }));
}

async function startOnline(o, myName) {
  const st = onlineView.st; const guests = [...o.guests]; const ais = lobbyAis(o); if (!guests.length || o.starting) return;
  o.starting = true; // nobody else can join while the decks load
  const b = busy('Preparing decks…');
  const tell = (msg) => guests.forEach((x) => x.link.send({ t: 'loading', msg }));
  try {
    const total = 1 + guests.length + ais; let at = 0;
    const load = async (deck, label) => { const i = at++; b.set(`Loading ${label}…`, i / total); return loadDefs(deck, (d, t) => b.set(`Loading ${label}… ${d}/${t}`, (i + d / t) / total)); };
    const used = new Set();
    const deckFor = async (rec) => { if (rec) return { deck: rec, name: rec.title }; const r = await oppDeck({ src: 'random' }, used); return { deck: r.deck, name: r.name }; };
    tell('The host is loading the decks…');
    const mine = await deckFor(onlineDeck(st.deck));
    const myDefs = await load(mine.deck, 'your deck');
    if (!myDefs.commanders.length) throw new Error('Your deck has no commander. Open it in My decks and tap "Set commander".');
    if (onlineDeck(st.deck)) needLegalSize(mine.deck, myDefs);
    const seats = []; // everyone but the host, in seat order: guests first, then AIs
    for (const x of guests) {
      const d = await deckFor(x.deck);
      const defs = await load(d.deck, `${x.name}'s deck`);
      if (!defs.commanders.length) throw new Error(`${x.name}'s deck has no commander.`);
      if (x.deck) needLegalSize(x.deck, defs, `${x.name}'s deck`);
      seats.push({ guest: x, name: x.name, deckName: d.name, defs });
    }
    for (let i = 0; i < ais; i++) {
      const own = st.aiDeck && st.aiDeck !== 'random' && getDeck(st.aiDeck);
      const { deck, name } = own ? { deck: own, name: own.title } : await oppDeck({ src: 'random' }, used);
      const defs = await load(deck, `AI ${i + 1}`);
      if (own) needLegalSize(deck, defs, 'The AI deck');
      seats.push({ name: `AI ${i + 1}`, deckName: name, defs, style: randomPersonality() });
    }
    const gone = guests.filter((x) => !x.link.open);
    if (gone.length) throw new Error(`${gone.map((x) => x.name).join(' and ')} disconnected.`);
    const holder = {};
    const players = [
      { name: myName, isAI: false, deck: myDefs, deckName: mine.name, color: SEAT_COLORS[0] },
      ...seats.map((s2, i) => ({ name: s2.name, deck: s2.defs, deckName: s2.deckName, color: SEAT_COLORS[i + 1], ...(s2.guest ? { isAI: false, ctrl: remoteFor(s2.guest.link, holder), look: s2.guest.look } : { isAI: true, ctrl: new AIController(st.diff, s2.style) }) })),
    ];
    b.close();
    online = null; // the game owns the connections now
    app.innerHTML = ''; const prev = active; active = null; prev?.destroy?.();
    const leave = () => { try { o.peer.destroy(); } catch { /* ignore */ } };
    const view = o.view = holder.view = new GameView(app, { players, settings, deckId: st.deck === 'random' ? null : st.deck, online: { role: 'host', peer: o.peer, code: o.code }, onExit: () => { leave(); go('home'); }, onRematch: () => { leave(); go('online'); } });
    setActive(view);
    view.toGuests((c) => ({ t: 'start', seat: view.guestSeats().find((p) => p.ctrl === c).index, snap: view.netSnap(c) }));
    view.start();
  } catch (e) { o.starting = false; b.close(); toast(e.message, 7000); console.error(e); tell('The host couldn\'t start: ' + e.message); }
}

// ---------- deck lab ----------
async function labView(id) {
  const deck = getDeck(id);
  if (!deck) return go('decks');
  screen('Deck Lab', '<div class="busy inline"><div class="spin"></div><p>Loading cards…</p></div>', { back: 'decks' });
  let defs;
  try {
    defs = await loadDefs(deck, (d, t) => { const p = $('.busy p'); if (p) p.textContent = `Loading cards… ${d}/${t}`; });
    if (deck.renamed) { delete deck.renamed; const gone = mergeNameVariants(deck); saveDeck(deck); if (gone) { toast(`Removed ${gone} extra cop${gone === 1 ? 'y' : 'ies'} of cards already in this deck — it now has ${deckCount(deck)} cards.`, 5000); return deckView(id); } }
    if (deck.artResolved) { delete deck.artResolved; saveDeck(deck); }
  }
  catch (e) { toast("Couldn't reach Scryfall: " + e.message, 5000); return go('deck', id); }
  if (!defs.commanders.length) { toast('Set a commander first.'); return go('deck', id); }
  setActive(new DeckLab(app, {
    deck, defs, sfCards: defs.sf, settings,
    onBack: () => go('deck', id),
    pickOpponents: (cb) => opponentSheet(cb, id),
    loadOpponent: async (o) => {
      const { deck: od, name } = await oppDeck(o.src === 'random' ? { src: 'random' } : o, new Set());
      const d2 = await loadDefs(od);
      if (!d2.commanders.length) throw new Error(`${name} has no commander.`);
      return { name, commanders: d2.sf.commanders, cards: d2.sf.cards };
    },
  }));
}

function opponentSheet(cb, excludeId) {
  const ds = listDecks().filter((d) => d.id !== excludeId);
  const s = sheet(`<h3>Choose an opponent</h3><div class="acts col">
    <button class="btn ghost" data-o="random">Random precon</button>
    <button class="btn ghost" data-o="precon">Choose a precon…</button>
    <button class="btn ghost" data-o="average">EDHREC deck for a commander…</button>
    ${ds.map((d) => `<button class="btn ghost" data-o="deck:${d.id}">My deck: ${h(d.title)}</button>`).join('')}</div>`, { tall: true });
  s.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-o]'); if (!b) return;
    const v = b.dataset.o; s.close();
    if (v === 'random') cb({ src: 'random', label: 'Random precon' });
    else if (v === 'precon') preconPicker((p) => cb({ src: 'precon', precon: p, label: p.deckName }), () => {});
    else if (v === 'average') edhrecCommanderPick((name) => cb({ src: 'average', commander: name, label: `${name} (EDHREC)` }));
    else cb({ src: v, label: getDeck(v.slice(5))?.title || 'My deck' });
  });
}

// ---------- help ----------
// v1.100: the Guide tab (js/guide.js holds the content). Search filters sections; chips jump to one.
function guideView(from) {
  const back = from === 'learn' ? 'learn' : 'home'; const open = 'start';
  screen('Guide', `<div class="guide">
    <p class="hint">Everything Commander Realms can do, updated for ${APP_VERSION}. Tap a topic to open it.</p>
    <button class="btn ghost guidebtn" id="gdict">📖 Dictionary <small>look up steps, keywords and creature types</small></button>
    <input type="search" id="gsearch" class="gsearch" placeholder="Search the guide: binder, undo, backup…" aria-label="Search the guide">
    <div class="gchips">${GUIDE_GROUPS.map((g) => `<button class="chip" data-jump="${g.id}">${g.icon} ${h(g.title)}</button>`).join('')}</div>
    ${GUIDE_GROUPS.map((gr) => `<section class="ggroup" id="gg-${gr.id}"><h3 class="sub">${gr.icon} ${h(gr.title)}</h3><div class="gsecs">${gr.ids.map((id) => GUIDE.find((x) => x.id === id)).map((g) => `<details class="gsec" id="g-${g.id}"${g.id === open ? ' open' : ''}><summary><span>${g.icon}</span>${h(g.title)}</summary><div class="gbody help">${g.html}</div></details>`).join('')}</div></section>`).join('')}
    <p class="empty" id="gnone" hidden>Nothing matches that. Try another word, or report it with 🚩 on the home screen.</p>
  </div>`, { back });
  $('#gdict').onclick = () => openDictionary();
  const secs = [...app.querySelectorAll('.gsec')];
  const text = new Map(GUIDE.map((g) => { const d = $('#g-' + g.id); return [d, `${g.title} ${g.tags} ${d.textContent}`.toLowerCase()]; }));
  app.querySelectorAll('[data-jump]').forEach((b) => (b.onclick = () => { $('#gg-' + b.dataset.jump).scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  $('#gsearch').oninput = (e) => {
    const q = e.target.value.trim().toLowerCase(); let n = 0;
    for (const d of secs) { const hit = !q || q.split(/\s+/).every((w) => text.get(d).includes(w)); d.hidden = !hit; if (hit) n++; if (q) d.open = hit; }
    app.querySelectorAll('.ggroup').forEach((g) => { g.hidden = !g.querySelector('.gsec:not([hidden])'); });
    $('.gchips').hidden = !!q; $('#gnone').hidden = n > 0;
  };
}

// ---------- settings ----------
function settingsView(arg) {
  const s = settings;
  // One on/off row: its name, a short explanation and a switch.
  const sw = (name, label, note, on) => `<label class="check swrow"><span>${label}<small>${note}</small></span><input type="checkbox" role="switch" name="${name}" ${on ? 'checked' : ''}></label>`;
  screen('Settings', `
    <form class="settings" id="setform">
      <h4 class="setcap">Your game</h4>
      <details class="gsec setgrp" id="set-look"><summary><span>🎨</span>Name &amp; theme</summary><div class="gbody">
      <label class="field">Your name<input name="name" value="${h(s.name)}"></label>
      ${themePickerHtml(s)}
      ${sw('holidays', 'Holiday looks', 'Small decorations around big US holidays', s.holidays !== false)}
      </div></details>
      <details class="gsec setgrp" id="set-table"><summary><span>🎴</span>Table &amp; cards</summary><div class="gbody">
      <div class="field">Table slant<div class="swatches slants">${Object.entries(TILTS).map(([k, l]) => `<label class="sw slant slant-${k}"><input type="radio" name="tilt" value="${k}" ${(s.tilt || 'flat') === k ? 'checked' : ''}><i></i><span>${l}</span></label>`).join('')}</div></div>
      <div class="field">Playmat<div class="swatches mats">${Object.entries(MATS).map(([k, l]) => `<label class="sw mat-${k}"><input type="radio" name="playmat" value="${k}" ${s.playmat === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field">Card sleeves<div class="swatches">${Object.entries(SLEEVES).map(([k, c]) => `<label class="sw sleeve" style="--sl:${c}"><input type="radio" name="sleeve" value="${k}" ${s.sleeve === k ? 'checked' : ''}><i></i><span>${k[0].toUpperCase() + k.slice(1)}</span></label>`).join('')}</div></div>
      ${sw('showArt', 'Card art', 'Turn off to save mobile data', s.showArt !== false)}
      ${sw('flipbook', 'Flip-book view', '📖 Open binders and decks like a real binder', s.flipbook !== false)}
      </div></details>
      <details class="gsec setgrp" id="set-play"><summary><span>🎮</span>Speed, animations &amp; hints</summary><div class="gbody">
      <label class="field">AI speed<select name="aiSpeed">${[[150, 'Fast'], [650, 'Normal'], [1200, 'Slow']].map(([v, l]) => `<option value="${v}" ${+s.aiSpeed === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${sw('animations', 'Animations', 'Attacks, tokens, counters and spells', s.animations !== false)}
      ${sw('shuffleAnim', 'Shuffle animation', 'Needs Animations on', s.shuffleAnim !== false)}
      ${sw('coach', 'Coach', 'Show the 💡 Hint button', s.coach !== false)}
      ${sw('chatter', 'AI table talk', 'Short reactions from opponents', s.chatter !== false)}
      </div></details>
      <details class="gsec setgrp" id="set-rules"><summary><span>🃏</span>Turns, mana &amp; card effects</summary><div class="gbody">
      ${sw('stopForInstants', 'Stop for my instants', 'Wait for me when I hold one', s.stopForInstants)}
      ${sw('autoCommandZone', 'Auto command zone', 'My commander goes back there by itself', s.autoCommandZone)}
      <label class="field">Choose what taps for mana<select name="payChoice"><option value="always" ${!s.payChoice || s.payChoice === 'always' ? 'selected' : ''}>Every time I pay (lands too)</option><option value="creatures" ${s.payChoice === 'creatures' ? 'selected' : ''}>Only when a creature would tap (or sacrifice / life)</option><option value="auto" ${s.payChoice === 'auto' ? 'selected' : ''}>Never — pay automatically</option></select></label>
      <label class="field">Manual steps on my cards<select name="myAssist"><option value="ask" ${s.myAssist !== 'notice' ? 'selected' : ''}>Pause and show me the text</option><option value="notice" ${s.myAssist === 'notice' ? 'selected' : ''}>Just show a notice (simpler)</option></select></label>
      <label class="field">Manual steps on AI cards<select name="aiAssist"><option value="notice" ${s.aiAssist === 'notice' || !s.aiAssist ? 'selected' : ''}>Show a notice, keep playing</option><option value="ask" ${s.aiAssist === 'ask' ? 'selected' : ''}>Pause so I can apply them</option><option value="skip" ${s.aiAssist === 'skip' ? 'selected' : ''}>Ignore them</option></select></label>
      </div></details>
      <div class="acts pinned"><button class="btn go">Save</button></div>
    </form>
      <h4 class="setcap">The app</h4>
      <details class="gsec setgrp" id="set-backup"><summary><span>💾</span>Back up your decks</summary><div class="gbody">
      <section class="backupsec" id="backup">${backupHtml()}</section>
      </div></details>
      <details class="gsec setgrp" id="set-reports"><summary><span>💬</span>Community &amp; reports</summary><div class="gbody">
      <div class="reportsec">${reportSettingsHtml()}</div>
      </div></details>
      <details class="gsec setgrp" id="set-share"><summary><span>📤</span>Share the app</summary><div class="gbody">
      <p class="hint">Send friends a link to the app. It's free and works in any phone or computer browser.</p><div class="acts"><button class="btn go" id="shareapp">📤 Share the app</button></div>
      </div></details>
      <details class="gsec setgrp" id="set-more"><summary><span>🔧</span>Fix loading problems</summary><div class="gbody">
      <p class="hint">Card pictures or text look wrong? Clear the saved copies and the app loads them again. Your decks are kept.</p><div class="acts"><button class="btn ghost" id="clearcache">Clear card cache</button></div>
      <label class="field">EDHREC proxy (only if EDHREC won't load)<input form="setform" name="edhrecProxy" placeholder="https://your-worker.workers.dev/?url=" value="${h(s.edhrecProxy)}"></label><div class="acts"><button class="btn ghost" form="setform">Save proxy</button></div>
      </div></details>
    <p class="hint">Card data and images come from Scryfall. Precons, average decks and suggestions come from EDHREC. Commander Realms is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.</p>
    <p class="hint">Privacy: the app counts visits and games started with GoatCounter, which uses no cookies and collects no personal details. Your decks and name stay on your device.</p>
    <p class="hint center"><span id="appver">Commander Realms ${APP_VERSION}</span></p>`)
  let taps = 0; let tapT = 0;
  $('#appver').onclick = () => { const now = Date.now(); taps = now - tapT < 800 ? taps + 1 : 1; tapT = now; if (taps >= 7) { taps = 0; if (devUnlocked()) { lockDev(); toast('Dev menu locked'); go('home'); } else devUnlock(checkDevCode, () => go('dev')); } };;
  $('form.settings').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    settings = { ...settings, name: f.get('name') || 'You', aiSpeed: +f.get('aiSpeed'), showArt: !!f.get('showArt'), flipbook: !!f.get('flipbook'), animations: !!f.get('animations'), shuffleAnim: !!f.get('shuffleAnim'), holidays: !!f.get('holidays'), coach: !!f.get('coach'), chatter: !!f.get('chatter'), stopForInstants: !!f.get('stopForInstants'), autoCommandZone: !!f.get('autoCommandZone'), aiAssist: f.get('aiAssist'), payChoice: f.get('payChoice') || 'always', myAssist: f.get('myAssist'), playmat: f.get('playmat') || 'felt', tilt: f.get('tilt') || 'flat', sleeve: f.get('sleeve') || 'gold', edhrecProxy: String(f.get('edhrecProxy') || '').trim() };
    saveSettings(settings); edhrec.setProxy(settings.edhrecProxy); toast('Saved');
  };
  bindThemePicker($('.themepick'));
  // v1.91: share the app link — the phone's share sheet where there is one, otherwise copy the link.
  $('#shareapp').onclick = async () => {
    const url = 'https://th3banda1d3.github.io/commander-sim/';
    const text = 'Try Commander Realms: play your Magic Commander decks against AI opponents. Free, in your browser.';
    track('share-app');
    if (navigator.share) { try { await navigator.share({ title: 'Commander Realms', text, url }); return; } catch (err) { if (err?.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Link copied — paste it anywhere'); } catch { toast(url, 8000); }
  };
  $('#clearcache').onclick = () => { indexedDB.deleteDatabase('edh-sim-cards'); toast('Card cache cleared'); };
  const rs = $('.reportsec'); bindReportSettings(rs, () => { rs.innerHTML = reportSettingsHtml(); });
  const jump = (k) => { const d = $('#set-' + k); d.open = true; d.scrollIntoView({ block: 'start' }); };
  if (arg === 'reports') jump('reports');
  const bs = $('.backupsec'); bindBackup(bs, () => { bs.innerHTML = backupHtml(); });
  if (arg === 'backup') jump('backup');
}

// ---------- backup (js/backup.js) ----------
const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Commander%20Realms%20backup';
function backupHtml() {
  const m = backupMeta(); const tok = backupToken();
  const when = (t) => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
  const gh = tok
    ? `<p>Connected to GitHub as <b>${h(m.login || '?')}</b>. ${m.needsChoice ? '<b>A backup is already in your GitHub.</b> Restore it, or replace it with this phone\'s data.' : `Tap <b>Back up now</b> after you change your decks. Last backup: <b>${when(m.at)}</b>.`}</p>
       ${m.lastError ? `<p class="hint warn">Last try failed: ${h(m.lastError)}</p>` : ''}
       <div class="acts"><button class="btn ${m.needsChoice ? 'ghost' : 'go'}" data-b="push">${m.needsChoice ? 'Replace it with this phone\'s data' : 'Back up now'}</button><button class="btn ${m.needsChoice ? 'go' : 'ghost'}" data-b="pull">Restore from GitHub</button><button class="btn ghost" data-b="disconnect">Disconnect</button></div>
       ${m.gistId && m.login ? `<p class="hint">Your backup file: <a href="https://gist.github.com/${h(m.login)}/${h(m.gistId)}" target="_blank" rel="noopener">${BACKUP_FILE}</a> (a secret gist in your account: only people with the link can see it).</p>` : ''}`
    : `<ol class="tips">
        <li>Sign in to GitHub and <a href="${TOKEN_URL}" target="_blank" rel="noopener"><b>make a backup token</b></a>. The link fills it in: only <b>gist</b> is ticked. Set <b>Expiration</b> to <b>No expiration</b>, then tap <b>Generate token</b> and copy it.</li>
        <li>Paste it here and tap Connect. Then tap <b>Back up now</b> whenever you've changed your decks; the backup file lives in <b>your own</b> GitHub.</li>
        <li>Lost the app? Install it again, make a new token the same way, paste it here and tap Restore.</li></ol>
       <label class="field">GitHub token <small>(kept on this phone only; never put in a backup)</small><input name="bktoken" type="password" autocomplete="off" placeholder="ghp_… or github_pat_…"></label>
       <div class="acts"><button class="btn go" data-b="connect">Connect</button></div>`;
  return `<h3>Backup</h3>
    <p class="hint">Your decks, settings and fixes live only in this app. <b>Deleting the Home Screen app deletes them too</b>, so keep a backup.</p>
    <h4>Your GitHub</h4>${gh}
    <h4>A backup file</h4>
    <p class="hint">Last saved file: ${when(m.fileAt)}. On iPhone it goes to the Files app (Downloads).</p>
    <div class="acts"><button class="btn ghost" data-b="file">Save a backup file</button><label class="btn ghost">Restore from a file<input type="file" accept=".json,application/json" data-b="restorefile" hidden></label></div>`;
}
function confirmRestore(b, from) {
  const sm = backupSummary(b);
  const s = sheet(`<h3>Restore this backup?</h3><p>From ${h(from)}, made <b>${sm.at ? sm.at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown date'}</b>: <b>${sm.decks}</b> deck${sm.decks === 1 ? '' : 's'}${sm.fixes ? `, ${sm.fixes} Dev fixes` : ''}, plus settings, history and achievements.</p>
    <p class="hint">Decks already on this phone are kept (a deck in both keeps the newer copy). Settings are replaced by the backup's. The app reloads afterwards.</p>
    <div class="acts"><button class="btn go" data-k="yes">Restore</button><button class="btn ghost" data-k="no">Cancel</button></div>`);
  s.el.addEventListener('click', (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
    s.close();
    if (k === 'yes') { try { const r = restoreBackup(b); toast(`Restored ${r.decks} deck${r.decks === 1 ? '' : 's'}`); setTimeout(() => location.reload(), 900); } catch (err) { toast(err.message, 5000); } }
  });
}
function bindBackup(el, rerender) {
  el.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-b=restorefile]'); if (!inp || !inp.files?.[0]) return;
    try { const b = parseBackup(await inp.files[0].text()); confirmRestore(b, 'a backup file'); } catch (err) { toast(err.message, 5000); }
    inp.value = '';
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-b]'); if (!b) return;
    const k = b.dataset.b;
    if (k === 'file') {
      const data = backupData();
      download(`commander-aide-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1), 'application/json');
      noteFileBackup(); toast(`Backup file saved (${backupSummary(data).decks} decks)`); return rerender();
    }
    if (k === 'connect') {
      const tok = el.querySelector('[name=bktoken]').value.trim();
      if (!tok) return toast('Paste your GitHub token first.');
      const w = busy('Checking your GitHub…');
      try {
        const r = await connectGitHub(tok); w.close(); rerender();
        if (r.found) {
          toast(`Connected as ${r.login}. Found a backup from ${r.found.updated.toLocaleDateString()}.`, 4000);
          const bk = await fetchBackup(); if (bk) confirmRestore(bk, `your GitHub (${r.login})`);
        } else { const p = await pushBackup({ force: true }); toast(`Connected as ${r.login}. First backup made (${p.decks} decks).`, 4000); rerender(); }
      } catch (err) { w.close(); toast(err.message, 6000); }
      return;
    }
    if (k === 'push') {
      const w = busy('Backing up to GitHub…');
      try { const p = await pushBackup({ force: true }); w.close(); toast(`Backed up ${p.decks} deck${p.decks === 1 ? '' : 's'} to GitHub`); } catch (err) { w.close(); toast(err.message, 6000); }
      return rerender();
    }
    if (k === 'pull') {
      const w = busy('Getting your backup…');
      try { const bk = await fetchBackup(); w.close(); if (!bk) return toast('No backup found in your GitHub yet.', 4000); confirmRestore(bk, `your GitHub (${backupMeta().login})`); } catch (err) { w.close(); toast(err.message, 6000); }
      return;
    }
    if (k === 'disconnect') { setBackupToken(''); toast('Disconnected. Your backup stays in your GitHub.'); return rerender(); }
  });
}

// ---------- theme: dark / light / custom (changes apply and save straight away) ----------
function themePickerHtml(s) {
  const mode = ['light', 'custom'].includes(s.theme) ? s.theme : 'dark';
  const c = { ...CUSTOM_DEFAULT, ...(s.customTheme || {}) };
  const card = (v, l, extra = '') => `<label class="themecard"><input type="radio" name="theme" value="${v}" ${mode === v ? 'checked' : ''}><span class="tprev ${v}" ${extra}><i></i><i></i><b></b></span>${l}</label>`;
  return `<div class="field themepick">Theme
    <div class="themecards">${card('dark', 'Dark')}${card('light', 'Light')}${card('custom', 'Custom', `style="--cbg:${c.bg};--cpanel:${c.panel};--caccent:${c.accent}"`)}</div>
    ${mode === 'custom' ? `<div class="presets">${CUSTOM_PRESETS.map((p, i) => `<button type="button" data-preset="${i}"><i style="background:${p.accent}"></i>${h(p.name)}</button>`).join('')}</div>
    <div class="customcolors">${[['accent', 'Accent'], ['bg', 'Background'], ['panel', 'Panels'], ['ink', 'Text']].map(([k, l]) => `<label>${l}<input type="color" data-cc="${k}" value="${h(c[k])}"></label>`).join('')}</div>
    <p class="hint">Buttons, highlights and the current phase use the accent. Text is kept readable automatically: if your text color doesn't stand out against the panels, it switches to black or white.</p>` : ''}
  </div>`;
}
function bindThemePicker(el) {
  if (!el) return;
  const commit = (rerender) => {
    saveSettings(settings); applyTheme(settings);
    if (rerender) { const fresh = document.createElement('div'); fresh.innerHTML = themePickerHtml(settings); el.replaceWith(fresh.firstElementChild); bindThemePicker($('.themepick')); }
  };
  el.querySelectorAll('input[name=theme]').forEach((r) => (r.onchange = () => { settings = { ...settings, theme: r.value }; commit(true); }));
  el.querySelectorAll('[data-cc]').forEach((inp) => (inp.oninput = () => {
    settings = { ...settings, customTheme: { ...CUSTOM_DEFAULT, ...(settings.customTheme || {}), [inp.dataset.cc]: inp.value } };
    commit(false); const pv = el.querySelector('.tprev.custom'); const c = settings.customTheme;
    if (pv) { pv.style.setProperty('--cbg', c.bg); pv.style.setProperty('--cpanel', c.panel); pv.style.setProperty('--caccent', c.accent); }
  }));
  el.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => { const { name, ...p } = CUSTOM_PRESETS[+b.dataset.preset]; settings = { ...settings, customTheme: p }; commit(true); toast(`${name} theme`); }));
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
startAutoBackup();
go('home');
// Invites reach you anywhere in the app; the home Friends button shows how many players are active.
if (readFriends().name) bootFriends().then((net) => net?.players()).then((list) => {
  if (!list) return; friendsCache.list = list; friendsCache.at = Date.now(); friendsCache.active = list.filter((p) => isActive(p)).length;
  const sm = $('[data-go=friends] small'); if (sm && friendsCache.active) sm.innerHTML = `find players · invite to a game · <b class="ondot">${friendsCache.active} active</b>`;
}).catch(() => {});
// A playtester's report link ("…#report=…"): save the reports for review in Dev → Reports.
const openReview = () => { (devScreen.state ||= { tab: 'found' }).tab = 'reports'; go('dev'); };
installHold(() => settings);
// v1.86: fixes published from the Dev menu reach every phone at start-up (cached for offline use).
loadPublishedFixes().catch(() => {});
// v1.89: visitor counter (js/stats.js); off on the owner's phone and outside the live site.
startStats();
importFromHash(openReview);
if (/[#&]join=/.test(location.hash)) go('online');
addEventListener('hashchange', () => { importFromHash(openReview); if (/[#&]join=/.test(location.hash) && !active) go('online'); });
