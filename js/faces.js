// Double-faced cards (v1.70): the faces a card preview can flip between.
// Pure (no DOM, no network) so tests can check it in node.
//
// facesOf(card) takes a trimmed Scryfall card (scryfall.js trim()), a raw Scryfall card, or a card definition from
// cards.js (its .sf is the trimmed card) and returns null for a one-faced card, otherwise an array of faces:
//   { name, mana_cost, type_line, oracle_text, power, toughness, loyalty, image: { small, normal, art } | undefined,
//     rotate: true when the face is the card image turned upside down (Kamigawa flip cards),
//     lazy: true when only the name is known (a meld card's back is a separate card, loaded when flipped to) }
// Split and adventure cards have both halves on one side of the card, so they don't flip.
export const FLIP_LAYOUTS = ['transform', 'modal_dfc', 'flip', 'meld', 'reversible_card', 'double_faced_token'];

export function facesOf(card) {
  if (!card) return null;
  const sf = card.dfcSf || (card.card_faces || card.meld || card.all_parts ? card : card.sf || card);
  if (!sf || !FLIP_LAYOUTS.includes(sf.layout)) return null;
  const img = (o) => o?.image || (o?.image_uris ? { small: o.image_uris.small, normal: o.image_uris.normal, art: o.image_uris.art_crop } : undefined);
  const face = (f, extra = {}) => ({
    name: f.name || '', mana_cost: f.mana_cost ?? '', type_line: f.type_line ?? '', oracle_text: f.oracle_text ?? '',
    power: f.power, toughness: f.toughness, loyalty: f.loyalty, image: img(f), ...extra,
  });
  if (sf.layout === 'meld') {
    // The two halves of a meld pair each have their own card; the melded permanent is the back of both.
    const meld = sf.meld || sf.all_parts?.find((p) => p.component === 'meld_result');
    if (!meld || meld.name === sf.name) return null; // this is the melded card itself
    return [face(sf), { name: meld.name, lazy: true, mana_cost: '', type_line: '', oracle_text: '' }];
  }
  const fs = sf.card_faces;
  if (!fs || fs.length < 2) return null;
  const top = img(sf);
  if (sf.layout === 'flip') return [face(fs[0], { image: top }), face(fs[1], { image: top, rotate: true })];
  return fs.slice(0, 2).map((f, i) => face(f, f.image || f.image_uris || !top ? {} : { image: top, rotate: i === 1 }));
}

// Which face a name is (0 front, 1 back), e.g. the face a transformed permanent shows. -1 if neither.
export function faceIndex(faces, name) {
  if (!faces || !name) return -1;
  const k = (s) => String(s || '').toLowerCase().trim();
  return faces.findIndex((f) => k(f.name) === k(name));
}

// Small "two faces" mark for card lists (deck list rows, Edit cards).
export const FLIP_BADGE = '<i class="dfcbadge" title="Double-faced card: open it and tap ⟲ to see the back" aria-label="double-faced">⟲</i>';
