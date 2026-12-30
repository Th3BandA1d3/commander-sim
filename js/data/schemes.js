// Archenemy mode: the starter scheme deck (21 different schemes, one of each). Data only, the rules live in js/archenemy.js.
// Each scheme's text is its Oracle text as kept in Forge's card scripts (Card-Forge/forge on GitHub), copied Dec 30, 2026; Scryfall wasn't
// reachable from the build machine to double-check: check it against Scryfall before full release. Only schemes whose every line the app's
// card reader understands are here (tests/archenemy.mjs checks that). No ongoing schemes yet. `short` is the line on the board strip.
// Left out for now: Behold the Power of Destruction, Time Bends to My Will, Tooth, Claw, and Tail, You Are Unworthy of Mercy (too harsh 1-vs-1),
// Choose Your Demise (needs a pile-picking screen), Perhaps You've Met My Cohort (most decks have no planeswalker), Your Fate Is Thrice Sealed (reads wrong).
export const SCHEMES = [
  { id: "a-reckoning-approaches", name: "A Reckoning Approaches", short: "Look at the top six: a creature from them onto the battlefield", text: "When you set this scheme in motion, look at the top six cards of your library. You may put a creature card from among them onto the battlefield. Put the rest on the bottom of your library in any order." },
  { id: "all-shall-smolder-in-my-wake", name: "All Shall Smolder in My Wake", short: "Destroy up to one artifact, one enchantment and one nonbasic land", text: "When you set this scheme in motion, destroy up to one target artifact, up to one target enchantment, and up to one target nonbasic land." },
  { id: "behold-my-grandeur", name: "Behold My Grandeur", short: "Add {U}{B}{R}; with six lands, find a card of mana value 6+", text: "When you set this scheme in motion, add {U}{B}{R}.\nWhen you set this scheme in motion, if you control six or more lands, you may search your library for a card with mana value 6 or greater, reveal it, put it into your hand, then shuffle." },
  { id: "delight-in-the-hunt", name: "Delight in the Hunt", short: "A 3/3 Horror; prevent all damage to your creatures this turn", text: "When you set this scheme in motion, create a 3/3 black Horror creature token and prevent all damage that would be dealt to creatures you control this turn." },
  { id: "drench-the-soil-in-their-blood", name: "Drench the Soil in Their Blood", short: "An extra combat and main phase; your creatures get vigilance", text: "When you set this scheme in motion, after this main phase, there is an additional combat phase followed by an additional main phase. Creatures you control gain vigilance until end of turn." },
  { id: "evil-comes-to-fruition", name: "Evil Comes to Fruition", short: "Seven 0/1 Plants, or seven 3/3 Elementals with ten lands", text: "When you set this scheme in motion, create seven 0/1 green Plant creature tokens. If you control ten or more lands, create seven 3/3 green Elemental creature tokens instead." },
  { id: "i-delight-in-your-convulsions", name: "I Delight in Your Convulsions", short: "Each opponent loses 3 life; you gain that much", text: "When you set this scheme in motion, each opponent loses 3 life. You gain life equal to the life lost this way." },
  { id: "ignite-the-cloneforge", name: "Ignite the Cloneforge!", short: "A token copy of an opponent's permanent", text: "When you set this scheme in motion, create a token that's a copy of target permanent an opponent controls." },
  { id: "know-naught-but-fire", name: "Know Naught but Fire", short: "Damage to each opponent equal to the cards in their hand", text: "When you set this scheme in motion, it deals damage to each opponent equal to the number of cards in that player's hand." },
  { id: "look-skyward-and-despair", name: "Look Skyward and Despair", short: "A 5/5 flying Dragon", text: "When you set this scheme in motion, create a 5/5 red Dragon creature token with flying." },
  { id: "make-yourself-useful", name: "Make Yourself Useful", short: "Destroy an opponent's creature; gain life equal to its toughness", text: "When you set this scheme in motion, destroy target creature an opponent controls. If a creature is destroyed this way, you gain life equal to its toughness." },
  { id: "my-genius-knows-no-bounds", name: "My Genius Knows No Bounds", short: "You may pay {X}: gain X life and draw X cards", text: "When you set this scheme in motion, you may pay {X}. If you do, you gain X life and draw X cards." },
  { id: "realms-befitting-my-majesty", name: "Realms Befitting My Majesty", short: "Two basic lands onto the battlefield tapped", text: "When you set this scheme in motion, search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle." },
  { id: "roots-of-all-evil", name: "Roots of All Evil", short: "Five 1/1 Saprolings", text: "When you set this scheme in motion, create five 1/1 green Saproling creature tokens." },
  { id: "rot-like-the-scum-you-are", name: "Rot Like the Scum You Are", short: "A 2/2 Ooze, +1/+1 counter for each land your opponents control", text: "When you set this scheme in motion, create a 2/2 green Ooze creature token, then put a number of +1/+1 counters on it equal to the number of lands your opponents control." },
  { id: "the-iron-guardian-stirs", name: "The Iron Guardian Stirs", short: "A 4/6 Golem artifact creature", text: "When you set this scheme in motion, create a 4/6 colorless Golem artifact creature token." },
  { id: "the-pieces-are-coming-together", name: "The Pieces Are Coming Together", short: "Draw two; artifact spells cost {2} less this turn", text: "When you set this scheme in motion, draw two cards. Artifact spells you cast this turn cost {2} less to cast." },
  { id: "there-is-no-refuge", name: "There Is No Refuge", short: "3 damage to up to one creature, then a 3/3 Horror", text: "When you set this scheme in motion, it deals 3 damage to up to one target creature. Create a 3/3 black Horror creature token." },
  { id: "this-world-belongs-to-me", name: "This World Belongs to Me", short: "Draw two; play an extra land this turn", text: "When you set this scheme in motion, draw two cards. You may play an additional land this turn." },
  { id: "whats-yours-is-now-mine", name: "What's Yours Is Now Mine", short: "Take an opponent's creature for good and untap it", text: "When you set this scheme in motion, gain control of target creature an opponent controls and untap it." },
  { id: "your-will-is-not-your-own", name: "Your Will Is Not Your Own", short: "Take an opponent's creature this turn: untapped, +3/+3, trample, haste", text: "When you set this scheme in motion, gain control of target creature an opponent controls until end of turn. Untap that creature. It gets +3/+3 and gains trample and haste until end of turn." },
];
const BY_ID = new Map(SCHEMES.map((s) => [s.id, s]));
export const schemeById = (id) => BY_ID.get(id) || null;

// The rules, in plain words, for the scheme sheet (Comprehensive Rules 904).
export const ARCHENEMY_RULES = [
  'One player is the archenemy and takes the first turn.',
  'Right after the archenemy\'s first main phase begins, every turn, the top scheme turns over and is set in motion: its ability happens. This doesn\'t use the stack, but its ability can be answered like any other.',
  'A scheme goes to the bottom of the scheme deck once it\'s used. The scheme deck is shuffled once, at the start of the game.',
  'Win as usual: bring the other player to 0 life (or any other way to win).',
];
