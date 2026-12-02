// Custom cards (v1.67): cards that exist only in Commander Realms, for one named player.
// A custom card is found (search, import, deck editor, card preview, games) only when Settings → Your name is
// its owner — for anyone else it doesn't exist. Commander-only cards can't go in the 99.
// The card image is drawn by tools/make_custom_card.py (img/custom/<slug>.png + <slug>-art.jpg).
import { normName } from './util.js';

const SETTINGS = 'edhsim.settings.v1';
const SEEDED = 'edhsim.custom.seeded.v1';
const WUBRG = ['W', 'U', 'B', 'R', 'G'];

export const CUSTOM_CARDS = [
  {
    object: 'card', id: 'custom-aetheris', oracle_id: 'custom:aetheris', name: 'Aetheris, the Weaver of Fates', layout: 'normal',
    mana_cost: '{W}{U}{B}{R}{G}', cmc: 5, type_line: 'Legendary Creature — Shapeshifter', power: '4', toughness: '4',
    oracle_text: 'Indestructible\nChangeling (This card is every creature type.)\nLandfall — Whenever a land you control enters, put a +1/+1 counter on target creature you control.\nWhenever a creature you control dies, create a 1/1 colorless Shapeshifter creature token.\n{2}, {T}: Choose one —\n• Target creature gains double strike and trample until end of turn.\n• Proliferate.\n• Draw a card, then discard a card.',
    colors: WUBRG, color_identity: WUBRG, keywords: ['Indestructible', 'Changeling', 'Landfall'], legalities: { commander: 'legal' },
    set: 'custom', collector_number: '1', artist: 'TheBandAide (supplied art)',
    image_uris: { small: 'img/custom/aetheris.png', normal: 'img/custom/aetheris.png', art_crop: 'img/custom/aetheris-art.jpg' },
    custom: true, owner: 'TheBandAide', commanderOnly: true,
  },
];

// A starter deck for each custom commander, added to My decks once for its owner (delete it and it stays gone).
// Built Dec 2026 from real card data: landfall ramp, +1/+1 counters and proliferate, death-trigger tokens, and
// board wipes Aetheris survives (indestructible). 99 cards, all Commander-legal and in its colours.
export const CUSTOM_DECKS = [
  {
    id: 'custom-aetheris-deck', title: 'Aetheris, the Weaver of Fates', owner: 'TheBandAide',
    commanders: [{ name: 'Aetheris, the Weaver of Fates', qty: 1 }],
    cards: [
  { name: 'Sol Ring', qty: 1 },
  { name: 'Arcane Signet', qty: 1 },
  { name: 'Chromatic Lantern', qty: 1 },
  { name: 'Cultivate', qty: 1 },
  { name: "Kodama's Reach", qty: 1 },
  { name: 'Rampant Growth', qty: 1 },
  { name: "Nature's Lore", qty: 1 },
  { name: 'Three Visits', qty: 1 },
  { name: 'Farseek', qty: 1 },
  { name: 'Skyshroud Claim', qty: 1 },
  { name: 'Explosive Vegetation', qty: 1 },
  { name: 'Harrow', qty: 1 },
  { name: 'Exploration', qty: 1 },
  { name: 'Azusa, Lost but Seeking', qty: 1 },
  { name: 'Dryad of the Ilysian Grove', qty: 1 },
  { name: 'Oracle of Mul Daya', qty: 1 },
  { name: 'Courser of Kruphix', qty: 1 },
  { name: 'Lotus Cobra', qty: 1 },
  { name: 'Tireless Provisioner', qty: 1 },
  { name: 'Avenger of Zendikar', qty: 1 },
  { name: 'Rampaging Baloths', qty: 1 },
  { name: 'Omnath, Locus of Creation', qty: 1 },
  { name: 'Tatyova, Benthic Druid', qty: 1 },
  { name: 'Felidar Retreat', qty: 1 },
  { name: 'Scute Swarm', qty: 1 },
  { name: 'Hardened Scales', qty: 1 },
  { name: 'Branching Evolution', qty: 1 },
  { name: 'Doubling Season', qty: 1 },
  { name: 'Corpsejack Menace', qty: 1 },
  { name: 'Kalonian Hydra', qty: 1 },
  { name: 'Inexorable Tide', qty: 1 },
  { name: 'Evolution Sage', qty: 1 },
  { name: 'Flux Channeler', qty: 1 },
  { name: "Atraxa, Praetors' Voice", qty: 1 },
  { name: "Cathars' Crusade", qty: 1 },
  { name: "Tezzeret's Gambit", qty: 1 },
  { name: 'Skullclamp', qty: 1 },
  { name: 'Zulaport Cutthroat', qty: 1 },
  { name: 'Blood Artist', qty: 1 },
  { name: 'Viscera Seer', qty: 1 },
  { name: "Ashnod's Altar", qty: 1 },
  { name: 'Swords to Plowshares', qty: 1 },
  { name: 'Path to Exile', qty: 1 },
  { name: 'Beast Within', qty: 1 },
  { name: 'Generous Gift', qty: 1 },
  { name: 'Chaos Warp', qty: 1 },
  { name: 'Anguished Unmaking', qty: 1 },
  { name: "Assassin's Trophy", qty: 1 },
  { name: 'Counterspell', qty: 1 },
  { name: 'Arcane Denial', qty: 1 },
  { name: 'Cyclonic Rift', qty: 1 },
  { name: 'Wrath of God', qty: 1 },
  { name: 'Blasphemous Act', qty: 1 },
  { name: 'Heroic Intervention', qty: 1 },
  { name: 'Lightning Greaves', qty: 1 },
  { name: 'Swiftfoot Boots', qty: 1 },
  { name: 'Beast Whisperer', qty: 1 },
  { name: "Garruk's Uprising", qty: 1 },
  { name: 'Overwhelming Stampede', qty: 1 },
  { name: 'Triumph of the Hordes', qty: 1 },
  { name: 'Command Tower', qty: 1 },
  { name: 'Exotic Orchard', qty: 1 },
  { name: 'City of Brass', qty: 1 },
  { name: 'Mana Confluence', qty: 1 },
  { name: 'Path of Ancestry', qty: 1 },
  { name: "Spara's Headquarters", qty: 1 },
  { name: "Raffine's Tower", qty: 1 },
  { name: "Xander's Lounge", qty: 1 },
  { name: "Ziatora's Proving Ground", qty: 1 },
  { name: "Jetmir's Garden", qty: 1 },
  { name: 'Breeding Pool', qty: 1 },
  { name: 'Temple Garden', qty: 1 },
  { name: 'Stomping Ground', qty: 1 },
  { name: 'Overgrown Tomb', qty: 1 },
  { name: 'Hallowed Fountain', qty: 1 },
  { name: 'Watery Grave', qty: 1 },
  { name: 'Blood Crypt', qty: 1 },
  { name: 'Godless Shrine', qty: 1 },
  { name: 'Steam Vents', qty: 1 },
  { name: 'Sacred Foundry', qty: 1 },
  { name: 'Evolving Wilds', qty: 1 },
  { name: 'Terramorphic Expanse', qty: 1 },
  { name: 'Fabled Passage', qty: 1 },
  { name: 'Prismatic Vista', qty: 1 },
  { name: 'Myriad Landscape', qty: 1 },
  { name: "Karn's Bastion", qty: 1 },
  { name: 'Forest', qty: 3 },
  { name: 'Plains', qty: 1 },
  { name: 'Island', qty: 1 },
  { name: 'Swamp', qty: 1 },
  { name: 'Mountain', qty: 1 },
  { name: 'Walking Ballista', qty: 1 },
  { name: 'Harmonize', qty: 1 },
  { name: 'Rishkar, Peema Renegade', qty: 1 },
  { name: 'Pitiless Plunderer', qty: 1 },
  { name: 'Lumra, Bellow of the Woods', qty: 1 },
  { name: "Rishkar's Expertise", qty: 1 },
    ],
  },
];

let forced = null; // tests: setCustomOwner('TheBandAide') or null
export const setCustomOwner = (name) => { forced = name; };
export function playerName() {
  if (forced != null) return forced;
  try { return String(JSON.parse(globalThis.localStorage?.getItem(SETTINGS) || '{}').name || ''); } catch { return ''; }
}
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
// The custom cards this player may use.
export const myCustomCards = () => CUSTOM_CARDS.filter((c) => same(c.owner, playerName()));
// The custom card with this name, if this player may use it.
export function customCard(name) {
  const k = normName(name); if (!k) return null;
  return myCustomCards().find((c) => normName(c.name) === k || normName(c.name.split(',')[0]) === k) || null;
}
// Commanders for the name-suggestion list ("aeth" → Aetheris).
export function customCommanders(q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  return myCustomCards().filter((c) => /legendary/i.test(c.type_line) && words.length && words.every((w) => c.name.toLowerCase().includes(w)));
}
// Is this card only allowed as a commander? (by name, so it works on saved decks and game defs alike)
export const commanderOnly = (name) => CUSTOM_CARDS.some((c) => c.commanderOnly && normName(c.name) === normName(name));
// Add each custom deck to My decks once, for its owner. Returns the decks added.
export function seedCustomDecks(listDecks, saveDeck) {
  let seen = []; try { seen = JSON.parse(globalThis.localStorage?.getItem(SEEDED) || '[]'); } catch { /* none */ }
  const added = [];
  for (const d of CUSTOM_DECKS) {
    if (!same(d.owner, playerName()) || seen.includes(d.id)) continue;
    if (!listDecks().some((x) => x.id === d.id)) added.push(saveDeck({ id: d.id, title: d.title, commanders: d.commanders.map((c) => ({ ...c })), cards: d.cards.map((c) => ({ ...c })), source: 'custom' }));
    seen.push(d.id);
  }
  try { globalThis.localStorage?.setItem(SEEDED, JSON.stringify(seen)); } catch { /* private mode */ }
  return added;
}

// Dev → Decks (v1.68): the custom starter decks this player owns, and whether each is in My decks now.
export const myCustomDecks = (listDecks) => CUSTOM_DECKS.filter((d) => same(d.owner, playerName())).map((d) => ({ id: d.id, title: d.title, present: listDecks().some((x) => x.id === d.id) }));
// Put a custom starter deck (back) in My decks with its original list. Replaces the saved copy if there is one.
export function restoreCustomDeck(id, saveDeck) {
  const d = CUSTOM_DECKS.find((x) => x.id === id && same(x.owner, playerName())); if (!d) return null;
  return saveDeck({ id: d.id, title: d.title, commanders: d.commanders.map((c) => ({ ...c })), cards: d.cards.map((c) => ({ ...c })), source: 'custom' });
}
