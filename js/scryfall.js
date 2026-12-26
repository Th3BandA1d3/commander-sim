// Scryfall API client with a local IndexedDB cache.
// Scryfall is the card database behind ManaBox, Moxfield, Archidekt and EDHREC, and has new sets
// (including spoilers) within hours of release. Docs: https://scryfall.com/docs/api
import { normName, sleep } from './util.js';
import { customCard, customCommanders, customImg } from './custom.js';
import { printRow } from './art.js';

const API = 'https://api.scryfall.com';
const mem = new Map(); // normName -> trimmed card
let dbp = null;

function db() {
  if (typeof indexedDB === 'undefined') return null;
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('edh-sim-cards', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('cards');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }).catch(() => null);
  }
  return dbp;
}
async function idbGet(key) {
  const d = await db(); if (!d) return undefined;
  return new Promise((res) => { const t = d.transaction('cards').objectStore('cards').get(key); t.onsuccess = () => res(t.result); t.onerror = () => res(undefined); });
}
async function idbPut(key, val) {
  const d = await db(); if (!d) return;
  return new Promise((res) => { const tx = d.transaction('cards', 'readwrite'); tx.objectStore('cards').put(val, key); tx.oncomplete = res; tx.onerror = res; });
}

// Keep only fields the simulator uses so the cache stays small.
// TRIM_V 3 (v1.70): adds `meld` (the melded back of a meld card) for the preview's flip button. Each face keeps its
// name, mana_cost, type_line, oracle_text, power/toughness/loyalty, colors and image (js/faces.js reads them).
export const TRIM_V = 3;
export function trim(c) {
  const img = (o) => o?.image_uris ? { small: o.image_uris.small, normal: o.image_uris.normal, art: o.image_uris.art_crop } : undefined;
  if (c._t) return c; // already trimmed
  return {
    _t: TRIM_V, game_changer: !!c.game_changer, id: c.id, oracle_id: c.oracle_id, name: c.name, layout: c.layout, artist: c.artist,
    mana_cost: c.mana_cost ?? c.card_faces?.[0]?.mana_cost ?? '', cmc: c.cmc ?? 0,
    type_line: c.type_line ?? c.card_faces?.map((f) => f.type_line).join(' // ') ?? '',
    oracle_text: c.oracle_text ?? '', power: c.power, toughness: c.toughness, loyalty: c.loyalty, defense: c.defense,
    colors: c.colors ?? c.card_faces?.[0]?.colors ?? [], color_identity: c.color_identity ?? [],
    keywords: c.keywords ?? [], produced_mana: c.produced_mana ?? [],
    legalities: { commander: c.legalities?.commander }, set: c.set, collector_number: c.collector_number,
    edhrec_rank: c.edhrec_rank, image: img(c), custom: c.custom || undefined, commanderOnly: c.commanderOnly || undefined,
    card_faces: c.card_faces?.map((f) => ({
      name: f.name, mana_cost: f.mana_cost ?? '', type_line: f.type_line ?? '', oracle_text: f.oracle_text ?? '',
      power: f.power, toughness: f.toughness, loyalty: f.loyalty, defense: f.defense, colors: f.colors, image: img(f),
    })),
    all_parts: c.all_parts?.filter((p) => p.component === 'token').map((p) => ({ id: p.id, name: p.name })),
    meld: c.layout === 'meld' ? (({ id, name } = {}) => (name && name !== c.name ? { id, name } : undefined))(c.all_parts?.find((p) => p.component === 'meld_result')) : undefined,
  };
}

async function remember(card, ...aliases) {
  const t = trim(card);
  const keys = new Set([normName(t.name), ...aliases.map(normName)]);
  if (t.card_faces) keys.add(normName(t.card_faces[0].name));
  for (const k of keys) { mem.set(k, t); await idbPut(k, t); }
  return t;
}

let lastCall = 0;
async function call(path, opts = {}) {
  // Scryfall asks for 50–100 ms between requests.
  const wait = lastCall + 110 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  let r;
  for (let tries = 0; ; tries++) {
    try { r = await fetch(API + path, { ...opts, headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } }); break; } catch (e) {
      // A dropped request (weak signal, phone waking up): wait and try again before giving up.
      if (tries < 2) { await sleep(800 * (tries + 1)); continue; }
      const err = new Error(navigator.onLine === false ? 'This phone is offline' : 'The request to Scryfall didn\'t get through (connection dropped or Scryfall is busy)'); err.network = true; throw err;
    }
  }
  if (r.status === 429) { await sleep(1000); return call(path, opts); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 404) throw new Error(j.details || `Scryfall error ${r.status}`);
  return j;
}

// What's already in memory, without waiting (list badges on Edit cards). undefined if not loaded yet.
export function cachedSync(name) { const cc = customCard(name); if (cc) return trim(cc); return mem.get(normName(name)); }

export async function getCached(name) {
  // Custom cards (v1.67) come first — only for their owner (js/custom.js).
  const cc = customCard(name); if (cc) return trim(cc);
  const k = normName(name);
  if (mem.has(k)) return mem.get(k);
  let v = await idbGet(k);
  if (v && !v._t) { v = trim(v); await idbPut(k, v); }
  // Older cache entries: before _t 2 there was no Game Changer data; _t 2 meld cards lack their melded back. Fetch again.
  if (v && v._t !== TRIM_V && (v._t !== 2 || v.layout === 'meld')) return undefined;
  if (v) mem.set(k, v);
  return v;
}

// Look up many cards by name (optionally with set + collector number). Returns { found: Map(name -> card), missing: [] }
export async function fetchCards(entries, onProgress = () => {}) {
  const found = new Map(); const need = [];
  for (const e of entries) {
    const front = e.name.split(' // ')[0];
    const c = (await getCached(e.name)) || (await getCached(front));
    if (c) found.set(e.name, c); else need.push(e);
  }
  let done = entries.length - need.length;
  onProgress(done, entries.length);
  for (let i = 0; i < need.length; i += 75) {
    const batch = need.slice(i, i + 75);
    const identifiers = batch.map((e) => (e.set && e.num ? { set: e.set, collector_number: String(e.num) } : { name: e.name.split(' // ')[0] }));
    const j = await call('/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers }) });
    const got = j.data || [];
    // Match results back to the requested entries.
    for (const e of batch) {
      const front = normName(e.name.split(' // ')[0]);
      const c = got.find((g) => (e.set && e.num && g.set === e.set && String(g.collector_number) === String(e.num))
        || normName(g.name) === normName(e.name) || normName(g.name.split(' // ')[0]) === front);
      if (c) found.set(e.name, await remember(c, e.name));
    }
    done += batch.length; onProgress(done, entries.length);
  }
  // Retry what is still missing with a fuzzy name lookup (fixes typos and OCR errors).
  const missing = [];
  for (const e of entries) {
    if (found.has(e.name)) continue;
    const c = await fuzzy(e.name);
    if (c) found.set(e.name, c); else missing.push(e.name);
  }
  return { found, missing };
}

export async function fuzzy(name) {
  if (!name || name.length < 3) return null;
  const cached = await getCached(name);
  if (cached) return cached;
  const j = await call('/cards/named?fuzzy=' + encodeURIComponent(name));
  if (j.object !== 'card') return null;
  return remember(j, name);
}

export async function autocomplete(q) {
  if (q.length < 2) return [];
  const j = await call('/cards/autocomplete?q=' + encodeURIComponent(q));
  return j.data || [];
}

// Commanders whose name contains every typed word ("thran" → Thranduil cards, Yawgmoth, Thran Physician…),
// most-played first. Returns [{ name, type, img }] (up to 20).
export async function commanderSuggest(q) {
  const mine = customCommanders(q).map((c) => ({ name: c.name, type: c.type_line, img: customImg(c).art_crop }));
  try { return [...mine, ...(await commanderSuggestScryfall(q))].slice(0, 20); } catch (e) { if (mine.length) return mine; throw e; }
}
async function commanderSuggestScryfall(q) {
  const words = String(q || '').toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  const j = await call('/cards/search?order=edhrec&unique=cards&q=' + encodeURIComponent(['is:commander', 'legal:commander', ...words.map((w) => `name:"${w}"`)].join(' ')));
  return (j.data || []).slice(0, 20).map((c) => ({ name: c.name, type: c.type_line || '', img: (c.image_uris || c.card_faces?.[0]?.image_uris)?.art_crop || '' }));
}

// Cards for the deck editor's search box: every typed word in the name, Commander-legal, inside the commander's
// colour identity when it's known (ci like 'rg'; '' = colourless), most played first. Results are cached so adding
// one doesn't need another lookup. Returns [{ name, type, cost, img, big }] (up to 30).
export async function cardSuggest(q, ci = null) {
  const words = String(q || '').toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  const terms = ['legal:commander', 'game:paper', ...words.map((w) => `name:"${w}"`)];
  if (ci != null) terms.push(`id<=${ci || 'c'}`);
  const j = await call('/cards/search?order=edhrec&unique=cards&q=' + encodeURIComponent(terms.join(' ')));
  const out = [];
  for (const c of (j.data || []).slice(0, 30)) {
    const t = trim(c); remember(c).catch(() => {});
    const im = c.image_uris || c.card_faces?.[0]?.image_uris;
    const nm = t.name.split(' // ').length === 2 && t.name.split(' // ')[0] === t.name.split(' // ')[1] ? t.name.split(' // ')[0] : t.name;
    out.push({ name: nm, type: t.type_line || '', cost: t.mana_cost || '', img: im?.art_crop || '', big: im?.normal || '' });
  }
  return out;
}

export async function tokenById(id) {
  const j = await call('/cards/' + id);
  return j.object === 'card' ? trim(j) : null;
}

export async function rulings(id) {
  const j = await call(`/cards/${id}/rulings`);
  return (j.data || []).map((r) => ({ published_at: r.published_at, comment: r.comment }));
}

// ---------- printings (alternate art, v1.84) ----------
// Every printing of a card with a picture (the card's prints_search_uri: oracleid search, unique=prints,
// order=released, following has_more), Secret Lair and Universes Beyond included. Cached for a week.
const printsMem = new Map();
const WEEK = 7 * 864e5;
export async function printsFor(name) {
  const cc = customCard(name); if (cc) return [];
  const k = 'prints:' + normName(name);
  if (printsMem.has(k)) return printsMem.get(k);
  const v = await idbGet(k);
  if (v && Date.now() - v.at < WEEK) { printsMem.set(k, v.list); return v.list; }
  const c = (await getCached(name)) || (await fuzzy(name));
  if (!c) return [];
  const oid = c.oracle_id && !String(c.oracle_id).includes(':') ? c.oracle_id : null;
  const q = oid ? `oracleid:${oid}` : `!"${c.name.split(' // ')[0]}"`;
  let path = '/cards/search?' + new URLSearchParams({ order: 'released', q, unique: 'prints' }).toString();
  const list = [];
  for (let page = 0; path && page < 10; page++) {
    const j = await call(path);
    for (const x of j.data || []) { const p = printRow(x); if (p) list.push(p); }
    path = j.has_more && j.next_page ? j.next_page.replace(API, '') : null;
  }
  printsMem.set(k, list); await idbPut(k, { at: Date.now(), list });
  return list;
}

// Printings by set code + collector number (imported "1 Card Name (SET) 123" lines), batched. Map "set:num" → printing.
export async function printsByNum(pairs) {
  const out = new Map(); const need = [];
  for (const { set, num } of pairs) {
    const k = `print:${String(set).toLowerCase()}:${num}`;
    if (printsMem.has(k)) { out.set(`${set}:${num}`, printsMem.get(k)); continue; }
    const v = await idbGet(k); if (v !== undefined) { printsMem.set(k, v); out.set(`${set}:${num}`, v); continue; }
    need.push({ set: String(set).toLowerCase(), num: String(num) });
  }
  for (let i = 0; i < need.length; i += 75) {
    const batch = need.slice(i, i + 75);
    const j = await call('/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers: batch.map((x) => ({ set: x.set, collector_number: x.num })) }) });
    for (const x of batch) {
      const c = (j.data || []).find((g) => g.set === x.set && String(g.collector_number) === x.num);
      const p = c ? { ...printRow(c), name: c.name } : null;
      printsMem.set(`print:${x.set}:${x.num}`, p); await idbPut(`print:${x.set}:${x.num}`, p);
      out.set(`${x.set}:${x.num}`, p);
    }
  }
  return out;
}

// v1.106: every printing in a set (one search, cached for a week). Used for a precon's collector's edition art.
export async function setPrints(set) {
  const code = String(set || '').toLowerCase(); if (!code) return [];
  const k = 'setprints:' + code;
  if (printsMem.has(k)) return printsMem.get(k);
  const v = await idbGet(k);
  if (v && Date.now() - v.at < WEEK) { printsMem.set(k, v.list); return v.list; }
  let path = '/cards/search?' + new URLSearchParams({ order: 'set', q: `e:${code}`, unique: 'prints' }).toString();
  const list = [];
  for (let page = 0; path && page < 10; page++) {
    const j = await call(path);
    for (const x of j.data || []) { const p = printRow(x); if (p) list.push({ ...p, name: x.name }); }
    path = j.has_more && j.next_page ? j.next_page.replace(API, '') : null;
  }
  printsMem.set(k, list); await idbPut(k, { at: Date.now(), list });
  return list;
}

// Used by tests to preload fixture cards without network.
export function preload(cards) { for (const c of cards) { const t = trim(c); mem.set(normName(t.name), t); } }
