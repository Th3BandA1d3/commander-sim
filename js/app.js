// App shell: home, deck library, import, deck detail, game setup, settings.
import { parseDeckText, deckToText, deckCount } from './deckparse.js';
import { fetchCards } from './scryfall.js';
import { makeDef } from './cards.js';
import { validateDeck } from './engine.js';
import * as edhrec from './edhrec.js';
import { AIController } from './ai.js';
import { listDecks, getDeck, saveDeck, deleteDeck, getSettings, saveSettings } from './storage.js';
import { $, h, sheet, toast, pips, download, manaCost } from './ui/dom.js';
import { GameView, SLEEVES, MATS } from './ui/board.js';
import { readSave, clearSave } from './save.js';
import { Scanner } from './ui/scanner.js';

const app = $('#app');
let settings = getSettings();
edhrec.setProxy(settings.edhrecProxy);
const SEAT_COLORS = ['#d8a842', '#4aa3df', '#c0504d', '#7cb36b'];

// ---------- card loading ----------
async function loadDefs(deck, progress) {
  const entries = [...deck.commanders, ...deck.cards];
  const { found, missing } = await fetchCards(entries, progress);
  const toDefs = (list) => list.flatMap((e) => { const c = found.get(e.name); return c ? Array.from({ length: e.qty }, () => makeDef(c)) : []; });
  return { commanders: toDefs(deck.commanders), cards: toDefs(deck.cards), missing };
}

function busy(msg) {
  const s = sheet(`<div class="busy"><div class="spin"></div><p>${h(msg)}</p><div class="bar"><i></i></div></div>`, { dismissable: false });
  return { set: (m, frac) => { s.el.querySelector('p').textContent = m; if (frac != null) s.el.querySelector('.bar i').style.width = `${Math.round(frac * 100)}%`; }, close: s.close };
}

// ---------- routing ----------
const routes = { home, decks, deck: deckView, import: importView, scan, setup, settings: settingsView };
// The current game or scanner screen, so it can be shut down cleanly when you navigate away.
let active = null;
function setActive(x) { active = x; }
function go(name, arg) {
  const a = active; active = null;
  if (a) { try { a.destroy ? a.destroy() : a.stop(); } catch (e) { console.error(e); } }
  window.scrollTo(0, 0); (routes[name] || home)(arg);
}
window.addEventListener('popstate', () => go('home'));

function screen(title, body, { back = 'home' } = {}) {
  app.innerHTML = `<div class="screen"><header class="bar">${back ? `<button class="icon" data-go="${back}" aria-label="Back">‹</button>` : '<span></span>'}<h2>${title}</h2><span></span></header>${body}</div>`;
  app.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go, b.dataset.arg)));
}

// ---------- home ----------
function home() {
  const ds = listDecks();
  const sv = readSave();
  const resume = sv && !sv.game?.over ? `<button class="btn go big resume" data-k="resume">Resume game<small>Round ${sv.meta?.round || '?'} · ${h((sv.meta?.players || []).map((p) => `${p.name} ${p.lost ? '✕' : p.life}`).join(' · '))}</small></button>` : '';
  app.innerHTML = `<div class="screen home">
    <div class="hero">
      <svg viewBox="0 0 200 120" class="emblem" aria-hidden="true"><defs><linearGradient id="gg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f2cf78"/><stop offset="1" stop-color="#a87a22"/></linearGradient></defs>
        ${[-24, -8, 8, 24].map((r, i) => `<rect x="78" y="22" width="44" height="62" rx="5" transform="rotate(${r} 100 100)" fill="${['#2c6a8f', '#7a3a3a', '#2f6b45', '#3b3550'][i]}" stroke="url(#gg)" stroke-width="2"/>`).join('')}
        <circle cx="100" cy="98" r="13" fill="url(#gg)"/><path d="M93 98l7-9 7 9-7 9z" fill="#2b2113"/></svg>
      <h1>Commander Sim</h1>
      <p>Play your decks against AI opponents in a quick game of Commander.</p>
    </div>
    <div class="menu">
      ${resume}
      <button class="btn ${resume ? 'ghost' : 'go'} big" data-go="setup">${resume ? 'New game' : 'Play'}</button>
      <button class="btn ghost big" data-go="decks">My decks <small>${ds.length}</small></button>
      <button class="btn ghost big" data-go="scan">Scan cards</button>
      <button class="btn ghost big" data-go="settings">Settings</button>
    </div>
    ${ds.length ? `<h3 class="sub">Recent decks</h3><div class="decklist">${ds.slice(0, 3).map(deckRow).join('')}</div>` : `<p class="hint center">Start by importing a deck list from ManaBox, Moxfield or Archidekt, or scan your cards.</p>`}
  </div>`;
  bindNav();
  app.querySelector('[data-k=resume]')?.addEventListener('click', () => resumeGame(sv));
}

function resumeGame(snap) {
  app.innerHTML = '';
  try {
    const view = new GameView(app, { snapshot: snap, settings, onExit: () => go('home'), onRematch: () => { clearSave(); go('setup'); } });
    setActive(view);
    view.start();
  } catch (e) { console.error(e); toast("Couldn't resume that game: " + e.message, 6000); clearSave(); go('home'); }
}
function bindNav() {
  app.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go, b.dataset.arg)));
}
function deckRow(d) {
  return `<button class="deckrow" data-go="deck" data-arg="${d.id}"><span class="dn">${h(d.title || 'Untitled deck')}</span><span class="dc">${h(d.commanders.map((c) => c.name).join(' + ') || 'No commander')}</span>${pips(d.ci || [])}<span class="cnt">${deckCount(d)}</span></button>`;
}

// ---------- deck library ----------
function decks() {
  const ds = listDecks();
  screen('My decks', `
    <div class="acts"><button class="btn go" data-go="import">Import list</button><button class="btn ghost" data-go="scan">Scan</button><button class="btn ghost" id="avg">From EDHREC</button></div>
    <div class="decklist">${ds.map(deckRow).join('') || '<p class="empty">No decks yet.</p>'}</div>`);
  $('#avg').onclick = () => edhrecAverageSheet(async (deck) => { const d = saveDeck({ ...deck, source: 'edhrec' }); go('deck', d.id); });
}

function edhrecAverageSheet(onDeck) {
  const s = sheet(`<h3>EDHREC average deck</h3><p class="hint">Builds the most common 100 cards played with a commander, so brand-new commanders work too.</p>
    <form><input name="c" placeholder="Commander name" autocomplete="off" required><button class="btn go">Load</button></form>`);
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
    const saved = saveDeck({ title: $('#dname').value.trim() || d.title || 'Imported deck', commanders: d.commanders, cards: d.cards, source: 'import' });
    go('deck', saved.id);
  };
}

// ---------- deck detail ----------
async function deckView(id) {
  const deck = getDeck(id);
  if (!deck) return go('decks');
  screen(h(deck.title || 'Deck'), '<div class="busy inline"><div class="spin"></div><p>Loading cards…</p></div>', { back: 'decks' });
  let defs;
  try { defs = await loadDefs(deck, (d, t) => { const p = $('.busy p'); if (p) p.textContent = `Loading cards… ${d}/${t}`; }); }
  catch (e) { screen(h(deck.title), `<p class="warnline">Couldn't reach Scryfall: ${h(e.message)}. Check your connection.</p>`, { back: 'decks' }); return; }
  const warns = validateDeck(defs.commanders, defs.cards);
  if (defs.missing.length) warns.unshift(`Not found on Scryfall: ${defs.missing.join(', ')}`);
  const ci = [...new Set(defs.commanders.flatMap((c) => c.ci))];
  if (JSON.stringify(ci) !== JSON.stringify(deck.ci)) { deck.ci = ci; saveDeck(deck); }
  const groups = {};
  const order = ['creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'battle', 'land'];
  for (const d of defs.cards) { const t = order.find((o) => d.types.includes(o)) || 'other'; (groups[t] ||= new Map()).set(d.name, { d, n: (groups[t].get(d.name)?.n || 0) + 1 }); }
  const cmdImg = defs.commanders.map((c) => settings.showArt !== false && c.image?.normal ? `<img src="${h(c.image.normal)}" alt="${h(c.name)}">` : '').join('');
  screen(h(deck.title || 'Deck'), `
    <div class="deckhead">${cmdImg ? `<div class="cmdimgs">${cmdImg}</div>` : ''}<div><p class="dc">${h(defs.commanders.map((c) => c.name).join(' + ') || 'No commander')}</p>${pips(ci)}<p>${defs.commanders.length + defs.cards.length} cards</p></div></div>
    ${warns.length ? `<ul class="warns">${warns.map((w) => `<li>${h(w)}</li>`).join('')}</ul>` : '<p class="ok">✓ Looks like a legal Commander deck.</p>'}
    <div class="acts"><button class="btn go" id="play">Play this deck</button><button class="btn ghost" id="cmdr">Set commander</button><button class="btn ghost" id="rename">Rename</button><button class="btn ghost" id="export">Export .txt</button><button class="btn ghost" id="copy">Copy list</button><button class="btn ghost" id="sugg">EDHREC ideas</button><button class="btn ghost danger" id="del">Delete</button></div>
    ${Object.entries(groups).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([t, m]) => `<h4 class="grp">${{ creature: 'Creatures', planeswalker: 'Planeswalkers', instant: 'Instants', sorcery: 'Sorceries', artifact: 'Artifacts', enchantment: 'Enchantments', battle: 'Battles', land: 'Lands' }[t] || 'Other'} <small>${[...m.values()].reduce((s, x) => s + x.n, 0)}</small></h4><ul class="cardlines">${[...m.values()].sort((a, b) => a.d.cmc - b.d.cmc).map(({ d, n }) => `<li data-img="${h(d.image?.normal || '')}"><span>${n > 1 ? n + '× ' : ''}${h(d.name)}</span><small>${manaCost(d.manaCostStr)}</small></li>`).join('')}</ul>`).join('')}`, { back: 'decks' });
  $('#play').onclick = () => go('setup', deck.id);
  $('#rename').onclick = () => {
    const s = sheet(`<h3>Rename deck</h3><form><input name="n" value="${h(deck.title || '')}"><button class="btn go">Save</button></form>`);
    s.el.querySelector('form').onsubmit = (e) => { e.preventDefault(); deck.title = new FormData(e.target).get('n') || deck.title; saveDeck(deck); s.close(); deckView(id); };
  };
  $('#export').onclick = () => download(`${(deck.title || 'deck').replace(/[^\w-]+/g, '_')}.txt`, deckToText(deck));
  $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(deckToText(deck)); toast('Copied'); } catch { toast('Copy not allowed here — use Export.'); } };
  $('#del').onclick = () => {
    const s = sheet(`<p>Delete <b>${h(deck.title)}</b>?</p><div class="acts"><button class="btn ghost" data-k="n">Cancel</button><button class="btn danger" data-k="y">Delete</button></div>`);
    s.el.onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b) return; s.close(); if (b.dataset.k === 'y') { deleteDeck(id); go('decks'); } };
  };
  $('#cmdr').onclick = () => {
    const legends = [...new Map([...defs.commanders, ...defs.cards].filter((d) => d.isLegendary && (d.isCreature || /can be your commander/i.test(d.oracle))).map((d) => [d.name, d])).values()];
    const cur = new Set(deck.commanders.map((c) => c.name));
    const s = sheet(`<h3>Choose commander(s)</h3><p class="hint">Pick one, or two for partners/backgrounds.</p><div class="acts col">${legends.map((d) => `<button class="btn ghost mode ${cur.has(d.name) ? 'on' : ''}" data-n="${h(d.name)}">${h(d.name)}</button>`).join('') || '<p>No legendary creatures in this list.</p>'}</div><div class="acts"><button class="btn go" data-k="ok">Save</button></div>`, { tall: true });
    s.el.onclick = (e) => {
      const b = e.target.closest('[data-n]');
      if (b) { b.classList.toggle('on'); return; }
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
  $('#sugg').onclick = async () => {
    if (!defs.commanders.length) return toast('Set a commander first.');
    const b = busy('Asking EDHREC…');
    try {
      const top = await edhrec.getCommanderTopCards(defs.commanders[0].name, 60);
      const have = new Set(defs.cards.map((d) => d.name));
      const ideas = top.filter((t) => !have.has(t.name)).slice(0, 25);
      b.close();
      sheet(`<h3>Popular with ${h(defs.commanders[0].name)}</h3><p class="hint">Cards EDHREC players often run that aren't in your list.</p><ul class="cardlines">${ideas.map((t) => `<li><span>${h(t.name)}</span><small>${t.inclusion ? `${t.inclusion} decks` : ''}${t.synergy ? ` · ${Math.round(t.synergy * 100)}% synergy` : ''}</small></li>`).join('')}</ul>`, { tall: true });
    } catch (e) { b.close(); toast(e.message, 5000); }
  };
  app.querySelectorAll('.cardlines li[data-img]').forEach((li) => li.addEventListener('click', () => { if (li.dataset.img) sheet(`<img class="big" src="${h(li.dataset.img)}" alt="">`); }));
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
function setup(deckId) {
  const ds = listDecks();
  if (!ds.length) { screen('Play', `<p class="hint">You need a deck first.</p><div class="acts"><button class="btn go" data-go="import">Import a deck</button><button class="btn ghost" data-go="scan">Scan cards</button></div>`); return; }
  setupState ||= { deckId: ds[0].id, n: 3, opps: [0, 1, 2].map(() => ({ src: 'random', diff: 'normal' })) };
  if (deckId) setupState.deckId = deckId;
  if (!ds.some((d) => d.id === setupState.deckId)) setupState.deckId = ds[0].id;
  const st = setupState;
  const oppRow = (o, i) => `<div class="opprow" style="--seat:${SEAT_COLORS[i + 1]}"><b>AI ${i + 1}</b>
    <select data-o="${i}" data-f="src">
      <option value="random" ${o.src === 'random' ? 'selected' : ''}>Random precon</option>
      <option value="precon" ${o.src === 'precon' ? 'selected' : ''}>${o.src === 'precon' && o.precon ? h(o.precon.deckName) : 'Choose a precon…'}</option>
      <option value="average" ${o.src === 'average' ? 'selected' : ''}>${o.src === 'average' && o.commander ? h(o.commander) + ' (EDHREC)' : 'EDHREC deck for a commander…'}</option>
      ${ds.map((d) => `<option value="deck:${d.id}" ${o.src === 'deck:' + d.id ? 'selected' : ''}>My deck: ${h(d.title)}</option>`).join('')}
    </select>
    <div class="seg">${DIFF.map((d) => `<button class="${o.diff === d ? 'on' : ''}" data-o="${i}" data-diff="${d}">${d}</button>`).join('')}</div></div>`;
  screen('New game', `
    <label class="field">Your deck<select id="mydeck">${ds.map((d) => `<option value="${d.id}" ${d.id === st.deckId ? 'selected' : ''}>${h(d.title)} — ${h(d.commanders.map((c) => c.name).join(' + '))}</option>`).join('')}</select></label>
    <div class="field">Opponents<div class="seg">${[1, 2, 3].map((n) => `<button class="${st.n === n ? 'on' : ''}" data-n="${n}">${n}</button>`).join('')}</div></div>
    ${st.opps.slice(0, st.n).map(oppRow).join('')}
    <button class="btn go big" id="start">Start game</button>
    <p class="hint">Precons come from EDHREC's precon list, so new Commander decks show up as soon as EDHREC adds them.</p>`);
  $('#mydeck').onchange = (e) => { st.deckId = e.target.value; };
  app.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { st.n = +b.dataset.n; setup(); }));
  app.querySelectorAll('[data-diff]').forEach((b) => (b.onclick = () => { st.opps[+b.dataset.o].diff = b.dataset.diff; setup(); }));
  app.querySelectorAll('select[data-f=src]').forEach((s) => (s.onchange = () => {
    const o = st.opps[+s.dataset.o];
    if (s.value === 'precon') return preconPicker((p) => { o.src = 'precon'; o.precon = p; setup(); }, () => setup());
    if (s.value === 'average') return edhrecCommanderPick((name) => { o.src = 'average'; o.commander = name; setup(); });
    o.src = s.value; setup();
  }));
  $('#start').onclick = () => startGame();
}

function edhrecCommanderPick(cb) {
  const s = sheet(`<h3>Opponent commander</h3><p class="hint">The AI will play EDHREC's average deck for this commander.</p><form><input name="c" placeholder="e.g. The Ur-Dragon" required autocomplete="off"><button class="btn go">Use</button></form>`);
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
  if (o.src === 'average') return { deck: await edhrec.getAverageDeck(o.commander), name: `${o.commander}` };
  let pc = o.precon;
  if (o.src === 'random') { const list = await edhrec.listPrecons(); const pool = list.slice(0, 80).filter((p) => !used.has(p.slug)); pc = pool[Math.floor(Math.random() * pool.length)]; }
  used.add(pc.slug);
  return { deck: await edhrec.getPrecon(pc.slug, pc.deckName), name: pc.deckName };
}

let lastGame = null;
async function startGame(again = false) {
  const st = setupState;
  const b = busy('Preparing decks…');
  try {
    let players;
    if (again && lastGame) players = lastGame();
    else {
      const mine = getDeck(st.deckId);
      b.set('Loading your deck…', 0);
      const myDefs = await loadDefs(mine, (d, t) => b.set(`Loading your deck… ${d}/${t}`, d / t / (st.n + 1)));
      if (!myDefs.commanders.length) throw new Error('Your deck has no commander. Open it in My decks and tap "Set commander".');
      const used = new Set(); const seats = [];
      for (let i = 0; i < st.n; i++) {
        const o = st.opps[i];
        b.set(`Loading opponent ${i + 1}…`, (i + 1) / (st.n + 1));
        const { deck, name } = await oppDeck(o, used);
        const defs = await loadDefs(deck, (d, t) => b.set(`Loading ${name}… ${d}/${t}`, (i + 1 + d / t) / (st.n + 1)));
        if (defs.missing.length) console.warn('Missing cards', name, defs.missing);
        if (!defs.commanders.length) throw new Error(`${name} has no commander.`);
        seats.push({ name: `AI ${i + 1}`, deckName: name, defs, diff: o.diff });
      }
      const build = () => [
        { name: settings.name || 'You', isAI: false, deck: myDefs, deckName: mine.title, color: SEAT_COLORS[0] },
        ...seats.map((s, i) => ({ name: s.name, isAI: true, ctrl: new AIController(s.diff), deck: s.defs, deckName: s.deckName, color: SEAT_COLORS[i + 1] })),
      ];
      lastGame = build;
      players = build();
    }
    b.close();
    clearSave();
    app.innerHTML = '';
    const prev = active; active = null; prev?.destroy?.();
    const view = new GameView(app, { players, settings, onExit: () => go('home'), onRematch: () => startGame(true) });
    setActive(view);
    view.start();
  } catch (e) { b.close(); toast(e.message, 6000); console.error(e); }
}

// ---------- settings ----------
function settingsView() {
  const s = settings;
  screen('Settings', `
    <form class="settings">
      <label class="field">Your name<input name="name" value="${h(s.name)}"></label>
      <label class="field">AI speed<select name="aiSpeed">${[[150, 'Fast'], [650, 'Normal'], [1200, 'Slow']].map(([v, l]) => `<option value="${v}" ${+s.aiSpeed === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" name="showArt" ${s.showArt !== false ? 'checked' : ''}> Show card art (turn off to save mobile data)</label>
      <label class="check"><input type="checkbox" name="stopForInstants" ${s.stopForInstants ? 'checked' : ''}> Stop so I can respond when I hold an instant</label>
      <label class="check"><input type="checkbox" name="autoCommandZone" ${s.autoCommandZone ? 'checked' : ''}> Send my commander to the command zone automatically</label>
      <label class="field">Manual steps on AI cards<select name="aiAssist"><option value="ask" ${s.aiAssist === 'ask' ? 'selected' : ''}>Show them so I can apply them</option><option value="skip" ${s.aiAssist === 'skip' ? 'selected' : ''}>Skip them (faster)</option></select></label>
      <div class="field">Playmat<div class="swatches mats">${Object.entries(MATS).map(([k, l]) => `<label class="sw mat-${k}"><input type="radio" name="playmat" value="${k}" ${s.playmat === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field">Card sleeves<div class="swatches">${Object.entries(SLEEVES).map(([k, c]) => `<label class="sw sleeve" style="--sl:${c}"><input type="radio" name="sleeve" value="${k}" ${s.sleeve === k ? 'checked' : ''}><i></i><span>${k[0].toUpperCase() + k.slice(1)}</span></label>`).join('')}</div></div>
      <label class="field">EDHREC proxy (only if EDHREC won't load)<input name="edhrecProxy" placeholder="https://your-worker.workers.dev/?url=" value="${h(s.edhrecProxy)}"></label>
      <button class="btn go">Save</button>
    </form>
    <div class="acts"><button class="btn ghost" id="clearcache">Clear card cache</button></div>
    <p class="hint">Keyboard: press <kbd>?</kbd> during a game for shortcuts.</p>
    <p class="hint">Card data and images come from Scryfall. Precons, average decks and suggestions come from EDHREC. This is an unofficial fan project, not affiliated with Wizards of the Coast.</p>`);
  $('form.settings').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    settings = { ...settings, name: f.get('name') || 'You', aiSpeed: +f.get('aiSpeed'), showArt: !!f.get('showArt'), stopForInstants: !!f.get('stopForInstants'), autoCommandZone: !!f.get('autoCommandZone'), aiAssist: f.get('aiAssist'), playmat: f.get('playmat') || 'felt', sleeve: f.get('sleeve') || 'gold', edhrecProxy: String(f.get('edhrecProxy') || '').trim() };
    saveSettings(settings); edhrec.setProxy(settings.edhrecProxy); toast('Saved');
  };
  $('#clearcache').onclick = () => { indexedDB.deleteDatabase('edh-sim-cards'); toast('Card cache cleared'); };
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
go('home');
