// EDHREC data: official precon decklists and "average deck" lists for any commander.
// EDHREC has no official public API; this reads the same JSON its website uses (json.edhrec.com).
// If the browser blocks the request (CORS), set a proxy in Settings — see worker/edhrec-proxy.js.

const BASE = 'https://json.edhrec.com/pages';
let proxy = '';
export function setProxy(p) { proxy = (p || '').trim(); }

// v1.152: a dropped connection (e.g. weak mobile signal) is retried twice before giving up, and the message says to check the
// connection first; the proxy hint only appears after EDHREC has failed several loads in a row.
export const RETRY_DELAYS = [800, 2000];
let failStreak = 0;
export function _resetEdhrecFailures() { failStreak = 0; }
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
async function getJson(url) {
  const tries = [url];
  if (proxy) tries.push(proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy + encodeURIComponent(url));
  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    if (attempt) await sleep(RETRY_DELAYS[attempt - 1]);
    for (const u of tries) {
      try {
        const r = await fetch(u, { headers: { Accept: 'application/json' } });
        if (r.status === 404) throw Object.assign(new Error('Not found on EDHREC'), { notFound: true });
        if (!r.ok) throw Object.assign(new Error(`EDHREC error ${r.status}`), { retry: r.status === 429 || r.status >= 500 });
        const j = await r.json(); failStreak = 0; return j;
      } catch (e) { lastErr = e; if (e.notFound) break; }
    }
    if (lastErr?.notFound || (lastErr?.message?.startsWith('EDHREC error') && !lastErr.retry)) break; // a real answer from EDHREC: retrying won't help
  }
  if (lastErr && !lastErr.notFound) {
    failStreak++;
    const hint = failStreak >= 3 && !proxy ? ' If it keeps failing on a good connection, your browser may be blocking EDHREC: add a proxy in Settings.' : '';
    lastErr.message = `Could not reach EDHREC. Check your connection and try again.${hint} (${lastErr.message})`;
  }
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

export async function getAverageDeck(commanderName) {
  const j = await getJson(`${BASE}/average-decks/${slugify(commanderName)}.json`);
  const deck = deckFromEdhrecJson(j, `${commanderName} (EDHREC average)`);
  if (!deck.commanders.length) deck.commanders = [{ name: commanderName, qty: 1 }];
  return deck;
}

// Top cards for a commander, used by the "suggest" panel in the deck screen.
export async function getCommanderTopCards(commanderName, n = 30) {
  const j = await getJson(`${BASE}/commanders/${slugify(commanderName)}.json`);
  const all = [];
  for (const l of cardlists(j)) for (const v of l.cardviews || []) all.push({ name: v.name, synergy: v.synergy, inclusion: v.inclusion, list: l.header });
  return all.slice(0, n);
}
