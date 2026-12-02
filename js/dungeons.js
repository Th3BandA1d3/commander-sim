// Dungeons (v1.71): "venture into the dungeon" moves your marker one room on; entering a room does what it says.
// A dungeon is completed when its last room's effect has happened; the next venture starts a new one.
// Room effects are written as rules text the parser understands; the few that need special handling use their own
// effect types (see Game.runEffect: 'punishEach', 'oubliette', 'madWizard').
export const DUNGEONS = {
  'Lost Mine of Phandelver': {
    first: 'Cave Entrance',
    blurb: '4 rooms: scry, a Goblin or Treasure, then draw a card',
    rooms: {
      'Cave Entrance': { text: 'Scry 1.', next: ['Goblin Lair', 'Mine Tunnels'] },
      'Goblin Lair': { text: 'Create a 1/1 red Goblin creature token.', next: ['Storeroom', 'Dark Pool'] },
      'Mine Tunnels': { text: 'Create a Treasure token.', next: ['Dark Pool', 'Fungi Cavern'] },
      Storeroom: { text: 'Put a +1/+1 counter on target creature.', next: ['Temple of Dumathoin'] },
      'Dark Pool': { text: 'Each opponent loses 1 life and you gain 1 life.', next: ['Temple of Dumathoin'] },
      'Fungi Cavern': { text: 'Target creature gets -4/-0 until your next turn.', next: ['Temple of Dumathoin'] },
      'Temple of Dumathoin': { text: 'Draw a card.', next: [] },
    },
  },
  'Dungeon of the Mad Mage': {
    first: 'Yawning Portal',
    blurb: '7 rooms: life, scry, Treasure or Skeletons, then draw three and cast one free',
    rooms: {
      'Yawning Portal': { text: 'You gain 1 life.', next: ['Dungeon Level'] },
      'Dungeon Level': { text: 'Scry 1.', next: ['Goblin Bazaar', 'Twisted Caverns'] },
      'Goblin Bazaar': { text: 'Create a Treasure token.', next: ['Lost Level'] },
      'Twisted Caverns': { text: "Target creature can't attack until your next turn.", next: ['Lost Level'] },
      'Lost Level': { text: 'Scry 2.', next: ['Runestone Caverns', "Muiral's Graveyard"] },
      'Runestone Caverns': { text: 'Exile the top two cards of your library. You may play them.', effects: [{ type: 'impulse', n: 2 }], next: ['Deep Mines'] },
      "Muiral's Graveyard": { text: 'Create two 1/1 black Skeleton creature tokens.', next: ['Deep Mines'] },
      'Deep Mines': { text: 'Scry 3.', next: ["Mad Wizard's Lair"] },
      "Mad Wizard's Lair": { text: 'Draw three cards and reveal them. You may cast one of them without paying its mana cost.', effects: [{ type: 'madWizard' }], next: [] },
    },
  },
  'Tomb of Annihilation': {
    first: 'Trapped Entry',
    blurb: '3–4 rooms: every player loses life and pays, then a 4/4 deathtouch God token',
    rooms: {
      'Trapped Entry': { text: 'Each player loses 1 life.', next: ['Veils of Fear', 'Oubliette'] },
      'Veils of Fear': { text: 'Each player loses 2 life unless they discard a card.', effects: [{ type: 'punishEach', n: 2, pay: 'discard' }], next: ['Sandfall Cell'] },
      'Sandfall Cell': { text: 'Each player loses 2 life unless they sacrifice an artifact, a creature, or a land.', effects: [{ type: 'punishEach', n: 2, pay: 'sacPerm' }], next: ['Cradle of the Death God'] },
      Oubliette: { text: 'Discard a card and sacrifice an artifact, a creature, and a land.', effects: [{ type: 'oubliette' }], next: ['Cradle of the Death God'] },
      'Cradle of the Death God': { text: 'Create The Atropal, a legendary 4/4 black God Horror creature token with deathtouch.', effects: [{ type: 'token', n: 1, name: 'The Atropal', sf: { name: 'The Atropal', type_line: 'Legendary Token Creature — God Horror', oracle_text: 'Deathtouch', power: '4', toughness: '4', colors: ['B'] } }], next: [] },
    },
  },
};

export const DUNGEON_NAMES = Object.keys(DUNGEONS);
export const roomOf = (d) => (d && DUNGEONS[d.name]?.rooms[d.room]) || null;
