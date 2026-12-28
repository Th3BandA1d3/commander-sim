// v1.191: the Dictionary — every turn step, rules word, keyword, counter, token and creature type, in plain words.
// One entry = { n: name, k: kind, t: text, a: extra search words }. `html: true` when t is ready-made HTML (Guide glossary).
// Sources: STEPS/WORDS/TOKENS/COUNTERS below, the Guide's glossary, js/data/keywords.js, js/data/creaturetypes.js.
import { GUIDE } from './guide.js';
import { KEYWORDS } from './data/keywords.js';
import { CREATURE_TYPES } from './data/creaturetypes.js';
import { CREATURE_TYPES as OFFICIAL } from './data/creature-types.js'; // the names you can pick when a card says "choose a creature type"

export const KINDS = [['step', 'Turn steps', 'Turn step'], ['color', 'Color names', 'Color name'], ['keyword', 'Keywords', 'Keyword'], ['counter', 'Counters', 'Counter'], ['token', 'Tokens', 'Token'], ['word', 'Game words', 'Game word'], ['type', 'Creature types', 'Creature type']];

const STEPS = [
  ['Untap step', 'The very first thing in your turn. All your tapped cards stand back up. Nobody can cast anything here.', 'beginning phase'],
  ['Upkeep', 'The second step of your turn, after untapping and before you draw. Many cards say "At the beginning of your upkeep", so check for those here. Players can cast instants.', 'beginning phase upkeep step'],
  ['Draw step', 'You draw one card. Then players can cast instants.', 'beginning phase'],
  ['Main phase 1', 'Play a land and cast creatures and other spells before you attack. The app calls it Main 1.', 'precombat main phase first main'],
  ['Beginning of combat', 'Combat starts, but nobody has attacked yet. The last chance to tap a creature so it can\'t attack.', 'combat phase step'],
  ['Declare attackers', 'You choose which creatures attack, and who each one attacks. Attacking taps them, unless they have vigilance. "Whenever this attacks" happens here.', 'combat phase attack step'],
  ['Declare blockers', 'Each player being attacked chooses which untapped creatures block. After this it\'s too late to block, but players can still cast instants.', 'combat phase block step'],
  ['First strike damage', 'An extra damage step that only happens when a creature in combat has first strike or double strike. They deal damage first, so they can win a fight before the other creature hits back.', 'combat phase'],
  ['Combat damage', 'All attackers and blockers deal damage at the same time, equal to their power. Unblocked attackers hit the player.', 'combat phase damage step'],
  ['End of combat', 'Combat is over. Effects that last "until end of combat" stop.', 'combat phase step'],
  ['Main phase 2', 'A second chance to play a land (if you haven\'t yet) and cast spells, after combat. The app calls it Main 2.', 'postcombat main phase second main'],
  ['End step', '"At the beginning of the end step" happens here. It\'s also the last chance to cast instants before the next player\'s turn.', 'ending phase end of turn'],
  ['Cleanup step', 'If you have more than seven cards in hand, you discard down to seven. Damage on creatures heals, and "until end of turn" effects stop.', 'ending phase discard hand size'],
];
const WORDS = [
  ['Priority', 'Whose chance it is to cast a spell or use an ability right now. Everyone gets a chance before the top of the stack happens.', 'respond pass'],
  ['Poison', 'A player with ten poison counters loses the game, whatever their life total is. Cards with infect or toxic give them. The app shows ☣ next to the player.', 'poisonous infect toxic counters'],
  ['Dies', 'Goes from the battlefield to the graveyard. Being exiled or returned to hand is not dying.', 'death die killed'],
  ['Leaves the battlefield', 'Goes anywhere else from the battlefield: graveyard, exile, hand, library or command zone.', 'ltb'],
  ['Trigger', 'An ability that happens by itself when something occurs. Look for "when", "whenever" or "at".', 'triggered ability etb'],
  ['Activated ability', 'An ability you choose to use by paying a cost. It\'s written as cost, colon, effect, like "{T}: Add {G}."', 'activate'],
  ['Mana value', 'A card\'s total mana cost as one number. A card that costs {2}{G}{G} has mana value 4. Older cards say "converted mana cost".', 'cmc converted mana cost mv'],
  ['Modal', 'A card that says "Choose one" (or more). You pick from its list when you cast it.', 'choose one modes'],
  ['Target', 'If a card says "target", you choose what it affects as you cast it. Hexproof, shroud and ward protect against targeting. Cards without the word "target" get around them.', 'targeting'],
  ['Combat trick', 'Players\' name for an instant that makes a creature stronger in the middle of combat.', 'pump'],
  ['Tutor', 'Players\' name for searching your library for a card you want.', 'search library'],
  ['Mill (deck out)', 'If you have to draw from an empty library, you lose the game. Some decks win this way.', 'decking lose library empty'],
  ['Legend rule', 'You can\'t have two legendary permanents with the same name. If you do, you keep one and the other goes to the graveyard.', 'legendary'],
  ['Monarch', 'The monarch draws an extra card at the end of their turn. Deal combat damage to the monarch with a creature to become the monarch. The app shows ♛.', 'crown'],
  ['Initiative', 'When you take the initiative, and at each of your upkeeps while you have it, you venture into a dungeon called the Undercity. Hit that player with a creature in combat to take it.', 'undercity dungeon'],
  ['Emblem', 'A permanent effect you get, usually from a planeswalker. Nothing can remove it.', 'planeswalker'],
  ['Day and night', 'Some cards change the game to day or night. It turns to night after a turn when its player cast no spells, and back to day after a turn when its player cast two or more.', 'daybound nightbound werewolf'],
  ['City\'s blessing', 'You get it for the rest of the game once you control ten permanents and have a card with ascend.', 'ascend'],
  ['Speed', 'A number from 1 to 4 that "Start your engines!" cards use. It goes up once on each of your turns when an opponent loses life.', 'max speed start your engines'],
  ['Historic', 'Artifacts, legendary cards and Sagas.', ''],
  ['Party', 'Up to one Cleric, one Rogue, one Warrior and one Wizard you control. A full party has all four.', 'full party'],
  ['Outlaw', 'An Assassin, Mercenary, Pirate, Rogue or Warlock.', 'crime outlaws'],
  ['Commit a crime', 'You do this by targeting an opponent, something they control, or a card in their graveyard.', 'crime outlaw'],
  ['Basic land types', 'Plains (white), Island (blue), Swamp (black), Mountain (red) and Forest (green).', 'plains island swamp mountain forest domain'],
  ['Aura', 'An enchantment that attaches to something, such as a creature. If that leaves, the Aura goes to the graveyard.', 'enchant'],
  ['Equipment', 'An artifact you attach to your creature by paying its equip cost. If the creature leaves, the Equipment stays with you.', 'equip weapon'],
  ['Vehicle', 'An artifact that becomes a creature for a turn when you crew it by tapping your creatures.', 'crew'],
  ['Saga', 'An enchantment that tells a story in chapters. It gets a lore counter each turn, and the matching chapter happens. After the last chapter it goes to the graveyard.', 'lore chapter'],
  ['Creature type', 'The word after the dash on a creature, like Elf or Wizard. It does nothing by itself, but other cards look for it, such as "Elves you control get +1/+1".', 'tribal kindred subtype lord'],
  ['Lord', 'Players\' name for a creature that makes your other creatures of its type stronger.', 'tribal kindred'],
  ['Indestructible vs. toughness 0', 'Indestructible stops damage and "destroy". It doesn\'t stop sacrifice, exile, or a creature having 0 toughness.', ''],
];
// v1.199: what players call color combinations. [name, colors, where it's from, how decks in it tend to play, other names]
const COLOR_NAMES = [
  ['White', 'W', '', 'Small creatures that work as a team, life gain, exiling threats and wiping the board. Its lands are Plains.', 'mono-white mono white plains'],
  ['Blue', 'U', '', 'Drawing cards, countering spells, flying and copying things. Its lands are Islands.', 'mono-blue mono blue island'],
  ['Black', 'B', '', 'Killing creatures, using the graveyard, and paying life or sacrificing for power. Its lands are Swamps.', 'mono-black mono black swamp'],
  ['Red', 'R', '', 'Fast attacks, direct damage and a bit of chaos. Its lands are Mountains.', 'mono-red mono red mountain'],
  ['Green', 'G', '', 'Big creatures and extra lands and mana. Its lands are Forests.', 'mono-green mono green forest'],
  ['Azorius', 'WU', 'A guild from Ravnica.', 'Slows everyone down with counterspells, board wipes and flyers.', ''],
  ['Dimir', 'UB', 'A guild from Ravnica.', 'Sneaky: hard-to-block creatures, milling libraries and using opponents\' cards.', ''],
  ['Rakdos', 'BR', 'A guild from Ravnica.', 'Damage, destruction and sacrificing your own creatures for profit.', ''],
  ['Gruul', 'RG', 'A guild from Ravnica.', 'Big creatures that attack early and often.', ''],
  ['Selesnya', 'GW', 'A guild from Ravnica.', 'Lots of creatures and tokens that make each other bigger.', ''],
  ['Orzhov', 'WB', 'A guild from Ravnica.', 'Drains life a little at a time and brings creatures back.', 'silverquill'],
  ['Izzet', 'UR', 'A guild from Ravnica.', 'Casts lots of instants and sorceries, and copies them.', 'prismari'],
  ['Golgari', 'BG', 'A guild from Ravnica.', 'Treats the graveyard as a second hand.', 'witherbloom'],
  ['Boros', 'RW', 'A guild from Ravnica.', 'Attacks with everything, often with Equipment.', 'lorehold'],
  ['Simic', 'GU', 'A guild from Ravnica.', 'Extra lands, card draw and +1/+1 counters.', 'quandrix'],
  ['Bant', 'GWU', 'A shard from Alara.', 'Protects a few strong creatures and builds up value.', 'brokers'],
  ['Esper', 'WUB', 'A shard from Alara.', 'Control, artifacts and removal for every threat.', 'obscura'],
  ['Grixis', 'UBR', 'A shard from Alara.', 'Spells, removal and stealing the best cards.', 'maestros'],
  ['Jund', 'BRG', 'A shard from Alara.', 'Trades cards one for one and sacrifices creatures for more.', 'riveteers'],
  ['Naya', 'RGW', 'A shard from Alara.', 'Goes wide or goes big with creatures.', 'cabaretti'],
  ['Abzan', 'WBG', 'A clan from Tarkir.', 'Tough creatures, +1/+1 counters and the graveyard.', 'indatha'],
  ['Jeskai', 'URW', 'A clan from Tarkir.', 'Mixes quick creatures with lots of noncreature spells.', 'raugrin'],
  ['Sultai', 'BGU', 'A clan from Tarkir.', 'Fills its graveyard and turns that into cards and creatures.', 'zagoth'],
  ['Mardu', 'RWB', 'A clan from Tarkir.', 'Fast attackers backed by plenty of removal.', 'savai'],
  ['Temur', 'GUR', 'A clan from Tarkir.', 'Big creatures and big spells, paid for with extra mana.', 'ketria'],
  ['Yore-Tiller', 'WUBR', 'Every color except green. Named after a Nephilim card.', '', 'four color 4 color artifice non-green'],
  ['Glint-Eye', 'UBRG', 'Every color except white. Named after a Nephilim card.', '', 'four color 4 color chaos non-white'],
  ['Dune-Brood', 'BRGW', 'Every color except blue. Named after a Nephilim card.', '', 'four color 4 color aggression non-blue'],
  ['Ink-Treader', 'RGWU', 'Every color except black. Named after a Nephilim card.', '', 'four color 4 color altruism non-black'],
  ['Witch-Maw', 'GWUB', 'Every color except red. Named after a Nephilim card.', '', 'four color 4 color growth non-red'],
  ['WUBRG', 'WUBRG', 'Say it "woo-berg".', 'It lists the colors in their official order, and it\'s also what players call a deck with all five.', 'five color 5 color five-color rainbow woobrug wooberg all colors'],
];
const COLOR_WORDS = [
  ['Mono-colored', 'Just one color. A mono-red deck only has red and colorless cards.', 'mono monocolored single color'], ['Colorless', 'No color at all, like most artifacts and Eldrazi. {C} is colorless mana. A colorless commander can only have colorless cards in its deck.', 'eldrazi artifact no color'],
  ['Guild', 'A pair of colors, named after the ten guilds of the city of Ravnica, like Azorius {W}{U} or Gruul {R}{G}.', 'guilds two color 2 color pair pairs'], ['Shard (colors)', 'Three colors that are next to each other in {W}{U}{B}{R}{G}, like Esper {W}{U}{B}. The five are Bant, Esper, Grixis, Jund and Naya.', 'shards alara three color 3 color arc'],
  ['Wedge', 'One color plus the two colors across from it, like Mardu {R}{W}{B}. The five are Abzan, Jeskai, Mardu, Sultai and Temur.', 'wedges clan clans tarkir three color 3 color'], ['Allied colors', 'Two colors next to each other in the circle {W}{U}{B}{R}{G}. They are Azorius, Dimir, Rakdos, Gruul and Selesnya.', 'ally allies friendly'],
  ['Enemy colors', 'Two colors across from each other in the circle {W}{U}{B}{R}{G}. They are Orzhov, Izzet, Golgari, Boros and Simic.', 'opposing'],
];
const FULL = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
const ALSO_CALLED = { silverquill: 'Silverquill at Strixhaven', prismari: 'Prismari at Strixhaven', witherbloom: 'Witherbloom at Strixhaven', lorehold: 'Lorehold at Strixhaven', quandrix: 'Quandrix at Strixhaven', brokers: 'the Brokers in New Capenna', obscura: 'the Obscura in New Capenna', maestros: 'the Maestros in New Capenna', riveteers: 'the Riveteers in New Capenna', cabaretti: 'the Cabaretti in New Capenna', indatha: 'Indatha on Ikoria', raugrin: 'Raugrin on Ikoria', zagoth: 'Zagoth on Ikoria', savai: 'Savai on Ikoria', ketria: 'Ketria on Ikoria' };
const orders = (xs) => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));
function colorEntry([n, cols, from, how, a], i) {
  const w = [...cols].map((c) => FULL[c]); const list = w.length === 1 ? '' : ` ${w[0][0].toUpperCase()}${w[0].slice(1)}${w.length > 2 ? `, ${w.slice(1, -1).join(', ')}` : ''} and ${w[w.length - 1]}.`;
  // Any order finds it: "uw", "blue white", "green red white".
  const any = w.length > 1 && w.length < 4 ? orders([...cols]).flatMap((o) => [o.join('').toLowerCase(), o.map((c) => FULL[c]).join(' ')]).join(' / ') : cols.toLowerCase();
  return { n, k: 'color', t: `${[...cols].map((c) => `{${c}}`).join('')}${list}${from ? ` ${from}` : ''}${how ? ` ${how}` : ''}${ALSO_CALLED[a] ? ` Also called ${ALSO_CALLED[a]}.` : ''}`, a: `${a} / ${any}`, cols, ord: i };
}
const TOKENS = [
  ['Treasure', '"{T}, Sacrifice this: Add one mana of any color."', ''], ['Food', '"{2}, {T}, Sacrifice this: You gain 3 life."', ''], ['Clue', '"{2}, Sacrifice this: Draw a card."', 'investigate'],
  ['Blood', '"{1}, {T}, Discard a card, Sacrifice this: Draw a card."', ''], ['Gold', '"Sacrifice this: Add one mana of any color."', ''], ['Map', '"{1}, {T}, Sacrifice this: Target creature you control explores." Only on your turn, when you could cast a sorcery.', 'explore'],
  ['Powerstone', '"{T}: Add {C}." That mana can\'t pay for a nonartifact spell.', ''], ['Junk', '"{T}, Sacrifice this: Exile the top card of your library. You may play that card this turn." Only when you could cast a sorcery.', ''],
  ['Lander', '"{2}, {T}, Sacrifice this: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle."', ''], ['Mutagen', '"{1}, {T}, Sacrifice this: Put a +1/+1 counter on target creature." Only when you could cast a sorcery.', ''],
  ['Vibranium', 'Indestructible, with "{T}: Add {C}." That mana can\'t pay for a nonartifact spell.', ''], ['Incubator', 'Pay {2} to turn it over into a 0/0 Phyrexian artifact creature. It keeps its +1/+1 counters.', 'incubate'],
  ['Shard', 'An enchantment token with "{2}, Sacrifice this: Scry 1, then draw a card."', ''],
].map(([n, t, a]) => [`${n} token`, (n === 'Shard' ? '' : 'An artifact token. ') + t, a]);
const COUNTERS = [
  ['+1/+1 counter', 'Makes a creature one bigger in power and toughness for as long as it stays there.', 'plus one'], ['-1/-1 counter', 'Makes a creature one smaller in power and toughness. At 0 toughness it dies. A +1/+1 and a -1/-1 counter remove each other.', 'minus one'],
  ['Loyalty counter', 'A planeswalker\'s life. Its abilities add or remove them, and damage removes them. At 0 it goes to the graveyard.', 'planeswalker'], ['Stun counter', 'If this card would untap, remove a stun counter instead. So it stays tapped longer.', ''],
  ['Shield counter', 'If this would take damage or be destroyed, remove the shield counter instead.', ''], ['Finality counter', 'If this creature would die, it\'s exiled instead.', ''],
  ['Rad counter', 'At your first main phase, mill that many cards. For each nonland card milled this way, you lose 1 life and one rad counter.', 'radiation'], ['Energy counter', 'Written {E}. You save them up and spend them on cards that ask for energy.', ''],
  ['Experience counter', 'A counter that you, the player, keep. Some commanders get stronger the more you have.', ''], ['Charge counter', 'A plain counter that artifacts use to keep count. What it does is written on the card.', ''],
  ['Time counter', 'Counts down turns, for suspend, vanishing and impending. One comes off each of your turns.', 'suspend vanishing'], ['Lore counter', 'Shows which chapter a Saga is on.', 'saga'],
  ['Oil counter', 'Has no rule of its own. The cards that use it say what it does.', ''], ['Keyword counter', 'Gives the creature that keyword for as long as it stays there, for example a flying counter or a trample counter.', 'flying counter lifelink counter'],
];

// Friendlier words for the keywords that come up most. The rest use the summary in data/keywords.js.
const BETTER = {
  Flying: 'Only creatures with flying or reach can block it.', Reach: 'It can block creatures with flying.', Trample: 'If it deals more damage than its blockers need to die, the rest goes through to the player.',
  Haste: 'It can attack, and use {T} abilities, on the turn it arrives.', Vigilance: 'It doesn\'t tap when it attacks, so it can still block later.', Deathtouch: 'Any damage it deals to a creature is enough to kill it, even 1.',
  Lifelink: 'When it deals damage, you gain that much life.', 'First strike': 'It deals combat damage before creatures without it. If the other creature dies first, it never hits back.', 'Double strike': 'It deals combat damage twice: once first, and once with everyone else.',
  Menace: 'It can only be blocked by two or more creatures.', Hexproof: 'Your opponents can\'t target it with spells or abilities. You still can. "Hexproof from black" only stops black ones.', Shroud: 'Nobody can target it, not even you.', Defender: 'It can\'t attack, but it can block.',
  Indestructible: 'Damage and "destroy" effects can\'t kill it. It can still be sacrificed or exiled, and it still dies at 0 toughness.', Ward: 'When an opponent targets it, they must pay the ward cost, or their spell or ability is countered.', Flash: 'You can cast it any time you could cast an instant, even on another player\'s turn.',
  Scry: 'Look at that many cards from the top of your library. Put any of them on the bottom, and the rest back on top in any order. Scry 2 means two cards.', Surveil: 'Look at that many cards from the top of your library. Put any of them into your graveyard, and the rest back on top in any order.',
  Mill: 'Put that many cards from the top of a library into its owner\'s graveyard.', Proliferate: 'Choose any number of players and permanents that already have counters. Each gets one more of each kind it already has.', Toxic: 'When it deals combat damage to a player, they also get that many poison counters. Ten poison counters and they lose.',
  Infect: 'It hurts creatures with -1/-1 counters, and players with poison counters instead of losing life. Ten poison counters and they lose.', Fight: 'Two creatures each deal damage equal to their power to each other. It isn\'t combat.', Goad: 'Until your next turn, that creature must attack each combat, and must attack someone other than you if it can.',
  Landfall: 'Happens each time a land enters under your control.', Kicker: 'You may pay this extra cost when you cast the spell. If you do, you get a bonus.', Flashback: 'You can cast it from your graveyard for its flashback cost. Then it\'s exiled.', Cycling: 'Pay the cost and discard this card from your hand to draw a card. Some kinds, such as "forestcycling", search for a land instead.',
  Equip: 'Pay the cost to attach this Equipment to a creature you control. Only on your turn, when you could cast a sorcery.', Convoke: 'You can tap your creatures to help pay for it. Each one pays for {1} or for one mana of its color.', Cascade: 'When you cast it, turn over cards from your library until you find a cheaper card that isn\'t a land. You may cast that card for free.',
  Changeling: 'It is every creature type at once: an Elf, a Dragon, a Goblin and all the others.', Exploit: 'When it enters, you may sacrifice a creature. If you do, you get a bonus.', Partner: 'You can have two commanders if both have partner. "Partner with" names the one it goes with.', Protection: 'Nothing of that kind can damage it, block it, target it, or be attached to it. For example, "protection from red".',
  Regenerate: 'The next time it would be destroyed this turn, it stays. It becomes tapped, leaves combat and heals instead.', Prowess: 'Whenever you cast a spell that isn\'t a creature, it gets +1/+1 until end of turn.', Exalted: 'When one of your creatures attacks alone, it gets +1/+1 for each exalted you have.', Annihilator: 'When it attacks, the player being attacked must sacrifice that many permanents.',
  Storm: 'When you cast it, you copy it once for each other spell already cast this turn.', Affinity: 'It costs {1} less for each of the named things you control, for example artifacts.', Persist: 'When it dies without a -1/-1 counter, it comes back with one.', Undying: 'When it dies without a +1/+1 counter, it comes back with one.', Dredge: 'When you would draw a card, you may mill that many cards and take this card back from your graveyard instead.',
  Transmute: 'Discard it and pay the cost to search your library for a card with the same mana value. Only when you could cast a sorcery.', Transfigure: 'Pay the cost and sacrifice it to search your library for a creature with the same mana value and put it onto the battlefield.', Investigate: 'Create a Clue: an artifact token with "{2}, Sacrifice this: Draw a card."', Explore: 'Turn over the top card of your library. A land goes to your hand. If it isn\'t a land, the creature gets a +1/+1 counter, and you may put the card into your graveyard.',
  Disappear: 'Gives a bonus if a permanent you controlled left the battlefield this turn.', 'Parade!': 'The ability on Starlight Spectacular. At combat you line up your creatures, and each one gets +1/+1 for every creature in front of it.', Prepare: 'While a creature is prepared, you may cast a copy of the spell printed on its card. Then it\'s no longer prepared.',
};
const EXTRA = { Scry: 'look top library', Mill: 'graveyard library', Partner: 'partner with two commanders', Morph: 'megamorph face down', Kicker: 'multikicker', Cycling: 'typecycling landcycling forestcycling islandcycling swampcycling mountaincycling plainscycling', Landwalk: 'islandwalk swampwalk forestwalk mountainwalk plainswalk', Exile: 'remove', Sacrifice: 'sac', Counter: 'counterspell', 'Umbra armor': 'totem armor', 'Venture into the dungeon': 'dungeon', 'Daybound and Nightbound': 'day night' };

// What a creature type is usually about. Everything here is a tendency, not a rule. Types without a line still get their numbers.
const ABOUT = {
  Human: 'Ordinary people of every job. The most common type in Magic.', Elf: 'Forest people who make lots of mana and fill the board.', Goblin: 'Small, cheap and reckless. They attack in crowds.', Zombie: 'The undead. They come back from the graveyard and arrive in hordes.', Vampire: 'Drain life from opponents and give it to you.', Dragon: 'Huge flyers, expensive and hard to stop.', Angel: 'Strong flyers that protect you and gain life.', Demon: 'Very powerful, but they often ask a price.', Wizard: 'Reward you for casting spells, and often draw cards.', Warrior: 'Fighters that like to attack.', Soldier: 'Small troops that work together.', Knight: 'Trained fighters, often with first strike.', Merfolk: 'Sea people. They draw cards, slip past blockers and make each other bigger.', Sliver: 'Every Sliver shares its ability with the others, so each new one makes them all better.', Dinosaur: 'Big creatures that hit hard. Many get a bonus when they\'re damaged.', Elemental: 'Living fire, water, earth or air. Some of the most varied creatures.', Spirit: 'Ghosts. Many fly and are hard to pin down.', Beast: 'Wild animals of all shapes, usually big for their cost.', Cleric: 'Priests that heal and gain life.', Rogue: 'Thieves that sneak past blockers and steal or mill cards.', Druid: 'Nature mages. Many tap for mana.', Shaman: 'Wild spellcasters of nature and fire.', Bird: 'Small flyers.', Cat: 'From house cats to lions. They often come in numbers and use Equipment.', Dog: 'Loyal attackers that help each other.', Wolf: 'Hunt in packs, and team up with Werewolves.', Werewolf: 'People by day, monsters by night. Many turn over to a stronger side.', Artificer: 'Builders who make artifacts, or use them.', Construct: 'Built machines. Often colorless.', Golem: 'Big artifact creatures.', Myr: 'Small metal creatures. Many make mana.', Thopter: 'Tiny flying machines. Mostly seen as tokens.', Servo: 'Tiny machines. Only seen as tokens.', Robot: 'Machines, many from the worlds that visit Magic.', Phyrexian: 'Part flesh, part machine. Many use poison.', Eldrazi: 'Giant, mostly colorless horrors from between worlds.', Horror: 'Nightmares. Many make players discard or come at a cost.', Hydra: 'Many-headed monsters. Often as big as the mana you spend (X).', Giant: 'Large and strong.', Minotaur: 'Bull-headed fighters that charge.', Pirate: 'Raiders that love Treasure and attacking.', Ninja: 'Swap in for an unblocked attacker with ninjutsu, then reward you for the hit.', Samurai: 'Honorable swordfighters. Many like attacking alone.', Monk: 'Fighters that get stronger as you cast spells.', Warlock: 'Dark spellcasters.', Assassin: 'Kill creatures, or punish the player they hit.', Archer: 'Shoot flyers, or have reach.', Scout: 'Explorers that find lands.', Faerie: 'Tiny flying tricksters, often with flash.', Treefolk: 'Walking trees with high toughness.', Spider: 'Block flyers with reach.', Snake: 'Often have deathtouch or poison.', Rat: 'Weak alone, strong in swarms.', Squirrel: 'Small tokens in huge numbers.', Insect: 'Small, and quick to multiply.', Bat: 'Small flyers that often drain life.', Bear: 'Sturdy creatures. Players call any 2/2 for two mana a "bear".', Elephant: 'Big and sturdy.', Frog: 'Swamp and pond creatures that like lands and jumping past blockers.', Rabbit: 'Multiply quickly and win with numbers.', Mouse: 'Small and brave. They like being targeted by your own spells.', Raccoon: 'Grow when you spend a lot of mana in one turn.', Otter: 'Playful spell lovers.', Lizard: 'Quick attackers.', Fox: 'Clever and protective.', Turtle: 'Slow, with high toughness.', Crab: 'Good blockers.', Fish: 'Sea creatures.', Octopus: 'Sea creatures with many arms.', Kraken: 'Enormous sea monsters.', Leviathan: 'Among the largest sea monsters.', Serpent: 'Big sea snakes.', Whale: 'Huge sea creatures.', Shark: 'Sea hunters.', Dwarf: 'Smiths who like artifacts, Equipment and Vehicles.', Orc: 'Brutal raiders.', Ogre: 'Big brutes.', Troll: 'Hard to kill. Many regenerate.', Cyclops: 'One-eyed giants.', Halfling: 'Small folk who love Food.', Kithkin: 'Small folk who fight as a group.', Kor: 'Climbers and Equipment users.', Vedalken: 'Clever inventors who like artifacts.', Gnome: 'Tiny inventors.', Skeleton: 'Keep coming back from the graveyard.', Shade: 'Pay black mana to make them bigger.', Specter: 'Flyers that make the player they hit discard.', Imp: 'Small, nasty flyers.', Devil: 'Mean little creatures that often deal damage when they die.', Gargoyle: 'Stone flyers.', Griffin: 'Flyers, half eagle and half lion.', Pegasus: 'Winged horses.', Unicorn: 'Gentle horses that heal.', Horse: 'Fast, and help others attack.', Mount: 'Saddle it with your creatures for a bonus when it attacks.', Phoenix: 'Fiery birds that return from the graveyard.', Drake: 'Smaller cousins of Dragons that fly.', Sphinx: 'Wise flyers that draw cards.', Djinn: 'Powerful magical beings.', Efreet: 'Fiery magical beings.', Wurm: 'Giant burrowing monsters. Big power and toughness.', Ooze: 'Slimes that grow with counters or split into copies.', Plant: 'Mostly small, and good at blocking or helping with lands.', Fungus: 'Slowly grow Saprolings.', Saproling: 'Small plant creatures. Mostly seen as tokens, and often sacrificed.', Dryad: 'Forest spirits.', Satyr: 'Party lovers of the woods.', Centaur: 'Half horse, half person.', God: 'Very hard to remove. Many are indestructible or come back.', Avatar: 'A living form of an idea or a power. Often huge.', Incarnation: 'A feeling or force come alive.', Nightmare: 'Bad dreams. Many remove cards while they stay.', Illusion: 'Not quite real. Some vanish when targeted.', Shapeshifter: 'Copy other creatures, or count as every type.', Wall: 'Block well. Most can\'t attack (defender).', Ally: 'Adventurers that get better each time another Ally arrives.', Rebel: 'Fighters who recruit more Rebels.', Mercenary: 'Hired fighters. The usual token gives another creature +1/+0.', Bard: 'Storytellers and musicians who inspire the others.', Berserker: 'Attack hard and care little about defense.', Barbarian: 'Wild fighters.', Ranger: 'Hunters who help with lands and creatures.', Advisor: 'Helpers and schemers. They work for you from the back row.', Noble: 'Rulers. They strengthen or use the people around them.', Citizen: 'Townspeople. Small, and often tokens.', Peasant: 'Simple folk. Small and cheap.', Detective: 'Solve mysteries with Clues.', Pilot: 'Help crew Vehicles.', Doctor: 'The Doctor from Doctor Who, and others. Pairs with a "Doctor\'s companion".', Hero: 'Champions, many from other worlds.', Villain: 'The bad guys, many from other worlds.', Mutant: 'Changed creatures. Many use +1/+1 counters.', Praetor: 'The leaders of the Phyrexians. They help you and hurt your opponents.', Elder: 'Very old and very powerful, such as the Elder Dragons.', Scarecrow: 'Artifact creatures made of odds and ends.', Hellion: 'Fire-breathing monsters from underground.', Kavu: 'Large lizard-like beasts.', Ape: 'Strong jungle creatures.', Boar: 'Charge straight in.', Rhino: 'Tough, and often trample.', Lhurgoyf: 'Its size depends on what is in the graveyards.', Atog: 'Eats your other cards to grow for a turn.', Homunculus: 'Small creatures made by magic.', Egg: 'Hatches into something else.', Juggernaut: 'Must attack, and is hard to block.', Gorgon: 'Turns others to stone: deathtouch and removal.', Siren: 'Lures and misleads creatures.', Harpy: 'Nasty flyers.', Archon: 'Judges that fly and set rules for everyone.', Thrull: 'Made to be sacrificed.', Pest: 'Small creatures. The usual token gives you 1 life when it dies.', Moonfolk: 'Return your own lands to your hand to pay for abilities.', Dauthi: 'Shadow creatures: only other shadow creatures can block them.', Soltari: 'Shadow creatures: only other shadow creatures can block them.', Thalakos: 'Shadow creatures: only other shadow creatures can block them.', Licid: 'Can turn into an Aura and attach to a creature.', Spike: 'Moves its +1/+1 counters to other creatures.',
};
// Types you only meet as tokens, so no card has them printed.
const TOKEN_TYPES = [['Army', 'Made by amass. You have one Army that keeps growing with +1/+1 counters.'], ['Servo', ABOUT.Servo], ['Scion', 'Small Eldrazi. The usual token can be sacrificed for {C}.'], ['Tentacle', 'Sea monster arms.'], ['Splinter', 'Small artifact creature tokens.'], ['Reflection', 'Copies of something else.'], ['Sculpture', 'Artifact creature tokens.']];

const COLOR = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };
const about = (n) => (n >= 100 ? Math.round(n / 10) * 10 : n);
const IRREGULAR = { Elf: 'elves', Dwarf: 'dwarves', Wolf: 'wolves', Werewolf: 'werewolves', Mouse: 'mice', Ox: 'oxen', Fungus: 'fungi', Octopus: 'octopi', Ally: 'allies', Army: 'armies', Faerie: 'fairy fairies', Homunculus: 'homunculi', Thief: 'thieves', Dinosaur: 'dino dinos', Bird: 'birds', Fish: 'fishes', Sphinx: 'sphinxes', Harpy: 'harpies', Mercenary: 'mercenaries', Pegasus: 'pegasi' };
function typeText(name, n, cols) {
  const mostly = cols ? `, mostly ${[...cols].map((c) => COLOR[c]).join(' and ')}` : ', in all kinds of colors';
  return `${ABOUT[name] ? ABOUT[name] + ' ' : ''}${n === 1 ? 'Only 1 card has this type.' : n < 10 ? `Only ${n} cards have this type.` : `About ${about(n).toLocaleString('en-US')} cards${mostly}.`}`;
}
const GUIDE_EXTRA = { Enters: 'etb enters the battlefield', Colors: 'colours color', Graveyard: 'gy discard pile', 'Board wipe': 'wrath sweeper', 'The stack': 'respond', 'Color identity': 'colour identity', Library: 'deck', Battlefield: 'board table', Permanent: 'nonland' };
// The Guide's "Words you'll see" is already a glossary: read it, so there's only one copy to keep up to date.
function guideWords() {
  const html = GUIDE.find((g) => g.id === 'words')?.html || '';
  return [...html.matchAll(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map(([, n, t]) => ({ n: n.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&'), k: 'word', t, html: true, a: GUIDE_EXTRA[n] || '' }));
}

let CACHE = null;
export function dictionary() {
  if (CACHE) return CACHE;
  const out = []; const have = new Set();
  const add = (e) => { const key = e.n.toLowerCase(); if (have.has(key)) return; have.add(key); out.push(e); };
  const row = (k) => ([n, t, a]) => add({ n, k, t, a: a || '' });
  STEPS.forEach(row('step')); COLOR_NAMES.forEach((c, i) => add(colorEntry(c, i))); COLOR_WORDS.forEach(([n, t, a], i) => add({ n, k: 'color', t, a, ord: 100 + i })); WORDS.forEach(row('word')); COUNTERS.forEach(row('counter')); TOKENS.forEach(row('token'));
  for (const x of KEYWORDS) add({ n: x.n, k: 'keyword', t: BETTER[x.n] || x.s + (/\bN\b/.test(x.s) ? ' (N is the number written on the card.)' : ''), a: EXTRA[x.n] || '' });
  guideWords().forEach(add);
  // A creature type can share its name with a keyword (none do today), so it would get its own "(creature type)" name.
  for (const [n, c, cols] of CREATURE_TYPES) add({ n: have.has(n.toLowerCase()) ? `${n} (creature type)` : n, k: 'type', t: typeText(n, c, cols), a: IRREGULAR[n] || '' });
  for (const [n, t] of TOKEN_TYPES) add({ n, k: 'type', t: `${t} Only seen as tokens.`.replace('Only seen as tokens. Only seen as tokens.', 'Only seen as tokens.'), a: IRREGULAR[n] || '' });
  for (const o of OFFICIAL) { const n = String(o).replace(/-lord$/, ' lord').replace(/(^|[ -])[a-z]/g, (m) => m.toUpperCase()); add({ n, k: 'type', t: 'A rare creature type, mostly seen on tokens.', a: '' }); }
  for (const e of out) { e.key = norm(e.n); e.alt = norm(e.a); e.body = norm(String(e.t).replace(/<[^>]+>/g, ' ')); }
  const steps = out.filter((e) => e.k === 'step'); out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)); out.forEach((e, i) => { if (e.k === 'step') out[i] = steps.shift(); }); // A to Z, with the turn steps in turn order
  return (CACHE = out);
}
export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/[^a-z0-9+/' -]/g, ' ').replace(/\s+/g, ' ').trim();

// How many letters are different, but gives up above `max`.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[b.length];
}
// Best match first: the name itself, names that start with it, other names, extra words, then the text.
// "goblins" and "scry 2" also find Goblin and Scry. `near` is true when only a close spelling was found.
export function searchDictionary(q, { kind = null, list = dictionary() } = {}) {
  const pool = kind ? list.filter((e) => e.k === kind) : list; const s = norm(q);
  if (!s) return { hits: kind === 'color' ? [...pool].sort((a, b) => a.ord - b.ord) : pool, near: false }; // colors: one, two, three, four, five
  const forms = [...new Set([s, s.replace(/ (\d+|x)$/, ''), s.replace(/s$/, ''), s.replace(/es$/, '')])].filter(Boolean); const words = s.split(' ');
  const score = (e) => {
    const names = e.key.split(/[ /-]/); const alts = e.alt.split(' ');
    if (e.key === s) return -1; // the very same words, before "scry 2" finding Scry
    if (forms.includes(e.key)) return 0;
    if (forms.some((f) => e.alt && alts.includes(f)) || (e.alt && s.includes(' ') && e.alt.includes(s))) return 1 + (e.cols ? e.cols.length / 10 : 0); // "black red" is Rakdos before Grixis
    if (e.key.startsWith(s)) return 2;
    if (names.some((w) => w.startsWith(s) || forms.includes(w))) return 3;
    if (e.key.includes(s)) return 4;
    if (s.length > 2 && words.every((w) => e.key.includes(w) || e.alt.includes(w) || e.body.split(/[^a-z0-9+']+/).some((b) => b.startsWith(w)))) return 5;
    return 9;
  };
  const hits = pool.map((e) => [score(e), e]).filter(([n]) => n < 9).sort((a, b) => a[0] - b[0]).map(([, e]) => e); // sort keeps A–Z inside each group
  if (hits.length || s.length < 4) return { hits, near: false };
  const max = s.length > 6 ? 2 : 1;
  // Half a point more when only one word of a longer name is close, so "upkep" is Upkeep before Cumulative upkeep.
  const near = pool.map((e) => [Math.min(distance(s, e.key, max), ...e.key.split(' ').map((w) => distance(s, w, max) + 0.5)), e]).filter(([n]) => n <= max + 0.5).sort((a, b) => a[0] - b[0]).map(([, e]) => e);
  return { hits: near, near: near.length > 0 };
}

// ---------- finding dictionary words in a card's text (v1.191, rebuilt in v1.192) ----------
// Words so common that they'd be on every card are left out.
const COMMON = new Set(['activate', 'attach', 'cast', 'counter', 'create', 'destroy', 'discard', 'double', 'triple', 'exchange', 'exile', 'play', 'reveal', 'sacrifice', 'search', 'shuffle', 'tap and untap', 'transform', 'convert']);
const SCAN_WORDS = new Set(['monarch', 'initiative', 'emblem', 'historic', "city's blessing", 'mana value', 'outlaw', 'commit a crime', 'legend rule']);
const SCAN_STEPS = new Set(['upkeep', 'untap step', 'draw step', 'end step', 'end of combat']);
const NO_ENDING = new Set(['enchant', 'equip']); // "enchanted creature" isn't the word Enchant
// Other spellings on cards → the entry's name.
const ALSO = { 'poison counter': 'Poison', '{e}': 'Energy counter', megamorph: 'Morph', multikicker: 'Kicker', 'totem armor': 'Umbra armor', daybound: 'Daybound and Nightbound', nightbound: 'Daybound and Nightbound', scries: 'Scry', scried: 'Scry', 'rad counter': 'Rad counter' };
for (const l of ['island', 'swamp', 'forest', 'mountain', 'plains', 'desert']) ALSO[l + 'walk'] = 'Landwalk';
for (const l of ['island', 'swamp', 'forest', 'mountain', 'plains', 'land', 'basic land', 'wizard', 'sliver', 'artifact land']) ALSO[l + 'cycling'] = 'Cycling';
let SCAN = null;
const rx = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
function scanner() {
  if (SCAN) return SCAN;
  const by = new Map(dictionary().map((e) => [e.n.toLowerCase(), e])); const map = new Map(); const parts = [];
  const put = (word, e, ending = true) => { if (!e || map.has(word)) return; map.set(word, e); parts.push([word, ending]); };
  for (const e of dictionary()) {
    const n = e.n.toLowerCase();
    if (e.k === 'token' || e.k === 'counter' || (e.k === 'keyword' && !COMMON.has(n)) || (e.k === 'word' && SCAN_WORDS.has(n)) || (e.k === 'step' && SCAN_STEPS.has(n))) put(n, e, !NO_ENDING.has(n));
  }
  for (const [w, n] of Object.entries(ALSO)) put(w, by.get(n.toLowerCase()));
  // Longest first, so "manifest dread" wins over "manifest" and "cumulative upkeep" over "upkeep".
  parts.sort((a, b) => b[0].length - a[0].length);
  SCAN = { map, re: new RegExp(`(?<![a-z'-])(?:${parts.map(([w, end], i) => `(${rx(w)})${end && /[a-z]$/.test(w) ? '(?:s|es|ed|d|ing)?' : ''}`).join('|')})(?![a-z])`, 'gi') };
  return SCAN;
}
// A card's own name in its text isn't a keyword (Comet Storm, Keldon Champion): blank it out, keeping every position.
function hideNames(text, name) {
  let out = text; const names = String(name || '').split(' // ').flatMap((n) => [n, n.split(',')[0]]).filter((n) => n.length > 2).sort((a, b) => b.length - a.length);
  for (const n of new Set(names)) out = out.replace(new RegExp(`(?<![A-Za-z])${rx(n)}(?![A-Za-z])`, 'g'), (m, at) => (dictionary() && SAME.has(n.toLowerCase()) && /^[\s—{(,.]/.test(text.slice(at + m.length) || ' ') && (at === 0 || text[at - 1] === '\n') ? m : '\u0000'.repeat(m.length)));
  return out;
}
const SAME = new Set(KEYWORDS.map((k) => k.n.toLowerCase())); // a card called "Vigilance" can still have the keyword at the start of a line
// Every dictionary word in a text, in order: [{ at, len, e }].
export function findWords(text, name = '') {
  const src = String(text || ''); const s = hideNames(src, name); const { map, re } = scanner(); const out = [];
  for (const m of s.matchAll(re)) {
    const word = m.slice(1).find((x) => x != null); const e = map.get(word.toLowerCase()); if (!e) continue;
    // "Storm Fleet" or "Exalted Flamer": a capital followed by another capital is part of a name ("Amass Zombies" is not).
    const next = s.slice(m.index + m[0].length); if (e.k === 'keyword' && /^[A-Z]/.test(m[0]) && (/^ [A-Z][a-z]/.test(next) || /[A-Z][a-z]+ $/.test(s.slice(0, m.index))) && !/^(Amass|Behold|Empower)/.test(m[0])) continue;
    out.push({ at: m.index, len: m[0].length, e });
  }
  return out;
}
// The entries for one card: words in its text first, in reading order, then what's on its type line. No repeats.
export function wordsOnCard({ text, name = '', subtypes = [] }) {
  const out = new Set(findWords(text, name).map((w) => w.e)); const by = typeEntries();
  for (const t of subtypes) { const e = by.get(norm(t)); if (e) out.add(e); }
  return [...out];
}
let TYPES = null;
function typeEntries() { return (TYPES ||= new Map(dictionary().filter((e) => e.k === 'type' || ['Aura', 'Equipment', 'Vehicle', 'Saga'].includes(e.n)).map((e) => [e.key.replace(' (creature type)', ''), e]))); }
// The words on several cards ({ text, name, subtypes }), A to Z, for "In this game".
export function wordsOn(cards) { const all = new Set(cards.flatMap(wordsOnCard)); return dictionary().filter((e) => all.has(e)); }
