// Alternate card art (v1.84): which printing's picture a deck uses for a card. Pure — no network, no DOM.
// Art is cosmetic only: the rules always come from the card's name and Oracle text, so a chosen printing changes the
// image (and the set/collector number shown on export), never what the card does.
//
// A deck entry may carry  art: { id, set, num, image?, faces?, setName?, year? }
//   id        Scryfall print id
//   set, num  set code and collector number ("sld", "1234")
//   image     { small, normal, art } of the front (single-faced cards)
//   faces     [{ small, normal, art }, …] for double-faced cards
// An art without an image is "pending": it came from an imported "1 Card Name (SET) 123" line and is looked up the
// next time the deck loads (unknown set/number → the default art, no error).

const imgOf = (o) => (o?.image_uris ? { small: o.image_uris.small, normal: o.image_uris.normal, art: o.image_uris.art_crop } : o?.image || undefined);

// One printing from a Scryfall card object (a search or collection result). null when it has no picture.
export function printRow(c) {
  if (!c || c.image_status === 'missing') return null;
  const image = imgOf(c);
  const faces = Array.isArray(c.card_faces) && c.card_faces.some((f) => f.image_uris || f.image) ? c.card_faces.map((f) => imgOf(f) || null) : undefined;
  if (!image && !faces?.some(Boolean)) return null;
  return {
    id: c.id, set: String(c.set || '').toLowerCase(), num: String(c.collector_number ?? ''),
    setName: c.set_name || String(c.set || '').toUpperCase(), year: String(c.released_at || '').slice(0, 4),
    image: image || faces?.[0] || undefined, faces,
    // v1.106: the special look of a printing (collector's edition precon cards are foil-etched, borderless or extended).
    ...(Array.isArray(c.finishes) && c.finishes.includes('etched') ? { etched: true } : {}),
    ...(c.border_color === 'borderless' ? { borderless: true } : {}),
    ...(Array.isArray(c.frame_effects) && c.frame_effects.includes('extendedart') ? { ext: true } : {}),
    ...(Array.isArray(c.frame_effects) && c.frame_effects.includes('showcase') ? { showcase: true } : {}),
  };
}

// The art a choice shows (null = default). A pending choice has no picture yet.
export const hasArt = (art) => !!(art && (art.image || art.faces?.some(Boolean)));

// A copy of a (trimmed) card that shows the chosen printing. Everything the rules read stays the same.
export function withArt(card, art) {
  if (!card || !hasArt(art)) return card;
  const out = { ...card, artId: art.id || `${art.set}:${art.num}`, set: art.set || card.set, collector_number: art.num || card.collector_number };
  if (Array.isArray(card.card_faces) && art.faces?.length) {
    out.card_faces = card.card_faces.map((f, i) => ({ ...f, image: art.faces[i] || f.image }));
    if (card.image) out.image = art.faces[0] || art.image || card.image;
  } else if (art.image) out.image = art.image;
  return out;
}

// What to store on a deck entry for a printing (keeps the deck small: no set name/year needed to show it).
export function artChoice(p) {
  if (!p) return null;
  const a = { id: p.id, set: p.set, num: p.num };
  if (p.image) a.image = p.image;
  if (p.faces) a.faces = p.faces;
  return a;
}

// v1.104: a double-faced card can be named by its full "Front // Back" name or by its front face alone; both match.
const front = (n) => String(n || '').split(' // ')[0];
export const sameCard = (a, b) => a === b || front(a) === front(b);

// Set (or with art = null, clear) the art of every entry named `name` in a deck ({ commanders, cards }). Returns how many changed.
export function setArt(deck, name, art) {
  let n = 0;
  for (const e of [...(deck.commanders || []), ...(deck.cards || [])]) {
    if (!sameCard(e.name, name)) continue;
    n++;
    if (art) { e.art = artChoice(art); e.set = art.set; e.num = art.num; }
    else { delete e.art; delete e.set; delete e.num; }
  }
  return n;
}

// Imported "(SET) 123" lines become pending art choices.
export function pendingArtFromImport(list) {
  for (const e of list || []) if (e.set && e.num && !e.art) e.art = { set: String(e.set).toLowerCase(), num: String(e.num) };
  return list;
}

// v1.105: the deck entries whose printing still needs looking up. An entry that only names a printing (set + collector
// number, e.g. from an EDHREC average deck or a precon) counts as a chosen art too, so its picture matches the ✓ the
// Other art strip shows. Printings already looked up, or not found (missing), are left alone.
export function artToResolve(entries) {
  pendingArtFromImport(entries);
  return (entries || []).filter((e) => e.art && !hasArt(e.art) && !e.art.missing);
}

// ---------- precon art (v1.106) ----------
// A precon deck remembers each card's printing in that precon (entry.pc = { set, num }), so its original art can always
// come back after cards were changed. Precon decks start with that art (loadDefs looks the printing up).
export const isPreconDeck = (deck) => ['precon', 'starter'].includes(deck?.source) || [...(deck?.commanders || []), ...(deck?.cards || [])].some((e) => e.pc);
// Remember the precon printing of every entry that names one and has none remembered yet. Returns how many changed.
export function rememberPrecon(deck) {
  if (!['precon', 'starter'].includes(deck?.source)) return 0;
  let n = 0;
  for (const e of [...(deck.commanders || []), ...(deck.cards || [])]) if (!e.pc && e.set && e.num) { e.pc = { set: String(e.set).toLowerCase(), num: String(e.num) }; n++; }
  return n;
}
// Every card back to its precon art (cards without a precon printing get the default art).
export function usePreconArt(deck) {
  for (const e of [...(deck.commanders || []), ...(deck.cards || [])]) {
    delete e.art; delete e.set; delete e.num;
    if (e.pc) { e.set = e.pc.set; e.num = e.pc.num; e.art = { set: e.pc.set, num: e.pc.num }; }
  }
  deck.artStyle = 'precon';
}
// Every card to its default art.
export function useDefaultArt(deck) {
  for (const e of [...(deck.commanders || []), ...(deck.cards || [])]) { delete e.art; delete e.set; delete e.num; }
  deck.artStyle = 'default';
}
// How "collector" a printing looks: foil-etched > borderless > extended art > showcase. 0 = a regular printing.
export const collectorScore = (p) => (p?.etched ? 8 : 0) + (p?.borderless ? 4 : 0) + (p?.ext ? 2 : 0) + (p?.showcase ? 1 : 0);
// The collector's edition printing of a card from its precon's set: another printing of the same card in that set with
// the most special look (ties: the higher collector number). null when the set has none for this card.
export function pickCollector(prints, name, pc) {
  let best = null;
  for (const p of prints || []) {
    if (!p || !sameCard(p.name, name) || (pc && p.set === pc.set && p.num === pc.num)) continue;
    const sc = collectorScore(p); if (!sc) continue;
    if (!best || sc > best.sc || (sc === best.sc && (parseInt(p.num, 10) || 0) > (parseInt(best.p.num, 10) || 0))) best = { p, sc };
  }
  return best?.p || null;
}
// Every card with a precon printing to its collector's edition art. printsBySet: Map(set → printings of that set).
// Cards that have no collector printing keep their precon art. Returns how many cards changed.
export function useCollectorArt(deck, printsBySet) {
  usePreconArt(deck); deck.artStyle = 'collector';
  let n = 0;
  for (const e of [...(deck.commanders || []), ...(deck.cards || [])]) {
    if (!e.pc) continue;
    const p = pickCollector(printsBySet.get(e.pc.set), e.name, e.pc); if (!p) continue;
    e.art = artChoice(p); e.set = p.set; e.num = p.num; n++;
  }
  return n;
}
// The precon sets a deck's cards come from.
export const preconSets = (deck) => [...new Set([...(deck.commanders || []), ...(deck.cards || [])].map((e) => e.pc?.set).filter(Boolean))];
