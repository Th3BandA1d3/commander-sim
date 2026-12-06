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
  showArt: true,
  animations: true,
  shuffleAnim: true,       // v1.84: the deck shuffle animation (needs animations on)
  sleeve: 'gold',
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
