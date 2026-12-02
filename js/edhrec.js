// EDHREC data: official precon decklists and "average deck" lists for any commander.
// EDHREC has no official public API; this reads the same JSON its website uses (json.edhrec.com).
// If the browser blocks the request (CORS), set a proxy in Settings — see worker/edhrec-proxy.js.

const BASE = 'https://json.edhrec.com/pages';
let proxy = '';
export function setProxy(p) { proxy = (p || '').trim(); }

async function getJson(url) {
  const tries = [url];
  if (proxy) tries.push(proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy + encodeURIComponent(url));
  let lastErr;
  for (const u of tries) {
    try {
      const r = await fetch(u, { headers: { Accept: 'application/json' } });
      if (r.status === 404) throw Object.assign(new Error('Not found on EDHREC'), { notFound: true });
      if (!r.ok) throw new Error(`EDHREC error ${r.status}`);
      return await r.json();
    } catch (e) { lastErr = e; if (e.notFound) break; }
  }
  if (lastErr && !lastErr.notFound && !proxy) lastErr.message = 'Could not reach EDHREC (the browser may be blocking it). Add a proxy in Settings. ' + lastErr.message;
  throw lastErr;
}

export function slugify(name) {
  return name.split(' // ')[0].normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/['’,.!?:"]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function cardlists(j) { return j?.container?.json_dict?.cardlists || j?.json_dict?.cardlists || []; }

let preconCache = null;
// Returns [{ group, deckName, commander, slug }] newest groups first (EDHREC's order).
export async function listPrecons() {
  if (preconCache) return preconCache;
  const j = await getJson(`${BASE}/precon.json`);
  const out = [];
  for (const g of cardlists(j)) {
    for (const v of g.cardviews || []) {
      const url = v.url || '';
      const slug = url.replace(/^\/?precon\//, '');
      if (!slug) continue;
      const deckName = slug.split('/').pop().split('-').map((w) => w[0]?.toUpperCase() + w.slice(1)).join(' ');
      const commander = v.cards ? v.cards.map((c) => c.name).join(' + ') : v.name;
      out.push({ group: g.header || g.tag || 'Precons', deckName: v.label && !/^\$|^\d/.test(v.label) ? v.label : deckName, commander, slug });
    }
  }
  preconCache = out;
  return out;
}

function deckFromEdhrecJson(j, title) {
  const d = j.deck || {};
  const ent = (row) => ({ name: row[0], qty: row[1] || 1, set: row[2] || undefined, num: row[3] != null ? String(row[3]) : undefined });
  const commanders = (d.commander_v2 || (d.commander || []).map((n) => [n, 1])).map(ent);
  const cards = [];
  for (const rows of Object.values(d.cards || {})) for (const r of rows) cards.push(ent(r));
  const cn = new Set(commanders.map((c) => c.name));
  return { title, commanders, cards: cards.filter((c) => !cn.has(c.name)), sideboard: [], warnings: [], source: 'edhrec' };
}

export async function getPrecon(slug, title) {
  const j = await getJson(`${BASE}/precon/${slug}.json`);
  return deckFromEdhrecJson(j, title || j.header || slug);
}

// card (optional, a Scryfall card) lets a commander EDHREC has no page for still get a deck: EDHREC only lists legal
// commanders, so a planeswalker played under the house rule (v1.75) borrows the average deck of the most popular
// legal commander with the same colour identity — one that cares about planeswalkers if there is one — and leads it.
export async function getAverageDeck(commanderName, card = null) {
  let j;
  try { j = await getJson(`${BASE}/average-decks/${slugify(commanderName)}.json`); }
  catch (e) { if (e.notFound && card) return borrowedAverageDeck(commanderName, card, e); throw e; }
  const deck = deckFromEdhrecJson(j, `${commanderName} (EDHREC average)`);
  if (!deck.commanders.length) deck.commanders = [{ name: commanderName, qty: 1 }];
  return deck;
}

async function borrowedAverageDeck(commanderName, card, err) {
  const { commandersWithIdentity } = await import('./scryfall.js');
  const ci = (card.color_identity || []).join('').toLowerCase();
  const walker = /\bplaneswalker\b/i.test(String(card.type_line || '').split(' // ')[0]);
  const stand = await commandersWithIdentity(ci, { walkers: walker, n: 4 }).catch(() => []);
  for (const other of stand) {
    let j; try { j = await getJson(`${BASE}/average-decks/${slugify(other)}.json`); } catch { continue; }
    const d = deckFromEdhrecJson(j, '');
    return borrowDeck(d, commanderName, other);
  }
  throw Object.assign(new Error(`EDHREC has no deck for ${commanderName}${walker ? ' (it only lists legal commanders)' : ''}, and no stand-in was found.`), { notFound: err?.notFound });
}

// Swap a borrowed average deck's commander(s) for ours, keeping it at 100 cards. Pure (tested in tests/edhrec.mjs).
export function borrowDeck(d, commanderName, other) {
  const key = (n) => String(n || '').split(' // ')[0].toLowerCase();
  const cards = d.cards.map((c) => ({ ...c })).filter((c) => key(c.name) !== key(commanderName));
  let n = cards.reduce((a, c) => a + (c.qty || 1), 0);
  // Fill any gap (our commander was in the 99, or the stand-in had a partner) with the most common basic.
  const basic = cards.filter((c) => /^(plains|island|swamp|mountain|forest|wastes)$/i.test(c.name)).sort((a, b) => (b.qty || 1) - (a.qty || 1))[0];
  if (n < 99) { if (basic) basic.qty = (basic.qty || 1) + (99 - n); else cards.push({ name: 'Wastes', qty: 99 - n }); n = 99; }
  return {
    ...d, title: `${commanderName} (EDHREC average)`, commanders: [{ name: commanderName, qty: 1 }], cards,
    warnings: [...(d.warnings || []), `EDHREC has no page for ${commanderName}, so this is the average deck for ${other} (same colours) led by ${commanderName}.`],
    borrowedFrom: other,
  };
}

// Top cards for a commander, used by the "suggest" panel in the deck screen.
export async function getCommanderTopCards(commanderName, n = 30) {
  const j = await getJson(`${BASE}/commanders/${slugify(commanderName)}.json`);
  const all = [];
  for (const l of cardlists(j)) for (const v of l.cardviews || []) all.push({ name: v.name, synergy: v.synergy, inclusion: v.inclusion, list: l.header });
  return all.slice(0, n);
}
