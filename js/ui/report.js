// Issue reports for playtesters. A player flags a problem (from Settings, the in-game ☰ menu, a card's details or a
// "manual step" prompt). Flags are kept on their device until they send them to the owner, usually as a link through
// the phone's share sheet (text, WhatsApp, email…). When the owner taps the link, the reports land in Dev → Reports
// for review: fix it there, send it to Claude, or dismiss it. Nothing reaches Claude without the owner.
import { h, toast, sheet } from './dom.js';
import { APP_VERSION, REPO, ghToken } from '../devfixes.js';
import { autocomplete } from '../scryfall.js';
import { readSave } from '../save.js';

// The player community (v1.117): talk with other players and the owner, suggest fixes and ideas.
export const COMMUNITY_URL = 'https://www.reddit.com/r/CommanderRealms/';
export const communityLink = (cls = 'btn ghost', label = '💬 Community on Reddit — r/CommanderRealms') => `<a class="${cls}" href="${COMMUNITY_URL}" target="_blank" rel="noopener">${label}</a>`;

const FLAGS = 'edhsim.flags.v1'; // this device's own flagged issues
const INBOX = 'edhsim.inbox.v1'; // reports received for review (the owner's device)
export const KINDS = [['card', 'A card did the wrong thing'], ['rules', 'A rules problem (not one card)'], ['bug', 'Something broke or froze'], ['idea', 'An idea or wish']];
const kindLabel = (k) => (KINDS.find((x) => x[0] === k) || KINDS[2])[1];
const load = (k) => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Storage is full'); } };
export const flags = () => load(FLAGS);
export const saveFlags = (l) => store(FLAGS, l);
export const inbox = () => load(INBOX);
export const saveInbox = (l) => store(INBOX, l);
const WHO = 'edhsim.reporter';
const myName = () => { try { const n = localStorage.getItem(WHO) || JSON.parse(localStorage.getItem('edhsim.settings.v1'))?.name || ''; return n === 'You' ? '' : n; } catch { return ''; } };
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function context(game) {
  const sv = game ? null : readSave();
  const log = game ? game.logLines : sv?.game?.log || [];
  const lines = log.slice(-20).map((l) => `${l.t != null ? `[T${l.t}] ` : ''}${l.msg}`.slice(0, 160));
  const ps = game ? game.players : sv?.players || [];
  return { lines, players: ps.map((p) => `${p.name}${p.deckName ? ` (${p.deckName})` : ''}`), round: ps.length ? Math.max(0, ...ps.map((p) => p.turnsTaken || 0)) : null };
}

// ---- Packing reports into a link (deflate + base64url; plain base64url where CompressionStream is missing) ----
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
export async function packReports(payload) {
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream === 'function') { try { return 'z' + b64(await pipe(raw, new CompressionStream('deflate-raw'))); } catch { /* fall through */ } }
  return 'j' + b64(raw);
}
export async function unpackReports(code) {
  const c = String(code).trim().replace(/^.*[#&?]report=/, '').replace(/[^A-Za-z0-9_-].*$/s, '');
  const body = c.slice(1); let bytes = unb64(body);
  if (c[0] === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
  else if (c[0] !== 'j') throw new Error('not a report code');
  const p = JSON.parse(new TextDecoder().decode(bytes));
  if (!p || !Array.isArray(p.items)) throw new Error('not a report code');
  return p;
}
const appUrl = () => location.origin + location.pathname.replace(/index\.html$/, '');

// Text of one report (for GitHub, copying, or a message to Claude).
export function reportText(r, { from } = {}) {
  return [`Kind: ${kindLabel(r.kind)}`, r.card ? `Card: ${r.card}` : '', `What happened: ${r.what}`, r.should ? `Should have happened: ${r.should}` : '',
    r.texts?.length ? `Text the game didn't automate: ${r.texts.join(' | ')}` : '', (r.from || from) ? `From: ${r.from || from}` : '', `App: ${r.app || APP_VERSION}`,
    r.players?.length ? `Players: ${r.players.join(', ')}${r.round ? ` · round ${r.round}` : ''}` : '', r.log?.length ? `Game log:\n${r.log.join('\n')}` : ''].filter(Boolean).join('\n');
}

// ---- The form ----
// opts: { game, card, texts, oracle } — card/texts prefill it when flagged from a card or a manual-step prompt.
export function reportIssue({ game, card = '', texts = [], oracle = '', onDone } = {}) {
  const ctx = context(game);
  const s = sheet(`<h3>🚩 Report an issue</h3>
    <p class="hint">Flag anything that played wrong. Your reports go to the app's owner to review. Want to talk it over or suggest something? Post on <a href="${COMMUNITY_URL}" target="_blank" rel="noopener">r/CommanderRealms</a>.</p>
    <label class="field">What kind of problem?<select name="kind">${KINDS.map(([v, l]) => `<option value="${v}" ${card && v === 'card' ? 'selected' : ''}>${h(l)}</option>`).join('')}</select></label>
    <label class="field">Which card? <small>(optional)</small><input name="card" list="rp-cards" autocomplete="off" placeholder="Card name" value="${h(card)}"><datalist id="rp-cards"></datalist></label>
    ${texts.length ? `<p class="hint">Text the game couldn't do on its own: <i>${h(texts.join(' '))}</i></p>` : ''}
    <label class="field">What happened?<textarea name="what" rows="3" placeholder="e.g. Iron Man attacked but my equipped creature didn't get flying"></textarea></label>
    <label class="field">What should have happened? <small>(optional)</small><textarea name="should" rows="2"></textarea></label>
    <label class="field">Your name <small>(so the owner knows who sent it)</small><input name="who" autocomplete="nickname" value="${h(myName())}"></label>
    ${ctx.lines.length ? `<label class="check"><input type="checkbox" name="log" checked> Include the last ${ctx.lines.length} lines of the ${game ? 'current' : 'last'} game's log</label>` : ''}
    <div class="acts col"><button class="btn go" data-k="send">Send to the owner now</button><button class="btn ghost" data-k="later">Save it — send later from Settings</button></div>`, { tall: true });
  const el = s.el; const $f = (n) => el.querySelector(`[name=${n}]`);
  let tm; $f('card').addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(async () => { const v = $f('card').value; const list = v.length > 1 ? await autocomplete(v).catch(() => []) : []; el.querySelector('#rp-cards').innerHTML = list.slice(0, 10).map((n) => `<option value="${h(n)}">`).join(''); }, 250); });
  el.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
    const what = $f('what').value.trim(); if (!what) { toast('Say what happened first'); return; }
    const r = { id: rid(), at: Date.now(), kind: $f('kind').value, card: $f('card').value.trim(), what, should: $f('should').value.trim(), texts, oracle: $f('card').value.trim() === card ? oracle : '',
      from: $f('who').value.trim(), app: APP_VERSION, players: ctx.players, round: ctx.round, log: $f('log')?.checked ? ctx.lines : [] };
    if (r.from) try { localStorage.setItem(WHO, r.from); } catch { /* ignore */ }
    saveFlags([r, ...flags()].slice(0, 60));
    s.close();
    if (k === 'later') { toast('Saved. Send your flagged issues from Settings → Community & reports.', 3500); onDone?.(); return; }
    await sendFlags(); onDone?.();
  });
}

// Send every unsent flag to the owner as one link. Android/iPhone: the share sheet (text, WhatsApp, email…).
export async function sendFlags({ who } = {}) {
  const all = flags(); const todo = all.filter((f) => !f.sent);
  if (!todo.length) { toast('Nothing to send'); return false; }
  const from = who || todo.find((t) => t.from)?.from || myName();
  const code = await packReports({ v: 1, from: from && from !== 'You' ? from : '', items: todo.map(({ sent, ...r }) => r) });
  const link = `${appUrl()}#report=${code}`;
  const summary = `Commander Realms: ${todo.length} issue${todo.length > 1 ? 's' : ''} to review${from && from !== 'You' ? ` from ${from}` : ''}\n${todo.map((r) => `• ${r.card ? r.card + ': ' : ''}${r.what.replace(/\s+/g, ' ').slice(0, 90)}`).join('\n')}\n\nOpen to review them in the app:\n${link}`;
  const mark = () => { saveFlags(flags().map((f) => (todo.some((t) => t.id === f.id) ? { ...f, sent: Date.now() } : f))); };
  if (navigator.share) {
    try { await navigator.share({ title: 'Commander Realms issues', text: summary }); mark(); toast('Sent — thanks for testing!', 3000); return true; } catch (err) { if (err?.name === 'AbortError') return false; }
  }
  // No share sheet (most desktops): copy it, or open a text / email with it filled in.
  const s = sheet(`<h3>Send to the owner</h3><p class="hint">Send this message to the app's owner. Tapping the link opens the reports in their app.</p>
    <textarea readonly rows="6" class="sendtext">${h(summary)}</textarea>
    <div class="acts col"><button class="btn go" data-k="copy">Copy message</button><a class="btn ghost" href="sms:?body=${encodeURIComponent(summary)}">Text message</a><a class="btn ghost" href="mailto:?subject=${encodeURIComponent('Commander Realms issues')}&body=${encodeURIComponent(summary)}">Email</a><button class="btn ghost" data-k="done">I sent it</button></div>`);
  s.el.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (e.target.closest('a')) { mark(); return; }
    if (k === 'copy') { try { await navigator.clipboard.writeText(summary); mark(); toast('Copied — paste it to the owner'); } catch { s.el.querySelector('.sendtext').select(); toast('Select the text and copy it'); } }
    if (k === 'done') { mark(); s.close(); }
  });
  return true;
}

// ---- Settings section ----
export function reportSettingsHtml() {
  const all = flags(); const todo = all.filter((f) => !f.sent);
  return `<h4 id="community">Community</h4>
    <p class="hint">Join r/CommanderRealms on Reddit to chat with other players and the owner, share decks, report bugs and suggest new features.</p>
    <div class="acts col">${communityLink('btn go')}</div>
    <h4 id="reports">Report issues</h4>
    <p class="hint">Playtesting? Flag anything that plays wrong — from here, the ☰ menu in a game, a card's details, or a "Manual step" box. Flags are kept on this phone until you send them; they go to the owner to review.</p>
    <div class="acts col"><button type="button" class="btn go" data-rk="new">🚩 Report an issue</button>${todo.length ? `<button type="button" class="btn ghost" data-rk="send">Send ${todo.length} flagged issue${todo.length > 1 ? 's' : ''} to the owner</button>` : ''}</div>
    ${all.length ? `<ul class="devlist flaglist">${all.slice(0, 20).map((f) => `<li><div class="dt"><b>${h(f.card || kindLabel(f.kind))}</b></div><small>${h(f.what.slice(0, 110))}</small><span class="tag ${f.sent ? 'ok' : 'todo'}">${f.sent ? 'sent' : 'not sent'}</span><span class="rowbtns"><button type="button" class="btn ghost small" data-rdel="${h(f.id)}">Remove</button></span></li>`).join('')}</ul>` : ''}`;
}
export function bindReportSettings(root, rerender) {
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rk],[data-rdel]'); if (!b) return; e.preventDefault();
    if (b.dataset.rdel) { saveFlags(flags().filter((f) => f.id !== b.dataset.rdel)); return rerender(); }
    if (b.dataset.rk === 'new') return reportIssue({ onDone: rerender });
    if (b.dataset.rk === 'send') { await sendFlags(); rerender(); }
  });
}

// ---- Receiving (the owner's device) ----
export async function addToInbox(code) {
  const p = await unpackReports(code);
  const cur = inbox(); let added = 0;
  for (const r of p.items) if (r && r.what && !cur.some((x) => x.id === r.id)) { cur.unshift({ ...r, from: r.from || p.from || '', got: Date.now(), status: 'new' }); added++; }
  saveInbox(cur.slice(0, 200));
  return { added, from: p.from, total: p.items.length };
}
// On start-up: a "#report=…" link was opened.
export async function importFromHash(openReview) {
  if (!/[#&]report=/.test(location.hash)) return;
  const code = location.hash; history.replaceState(null, '', location.pathname + location.search);
  try {
    const r = await addToInbox(code);
    const s = sheet(`<h3>🚩 Reports received</h3><p>${r.added ? `${r.added} new report${r.added > 1 ? 's' : ''}${r.from ? ` from <b>${h(r.from)}</b>` : ''} saved for review.` : 'These reports were already saved.'}</p><p class="hint">Review them in the Dev menu → Reports: fix them yourself, send them to Claude, or dismiss them.</p><div class="acts"><button class="btn go" data-k="go">Review now</button><button class="btn ghost" data-k="x">Later</button></div>`);
    s.el.addEventListener('click', (e) => { const k = e.target.closest('[data-k]')?.dataset.k; if (k) { s.close(); if (k === 'go') openReview(); } });
  } catch { toast('That report link is damaged — ask for it to be sent again', 4000); }
}

// Player reports someone posted on GitHub (public repo: readable without a token).
export async function githubReports() {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/issues?state=open&per_page=100`, { headers: { Accept: 'application/vnd.github+json', ...(ghToken() ? { Authorization: `Bearer ${ghToken()}` } : {}) } });
    if (!r.ok) return null;
    return (await r.json()).filter((i) => !i.pull_request && (/^Player report:/i.test(i.title) || i.labels.some((l) => l.name === 'user-report'))).map((i) => ({ n: i.number, title: i.title.replace(/^Player report:\s*/i, ''), url: i.html_url, at: i.created_at }));
  } catch { return null; }
}

// Owner: pass a reviewed report on to Claude as a rule-fix issue (the daily task builds those in).
export function claudeIssue(r, note) {
  const title = `Rule fix: ${r.card ? r.card + ' — ' : ''}${(r.what || '').replace(/\s+/g, ' ').slice(0, 70)}`;
  const body = [`Reviewed playtest report${r.from ? ` from ${r.from}` : ''}, passed on by the owner.`, note ? `**Owner's note for Claude:** ${note}` : '', '```\n' + reportText(r) + '\n```', r.oracle ? `Oracle text at the time:\n> ${r.oracle.replace(/\n/g, '\n> ')}` : '', '_Card text and the rules win over the report and the note._'].filter(Boolean).join('\n\n');
  return { title, body, labels: ['rule-fix'] };
}
export async function sendReportToClaude(r, note) {
  const i = claudeIssue(r, note);
  const url = `https://github.com/${REPO}/issues/new?labels=rule-fix&title=${encodeURIComponent(i.title)}&body=${encodeURIComponent(i.body.slice(0, 6500))}`;
  if (!ghToken()) return { ok: true, manual: true, url };
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: { Authorization: `Bearer ${ghToken()}`, Accept: 'application/vnd.github+json' }, body: JSON.stringify(i) });
    if (res.ok) return { ok: true, number: (await res.json()).number };
    return { ok: false, error: `GitHub said ${res.status}` };
  } catch { return { ok: false, error: 'No connection to GitHub' }; }
}
