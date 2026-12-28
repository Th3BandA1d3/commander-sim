import { cleanEntry } from './deckparse.js';
// Saved decks and settings live in the browser's localStorage (decks are small text-like records;
// full card data is cached separately in IndexedDB by scryfall.js).
const DECKS = 'edhsim.decks.v1';
const SETTINGS = 'edhsim.settings.v1';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

// Decks saved before v1.41 could keep "• 1 Sol Ring"-style names from bulleted lists: repair them on load.
const BULLET = /^[•·●▪◦‣\-–—*]\s/;
function repair(d) {
  if (![...(d.cards || []), ...(d.commanders || [])].some((e) => BULLET.test(e.name || ''))) return d;
  const fix = (list) => { const m = new Map(); for (const e of (list || []).map(cleanEntry)) { const k = e.name.toLowerCase(); if (m.has(k)) m.get(k).qty += e.qty; else m.set(k, { ...e }); } return [...m.values()]; };
  const commanders = fix(d.commanders); const cn = new Set(commanders.map((c) => c.name.toLowerCase()));
  return { ...d, commanders, cards: fix(d.cards).filter((c) => !cn.has(c.name.toLowerCase())) };
}
export function listDecks() { return read(DECKS, []).map(repair).sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
export function getDeck(id) { return listDecks().find((d) => d.id === id); }
export function saveDeck(deck) {
  const all = read(DECKS, []);
  if (deck.binder && !listBinders().some((b) => b.id === deck.binder)) delete deck.binder;
  deck.id = deck.id || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  deck.updated = Date.now();
  const i = all.findIndex((d) => d.id === deck.id);
  if (i >= 0) all[i] = deck; else all.push(deck);
  write(DECKS, all);
  return deck;
}
export function deleteDeck(id) { write(DECKS, read(DECKS, []).filter((d) => d.id !== id)); }

export const DEFAULT_SETTINGS = {
  aiSpeed: 650,            // ms pause after each AI action
  stopForInstants: true,   // ask me to respond when I hold an instant
  autoCommandZone: true,   // commanders go to the command zone automatically
  aiAssist: 'notice',      // 'notice' | 'ask' | 'skip': manual steps from AI cards
  payChoice: 'always',     // 'always' | 'creatures' | 'auto': when to let me choose what taps for mana
  mulligan: 'commander',   // 'commander' (first free) | 'london' | 'unlimited'
  edhrecProxy: '',
  showUnhandledNotes: true,
  name: 'You',
  playmat: 'felt',
  tilt: 'flat',            // 'flat' | 'gentle' | 'steep': slant of the whole-table view
  showArt: true,
  animations: true,
  shuffleAnim: true,       // v1.84: the deck shuffle animation (needs animations on)
  sleeve: 'gold',
  holidays: true,          // v1.175: small decorations around big US holidays (js/holidays.js)
  flipbook: true,         // v1.93: open binders and decks as a flip book (📖 buttons)
  theme: 'custom',         // 'dark' | 'light' | 'custom' — new installs start on the Realms purple custom scheme (customTheme: { accent, bg, panel, ink })
};
export function getSettings() { return { ...DEFAULT_SETTINGS, ...read(SETTINGS, {}) }; }
export function saveSettings(s) { write(SETTINGS, s); }

// ---------- match history (per deck) ----------
const HISTORY = 'edhsim.history.v1';
export function addHistory(entry) {
  const all = read(HISTORY, []);
  all.unshift({ ...entry, date: Date.now() });
  write(HISTORY, all.slice(0, 400));
}
export function listHistory(deckId) { return read(HISTORY, []).filter((h) => !deckId || h.deckId === deckId); }
export function clearHistory(deckId) { write(HISTORY, read(HISTORY, []).filter((h) => h.deckId !== deckId)); }

// ---------- Deck Report Card (v1.134): the last report card per deck, with its date ----------
const REPORTS = 'edhsim.reportcards.v1';
export function getReportCard(deckId) { return read(REPORTS, {})[deckId] || null; }
export function saveReportCard(deckId, card) {
  const all = read(REPORTS, {}); all[deckId] = { ...card, date: Date.now() };
  // Keep the 30 most recent decks' cards so the device storage stays small.
  const keep = Object.entries(all).sort((a, b) => (b[1].date || 0) - (a[1].date || 0)).slice(0, 30);
  write(REPORTS, Object.fromEntries(keep));
}

// ---------- binders (v1.86) ----------
// A deck is an item that sits in at most one binder (deck.binder = binder id), or outside all binders (no binder).
// Binders are named and ordered: [{ id, name, open }]. Deleting a binder keeps its decks (they move outside).
// A duplicated deck always starts outside the binders.
const BINDERS = 'edhsim.binders.v1';
export function listBinders() { return read(BINDERS, []).filter((b) => b && b.id); }
export function saveBinders(list) { write(BINDERS, list); }
export function addBinder(name) {
  const b = { id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: String(name || '').trim() || 'New binder', open: true };
  saveBinders([...listBinders(), b]); return b;
}
export function renameBinder(id, name) { saveBinders(listBinders().map((b) => (b.id === id ? { ...b, name: String(name || '').trim() || b.name } : b))); }
// v1.93: the binder's cover style for the flip-book view ('theme', a colour combination like 'WU', or '#rrggbb').
export function setBinderStyle(id, style) { saveBinders(listBinders().map((b) => (b.id === id ? { ...b, style: style || 'theme' } : b))); }
export function setBinderOpen(id, open) { saveBinders(listBinders().map((b) => (b.id === id ? { ...b, open: !!open } : b))); }
export function moveBinder(id, d) {
  const l = listBinders(); const i = l.findIndex((b) => b.id === id); const j = i + d;
  if (i < 0 || j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; saveBinders(l);
}
export function deleteBinder(id) {
  saveBinders(listBinders().filter((b) => b.id !== id));
  const all = read(DECKS, []); let ch = false;
  for (const d of all) if (d.binder === id) { delete d.binder; d.updated = Date.now(); ch = true; }
  if (ch) write(DECKS, all);
}
// Which binder a deck is in (null = outside the binders, also when its binder was deleted elsewhere).
export function binderOf(deck) { return deck?.binder && listBinders().some((b) => b.id === deck.binder) ? deck.binder : null; }
export function moveDeckToBinder(deckId, binderId) {
  const d = getDeck(deckId); if (!d) return null;
  if (binderId) d.binder = binderId; else delete d.binder;
  return saveDeck(d);
}
// ---------- deck sorting and drag & drop (v1.87) ----------
// "My order" is a list of deck ids saved by drag and drop. Decks not in it yet (new ones) come first, newest first.
const ORDER = 'edhsim.deckorder.v1';
export const DECK_SORTS = [['recent', 'Last edited'], ['name', 'Name A–Z'], ['commander', 'Commander A–Z'], ['colour', 'Colours (WUBRG)'], ['size', 'Card count'], ['custom', 'My order (drag)']];
export function deckOrder() { return read(ORDER, []); }
export function saveDeckOrder(ids) { write(ORDER, ids); }
const WUBRG = 'WUBRG';
export function sortDecks(list, mode = 'recent') {
  const l = [...list]; // listDecks() is already newest first
  const nm = (d) => (d.title || 'Untitled deck').toLowerCase();
  const byName = (a, b) => nm(a).localeCompare(nm(b), undefined, { numeric: true });
  const cmd = (d) => (d.commanders || []).map((c) => c.name).join(' + ').toLowerCase() || '￿'; // no commander → last
  const col = (d) => { const ci = [...(d.ci || [])].map((c) => WUBRG.indexOf(c)).filter((i) => i >= 0).sort(); return `${ci.length}${ci.join('')}`; };
  const size = (d) => [...(d.commanders || []), ...(d.cards || [])].reduce((n, c) => n + (c.qty || 1), 0);
  if (mode === 'name') return l.sort(byName);
  if (mode === 'commander') return l.sort((a, b) => cmd(a).localeCompare(cmd(b)) || byName(a, b));
  if (mode === 'colour') return l.sort((a, b) => col(a).localeCompare(col(b)) || byName(a, b));
  if (mode === 'size') return l.sort((a, b) => size(b) - size(a) || byName(a, b));
  if (mode === 'custom') { const pos = new Map(deckOrder().map((id, i) => [id, i])); return l.sort((a, b) => (pos.get(a.id) ?? -1) - (pos.get(b.id) ?? -1)); }
  return l;
}
// Drag and drop: put a deck in a binder (null = outside) without changing its "last edited" time.
export function setDeckBinder(deckId, binderId) {
  const all = read(DECKS, []); const d = all.find((x) => x.id === deckId); if (!d) return;
  if (binderId && listBinders().some((b) => b.id === binderId)) d.binder = binderId; else delete d.binder;
  write(DECKS, all);
}
// v1.97: a deck's own flip-book cover (none/'auto' = its commander's colours, 'inherit' = its binder's cover), without changing its "last edited" time.
export function setDeckStyle(deckId, style) {
  const all = read(DECKS, []); const d = all.find((x) => x.id === deckId); if (!d) return;
  if (!style || style === 'auto') delete d.style; else d.style = style;
  write(DECKS, all);
}
// v1.98: page colours for a binder or a deck ('black' is the default; 'match' = match the cover).
export function setBinderPages(id, key) { saveBinders(listBinders().map((b) => (b.id === id ? { ...b, pages: key || 'black' } : b))); }
export function setDeckPages(deckId, key) {
  const all = read(DECKS, []); const d = all.find((x) => x.id === deckId); if (!d) return;
  if (!key || key === 'black') delete d.pages; else d.pages = key;
  write(DECKS, all);
}
// Drag and drop: binders in a new order (ids); unknown ids are ignored, missing binders keep their place at the end.
export function orderBinders(ids) {
  const bs = listBinders(); const by = new Map(bs.map((b) => [b.id, b]));
  const out = ids.map((id) => by.get(id)).filter(Boolean);
  saveBinders([...out, ...bs.filter((b) => !ids.includes(b.id))]);
}
export function sortBindersAZ() { saveBinders(listBinders().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))); }

export function duplicateDeck(id) {
  const d = getDeck(id); if (!d) return null;
  const copy = JSON.parse(JSON.stringify(d));
  delete copy.id; delete copy.binder; delete copy.updated;
  copy.title = `${d.title || 'Untitled deck'} (copy)`;
  return saveDeck(copy);
}
