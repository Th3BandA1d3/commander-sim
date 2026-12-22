// Custom cards (v1.67; Zordon Power Rangers v1.136): cards that exist only in Commander Realms, for one named player.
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
  // Zordon Power Rangers (v1.136): owner TheBandAide, no art yet (previews show a text card).
  {"object": "card", "id": "custom-zordon-zordon", "oracle_id": "custom:zordon-zordon", "name": "Zordon, Mentor of Eltar", "layout": "normal", "mana_cost": "{W}{U}{B}{R}{G}", "cmc": 5, "type_line": "Legendary Creature — Advisor", "power": "0", "toughness": "4", "oracle_text": "Whenever a Ranger you control enters, scry 2.\n{T}: Target Ranger or Zord you control gains indestructible until end of turn.\n{2}{G}{W}{U}: Search your library for a Ranger or Zord card, reveal it, put it into your hand, then shuffle.", "colors": ["W", "U", "B", "R", "G"], "color_identity": ["W", "U", "B", "R", "G"], "keywords": ["Scry"], "commanderOnly": true, "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "1", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-jason", "oracle_id": "custom:zordon-jason", "name": "Jason Lee Scott // Red Ranger", "layout": "transform", "mana_cost": "{1}{R}{W}", "cmc": 3, "type_line": "Legendary Creature — Human Ranger // Legendary Creature — Human Ranger Warrior", "colors": ["R", "W"], "color_identity": ["R", "W"], "keywords": ["Vigilance", "Haste"], "card_faces": [{"name": "Jason Lee Scott", "mana_cost": "{1}{R}{W}", "type_line": "Legendary Creature — Human Ranger", "oracle_text": "{T}: Add {R}.\n{2}{R}{W}: Transform this creature.", "power": "2", "toughness": "2", "colors": ["R", "W"]}, {"name": "Red Ranger", "mana_cost": "", "type_line": "Legendary Creature — Human Ranger Warrior", "oracle_text": "Vigilance, haste\nWhenever this creature attacks, it gets +2/+0 until end of turn.", "power": "3", "toughness": "3", "colors": ["R", "W"]}], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "2", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-zack", "oracle_id": "custom:zordon-zack", "name": "Zack Taylor // Black Ranger", "layout": "transform", "mana_cost": "{2}{B}", "cmc": 3, "type_line": "Legendary Creature — Human Ranger // Legendary Creature — Human Ranger Warrior", "colors": ["B"], "color_identity": ["B"], "keywords": ["Menace"], "card_faces": [{"name": "Zack Taylor", "mana_cost": "{2}{B}", "type_line": "Legendary Creature — Human Ranger", "oracle_text": "{T}: Add {B}.\n{3}{B}: Transform this creature.", "power": "2", "toughness": "2", "colors": ["B"]}, {"name": "Black Ranger", "mana_cost": "", "type_line": "Legendary Creature — Human Ranger Warrior", "oracle_text": "Menace\nWhenever this creature attacks, target creature defending player controls gets -2/-2 until end of turn.", "power": "3", "toughness": "3", "colors": ["B"]}], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "3", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-billy", "oracle_id": "custom:zordon-billy", "name": "Billy Cranston // Blue Ranger", "layout": "transform", "mana_cost": "{2}{U}", "cmc": 3, "type_line": "Legendary Creature — Human Ranger // Legendary Creature — Human Ranger Artificer", "colors": ["U"], "color_identity": ["U"], "keywords": [], "card_faces": [{"name": "Billy Cranston", "mana_cost": "{2}{U}", "type_line": "Legendary Creature — Human Ranger", "oracle_text": "{T}: Add {U}.\n{3}{U}: Transform this creature.", "power": "1", "toughness": "3", "colors": ["U"]}, {"name": "Blue Ranger", "mana_cost": "", "type_line": "Legendary Creature — Human Ranger Artificer", "oracle_text": "Zord spells you cast cost {1} less to cast.\nWhenever this creature attacks, draw a card, then discard a card.", "power": "2", "toughness": "4", "colors": ["U"]}], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "4", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-trini", "oracle_id": "custom:zordon-trini", "name": "Trini Kwan // Yellow Ranger", "layout": "transform", "mana_cost": "{2}{G}", "cmc": 3, "type_line": "Legendary Creature — Human Ranger // Legendary Creature — Human Ranger Monk", "colors": ["G"], "color_identity": ["G"], "keywords": ["Trample"], "card_faces": [{"name": "Trini Kwan", "mana_cost": "{2}{G}", "type_line": "Legendary Creature — Human Ranger", "oracle_text": "{T}: Add {G}.\n{3}{G}: Transform this creature.", "power": "2", "toughness": "2", "colors": ["G"]}, {"name": "Yellow Ranger", "mana_cost": "", "type_line": "Legendary Creature — Human Ranger Monk", "oracle_text": "Trample\nWhenever this creature attacks, put a +1/+1 counter on each other attacking Ranger.", "power": "3", "toughness": "3", "colors": ["G"]}], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "5", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-kimberly", "oracle_id": "custom:zordon-kimberly", "name": "Kimberly Hart // Pink Ranger", "layout": "transform", "mana_cost": "{2}{W}", "cmc": 3, "type_line": "Legendary Creature — Human Ranger // Legendary Creature — Human Ranger Archer", "colors": ["W"], "color_identity": ["W"], "keywords": ["Flying"], "card_faces": [{"name": "Kimberly Hart", "mana_cost": "{2}{W}", "type_line": "Legendary Creature — Human Ranger", "oracle_text": "{T}: Add {W}.\n{3}{W}: Transform this creature.", "power": "2", "toughness": "2", "colors": ["W"]}, {"name": "Pink Ranger", "mana_cost": "", "type_line": "Legendary Creature — Human Ranger Archer", "oracle_text": "Flying\n{T}: This creature deals 2 damage to target attacking or blocking creature.", "power": "2", "toughness": "3", "colors": ["W"]}], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "6", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-tommy", "oracle_id": "custom:zordon-tommy", "name": "Tommy Oliver // Green Ranger", "layout": "transform", "mana_cost": "{2}{G}", "cmc": 3, "type_line": "Legendary Creature — Human Ranger // Legendary Creature — Human Ranger Warrior", "colors": ["G"], "color_identity": ["G"], "keywords": ["Ward"], "card_faces": [{"name": "Tommy Oliver", "mana_cost": "{2}{G}", "type_line": "Legendary Creature — Human Ranger", "oracle_text": "{T}: Add {G}.\n{3}{G}: Transform this creature.", "power": "2", "toughness": "2", "colors": ["G"]}, {"name": "Green Ranger", "mana_cost": "", "type_line": "Legendary Creature — Human Ranger Warrior", "oracle_text": "Ward {2}\nWhen this creature transforms into Green Ranger, you may search your library and/or graveyard for a card named Dragonzord, reveal it, and put it into your hand. If you search your library this way, shuffle.", "power": "3", "toughness": "3", "colors": ["G"]}], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "7", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  // v1.148: the five Zords and the Dragonzord are creatures AND Vehicles: crewing powers them up, more so with their own Ranger, who can crew alone.
  {"object": "card", "id": "custom-zordon-tyrannosaurus", "oracle_id": "custom:zordon-tyrannosaurus", "name": "Tyrannosaurus Zord", "layout": "normal", "mana_cost": "{4}", "cmc": 4, "type_line": "Legendary Artifact Creature — Zord Vehicle", "power": "3", "toughness": "3", "oracle_text": "Zords you control get +1/+1 for each other Zord you control.\nCrew 3\nA creature you control named Red Ranger crews this Vehicle as though its power were 3 greater.\nWhenever this Vehicle becomes crewed, it gets +2/+2 until end of turn. If a creature named Red Ranger crewed it this turn, it gains double strike until end of turn. This ability triggers only once each turn.", "colors": [], "color_identity": [], "keywords": ["Crew"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "8", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-mastodon", "oracle_id": "custom:zordon-mastodon", "name": "Mastodon Zord", "layout": "normal", "mana_cost": "{4}", "cmc": 4, "type_line": "Legendary Artifact Creature — Zord Vehicle", "power": "2", "toughness": "4", "oracle_text": "Other Zords you control get +1/+1.\nZords you control have ward {2}.\nCrew 3\nA creature you control named Black Ranger crews this Vehicle as though its power were 3 greater.\nWhenever this Vehicle becomes crewed, it gets +2/+2 until end of turn. If a creature named Black Ranger crewed it this turn, it gains indestructible until end of turn. This ability triggers only once each turn.", "colors": [], "color_identity": [], "keywords": ["Crew"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "9", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-triceratops", "oracle_id": "custom:zordon-triceratops", "name": "Triceratops Zord", "layout": "normal", "mana_cost": "{4}", "cmc": 4, "type_line": "Legendary Artifact Creature — Zord Vehicle", "power": "3", "toughness": "3", "oracle_text": "Other Zords you control get +1/+1.\nZords you control have trample.\nCrew 3\nA creature you control named Blue Ranger crews this Vehicle as though its power were 3 greater.\nWhenever this Vehicle becomes crewed, it gets +2/+2 until end of turn. If a creature named Blue Ranger crewed it this turn, it can't be blocked this turn. This ability triggers only once each turn.", "colors": [], "color_identity": [], "keywords": ["Crew"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "10", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-sabertooth", "oracle_id": "custom:zordon-sabertooth", "name": "Sabertooth Tiger Zord", "layout": "normal", "mana_cost": "{4}", "cmc": 4, "type_line": "Legendary Artifact Creature — Zord Vehicle", "power": "4", "toughness": "2", "oracle_text": "Other Zords you control get +1/+1.\nZords you control have first strike.\nCrew 3\nA creature you control named Yellow Ranger crews this Vehicle as though its power were 3 greater.\nWhenever this Vehicle becomes crewed, it gets +2/+2 until end of turn. If a creature named Yellow Ranger crewed it this turn, it gains deathtouch until end of turn. This ability triggers only once each turn.", "colors": [], "color_identity": [], "keywords": ["Crew"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "11", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-pterodactyl", "oracle_id": "custom:zordon-pterodactyl", "name": "Pterodactyl Zord", "layout": "normal", "mana_cost": "{4}", "cmc": 4, "type_line": "Legendary Artifact Creature — Zord Vehicle", "power": "3", "toughness": "3", "oracle_text": "Other Zords you control get +1/+1.\nZords you control have flying.\nCrew 3\nA creature you control named Pink Ranger crews this Vehicle as though its power were 3 greater.\nWhenever this Vehicle becomes crewed, it gets +2/+2 until end of turn. If a creature named Pink Ranger crewed it this turn, it gains lifelink until end of turn. This ability triggers only once each turn.", "colors": [], "color_identity": [], "keywords": ["Crew"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "12", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-dragonzord", "oracle_id": "custom:zordon-dragonzord", "name": "Dragonzord", "layout": "normal", "mana_cost": "{5}", "cmc": 5, "type_line": "Legendary Artifact Creature — Zord Vehicle", "power": "4", "toughness": "4", "oracle_text": "Other Zords you control get +1/+1.\nZords you control have menace.\nCrew 3\nA creature you control named Green Ranger crews this Vehicle as though its power were 3 greater.\nWhenever this Vehicle becomes crewed, it gets +2/+2 until end of turn. If a creature named Green Ranger crewed it this turn, it gains hexproof until end of turn. This ability triggers only once each turn.", "colors": [], "color_identity": [], "keywords": ["Crew"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "13", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-titanus", "oracle_id": "custom:zordon-titanus", "name": "Titanus", "layout": "normal", "mana_cost": "{6}", "cmc": 6, "type_line": "Legendary Artifact Creature — Zord", "power": "5", "toughness": "7", "oracle_text": "Other Zords you control get +1/+1.\nZords you control have vigilance.\n{3}: Exile this creature and permanents you control named Megazord and Dragonzord. If three permanents were exiled this way, create Ultrazord, a legendary 12/12 colorless Zord artifact creature token with indestructible, \"Zords you control get +1/+1 and have flying, first strike, trample, vigilance, menace, and ward {2},\" \"This creature gets +1/+1 for each Zord card you own in exile,\" \"Whenever this creature attacks, destroy target creature defending player controls,\" and \"When this creature leaves the battlefield, return all Zord cards you own in exile to the battlefield.\" Activate only as a sorcery and only if you control permanents named Megazord and Dragonzord.", "colors": [], "color_identity": [], "keywords": [], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "14", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-megazord-card", "oracle_id": "custom:zordon-megazord-card", "name": "Time for the Megazord", "layout": "normal", "mana_cost": "{3}{G}{W}{U}", "cmc": 6, "type_line": "Legendary Enchantment", "oracle_text": "When this enchantment enters, you may search your library for a Zord card, reveal it, put it into your hand, then shuffle.\nAt the beginning of your end step, if you control Tyrannosaurus Zord, Mastodon Zord, Triceratops Zord, Sabertooth Tiger Zord, and Pterodactyl Zord, you may exile them. If you do, create Megazord, a legendary 10/10 colorless Zord artifact creature token with \"Zords you control get +1/+1 and have flying, first strike, trample, and ward {2}.\"", "colors": ["G", "W", "U"], "color_identity": ["G", "W", "U"], "keywords": [], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "15", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-command-center", "oracle_id": "custom:zordon-command-center", "name": "Command Center", "layout": "normal", "mana_cost": "", "cmc": 0, "type_line": "Land", "oracle_text": "{T}: Add one mana of any color. Spend this mana only to cast a Ranger or Zord spell.\n{3}, {T}: Search your library for a Ranger or Zord card, reveal it, put it into your hand, then shuffle. Activate only as a sorcery and only once each turn.", "colors": [], "color_identity": [], "keywords": [], "produced_mana": ["W", "U", "B", "R", "G"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "16", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  // v1.140: Zordon weapons and the Power Blaster.
  {"object": "card", "id": "custom-zordon-power-sword", "oracle_id": "custom:zordon-power-sword", "name": "Power Sword", "layout": "normal", "mana_cost": "{2}{R}", "cmc": 3, "type_line": "Legendary Artifact — Equipment", "oracle_text": "Equipped creature gets +2/+0.\nAs long as equipped creature is named Red Ranger, it has double strike.\nEquip Ranger {1}\nEquip {3}", "colors": ["R"], "color_identity": ["R"], "keywords": ["Equip"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "17", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-power-axe", "oracle_id": "custom:zordon-power-axe", "name": "Power Axe", "layout": "normal", "mana_cost": "{2}{B}", "cmc": 3, "type_line": "Legendary Artifact — Equipment", "oracle_text": "Equipped creature gets +2/+0.\nAs long as equipped creature is named Black Ranger, it has deathtouch.\nEquip Ranger {1}\nEquip {3}", "colors": ["B"], "color_identity": ["B"], "keywords": ["Equip"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "18", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-power-lance", "oracle_id": "custom:zordon-power-lance", "name": "Power Lance", "layout": "normal", "mana_cost": "{2}{U}", "cmc": 3, "type_line": "Legendary Artifact — Equipment", "oracle_text": "Equipped creature gets +1/+1.\nAs long as equipped creature is named Blue Ranger, it can't be blocked.\nEquip Ranger {1}\nEquip {3}", "colors": ["U"], "color_identity": ["U"], "keywords": ["Equip"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "19", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-power-daggers", "oracle_id": "custom:zordon-power-daggers", "name": "Power Daggers", "layout": "normal", "mana_cost": "{1}{G}", "cmc": 2, "type_line": "Legendary Artifact — Equipment", "oracle_text": "Equipped creature gets +1/+1.\nAs long as equipped creature is named Yellow Ranger, it has first strike.\nEquip Ranger {1}\nEquip {2}", "colors": ["G"], "color_identity": ["G"], "keywords": ["Equip"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "20", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-power-bow", "oracle_id": "custom:zordon-power-bow", "name": "Power Bow", "layout": "normal", "mana_cost": "{2}{W}", "cmc": 3, "type_line": "Legendary Artifact — Equipment", "oracle_text": "Equipped creature gets +1/+0 and has reach.\nAs long as equipped creature is named Pink Ranger, it has \"{T}: This creature deals 2 damage to any target.\"\nEquip Ranger {1}\nEquip {3}", "colors": ["W"], "color_identity": ["W"], "keywords": ["Equip"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "21", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-dragon-dagger", "oracle_id": "custom:zordon-dragon-dagger", "name": "Dragon Dagger", "layout": "normal", "mana_cost": "{2}{G}", "cmc": 3, "type_line": "Legendary Artifact — Equipment", "oracle_text": "Equipped creature gets +1/+1.\nWhenever equipped creature attacks, if it's named Green Ranger, you may put a Zord card from your hand onto the battlefield tapped and attacking.\nEquip Ranger {1}\nEquip {3}", "colors": ["G"], "color_identity": ["G"], "keywords": ["Equip"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "22", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-megazord-sword", "oracle_id": "custom:zordon-megazord-sword", "name": "Megazord Sword", "layout": "normal", "mana_cost": "{3}", "cmc": 3, "type_line": "Legendary Artifact — Equipment", "oracle_text": "Equipped creature gets +3/+0.\nWhenever equipped creature attacks, if it's named Megazord, it deals damage equal to its power to target creature defending player controls.\nEquip Zord {2}\nEquip {5}", "colors": [], "color_identity": [], "keywords": ["Equip"], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "23", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
  {"object": "card", "id": "custom-zordon-power-blaster", "oracle_id": "custom:zordon-power-blaster", "name": "Power Blaster", "layout": "normal", "mana_cost": "{2}{R}{W}", "cmc": 4, "type_line": "Instant", "oracle_text": "This spell costs {1} less to cast for each Equipment you control.\nPower Blaster deals 4 damage to target creature or planeswalker. If you control artifacts named Power Sword, Power Axe, Power Lance, Power Daggers, and Power Bow, Power Blaster deals 10 damage to that permanent instead and 5 damage to its controller.", "colors": ["R", "W"], "color_identity": ["R", "W"], "keywords": [], "legalities": {"commander": "legal"}, "set": "custom", "collector_number": "24", "artist": "Custom (no art yet)", "custom": true, "owner": "TheBandAide"},
];

// v1.138: Zordon art. Card pictures drawn by tools/make_custom_card.py --spec (img/custom/zordon/<slug>.jpg, art crop
// <slug>-art.jpg). Not in sw.js's install list, so only the owner ever downloads them (on first view, then cached).
const zimg = (slug) => ({ small: `img/custom/zordon/${slug}.jpg`, normal: `img/custom/zordon/${slug}.jpg`, art_crop: `img/custom/zordon/${slug}-art.jpg` });
const ZORDON_ART = {
  'Zordon, Mentor of Eltar': 'zordon', 'Jason Lee Scott': 'jason', 'Red Ranger': 'red-ranger', 'Zack Taylor': 'zack', 'Black Ranger': 'black-ranger',
  'Billy Cranston': 'billy', 'Blue Ranger': 'blue-ranger', 'Trini Kwan': 'trini', 'Yellow Ranger': 'yellow-ranger', 'Kimberly Hart': 'kimberly',
  'Pink Ranger': 'pink-ranger', 'Tommy Oliver': 'tommy', 'Green Ranger': 'green-ranger', 'Tyrannosaurus Zord': 'tyrannosaurus', 'Mastodon Zord': 'mastodon',
  'Triceratops Zord': 'triceratops', 'Sabertooth Tiger Zord': 'sabertooth', 'Pterodactyl Zord': 'pterodactyl', Dragonzord: 'dragonzord', Titanus: 'titanus',
  'Time for the Megazord': 'time-for-the-megazord', 'Command Center': 'command-center',
  // v1.140: weapon cards — finished card images supplied by TheBandAide, resized (art crop cut from the art box).
  'Power Sword': 'power-sword', 'Power Axe': 'power-axe', 'Power Lance': 'power-lance', 'Power Daggers': 'power-daggers', 'Power Bow': 'power-bow',
  'Dragon Dagger': 'dragon-dagger', 'Megazord Sword': 'megazord-sword', 'Power Blaster': 'power-blaster',
};
for (const c of CUSTOM_CARDS) {
  if (c.card_faces) { for (const f of c.card_faces) if (ZORDON_ART[f.name]) f.image_uris = zimg(ZORDON_ART[f.name]); }
  else if (ZORDON_ART[c.name]) c.image_uris = zimg(ZORDON_ART[c.name]);
}
// Pictures for tokens that custom cards create (by token name), owner-only like the cards.
const CUSTOM_TOKEN_ART = [
  { name: 'Megazord', owner: 'TheBandAide', image_uris: zimg('megazord') },
  { name: 'Ultrazord', owner: 'TheBandAide', image_uris: zimg('ultrazord') },
];
// The front picture of a custom card (double-faced cards keep theirs on the faces). {} when there is no art yet.
export const customImg = (c) => c?.image_uris || c?.card_faces?.find((f) => f.image_uris)?.image_uris || {};
export const customTokenImage = (name) => CUSTOM_TOKEN_ART.find((t) => normName(t.name) === normName(name || '') && same(t.owner, playerName()))?.image_uris || null;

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
  {
    id: 'custom-zordon-deck', title: 'Zordon Power Rangers', owner: 'TheBandAide',
    commanders: [{ name: "Zordon, Mentor of Eltar", qty: 1 }],
    cards: [
  { name: "Jason Lee Scott // Red Ranger", qty: 1 },
  { name: "Zack Taylor // Black Ranger", qty: 1 },
  { name: "Billy Cranston // Blue Ranger", qty: 1 },
  { name: "Trini Kwan // Yellow Ranger", qty: 1 },
  { name: "Kimberly Hart // Pink Ranger", qty: 1 },
  { name: "Tommy Oliver // Green Ranger", qty: 1 },
  { name: "Tyrannosaurus Zord", qty: 1 },
  { name: "Mastodon Zord", qty: 1 },
  { name: "Triceratops Zord", qty: 1 },
  { name: "Sabertooth Tiger Zord", qty: 1 },
  { name: "Pterodactyl Zord", qty: 1 },
  { name: "Dragonzord", qty: 1 },
  { name: "Titanus", qty: 1 },
  { name: "Time for the Megazord", qty: 1 },
  { name: "Sol Ring", qty: 1 },
  { name: "Arcane Signet", qty: 1 },
  { name: "Chromatic Lantern", qty: 1 },
  { name: "Birds of Paradise", qty: 1 },
  { name: "Cultivate", qty: 1 },
  { name: "Kodama's Reach", qty: 1 },
  { name: "Farseek", qty: 1 },
  { name: "Nature's Lore", qty: 1 },
  { name: "Three Visits", qty: 1 },
  { name: "Foundry Inspector", qty: 1 },
  { name: "Etherium Sculptor", qty: 1 },
  { name: "Chief of the Foundry", qty: 1 },
  { name: "Steel Overseer", qty: 1 },
  { name: "Herald's Horn", qty: 1 },
  { name: "Urza's Incubator", qty: 1 },
  { name: "Vanquisher's Banner", qty: 1 },
  { name: "Guardian Project", qty: 1 },
  { name: "Harmonize", qty: 1 },
  { name: "Rishkar's Expertise", qty: 1 },
  { name: "Fact or Fiction", qty: 1 },
  { name: "Night's Whisper", qty: 1 },
  { name: "Read the Bones", qty: 1 },
  { name: "Phyrexian Arena", qty: 1 },
  { name: "Swords to Plowshares", qty: 1 },
  { name: "Path to Exile", qty: 1 },
  { name: "Beast Within", qty: 1 },
  { name: "Generous Gift", qty: 1 },
  { name: "Chaos Warp", qty: 1 },
  { name: "Anguished Unmaking", qty: 1 },
  { name: "Assassin's Trophy", qty: 1 },
  { name: "Counterspell", qty: 1 },
  { name: "Cyclonic Rift", qty: 1 },
  { name: "Farewell", qty: 1 },
  { name: "Cleansing Nova", qty: 1 },
  { name: "Darksteel Forge", qty: 1 },
  { name: "Heroic Intervention", qty: 1 },
  { name: "Boros Charm", qty: 1 },
  { name: "Teferi's Protection", qty: 1 },
  { name: "Lightning Greaves", qty: 1 },
  { name: "Swiftfoot Boots", qty: 1 },
  { name: "Power Sword", qty: 1 },
  { name: "Power Axe", qty: 1 },
  { name: "Power Lance", qty: 1 },
  { name: "Power Daggers", qty: 1 },
  { name: "Power Bow", qty: 1 },
  { name: "Dragon Dagger", qty: 1 },
  { name: "Megazord Sword", qty: 1 },
  { name: "Power Blaster", qty: 1 },
  { name: "Embercleave", qty: 1 },
  { name: "Command Center", qty: 1 },
  { name: "Command Tower", qty: 1 },
  { name: "Exotic Orchard", qty: 1 },
  { name: "City of Brass", qty: 1 },
  { name: "Mana Confluence", qty: 1 },
  { name: "Path of Ancestry", qty: 1 },
  { name: "Ancient Ziggurat", qty: 1 },
  { name: "Spara's Headquarters", qty: 1 },
  { name: "Raffine's Tower", qty: 1 },
  { name: "Xander's Lounge", qty: 1 },
  { name: "Ziatora's Proving Ground", qty: 1 },
  { name: "Jetmir's Garden", qty: 1 },
  { name: "Breeding Pool", qty: 1 },
  { name: "Temple Garden", qty: 1 },
  { name: "Stomping Ground", qty: 1 },
  { name: "Overgrown Tomb", qty: 1 },
  { name: "Hallowed Fountain", qty: 1 },
  { name: "Watery Grave", qty: 1 },
  { name: "Blood Crypt", qty: 1 },
  { name: "Godless Shrine", qty: 1 },
  { name: "Steam Vents", qty: 1 },
  { name: "Sacred Foundry", qty: 1 },
  { name: "Evolving Wilds", qty: 1 },
  { name: "Terramorphic Expanse", qty: 1 },
  { name: "Fabled Passage", qty: 1 },
  { name: "Prismatic Vista", qty: 1 },
  { name: "Forest", qty: 2 },
  { name: "Plains", qty: 2 },
  { name: "Island", qty: 2 },
  { name: "Swamp", qty: 2 },
  { name: "Mountain", qty: 2 },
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
  // Full name, the part before a comma ("Aetheris"), or either face of a double-faced card ("Jason Lee Scott").
  return myCustomCards().find((c) => normName(c.name) === k || normName(c.name.split(',')[0]) === k
    || (c.card_faces || []).some((f) => normName(f.name) === k)) || null;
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
