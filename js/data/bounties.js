// Bounty mode (Outlaws of Thunder Junction Commander mini-game): the 12 Bounty cards.
// Data only, the rules live in js/bounty.js. `check` names the test in js/bounty.js that decides the capture,
// `short` is the one line shown on the Wanted poster. Card text from the OTC Bounty cards (T OTC 30-41), copied from MTG Salvation's spoiler list on Dec 29, 2026
// (Scryfall wasn't reachable to double-check): check it against Scryfall before release.
export const BOUNTIES = [
  { id: 'outsider', name: 'The Outsider', check: 'castNotHand', short: 'Cast a spell from anywhere but your hand', text: 'At the beginning of your end step, if you cast a spell from anywhere other than your hand this turn, collect your reward.' },
  { id: 'lyssa', name: 'Lyssa, Sterling Collector', check: 'hitMostCards', short: 'Deal combat damage to the player with the most cards in hand', text: 'At the beginning of your end step, if the player with the most cards in hand or tied for the most cards as the turn began was dealt combat damage this turn, collect your reward.' },
  { id: 'miron', name: 'Miron Tillas Jr.', check: 'hitLeft', short: 'Deal combat damage to the opponent on your left', text: 'At the beginning of your end step, if the nearest opponent to your left as the turn began was dealt combat damage this turn, collect your reward.' },
  { id: 'fajjal', name: 'Lord Fajjal', check: 'landToGy', short: 'Put a land card into your graveyard', text: 'At the beginning of your end step, if a land card was put into your graveyard from anywhere this turn, collect your reward.' },
  { id: 'paq', name: 'Paq, Fleeting Filcher', check: 'gyFourTypes', short: 'Have 4 card types in your graveyard', text: 'At the beginning of your end step, if there are four or more card types among cards in your graveyard, collect your reward.' },
  { id: 'vara', name: 'Vara Beth Hannifer', check: 'hitRight', short: 'Deal combat damage to the opponent on your right', text: 'At the beginning of your end step, if the nearest opponent to your right was dealt combat damage this turn, collect your reward.' },
  { id: 'rissa', name: 'Rissa "Blades" Lee', check: 'spellWithGy', short: 'Cast an instant or sorcery with 2+ of them in your graveyard', text: 'At the beginning of your end step, if you cast an instant or sorcery spell this turn while you had two or more instant and/or sorcery cards in your graveyard, collect your reward.' },
  { id: 'sovka', name: 'Sleepy Sovka', check: 'noSpells', short: 'Cast no spells this turn', text: 'At the beginning of your end step, if you cast no spells this turn, collect your reward.' },
  { id: 'gorra', name: 'Gorra Tash and Silas', check: 'hitAll', short: 'Deal combat damage to every opponent', text: 'At the beginning of your end step, if all opponents were dealt combat damage this turn, collect your reward.' },
  { id: 'frankie', name: 'Frankie the Fang', check: 'hitMostLife', short: 'Deal combat damage to the player with the most life', text: 'At the beginning of your end step, if the player with the most life or tied for the most life as the turn began was dealt combat damage this turn, collect your reward.' },
  { id: 'squeakers', name: 'Squeakers the Sly', check: 'legendAlone', short: 'Attack alone with a legendary creature', text: 'At the beginning of your end step, if a legendary creature you controlled attacked alone this turn, collect your reward.' },
  { id: 'eriana', name: 'Eriana, Wrecking Ball', check: 'crime', short: 'Commit a crime (target an opponent or their things)', text: 'At the beginning of your end step, if you committed a crime this turn, collect your reward.', note: 'Targeting an opponent, something they control or a card in their graveyard is a crime.' },
];

// The reward ladder printed on every Bounty card. Level 3 is a choice.
export const BOUNTY_REWARDS = [
  null,
  { treasures: 1, text: 'Create a Treasure token.' },
  { treasures: 2, text: 'Create two Treasure tokens.' },
  { treasures: 2, draw: 1, choose: true, text: 'Create two Treasure tokens or draw a card.' },
  { treasures: 2, draw: 1, text: 'Create two Treasure tokens and draw a card.' },
];

export const BOUNTY_RULES = [
  'Shuffle the Bounty cards into a face-down pile.',
  "As the starting player's third turn begins, reveal the top Bounty.",
  'Claim the revealed Bounty during your turn and collect your reward.',
  'As each turn begins, if no Bounty is being offered, reveal the next one.',
  'If the pile is empty, shuffle all claimed Bounties to restock.',
  'If the Bounty went unclaimed last turn, increase its reward to the next level.',
];

export const bountyById = (id) => BOUNTIES.find((b) => b.id === id) || null;
