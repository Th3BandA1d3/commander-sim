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
