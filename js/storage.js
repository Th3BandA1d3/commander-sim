// Saved decks and settings live in the browser's localStorage (decks are small text-like records;
// full card data is cached separately in IndexedDB by scryfall.js).
const DECKS = 'edhsim.decks.v1';
const SETTINGS = 'edhsim.settings.v1';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

export function listDecks() { return read(DECKS, []).sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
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
  mulligan: 'commander',   // 'commander' (first free) | 'london' | 'unlimited'
  edhrecProxy: '',
  showUnhandledNotes: true,
  name: 'You',
  playmat: 'felt',
  showArt: true,
  animations: true,
  sleeve: 'gold',
  theme: 'dark',           // 'dark' | 'light' | 'custom' (customTheme: { accent, bg, panel, ink })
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
