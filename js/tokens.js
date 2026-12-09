// Predefined tokens (Comprehensive Rules 111.10) and common tokens for the token maker.
// Each entry is a minimal Scryfall-like object that makeDef() understands.

const art = (name, sub, text) => ({ name, type_line: `Token Artifact — ${sub || name}`, oracle_text: text, colors: [] });

export const PREDEFINED = {
  treasure: art('Treasure', null, '{T}, Sacrifice this artifact: Add one mana of any color.'),
  food: art('Food', null, '{2}, {T}, Sacrifice this artifact: You gain 3 life.'),
  clue: art('Clue', null, '{2}, Sacrifice this artifact: Draw a card.'),
  blood: art('Blood', null, '{1}, {T}, Discard a card, Sacrifice this artifact: Draw a card.'),
  gold: art('Gold', null, 'Sacrifice this artifact: Add one mana of any color.'),
  powerstone: art('Powerstone', null, "{T}: Add {C}. This mana can't be spent to cast a nonartifact spell."),
  vibranium: art('Vibranium', null, "Indestructible\n{T}: Add {C}. This mana can't be spent to cast a nonartifact spell."), // v1.113 (Marvel)
  map: art('Map', null, '{1}, {T}, Sacrifice this artifact: Target creature you control explores. Activate only as a sorcery.'),
  junk: art('Junk', null, '{T}, Sacrifice this artifact: Exile the top card of your library. You may play that card this turn. Activate only as a sorcery.'),
  lander: art('Lander', null, '{2}, {T}, Sacrifice this token: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.'),
  mutagen: art('Mutagen', null, '{1}, {T}, Sacrifice this token: Put a +1/+1 counter on target creature. Activate only as a sorcery.'),
  shard: { name: 'Shard', type_line: 'Token Enchantment — Shard', oracle_text: '{2}, Sacrifice this enchantment: Scry 1, then draw a card.', colors: [] },
  incubator: art('Incubator', null, '{2}: Transform this artifact.'),
  walker: { name: 'Walker', type_line: 'Token Creature — Zombie', oracle_text: '', power: '2', toughness: '2', colors: ['B'] },
};

// The back face of an Incubator.
export const PHYREXIAN = { name: 'Phyrexian Token', type_line: 'Token Artifact Creature — Phyrexian', oracle_text: '', power: '0', toughness: '0', colors: [] };

const role = (name, text) => ({ name: `${name} Role`, type_line: 'Token Enchantment — Aura Role', oracle_text: `Enchant creature\n${text}`, colors: [] });
export const ROLES = {
  monster: role('Monster', 'Enchanted creature gets +1/+1 and has trample.'),
  royal: role('Royal', 'Enchanted creature gets +1/+1 and has ward {1}.'),
  wicked: role('Wicked', 'Enchanted creature gets +1/+1.\nWhen this Aura is put into a graveyard from the battlefield, each opponent loses 1 life.'),
  cursed: role('Cursed', 'Enchanted creature has base power and toughness 1/1.'),
  sorcerer: role('Sorcerer', 'Enchanted creature gets +1/+1 and has "Whenever this creature attacks, scry 1."'),
  virtuous: role('Virtuous', 'Enchanted creature gets +1/+1 for each enchantment you control.'),
  'young hero': role('Young Hero', 'Enchanted creature has "Whenever this creature attacks, if its toughness is 3 or less, put a +1/+1 counter on it."'),
};

// Quick picks for the manual token maker.
const cr = (name, p, t, colors, kw = '', text = '') => ({ name: `${name} Token`, type_line: `Token Creature — ${name}`, oracle_text: [kw, text].filter(Boolean).join('\n'), power: String(p), toughness: String(t), colors, keywords: kw ? kw.toLowerCase().split(/,\s*/) : [] });
export const COMMON_CREATURES = [
  cr('Soldier', 1, 1, ['W']), cr('Spirit', 1, 1, ['W'], 'Flying'), cr('Human', 1, 1, ['W']), cr('Angel', 4, 4, ['W'], 'Flying'),
  cr('Zombie', 2, 2, ['B']), cr('Rat', 1, 1, ['B']), cr('Bat', 1, 1, ['B'], 'Flying'),
  cr('Goblin', 1, 1, ['R']), cr('Dragon', 5, 5, ['R'], 'Flying'), cr('Elemental', 1, 1, ['R'], 'Haste'),
  cr('Saproling', 1, 1, ['G']), cr('Squirrel', 1, 1, ['G']), cr('Elf Warrior', 1, 1, ['G']), cr('Wolf', 2, 2, ['G']), cr('Beast', 3, 3, ['G']), cr('Insect', 1, 1, ['G']), cr('Plant', 0, 1, ['G']),
  cr('Drake', 2, 2, ['U'], 'Flying'), cr('Faerie', 1, 1, ['U'], 'Flying'),
  { ...cr('Thopter', 1, 1, [], 'Flying'), type_line: 'Token Artifact Creature — Thopter' },
  { ...cr('Servo', 1, 1, []), type_line: 'Token Artifact Creature — Servo' },
  { ...cr('Eldrazi Spawn', 0, 1, [], '', 'Sacrifice this creature: Add {C}.') },
  { ...cr('Eldrazi Scion', 1, 1, [], '', 'Sacrifice this creature: Add {C}.') },
];
