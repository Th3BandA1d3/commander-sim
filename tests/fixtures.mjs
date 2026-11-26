// Real Oracle text for a spread of common Commander cards, in Scryfall's field format.
const C = (name, mana_cost, cmc, type_line, oracle_text, extra = {}) => ({ name, mana_cost, cmc, type_line, oracle_text, oracle_id: 'fx-' + name, colors: [...new Set((mana_cost.match(/[WUBRG]/g) || []))], color_identity: [...new Set((mana_cost + oracle_text).match(/\{[WUBRG]\}/g)?.map((x) => x[1]) || [])], keywords: [], legalities: { commander: 'legal' }, ...extra });
const basic = (n, c) => C(n, '', 0, `Basic Land — ${n}`, `({T}: Add {${c}}.)`, { color_identity: [c], colors: [] });

export const CARDS = [
  basic('Forest', 'G'), basic('Island', 'U'), basic('Swamp', 'B'), basic('Mountain', 'R'), basic('Plains', 'W'),
  C('Sol Ring', '{1}', 1, 'Artifact', '{T}: Add {C}{C}.'),
  C('Arcane Signet', '{2}', 2, 'Artifact', "{T}: Add one mana of any color in your commander's color identity."),
  C('Command Tower', '', 0, 'Land', "{T}: Add one mana of any color in your commander's color identity."),
  C('Mind Stone', '{2}', 2, 'Artifact', '{T}: Add {C}.\n{1}, {T}, Sacrifice this artifact: Draw a card.'),
  C('Swiftfoot Boots', '{2}', 2, 'Artifact — Equipment', 'Equipped creature has hexproof and haste.\nEquip {1}'),
  C('Lightning Greaves', '{2}', 2, 'Artifact — Equipment', 'Equipped creature has haste and shroud.\nEquip {0}'),
  C('Evolving Wilds', '', 0, 'Land', '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.'),
  C('Llanowar Elves', '{G}', 1, 'Creature — Elf Druid', '{T}: Add {G}.', { power: '1', toughness: '1' }),
  C('Cultivate', '{2}{G}', 3, 'Sorcery', 'Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.'),
  C('Rampant Growth', '{1}{G}', 2, 'Sorcery', 'Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.'),
  C('Beast Within', '{2}{G}', 3, 'Instant', 'Destroy target permanent. Its controller creates a 3/3 green Beast creature token.'),
  C('Harmonize', '{2}{G}{G}', 4, 'Sorcery', 'Draw three cards.'),
  C('Eternal Witness', '{1}{G}{G}', 3, 'Creature — Human Shaman', 'When this creature enters, return target card from your graveyard to your hand.', { power: '2', toughness: '1' }),
  C('Grizzly Bears', '{1}{G}', 2, 'Creature — Bear', '', { power: '2', toughness: '2' }),
  C('Craw Wurm', '{4}{G}{G}', 6, 'Creature — Wurm', '', { power: '6', toughness: '4' }),
  C('Thragtusk', '{4}{G}', 5, 'Creature — Beast', 'When this creature enters, you gain 5 life.\nWhen this creature leaves the battlefield, create a 3/3 green Beast creature token.', { power: '5', toughness: '3' }),
  C('Colossal Dreadmaw', '{4}{G}{G}', 6, 'Creature — Dinosaur', 'Trample', { power: '6', toughness: '6', keywords: ['Trample'] }),
  C('Goreclaw, Terror of Qal Sisma', '{3}{G}', 4, 'Legendary Creature — Bear', 'Creature spells you cast with power 4 or greater cost {2} less to cast.\nWhenever Goreclaw attacks, each creature you control with power 4 or greater gets +1/+1 and gains trample until end of turn.', { power: '4', toughness: '3' }),
  C('Lightning Bolt', '{R}', 1, 'Instant', 'Lightning Bolt deals 3 damage to any target.'),
  C('Blasphemous Act', '{8}{R}', 9, 'Sorcery', 'This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.'),
  C('Raging Goblin', '{R}', 1, 'Creature — Goblin Berserker', 'Haste', { power: '1', toughness: '1', keywords: ['Haste'] }),
  C('Shivan Dragon', '{4}{R}{R}', 6, 'Creature — Dragon', 'Flying\n{R}: Shivan Dragon gets +1/+0 until end of turn.', { power: '5', toughness: '5', keywords: ['Flying'] }),
  C('Krenko, Mob Boss', '{2}{R}{R}', 4, 'Legendary Creature — Goblin Warrior', '{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.', { power: '3', toughness: '3' }),
  C('Goblin Instigator', '{1}{R}', 2, 'Creature — Goblin Rogue', 'When this creature enters, create a 1/1 red Goblin creature token.', { power: '1', toughness: '1' }),
  C('Counterspell', '{U}{U}', 2, 'Instant', 'Counter target spell.'),
  C('Mulldrifter', '{4}{U}', 5, 'Creature — Elemental', 'Flying\nWhen this creature enters, draw two cards.\nEvoke {2}{U}', { power: '2', toughness: '2', keywords: ['Flying', 'Evoke'] }),
  C('Brainstorm', '{U}', 1, 'Instant', 'Draw three cards, then put two cards from your hand on top of your library in any order.'),
  C('Cyclonic Rift', '{1}{U}', 2, 'Instant', "Return target nonland permanent you don't control to its owner's hand.\nOverload {6}{U}"),
  C('Talrand, Sky Summoner', '{2}{U}{U}', 4, 'Legendary Creature — Merfolk Wizard', 'Whenever you cast an instant or sorcery spell, create a 2/2 blue Drake creature token with flying.', { power: '2', toughness: '2' }),
  C('Opt', '{U}', 1, 'Instant', 'Scry 1.\nDraw a card.'),
  C('Swords to Plowshares', '{W}', 1, 'Instant', 'Exile target creature. Its controller gains life equal to its power.'),
  C('Wrath of God', '{2}{W}{W}', 4, 'Sorcery', "Destroy all creatures. They can't be regenerated."),
  C('Serra Angel', '{3}{W}{W}', 5, 'Creature — Angel', 'Flying, vigilance', { power: '4', toughness: '4', keywords: ['Flying', 'Vigilance'] }),
  C('Glorious Anthem', '{1}{W}{W}', 3, 'Enchantment', 'Creatures you control get +1/+1.'),
  C('Pacifism', '{1}{W}', 2, 'Enchantment — Aura', "Enchant creature\nEnchanted creature can't attack or block."),
  C('Raise the Alarm', '{1}{W}', 2, 'Instant', 'Create two 1/1 white Soldier creature tokens.'),
  C('Isamaru, Hound of Konda', '{W}', 1, 'Legendary Creature — Dog', '', { power: '2', toughness: '2' }),
  C('Doom Blade', '{1}{B}', 2, 'Instant', 'Destroy target nonblack creature.'),
  C("Night's Whisper", '{1}{B}', 2, 'Sorcery', 'You draw two cards and you lose 2 life.'),
  C('Vampire Nighthawk', '{1}{B}{B}', 3, 'Creature — Vampire Shaman', 'Flying, deathtouch, lifelink', { power: '2', toughness: '3', keywords: ['Flying', 'Deathtouch', 'Lifelink'] }),
  C('Demonic Tutor', '{1}{B}', 2, 'Sorcery', 'Search your library for a card, put that card into your hand, then shuffle.'),
  C('Phyrexian Arena', '{1}{B}{B}', 3, 'Enchantment', 'At the beginning of your upkeep, you draw a card and you lose 1 life.'),
  C('Sign in Blood', '{B}{B}', 2, 'Sorcery', 'Target player draws two cards and loses 2 life.'),
  C('Sheoldred, Whispering One', '{5}{B}{B}', 7, 'Legendary Creature — Phyrexian Praetor', "Swampwalk\nAt the beginning of your upkeep, return target creature card from your graveyard to the battlefield.\nAt the beginning of each opponent's upkeep, that player sacrifices a creature.", { power: '6', toughness: '6', keywords: ['Swampwalk'] }),
  C('Gravedigger', '{3}{B}', 4, 'Creature — Zombie', 'When this creature enters, you may return target creature card from your graveyard to your hand.', { power: '2', toughness: '2' }),
  C('Murder', '{1}{B}{B}', 3, 'Instant', 'Destroy target creature.'),
  C('Chaos Warp', '{2}{R}', 3, 'Instant', "The owner of target permanent shuffles it into their library, then reveals the top card of their library. If it's a permanent card, they may put it onto the battlefield."),
  C('Liliana of the Veil', '{1}{B}{B}', 3, 'Legendary Planeswalker — Liliana', '[+1]: Each player discards a card.\n[−2]: Target player sacrifices a creature.\n[−6]: Separate all permanents target player controls into two piles.', { loyalty: '3' }),
  C('Treasure Maker', '{2}', 2, 'Artifact', 'When this artifact enters, create a Treasure token.'),
];

export const byName = Object.fromEntries(CARDS.map((c) => [c.name, c]));

// Build a 100-card mono-colour test deck.
export function monoDeck(commander, color, spells) {
  const basicName = { G: 'Forest', U: 'Island', B: 'Swamp', R: 'Mountain', W: 'Plains' }[color];
  const list = [];
  const pool = spells.map((n) => byName[n]);
  while (list.length < 62) list.push(...pool);
  list.length = 62;
  const lands = [byName['Command Tower'], byName['Evolving Wilds'], ...Array(35).fill(byName[basicName])];
  return { commanders: [byName[commander]], cards: [...list, ...lands] };
}
