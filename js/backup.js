// Backups: everything you've made in the app (decks, settings, Dev fixes and card edits, achievements, history,
// Learn progress) as one JSON file. Two places to keep it:
//  - a file you save yourself (Files app / Downloads), and
//  - your own GitHub account: a secret gist named commander-aide-backup.json, updated when you tap "Back up now".
// Removing the Home Screen app on an iPhone deletes its storage, so a backup is the only way to get decks back.
import { APP_VERSION } from './devfixes.js';

export const BACKUP_FILE = 'commander-aide-backup.json';
const TOKEN = 'edhsim.backup.token';
const META = 'edhsim.backup.meta';
// Never in a backup: tokens, this device's Dev registration and unlock, a half-played game, caches.
const SKIP = new Set([TOKEN, META, 'edhsim.dev.ghtoken', 'edhsim.dev.session', 'edhsim.dev.on', 'edhsim.save.v1', 'edhsim.scan.v1', 'edhsim.tips.v1']);
const DECKS = 'edhsim.decks.v1';

const ls = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
const getJ = (k, d) => { try { return JSON.parse(ls()?.getItem(k) || 'null') ?? d; } catch { return d; } };
const setJ = (k, v) => { try { ls()?.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

export const backupToken = () => { try { return ls()?.getItem(TOKEN) || ''; } catch { return ''; } };
export function setBackupToken(t) { try { t = (t || '').trim(); if (t) ls()?.setItem(TOKEN, t); else { ls()?.removeItem(TOKEN); ls()?.removeItem(META); } } catch { /* blocked */ } }
export const backupMeta = () => getJ(META, {});
export const noteFileBackup = () => setMeta({ fileAt: Date.now() });
// For the home screen nudge: decks exist but there's no GitHub backup and no recent backup file.
export function needsBackupNudge(deckCount) {
  if (!deckCount) return false;
  const m = backupMeta();
  // Backups are manual (owner, Dec 1 2026): remind when neither GitHub nor a file has been backed up in 14 days.
  const last = Math.max(backupToken() ? m.at || 0 : 0, m.fileAt || 0);
  return !last || Date.now() - last > 14 * 864e5;
}
const setMeta = (m) => setJ(META, { ...backupMeta(), ...m });

// ---------- the backup itself ----------
export function backupData() {
  const data = {}; const s = ls();
  if (s) for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith('edhsim.') && !SKIP.has(k)) data[k] = s.getItem(k); }
  return { kind: 'commander-aide-backup', version: 1, app: APP_VERSION, at: new Date().toISOString(), data };
}
export function backupSummary(b) {
  const decks = (() => { try { return JSON.parse(b?.data?.[DECKS] || '[]').length; } catch { return 0; } })();
  const fixes = (() => { try { return JSON.parse(b?.data?.['edhsim.dev.fixes.v1'] || '[]').length; } catch { return 0; } })();
  return { decks, fixes, at: b?.at ? new Date(b.at) : null };
}
export function parseBackup(text) {
  let b; try { b = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('That file isn\'t a Commander Realms backup.'); }
  if (!b || b.kind !== 'commander-aide-backup' || typeof b.data !== 'object') throw new Error('That file isn\'t a Commander Realms backup.');
  return b;
}
// Restore: decks are merged (a deck in both keeps the newer copy, so nothing made since the backup is lost);
// everything else is replaced by the backup's copy.
export function restoreBackup(b) {
  b = parseBackup(b); const s = ls(); if (!s) throw new Error('This browser blocks storage.');
  let decks = 0;
  for (const [k, v] of Object.entries(b.data)) {
    if (SKIP.has(k) || !k.startsWith('edhsim.')) continue;
    if (k === DECKS) {
      const mine = getJ(DECKS, []); let theirs = [];
      try { theirs = JSON.parse(v) || []; } catch { /* bad entry */ }
      const by = new Map(mine.map((d) => [d.id, d]));
      for (const d of theirs) { const cur = by.get(d.id); if (!cur || (d.updated || 0) > (cur.updated || 0)) by.set(d.id, d); }
      decks = theirs.length;
      setJ(DECKS, [...by.values()]);
      continue;
    }
    try { s.setItem(k, v); } catch { /* storage full */ }
  }
  setMeta({ hash: null, needsChoice: false, decks: Math.max(decks, backupMeta().decks || 0) }); // back up again soon, now that the data changed
  return { decks };
}
const hashOf = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + ':' + str.length; };

// ---------- your GitHub: a secret gist ----------
async function gh(path, opts = {}, token = backupToken()) {
  if (!token) throw new Error('Add your GitHub token first.');
  let r;
  try { r = await fetch('https://api.github.com' + path, { ...opts, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } }); }
  catch { throw new Error('Couldn\'t reach GitHub — check your connection.'); }
  if (r.status === 401) throw new Error('GitHub didn\'t accept that token. Make a new one (it needs the "gist" permission).');
  if (r.status === 403 || r.status === 404) { const e = new Error(r.status === 404 ? 'not found' : 'GitHub refused: the token needs the "gist" permission.'); e.status = r.status; throw e; }
  if (!r.ok) throw new Error(`GitHub error ${r.status}`);
  return r.status === 204 ? null : r.json();
}
// Find the backup gist in this account (after reinstalling, only the token is needed).
async function findGist(token) {
  for (let page = 1; page <= 5; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`, {}, token);
    const g = (list || []).find((x) => x.files && x.files[BACKUP_FILE]);
    if (g) return g;
    if (!list || list.length < 100) return null;
  }
  return null;
}
// Check a token: who it belongs to, and whether a backup already exists there.
export async function connectGitHub(token) {
  token = (token || '').trim();
  const user = await gh('/user', {}, token);
  const g = await findGist(token);
  setBackupToken(token);
  // A backup already there: don't overwrite it until you choose (restore it, or replace it with this phone's data).
  setMeta({ login: user.login, gistId: g?.id || null, hash: null, lastError: null, needsChoice: !!g });
  return { login: user.login, found: g ? { id: g.id, updated: new Date(g.updated_at) } : null };
}
export async function pushBackup({ force = false } = {}) {
  if (!backupToken()) return { skipped: 'no token' };
  const b = backupData();
  const hash = hashOf(JSON.stringify(b.data));
  const meta = backupMeta();
  if (!force && meta.needsChoice) return { skipped: 'waiting for you to restore or replace the backup' };
  if (!force && meta.hash === hash) return { skipped: 'unchanged' };
  // Never replace a backup that has decks with an empty phone's data automatically (a fresh install).
  const sum = backupSummary(b);
  if (!force && !sum.decks && meta.decks > 0) return { skipped: 'this phone has no decks; keeping the backup' };
  const content = JSON.stringify(b, null, 1);
  const files = { [BACKUP_FILE]: { content } };
  let id = meta.gistId;
  try {
    if (id) await gh(`/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ files }) });
  } catch (e) { if (e.status === 404) id = null; else { setMeta({ lastError: e.message }); throw e; } }
  if (!id) {
    const g = await findGist();
    if (g) { id = g.id; await gh(`/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ files }) }); }
    else id = (await gh('/gists', { method: 'POST', body: JSON.stringify({ description: 'Commander Realms backup — your decks, settings and fixes. Restore it from Settings → Backup.', public: false, files }) })).id;
  }
  setMeta({ gistId: id, hash, at: Date.now(), lastError: null, decks: sum.decks, needsChoice: false });
  return { ok: true, id, ...sum };
}
export async function fetchBackup() {
  let id = backupMeta().gistId;
  if (!id) { const g = await findGist(); if (!g) return null; id = g.id; setMeta({ gistId: id }); }
  const g = await gh(`/gists/${id}`);
  const f = g?.files?.[BACKUP_FILE]; if (!f) return null;
  let text = f.content;
  if (f.truncated && f.raw_url) { const r = await fetch(f.raw_url); text = await r.text(); }
  return parseBackup(text);
}

// Automatic backups are OFF: the owner chose manual-only ("Back up now") on Dec 1, 2026. Set to true to bring back:
// a few seconds after the app opens, every 3 minutes while it's open, and when it goes to the background
// (only if something changed). Errors are kept for the Settings screen, never shown mid-game.
export const AUTO_BACKUP = false;
let timer = null;
export function startAutoBackup() {
  if (!AUTO_BACKUP || timer || typeof window === 'undefined') return;
  const run = () => { if (backupToken() && navigator.onLine !== false) pushBackup().catch((e) => setMeta({ lastError: e.message })); };
  setTimeout(run, 5000);
  timer = setInterval(run, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') run(); });
}
