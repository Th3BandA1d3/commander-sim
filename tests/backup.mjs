// Backups (js/backup.js) with a fake localStorage and a fake GitHub gist API. Run with: node tests/backup.mjs
import assert from 'node:assert/strict';

class Mem { constructor() { this.m = new Map(); } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i] ?? null; } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } clear() { this.m.clear(); } }
globalThis.localStorage = new Mem();

// Fake GitHub: one user, gists kept in memory.
const gists = new Map(); let nextId = 1; const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url); const method = opts.method || 'GET'; calls.push(`${method} ${u.pathname}`);
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (!/Bearer good/.test(opts.headers?.Authorization || '')) return json(401, {});
  if (u.pathname === '/user') return json(200, { login: 'tester' });
  if (u.pathname === '/gists' && method === 'GET') return json(200, [...gists.values()].map((g) => ({ id: g.id, updated_at: g.updated_at, files: Object.fromEntries(Object.keys(g.files).map((f) => [f, { filename: f }])) })));
  if (u.pathname === '/gists' && method === 'POST') { const b = JSON.parse(opts.body); const id = 'g' + nextId++; gists.set(id, { id, public: b.public, files: b.files, updated_at: new Date().toISOString() }); return json(201, { id }); }
  const m = /^\/gists\/(\w+)$/.exec(u.pathname);
  if (m) {
    const g = gists.get(m[1]); if (!g) return json(404, {});
    if (method === 'PATCH') { Object.assign(g.files, JSON.parse(opts.body).files); g.updated_at = new Date().toISOString(); return json(200, { id: g.id }); }
    return json(200, { id: g.id, files: Object.fromEntries(Object.entries(g.files).map(([f, v]) => [f, { content: v.content, truncated: false }])) });
  }
  return json(404, {});
};

const B = await import('../js/backup.js');
let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); } };
const decks = (list) => localStorage.setItem('edhsim.decks.v1', JSON.stringify(list));
const deckNames = () => JSON.parse(localStorage.getItem('edhsim.decks.v1') || '[]').map((d) => d.title).sort();

console.log('Backup');
await test('a backup has decks, settings and fixes, but never tokens, Dev unlock or a half-played game', async () => {
  localStorage.clear();
  decks([{ id: 'd1', title: 'Evil', updated: 1 }]);
  localStorage.setItem('edhsim.settings.v1', '{"name":"Me"}');
  localStorage.setItem('edhsim.dev.fixes.v1', '[{"match":"x"}]');
  localStorage.setItem('edhsim.dev.ghtoken', 'secret'); localStorage.setItem('edhsim.backup.token', 'secret2');
  localStorage.setItem('edhsim.dev.on', '1'); localStorage.setItem('edhsim.save.v1', '{"big":1}');
  const b = B.backupData();
  assert.equal(b.kind, 'commander-aide-backup');
  assert.ok(b.data['edhsim.decks.v1'] && b.data['edhsim.settings.v1'] && b.data['edhsim.dev.fixes.v1']);
  for (const k of ['edhsim.dev.ghtoken', 'edhsim.backup.token', 'edhsim.dev.on', 'edhsim.save.v1']) assert.ok(!(k in b.data), k);
  assert.deepEqual({ decks: B.backupSummary(b).decks, fixes: B.backupSummary(b).fixes }, { decks: 1, fixes: 1 });
});
await test('restoring merges decks (newer copy wins) and replaces settings', async () => {
  localStorage.clear();
  decks([{ id: 'd1', title: 'Evil', updated: 5 }, { id: 'd2', title: 'Ramos', updated: 1 }]);
  localStorage.setItem('edhsim.settings.v1', '{"name":"Old"}');
  const b = B.backupData();
  localStorage.clear();
  decks([{ id: 'd1', title: 'Evil (newer on phone)', updated: 9 }, { id: 'd3', title: 'New deck', updated: 2 }]);
  const r = B.restoreBackup(JSON.stringify(b));
  assert.equal(r.decks, 2);
  assert.deepEqual(deckNames(), ['Evil (newer on phone)', 'New deck', 'Ramos']);
  assert.equal(JSON.parse(localStorage.getItem('edhsim.settings.v1')).name, 'Old');
  assert.throws(() => B.parseBackup('{"hello":1}'), /isn't a Commander Realms backup/);
});
await test('GitHub: connect, first backup makes a secret gist, later backups update the same one', async () => {
  localStorage.clear(); gists.clear();
  decks([{ id: 'd1', title: 'Evil', updated: 1 }]);
  await assert.rejects(B.connectGitHub('bad'), /didn't accept that token/);
  const c = await B.connectGitHub('good');
  assert.equal(c.login, 'tester'); assert.equal(c.found, null);
  const p = await B.pushBackup({ force: true });
  assert.equal(gists.size, 1); assert.equal([...gists.values()][0].public, false);
  assert.ok([...gists.values()][0].files[B.BACKUP_FILE]);
  assert.equal(p.decks, 1);
  assert.equal((await B.pushBackup()).skipped, 'unchanged');
  decks([{ id: 'd1', title: 'Evil', updated: 1 }, { id: 'd2', title: 'Ramos', updated: 2 }]);
  const p2 = await B.pushBackup();
  assert.equal(p2.decks, 2); assert.equal(gists.size, 1, 'same gist updated');
  assert.ok(!JSON.stringify([...gists.values()]).includes('"good"'), 'the token is never uploaded');
});
await test('after reinstalling: a new token finds the backup, auto-backup waits, and restore brings the decks back', async () => {
  localStorage.clear(); // the app was deleted
  const c = await B.connectGitHub('good');
  assert.ok(c.found, 'backup found by file name');
  assert.match((await B.pushBackup()).skipped, /waiting/, 'an empty phone never overwrites the backup automatically');
  const bk = await B.fetchBackup();
  B.restoreBackup(bk);
  assert.deepEqual(deckNames(), ['Evil', 'Ramos']);
  assert.ok(!B.backupMeta().needsChoice);
});
await test('an empty phone never replaces a backup that has decks', async () => {
  decks([]);
  assert.match((await B.pushBackup()).skipped, /no decks/);
  const g = [...gists.values()][0];
  assert.equal(B.backupSummary(JSON.parse(g.files[B.BACKUP_FILE].content)).decks, 2);
});
await test('the home reminder shows only with decks and no backup', async () => {
  localStorage.clear();
  assert.equal(B.needsBackupNudge(0), false);
  assert.equal(B.needsBackupNudge(3), true);
  B.noteFileBackup();
  assert.equal(B.needsBackupNudge(3), false);
  // Manual backups: connecting GitHub isn't enough; a recent "Back up now" is.
  localStorage.clear(); B.setBackupToken('good');
  assert.equal(B.needsBackupNudge(3), true);
  await B.pushBackup({ force: true });
  assert.equal(B.needsBackupNudge(3), false);
});

await test('backups are manual: nothing runs on its own', async () => {
  assert.equal(B.AUTO_BACKUP, false);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
